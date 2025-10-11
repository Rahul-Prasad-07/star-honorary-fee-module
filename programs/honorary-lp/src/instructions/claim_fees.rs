use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};
use cp_amm::{
    self,
    program::CpAmm,
    state::{Pool, Position},
};

use crate::{constants::*, error::HonoraryError, events::*, state::*};

/// Claim accumulated fees from the honorary position into treasury
///
/// Security checks:
/// 1. Only callable by anyone (permissionless, but treasury is program-controlled)
/// 2. Validates NO base token fees (fails if base amount > 0)
/// 3. Fees go to program-controlled treasury ATA
#[derive(Accounts)]
pub struct ClaimFees<'info> {
    /// Any account can call this (permissionless), must be mut for init_if_needed
    #[account(mut)]
    pub caller: Signer<'info>,

    #[account(
        seeds = [POLICY_SEED, pool.key().as_ref()],
        bump = policy.bump,
        has_one = quote_mint,
        has_one = streamflow_program,
    )]
    pub policy: Account<'info, Policy>,

    #[account(
        mut,
        seeds = [PROGRESS_SEED, pool.key().as_ref()],
        bump = progress.bump,
    )]
    pub progress: Account<'info, Progress>,

    /// Honorary authority PDA (position owner)
    #[account(seeds = [HONORARY_AUTHORITY_SEED, pool.key().as_ref()], bump)]
    pub authority_pda: SystemAccount<'info>,

    #[account(
        has_one = token_a_mint,
        has_one = token_b_mint,
        has_one = token_a_vault,
        has_one = token_b_vault,
    )]
    pub pool: AccountLoader<'info, Pool>,

    #[account(mut, has_one = pool)]
    pub position: AccountLoader<'info, Position>,

    /// Position NFT token account
    #[account(
        constraint = position_nft_account.mint == position.load()?.nft_mint,
        constraint = position_nft_account.amount == 1,
        token::authority = authority_pda
    )]
    pub position_nft_account: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: pool authority
    #[account(address = cp_amm::const_pda::pool_authority::ID)]
    pub pool_authority: UncheckedAccount<'info>,

    /// Token A vault
    #[account(mut)]
    pub token_a_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    /// Token B vault
    #[account(mut)]
    pub token_b_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    /// Token A mint
    pub token_a_mint: Box<InterfaceAccount<'info, Mint>>,

    /// Token B mint
    pub token_b_mint: Box<InterfaceAccount<'info, Mint>>,

    /// Quote mint (must match policy)
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,

    /// CHECK: Streamflow program reference stored on policy
    pub streamflow_program: UncheckedAccount<'info>,

    /// Quote treasury (receives claimed fees)
    #[account(
        mut,
        seeds = [TREASURY_SEED, pool.key().as_ref(), quote_mint.key().as_ref()],
        bump,
        token::mint = quote_mint,
        token::authority = authority_pda,
    )]
    pub quote_treasury: Box<InterfaceAccount<'info, TokenAccount>>,

    /// Temporary A token account (for CPI claim, must be ATA of authority_pda)
    #[account(
        init_if_needed,
        payer = caller,
        associated_token::mint = token_a_mint,
        associated_token::authority = authority_pda,
        associated_token::token_program = token_a_program,
    )]
    pub temp_a_account: Box<InterfaceAccount<'info, TokenAccount>>,

    /// Temporary B token account (for CPI claim, must be ATA of authority_pda)
    #[account(
        init_if_needed,
        payer = caller,
        associated_token::mint = token_b_mint,
        associated_token::authority = authority_pda,
        associated_token::token_program = token_b_program,
    )]
    pub temp_b_account: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_a_program: Interface<'info, TokenInterface>,
    pub token_b_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, anchor_spl::associated_token::AssociatedToken>,
    pub system_program: Program<'info, System>,

    #[account(address = cp_amm::ID)]
    pub cp_amm_program: Program<'info, CpAmm>,

    /// CHECK: CP-AMM event authority PDA required for CPI events
    pub cp_amm_event_authority: UncheckedAccount<'info>,
}

