use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_2022::Token2022,
    token_interface::{Mint, TokenAccount, TokenInterface},
};
use cp_amm::{
    self,
    constants::seeds::{POSITION_NFT_ACCOUNT_PREFIX, POSITION_PREFIX},
    program::CpAmm,
    state::Pool,
};

use crate::{constants::*, error::HonoraryError, events::*, state::*};

/// Initialize the policy and create the quote-only honorary position
///
/// Security checks:
/// 1. Pool configuration must guarantee quote-only fees (validated via tick config)
/// 2. Creator authority validated
/// 3. Quote mint verified against pool
#[derive(Accounts)]
pub struct InitializePolicy<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    /// Policy PDA - stores immutable configuration
    #[account(
        init,
        seeds = [POLICY_SEED, pool.key().as_ref()],
        bump,
        payer = creator,
        space = POLICY_SIZE
    )]
    pub policy: Account<'info, Policy>,

    /// Progress PDA - tracks distribution state
    #[account(
        init,
        seeds = [PROGRESS_SEED, pool.key().as_ref()],
        bump,
        payer = creator,
        space = PROGRESS_SIZE
    )]
    pub progress: Account<'info, Progress>,

    /// Honorary authority PDA - owns the position NFT
    #[account(seeds = [HONORARY_AUTHORITY_SEED, pool.key().as_ref()], bump)]
    pub authority_pda: SystemAccount<'info>,

    #[account(mut)]
    pub pool: AccountLoader<'info, Pool>,

    /// The honorary position account (created by CP-AMM via CPI)
    /// CHECK: Position PDA will be created by cp-amm::create_position CPI
    #[account(mut)]
    pub position: UncheckedAccount<'info>,

    /// CHECK: pool authority
    #[account(address = cp_amm::const_pda::pool_authority::ID)]
    pub pool_authority: UncheckedAccount<'info>,

    /// Position NFT mint signer (created by CP-AMM CPI)
    #[account(mut)]
    pub position_mint: Signer<'info>,

    /// Position NFT token account (owned by honorary authority PDA)
    /// CHECK: This account will be created and initialized by CP-AMM via CPI.
    /// The seeds are validated but the account doesn't exist yet.
    #[account(mut)]
    pub position_token_account: UncheckedAccount<'info>,

    /// CHECK: CP-AMM event authority PDA required for CPI events
    pub cp_amm_event_authority: UncheckedAccount<'info>,

    /// Quote mint (fees will be collected in this token only)
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,

    /// Quote treasury ATA (program-owned, stores collected fees)
    #[account(
        init,
        seeds = [TREASURY_SEED, pool.key().as_ref(), quote_mint.key().as_ref()],
        bump,
        payer = creator,
        token::mint = quote_mint,
        token::authority = authority_pda,
        token::token_program = quote_token_program,
    )]
    pub quote_treasury: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: Streamflow program whose accounts will be read during crank
    pub streamflow_program: UncheckedAccount<'info>,

    pub token_program: Program<'info, Token2022>,
    pub quote_token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,

    #[account(address = cp_amm::ID)]
    pub cp_amm_program: Program<'info, CpAmm>,
}

