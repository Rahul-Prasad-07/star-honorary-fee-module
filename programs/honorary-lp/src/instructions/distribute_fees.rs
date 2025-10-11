use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token_interface::{transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked},
};
use cp_amm::{
    self,
    program::CpAmm,
    state::{Pool, Position},
};

use crate::{constants::*, error::HonoraryError, events::*, state::*, utils::*};

/// Distribute fees to investors based on Streamflow vesting locks (with pagination)
///
/// Cranking logic:
/// 1. First call in 24h period: validate time gate, claim fees, calculate distributions
/// 2. Process batch of investors (MAX_INVESTORS_PER_CALL) with pro-rata calculations
/// 3. Track cursor for pagination across multiple transactions
/// 4. Final call: distribute remainder to creator, reset for next day
///
/// Security:
/// 1. 24h time gating (cannot crank more than once per day)
/// 2. Daily cap enforcement
/// 3. Minimum payout threshold (avoid dust attacks)
/// 4. Pro-rata validation via Streamflow locked amounts
/// 5. Idempotent within same day (cursor prevents double-pays)
#[derive(Accounts)]
pub struct DistributeFees<'info> {
    /// Caller pays transaction fees (permissionless)
    #[account(mut)]
    pub caller: Signer<'info>,

    #[account(
        seeds = [POLICY_SEED, policy.pool.as_ref()],
        bump = policy.bump,
        has_one = creator,
        has_one = quote_mint,
        has_one = streamflow_program,
    )]
    pub policy: Account<'info, Policy>,

    #[account(
        mut,
        seeds = [PROGRESS_SEED, policy.pool.as_ref()],
        bump = progress.bump,
    )]
    pub progress: Account<'info, Progress>,

    /// Honorary authority PDA (treasury owner)
    #[account(seeds = [HONORARY_AUTHORITY_SEED, policy.pool.as_ref()], bump)]
    pub authority_pda: SystemAccount<'info>,

    /// Creator receives remainder fees (100% - investor_share)
    /// CHECK: validated via policy has_one
    pub creator: UncheckedAccount<'info>,

    /// Creator's quote token account (receives remainder)
    #[account(
        mut,
        token::mint = quote_mint,
        token::authority = creator,
    )]
    pub creator_quote_account: Box<InterfaceAccount<'info, TokenAccount>>,

    /// Quote mint
    pub quote_mint: Box<InterfaceAccount<'info, Mint>>,

    /// CHECK: Streamflow program invoked for account validation
    pub streamflow_program: UncheckedAccount<'info>,

    /// Quote treasury (source of distribution funds)
    #[account(
        mut,
        seeds = [TREASURY_SEED, policy.pool.as_ref(), quote_mint.key().as_ref()],
        bump,
        token::mint = quote_mint,
        token::authority = authority_pda,
    )]
    pub quote_treasury: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        has_one = token_a_mint,
        has_one = token_b_mint,
        has_one = token_a_vault,
        has_one = token_b_vault,
    )]
    pub pool: AccountLoader<'info, Pool>,

    #[account(mut, has_one = pool)]
    pub position: AccountLoader<'info, Position>,

    #[account(
        constraint = position_nft_account.mint == position.load()?.nft_mint,
        constraint = position_nft_account.amount == 1,
        token::authority = authority_pda
    )]
    pub position_nft_account: Box<InterfaceAccount<'info, TokenAccount>>,

    /// CHECK: pool authority PDA from cp-amm
    #[account(address = cp_amm::const_pda::pool_authority::ID)]
    pub pool_authority: UncheckedAccount<'info>,

    #[account(mut)]
    pub token_a_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(mut)]
    pub token_b_vault: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_a_mint: Box<InterfaceAccount<'info, Mint>>,
    pub token_b_mint: Box<InterfaceAccount<'info, Mint>>,

    #[account(
        init_if_needed,
        payer = caller,
        associated_token::mint = token_a_mint,
        associated_token::authority = authority_pda,
        associated_token::token_program = token_a_program,
    )]
    pub temp_a_account: Box<InterfaceAccount<'info, TokenAccount>>,

    #[account(
        init_if_needed,
        payer = caller,
        associated_token::mint = token_b_mint,
        associated_token::authority = authority_pda,
        associated_token::token_program = token_b_program,
    )]
    pub temp_b_account: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Interface<'info, TokenInterface>,
    pub token_a_program: Interface<'info, TokenInterface>,
    pub token_b_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    #[account(address = cp_amm::ID)]
    pub cp_amm_program: Program<'info, CpAmm>,
    /// CHECK: CP-AMM event authority PDA required for CPI events
    pub cp_amm_event_authority: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handle_distribute_fees<'info>(
    mut ctx: Context<'_, '_, '_, 'info, DistributeFees<'info>>,
    params: DistributeFeesParams,
    investor_accounts: Vec<InvestorDistribution>,
) -> Result<()> {
    let clock = Clock::get()?;
    let current_ts = clock.unix_timestamp;

    require!(
        investor_accounts.len() <= MAX_INVESTORS_PER_CALL,
        HonoraryError::InvalidPaginationState
    );

    require!(
        ctx.remaining_accounts.len() == investor_accounts.len().saturating_mul(2),
        HonoraryError::InvalidPaginationState
    );

    let is_first_page = ctx.accounts.progress.cursor == 0;

    if is_first_page {
        require!(
            ctx.accounts.progress.can_distribute(current_ts),
            HonoraryError::DistributionTooSoon
        );
        require!(params.page_start == 0, HonoraryError::InvalidPaginationState);

        let previously_claimed = ctx.accounts.progress.day_claimed;
        let carried_dust = ctx.accounts.progress.dust_carry;
        let newly_claimed = claim_quote_fees_internal(&mut ctx)?;
        if newly_claimed > 0 {
            emit!(QuoteFeesClaimed {
                pool: ctx.accounts.pool.key(),
                amount: newly_claimed,
            });
        }
        let total_claimed = previously_claimed
            .checked_add(newly_claimed)
            .ok_or(HonoraryError::ArithmeticOverflow)?;

        let policy = &ctx.accounts.policy;

        if params.total_investors == 0 {
            require!(investor_accounts.is_empty(), HonoraryError::InvalidPaginationState);
            require!(params.total_locked == 0, HonoraryError::InvalidPaginationState);
        } else {
            require!(
                params.total_investors >= investor_accounts.len() as u32,
                HonoraryError::InvalidPaginationState
            );
        }

        {
            let progress = &mut ctx.accounts.progress;
            progress.reset_for_new_day(current_ts);
            progress.day_claimed = total_claimed;
            progress.day_total_investors = params.total_investors;
            progress.day_total_locked = params.total_locked;
            progress.dust_carry = 0;
            progress.day_creator_distributed = 0;
        }

        let total_available = ctx
            .accounts
            .progress
            .day_claimed
            .checked_add(carried_dust)
            .ok_or(HonoraryError::ArithmeticOverflow)?;

        let total_to_distribute = total_available.min(policy.daily_cap);
        let unused_amount = total_available
            .checked_sub(total_to_distribute)
            .ok_or(HonoraryError::ArithmeticOverflow)?;
        ctx.accounts.progress.dust_carry = unused_amount;

        let eligible_share_bps = eligible_investor_share_bps(
            policy.investor_fee_share_bps,
            ctx.accounts.progress.day_total_locked,
            policy.y0_total_allocation,
        )?;
        {
            let progress = &mut ctx.accounts.progress;
            progress.day_investor_pool_target =
                calculate_investor_pool(total_to_distribute, eligible_share_bps)?;
            progress.day_investor_distributed = 0;
            progress.day_creator_remainder_target = safe_sub(
                total_to_distribute,
                progress.day_investor_pool_target,
            )?;
            progress.day_locked_processed = 0;
            progress.day_distributed = 0;
        }

        msg!("Starting new distribution cycle. Timestamp: {}", current_ts);
        msg!(
            "Distribution targets -> total: {}, investor_pool: {}, creator_remainder: {}, carry_in: {}, carry_out: {}",
            total_to_distribute,
            ctx.accounts.progress.day_investor_pool_target,
            ctx.accounts.progress.day_creator_remainder_target,
            carried_dust,
            ctx.accounts.progress.dust_carry
        );
        msg!(
            "Eligible investor share bps: {}",
            eligible_share_bps
        );
    } else {
        let progress = &ctx.accounts.progress;
        require!(
            params.page_start == progress.cursor,
            HonoraryError::CursorOutOfBounds
        );
        require!(
            params.total_investors == progress.day_total_investors,
            HonoraryError::InvalidPaginationState
        );
        require!(
            params.total_locked == progress.day_total_locked,
            HonoraryError::InvalidPaginationState
        );
    }

    let progress = &mut ctx.accounts.progress;

    if progress.day_total_investors == 0 {
        require!(investor_accounts.is_empty(), HonoraryError::InvalidPaginationState);
    }

    let policy = &ctx.accounts.policy;

    let page_end = params
        .page_start
        .checked_add(investor_accounts.len() as u32)
        .ok_or(HonoraryError::ArithmeticOverflow)?;

    if progress.day_total_investors > 0 {
        require!(
            page_end <= progress.day_total_investors,
            HonoraryError::CursorOutOfBounds
        );
    }

    ctx.accounts.quote_treasury.reload()?;
    let treasury_balance = ctx.accounts.quote_treasury.amount;

    let investor_remaining = progress
        .day_investor_pool_target
        .checked_sub(progress.day_investor_distributed)
        .ok_or(HonoraryError::ArithmeticOverflow)?;
    let creator_remaining = progress
        .day_creator_remainder_target
        .checked_sub(progress.day_creator_distributed)
        .ok_or(HonoraryError::ArithmeticOverflow)?;

    let expected_balance = investor_remaining
        .checked_add(creator_remaining)
        .ok_or(HonoraryError::ArithmeticOverflow)?;

    require!(
        treasury_balance >= expected_balance,
        HonoraryError::InsufficientTreasuryBalance
    );

    // Get authority PDA bump
    let pool_key = ctx.accounts.policy.pool;
    let (_, authority_bump) = Pubkey::find_program_address(
        &[HONORARY_AUTHORITY_SEED, pool_key.as_ref()],
        ctx.program_id,
    );

    let seeds = &[
        HONORARY_AUTHORITY_SEED,
        pool_key.as_ref(),
        &[authority_bump],
    ];
    let signer = &[&seeds[..]];

    // Extract all account infos before the loop to avoid lifetime issues
    let quote_treasury_info = ctx.accounts.quote_treasury.to_account_info();
    let quote_mint_info = ctx.accounts.quote_mint.to_account_info();
    let authority_pda_info = ctx.accounts.authority_pda.to_account_info();
    let token_program_info = ctx.accounts.token_program.to_account_info();
    let quote_mint_decimals = ctx.accounts.quote_mint.decimals;
    let quote_mint_key = ctx.accounts.quote_mint.key();

    let mut total_distributed_to_investors: u64 = 0;
    let mut total_locked_processed: u64 = 0;
    let mut remaining_iter = ctx.remaining_accounts.iter();

    // Distribute to each investor pro-rata using Streamflow state
    for investor in investor_accounts.iter() {
        let stream_account_info = remaining_iter
            .next()
            .ok_or(HonoraryError::InvalidStreamAccount)?;
        require_keys_eq!(
            stream_account_info.key(),
            investor.stream,
            HonoraryError::InvalidStreamAccount
        );
        require_keys_eq!(
            *stream_account_info.owner,
            ctx.accounts.streamflow_program.key(),
            HonoraryError::InvalidStreamAccount
        );

        let stream = parse_streamflow_account(stream_account_info)?;
        validate_stream_for_investor(&stream, &investor.investor)?;
        let locked_amount = calculate_locked_amount(&stream)?;

        // Validate locked amount is positive unless total locked is zero (creator-only day)
        require!(
            locked_amount > 0 || progress.day_total_locked == 0,
            HonoraryError::NoLockedTokens
        );

        total_locked_processed = safe_add(total_locked_processed, locked_amount)?;

        if progress.day_total_locked == 0 || locked_amount == 0 {
            msg!(
                "Investor {} has zero locked amount; skipping payout",
                investor.investor
            );
            continue;
        }

        // Calculate pro-rata payout using daily totals
        let payout = calculate_pro_rata_payout(
            progress.day_investor_pool_target,
            locked_amount,
            progress.day_total_locked,
        )?;

        // Minimum payout threshold (avoid dust attacks)
        if payout < policy.min_payout {
            msg!(
                "Investor {} payout {} below minimum {}, skipping",
                investor.investor.key(),
                payout,
                policy.min_payout
            );
            continue;
        }

        // Ensure we never exceed the remaining investor pool budget
        let investor_remaining = progress
            .day_investor_pool_target
            .checked_sub(progress.day_investor_distributed)
            .ok_or(HonoraryError::ArithmeticOverflow)?;
        require!(
            payout <= investor_remaining,
            HonoraryError::InvalidPaginationState
        );

        // Get investor's quote token account from remaining_accounts iterator
        let investor_quote_account_info = remaining_iter
            .next()
            .ok_or(HonoraryError::InvalidStreamAccount)?;

        // Validate account is a token account with correct mint and owner
        let account_data = investor_quote_account_info.try_borrow_data()?;
        require!(
            account_data.len() >= 165,
            HonoraryError::InvalidStreamAccount
        );

        let mint_bytes: [u8; 32] = account_data[0..32].try_into().unwrap();
        let owner_bytes: [u8; 32] = account_data[32..64].try_into().unwrap();
        let _account_amount = u64::from_le_bytes(account_data[64..72].try_into().unwrap());

        let account_mint = Pubkey::new_from_array(mint_bytes);
        let account_owner = Pubkey::new_from_array(owner_bytes);

        require_keys_eq!(account_mint, quote_mint_key, HonoraryError::InvalidStreamAccount);
        require_keys_eq!(account_owner, investor.investor, HonoraryError::InvalidStreamAccount);

        drop(account_data); // Release borrow before CPI

        anchor_spl::token_interface::transfer_checked(
            CpiContext::new_with_signer(
                token_program_info.clone(),
                anchor_spl::token_interface::TransferChecked {
                    from: quote_treasury_info.clone(),
                    mint: quote_mint_info.clone(),
                    to: investor_quote_account_info.clone(),
                    authority: authority_pda_info.clone(),
                },
                signer,
            ),
            payout,
            quote_mint_decimals,
        )?;

        progress.day_investor_distributed = safe_add(progress.day_investor_distributed, payout)?;
        total_distributed_to_investors = safe_add(total_distributed_to_investors, payout)?;

        msg!(
            "Distributed {} to investor {} (locked: {}, weight: {}/{})",
            payout,
            investor.investor,
            locked_amount,
            locked_amount,
            progress.day_total_locked
        );
    }

    require!(
        remaining_iter.next().is_none(),
        HonoraryError::InvalidStreamAccount
    );

    progress.day_distributed = safe_add(progress.day_distributed, total_distributed_to_investors)?;
    progress.day_locked_processed = safe_add(progress.day_locked_processed, total_locked_processed)?;
    progress.cursor = page_end;

    emit!(InvestorPayoutPage {
        pool: ctx.accounts.policy.pool,
        page_start: params.page_start,
        page_end,
        investors_processed: investor_accounts.len() as u32,
        investor_amount: total_distributed_to_investors,
    });

    let is_final_batch = progress.day_total_investors == 0
        || progress.cursor >= progress.day_total_investors;

    if is_final_batch {
        if progress.day_total_investors > 0 {
            require!(
                progress.day_locked_processed == progress.day_total_locked,
                HonoraryError::InvalidPaginationState
            );
        }

        let creator_remainder = progress
            .day_creator_remainder_target
            .checked_sub(progress.day_creator_distributed)
            .ok_or(HonoraryError::ArithmeticOverflow)?;

        if creator_remainder > 0 {
            let authority_bump = ctx.bumps.authority_pda;
            let seeds = &[
                HONORARY_AUTHORITY_SEED,
                pool_key.as_ref(),
                &[authority_bump],
            ];
            let signer = &[&seeds[..]];

            transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.quote_treasury.to_account_info(),
                        mint: ctx.accounts.quote_mint.to_account_info(),
                        to: ctx.accounts.creator_quote_account.to_account_info(),
                        authority: ctx.accounts.authority_pda.to_account_info(),
                    },
                    signer,
                ),
                creator_remainder,
                ctx.accounts.quote_mint.decimals,
            )?;

            progress.day_creator_distributed = safe_add(
                progress.day_creator_distributed,
                creator_remainder,
            )?;
            progress.day_distributed =
                safe_add(progress.day_distributed, creator_remainder)?;

            msg!("Creator remainder distributed: {}", creator_remainder);
        }

        let investor_dust = progress
            .day_investor_pool_target
            .checked_sub(progress.day_investor_distributed)
            .ok_or(HonoraryError::ArithmeticOverflow)?;

        progress.dust_carry = safe_add(progress.dust_carry, investor_dust)?;

        emit!(CreatorPayoutDayClosed {
            pool: ctx.accounts.policy.pool,
            creator_amount: progress.day_creator_distributed,
            investor_amount: progress.day_investor_distributed,
            carry_forward: progress.dust_carry,
        });

        progress.cursor = 0;
        progress.day_total_investors = 0;
        progress.day_total_locked = 0;
        progress.day_locked_processed = 0;
        progress.day_claimed = 0;

        msg!(
            "Distribution complete. Investor dust carried forward: {}, Total distributed today: {}",
            investor_dust,
            progress.day_distributed
        );
    } else {
        msg!(
            "Batch processed. Investors paid: {}, Cursor advanced to {} (of {})",
            investor_accounts.len(),
            progress.cursor,
            progress.day_total_investors
        );
    }

    Ok(())
}