pub fn handle_claim_fees(ctx: Context<ClaimFees>) -> Result<()> {
    let pool_key = ctx.accounts.pool.key();
    let authority_bump = ctx.bumps.authority_pda;

    let seeds = &[
        HONORARY_AUTHORITY_SEED,
        pool_key.as_ref(),
        &[authority_bump],
    ];
    let signer = &[&seeds[..]];

    let (expected_event_authority, _) =
        Pubkey::find_program_address(&[b"__event_authority"], &cp_amm::ID);
    require_keys_eq!(
        ctx.accounts.cp_amm_event_authority.key(),
        expected_event_authority,
        HonoraryError::InvalidCpAmmPda
    );

    // CPI to cp-amm to claim position fees
    let cpi_accounts = cp_amm::cpi::accounts::ClaimPositionFeeCtx {
        pool_authority: ctx.accounts.pool_authority.to_account_info(),
        pool: ctx.accounts.pool.to_account_info(),
        position: ctx.accounts.position.to_account_info(),
        token_a_account: ctx.accounts.temp_a_account.to_account_info(),
        token_b_account: ctx.accounts.temp_b_account.to_account_info(),
        token_a_vault: ctx.accounts.token_a_vault.to_account_info(),
        token_b_vault: ctx.accounts.token_b_vault.to_account_info(),
        token_a_mint: ctx.accounts.token_a_mint.to_account_info(),
        token_b_mint: ctx.accounts.token_b_mint.to_account_info(),
        position_nft_account: ctx.accounts.position_nft_account.to_account_info(),
        owner: ctx.accounts.authority_pda.to_account_info(),
        token_a_program: ctx.accounts.token_a_program.to_account_info(),
        token_b_program: ctx.accounts.token_b_program.to_account_info(),
        event_authority: ctx.accounts.cp_amm_event_authority.to_account_info(),
        program: ctx.accounts.cp_amm_program.to_account_info(),
    };

    let cpi_program = ctx.accounts.cp_amm_program.to_account_info();
    let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer);

    cp_amm::cpi::claim_position_fee(cpi_ctx)?;

    // Check balances after claim
    ctx.accounts.temp_a_account.reload()?;
    ctx.accounts.temp_b_account.reload()?;

    let fee_a_amount = ctx.accounts.temp_a_account.amount;
    let fee_b_amount = ctx.accounts.temp_b_account.amount;

    // CRITICAL SECURITY CHECK: Ensure only quote fees were collected
    let quote_amount;
    let base_amount;

    if ctx.accounts.quote_mint.key() == ctx.accounts.token_b_mint.key() {
        quote_amount = fee_b_amount;
        base_amount = fee_a_amount;
    } else {
        quote_amount = fee_a_amount;
        base_amount = fee_b_amount;
    }

    // FAIL if any base token fees were collected
    require!(base_amount == 0, HonoraryError::BaseFeesNotAllowed);

    msg!(
        "Quote fees claimed: {} (base fees: {} - must be 0)",
        quote_amount,
        base_amount
    );

    // Transfer quote fees to treasury
    if quote_amount > 0 {
        let quote_source = if ctx.accounts.quote_mint.key() == ctx.accounts.token_b_mint.key() {
            &ctx.accounts.temp_b_account
        } else {
            &ctx.accounts.temp_a_account
        };

        let quote_program = if ctx.accounts.quote_mint.key() == ctx.accounts.token_b_mint.key() {
            &ctx.accounts.token_b_program
        } else {
            &ctx.accounts.token_a_program
        };

        transfer_checked(
            CpiContext::new_with_signer(
                quote_program.to_account_info(),
                TransferChecked {
                    from: quote_source.to_account_info(),
                    mint: ctx.accounts.quote_mint.to_account_info(),
                    to: ctx.accounts.quote_treasury.to_account_info(),
                    authority: ctx.accounts.authority_pda.to_account_info(),
                },
                signer,
            ),
            quote_amount,
            ctx.accounts.quote_mint.decimals,
        )?;

        // Update progress tracking
        ctx.accounts.progress.day_claimed = ctx
            .accounts
            .progress
            .day_claimed
            .checked_add(quote_amount)
            .ok_or(HonoraryError::ArithmeticOverflow)?;
    }

    emit!(QuoteFeesClaimed {
        pool: ctx.accounts.pool.key(),
        amount: quote_amount,
    });

    msg!("Fees claimed to treasury. Amount: {}", quote_amount);

    Ok(())
}