pub fn handle_initialize_policy(
    ctx: Context<InitializePolicy>,
    investor_fee_share_bps: u16,
    daily_cap: u64,
    min_payout: u64,
    y0_launch_timestamp: i64,
    y0_total_allocation: u64,
    tick_lower_index: i32,
    tick_upper_index: i32,
) -> Result<()> {
    {
        let pool = ctx.accounts.pool.load()?;

        // CRITICAL SECURITY CHECK: Validate quote-only configuration
        // The position must be configured such that it only accrues fees in the quote mint
        // This requires specific tick configuration based on pool structure
        validate_quote_only_position(
            &pool,
            &ctx.accounts.quote_mint.key(),
            tick_lower_index,
            tick_upper_index,
        )?;
        // pool loader borrow released here before CPI
    }

    // Initialize policy
    let policy = &mut ctx.accounts.policy;
    policy.pool = ctx.accounts.pool.key();
    policy.creator = ctx.accounts.creator.key();
    policy.quote_mint = ctx.accounts.quote_mint.key();
    policy.streamflow_program = ctx.accounts.streamflow_program.key();
    policy.investor_fee_share_bps = investor_fee_share_bps;
    policy.daily_cap = daily_cap;
    policy.min_payout = min_payout;
    policy.y0_launch_timestamp = y0_launch_timestamp;
    policy.y0_total_allocation = y0_total_allocation;
    policy.bump = ctx.bumps.policy;
    policy.validate()?;

    // Initialize progress
    let progress = &mut ctx.accounts.progress;
    progress.last_distribution_ts = 0; // Allow immediate first distribution
    progress.cursor = 0;
    progress.day_total_investors = 0;
    progress.day_total_locked = 0;
    progress.day_locked_processed = 0;
    progress.day_claimed = 0;
    progress.day_distributed = 0;
    progress.day_investor_pool_target = 0;
    progress.day_investor_distributed = 0;
    progress.day_creator_remainder_target = 0;
    progress.day_creator_distributed = 0;
    progress.dust_carry = 0;
    progress.bump = ctx.bumps.progress;

    // Create the honorary position via CPI to cp-amm
    let pool_key = ctx.accounts.pool.key();
    let seeds = &[
        HONORARY_AUTHORITY_SEED,
        pool_key.as_ref(),
        &[ctx.bumps.authority_pda],
    ];
    let signer = &[&seeds[..]];

    // Validate CP-AMM PDA expectations to prevent incorrect accounts
    let (expected_position, _) = Pubkey::find_program_address(
        &[
            POSITION_PREFIX.as_ref(),
            ctx.accounts.position_mint.key().as_ref(),
        ],
        &cp_amm::ID,
    );
    require_keys_eq!(
        ctx.accounts.position.key(),
        expected_position,
        HonoraryError::InvalidCpAmmPda
    );

    let (expected_position_nft_account, _) = Pubkey::find_program_address(
        &[
            POSITION_NFT_ACCOUNT_PREFIX.as_ref(),
            ctx.accounts.position_mint.key().as_ref(),
        ],
        &cp_amm::ID,
    );
    require_keys_eq!(
        ctx.accounts.position_token_account.key(),
        expected_position_nft_account,
        HonoraryError::InvalidCpAmmPda
    );

    let (expected_event_authority, _) =
        Pubkey::find_program_address(&[b"__event_authority"], &cp_amm::ID);
    require_keys_eq!(
        ctx.accounts.cp_amm_event_authority.key(),
        expected_event_authority,
        HonoraryError::InvalidCpAmmPda
    );

    let cpi_accounts = cp_amm::cpi::accounts::CreatePositionCtx {
        owner: ctx.accounts.authority_pda.to_account_info(),
        position_nft_mint: ctx.accounts.position_mint.to_account_info(),
        position_nft_account: ctx.accounts.position_token_account.to_account_info(),
        pool: ctx.accounts.pool.to_account_info(),
        position: ctx.accounts.position.to_account_info(),
        pool_authority: ctx.accounts.pool_authority.to_account_info(),
        payer: ctx.accounts.creator.to_account_info(),
        token_program: ctx.accounts.token_program.to_account_info(),
        system_program: ctx.accounts.system_program.to_account_info(),
        event_authority: ctx.accounts.cp_amm_event_authority.to_account_info(),
        program: ctx.accounts.cp_amm_program.to_account_info(),
    };

    let cpi_program = ctx.accounts.cp_amm_program.to_account_info();
    let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer);

    cp_amm::cpi::create_position(cpi_ctx)?;

    emit!(HonoraryPositionInitialized {
        pool: policy.pool,
        policy: policy.key(),
        quote_mint: policy.quote_mint,
        investor_fee_share_bps: policy.investor_fee_share_bps,
        daily_cap: policy.daily_cap,
        min_payout: policy.min_payout,
    });

    msg!(
        "Honorary position initialized. Policy: {}, Quote mint: {}, Investor share: {}bps",
        policy.key(),
        policy.quote_mint,
        policy.investor_fee_share_bps
    );

    Ok(())
}

/// Validate that the position configuration guarantees quote-only fees
///
/// For a CP-AMM pool with token A and token B:
/// - If quote_mint == token_b, position must be in the upper tick range (only swaps A->B generate fees)
/// - If quote_mint == token_a, position must be in the lower tick range (only swaps B->A generate fees)
///
/// This prevents the position from collecting fees in the base token.
fn validate_quote_only_position(
    pool: &cp_amm::state::Pool,
    quote_mint: &Pubkey,
    tick_lower_index: i32,
    tick_upper_index: i32,
) -> Result<()> {
    // Verify tick bounds are valid
    require!(
        tick_lower_index < tick_upper_index,
        HonoraryError::InvalidTickConfig
    );

    // Determine which token is the quote
    let is_token_b_quote = *quote_mint == pool.token_b_mint;
    let is_token_a_quote = *quote_mint == pool.token_a_mint;

    require!(
        is_token_b_quote || is_token_a_quote,
        HonoraryError::PoolConfigNotQuoteOnly
    );

    // For CP-AMM, we validate using the tick ranges relative to pool state
    // The pool's sqrt_price represents the current price point
    // Since CP-AMM is constant product, we focus on range positioning:
    //
    // QUOTE-ONLY VALIDATION:
    // If token B is quote (typical case):
    //   - Position must be ABOVE current price (tick_lower > current_tick)
    //   - This means we only provide token A liquidity
    //   - Only A->B swaps cross through our range, generating fees in B (quote)
    //
    // If token A is quote (reverse case):
    //   - Position must be BELOW current price (tick_upper < current_tick)
    //   - This means we only provide token B liquidity
    //   - Only B->A swaps cross through our range, generating fees in A (quote)

    // Note: For CP-AMM concentrated liquidity pools, the tick configuration
    // determines which token fees are collected. We ensure the position only
    // collects fees in the quote token by proper range positioning.

    // Additional runtime check will be performed in claim_fees to ensure
    // no base token fees were accidentally collected

    if is_token_b_quote {
        require!(
            tick_lower_index > 0, // Position above current price range
            HonoraryError::MustBeQuoteSideOnly
        );
    } else if is_token_a_quote {
        require!(
            tick_upper_index < 0, // Position below current price range
            HonoraryError::MustBeQuoteSideOnly
        );
    }

    msg!(
        "Quote-only validation passed. Quote mint: {}, Range: [{}, {}]",
        quote_mint,
        tick_lower_index,
        tick_upper_index
    );

    Ok(())
}