fn claim_quote_fees_internal<'info>(
    ctx: &mut Context<'_, '_, '_, 'info, DistributeFees<'info>>,
) -> Result<u64> {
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

    ctx.accounts.temp_a_account.reload()?;
    ctx.accounts.temp_b_account.reload()?;

    let fee_a_amount = ctx.accounts.temp_a_account.amount;
    let fee_b_amount = ctx.accounts.temp_b_account.amount;

    let (quote_amount, base_amount) = if ctx.accounts.quote_mint.key() == ctx.accounts.token_b_mint.key()
    {
        (fee_b_amount, fee_a_amount)
    } else {
        (fee_a_amount, fee_b_amount)
    };

    require!(base_amount == 0, HonoraryError::BaseFeesNotAllowed);

    if quote_amount == 0 {
        return Ok(0);
    }

    let (quote_source_info, quote_program_info) = if ctx.accounts.quote_mint.key()
        == ctx.accounts.token_b_mint.key()
    {
        (
            ctx.accounts.temp_b_account.to_account_info(),
            ctx.accounts.token_b_program.to_account_info(),
        )
    } else {
        (
            ctx.accounts.temp_a_account.to_account_info(),
            ctx.accounts.token_a_program.to_account_info(),
        )
    };

    transfer_checked(
        CpiContext::new_with_signer(
            quote_program_info,
            TransferChecked {
                from: quote_source_info,
                mint: ctx.accounts.quote_mint.to_account_info(),
                to: ctx.accounts.quote_treasury.to_account_info(),
                authority: ctx.accounts.authority_pda.to_account_info(),
            },
            signer,
        ),
        quote_amount,
        ctx.accounts.quote_mint.decimals,
    )?;

    Ok(quote_amount)
}

/// Investor distribution data passed from client
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct InvestorDistribution {
    /// Investor's wallet address
    pub investor: Pubkey,

    /// Streamflow stream PDA for this investor
    pub stream: Pubkey,
}

/// Pagination parameters supplied by the crank caller
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct DistributeFeesParams {
    /// Starting index (0-based) for the current batch
    pub page_start: u32,

    /// Total number of investors expected for the day
    pub total_investors: u32,

    /// Aggregate locked amount across all investors for the day
    pub total_locked: u64,
}
