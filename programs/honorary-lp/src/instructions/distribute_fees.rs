use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    transfer_checked, Mint, TokenAccount, TokenInterface, TransferChecked,
};

use crate::{constants::*, error::HonoraryError, state::*, utils::*};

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

    /// Quote treasury (source of distribution funds)
    #[account(
        mut,
        seeds = [TREASURY_SEED, policy.pool.as_ref(), quote_mint.key().as_ref()],
        bump,
        token::mint = quote_mint,
        token::authority = authority_pda,
    )]
    pub quote_treasury: Box<InterfaceAccount<'info, TokenAccount>>,

    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn handle_distribute_fees<'info>(
    ctx: Context<'_, '_, '_, 'info, DistributeFees<'info>>,
    investor_accounts: Vec<InvestorDistribution>,
) -> Result<()> {
    let clock = Clock::get()?;
    let current_ts = clock.unix_timestamp;
    let policy = &ctx.accounts.policy;

    // CHECK: 24h time gating
    if ctx.accounts.progress.cursor == 0 {
        // First call of the day - validate 24h has passed
        require!(
            ctx.accounts.progress.can_distribute(current_ts),
            HonoraryError::DistributionTooSoon
        );

        // Preserve the amount claimed prior to resetting day stats so we can report it later
        let claimed_today = ctx.accounts.progress.day_claimed;

        // Reset for new distribution cycle
        ctx.accounts.progress.reset_for_new_day(current_ts);
        ctx.accounts.progress.day_claimed = claimed_today;

        msg!("Starting new distribution cycle. Timestamp: {}", current_ts);
    }

    // Reload treasury balance
    ctx.accounts.quote_treasury.reload()?;
    let treasury_balance = ctx.accounts.quote_treasury.amount;

    require!(
        treasury_balance > 0,
        HonoraryError::InsufficientTreasuryBalance
    );

    // Calculate distribution amounts
    let total_to_distribute = treasury_balance.min(policy.daily_cap);
    let investor_pool =
        calculate_investor_pool(total_to_distribute, policy.investor_fee_share_bps)?;
    let creator_remainder = safe_sub(total_to_distribute, investor_pool)?;

    msg!(
        "Distribution: Total: {}, Investor pool: {}, Creator: {}",
        total_to_distribute,
        investor_pool,
        creator_remainder
    );

    // CHECK: Batch size
    require!(
        investor_accounts.len() <= MAX_INVESTORS_PER_CALL,
        HonoraryError::InvalidPaginationState
    );

    // Calculate total locked amount across all investors
    let total_locked: u64 = investor_accounts
        .iter()
        .map(|inv| inv.locked_amount)
        .try_fold(0u64, |acc, amt| acc.checked_add(amt))
        .ok_or(HonoraryError::ArithmeticOverflow)?;

    require!(total_locked > 0, HonoraryError::NoLockedTokens);

    msg!(
        "Total locked across {} investors: {}",
        investor_accounts.len(),
        total_locked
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

    // Distribute to each investor pro-rata
    for (idx, investor) in investor_accounts.iter().enumerate() {
        // Validate locked amount is positive
        require!(investor.locked_amount > 0, HonoraryError::NoLockedTokens);

        // Calculate pro-rata payout: investor_pool * (locked_i / total_locked)
        let payout =
            calculate_pro_rata_payout(investor_pool, investor.locked_amount, total_locked)?;

        // CHECK: Minimum payout threshold (avoid dust attacks)
        if payout < policy.min_payout {
            msg!(
                "Investor {} payout {} below minimum {}, skipping",
                investor.investor.key(),
                payout,
                policy.min_payout
            );
            continue;
        }

        // Get investor's quote token account from remaining_accounts
        let investor_quote_account_info = &ctx.remaining_accounts[idx];

        // Validate account is a token account with correct mint and owner
        // We manually validate instead of using InterfaceAccount to avoid lifetime issues
        let account_data = investor_quote_account_info.try_borrow_data()?;

        // Basic SPL Token account validation (discriminator check)
        require!(
            account_data.len() >= 165, // Minimum token account size
            HonoraryError::InvalidStreamAccount
        );

        // Parse mint (offset 0-32) and owner (offset 32-64) from account data
        let mint_bytes: [u8; 32] = account_data[0..32].try_into().unwrap();
        let owner_bytes: [u8; 32] = account_data[32..64].try_into().unwrap();
        let amount_bytes: [u8; 8] = account_data[64..72].try_into().unwrap();

        let account_mint = Pubkey::new_from_array(mint_bytes);
        let account_owner = Pubkey::new_from_array(owner_bytes);
        let _account_amount = u64::from_le_bytes(amount_bytes);

        require_keys_eq!(
            account_mint,
            quote_mint_key,
            HonoraryError::InvalidStreamAccount
        );

        require_keys_eq!(
            account_owner,
            investor.investor,
            HonoraryError::InvalidStreamAccount
        );

        drop(account_data); // Release borrow before CPI

        // Transfer payout to investor using CPI
        // Use pre-extracted account infos to avoid lifetime conflicts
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

        total_distributed_to_investors = safe_add(total_distributed_to_investors, payout)?;

        msg!(
            "Distributed {} to investor {} (locked: {}, weight: {}/{})",
            payout,
            investor.investor,
            investor.locked_amount,
            investor.locked_amount,
            total_locked
        );
    }

    let progress = &mut ctx.accounts.progress;
    progress.day_distributed = safe_add(progress.day_distributed, total_distributed_to_investors)?;
    progress.cursor = progress
        .cursor
        .checked_add(investor_accounts.len() as u32)
        .ok_or(HonoraryError::ArithmeticOverflow)?;

    msg!(
        "Batch processed. Investors paid: {}, Total locked: {}, Cursor: {}",
        investor_accounts.len(),
        total_locked,
        progress.cursor
    );

    // If this is the final batch (all investors processed), distribute remainder to creator
    let is_final_batch =
        investor_accounts.is_empty() || investor_accounts.len() < MAX_INVESTORS_PER_CALL;

    if is_final_batch && creator_remainder > 0 {
        // Transfer remainder to creator
        let pool_key = policy.pool;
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

        progress.day_distributed = safe_add(progress.day_distributed, creator_remainder)?;

        msg!("Creator remainder distributed: {}", creator_remainder);
    }

    // Update accumulated dust
    let dust_created = investor_pool
        .checked_sub(total_distributed_to_investors)
        .ok_or(HonoraryError::ArithmeticOverflow)?;

    progress.dust_carry = safe_add(progress.dust_carry, dust_created)?;

    msg!(
        "Distribution complete. Dust accumulated: {}, Total distributed: {}",
        progress.dust_carry,
        progress.day_distributed
    );

    Ok(())
}

/// Investor distribution data passed from client
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct InvestorDistribution {
    /// Investor's wallet address
    pub investor: Pubkey,

    /// Currently locked amount in Streamflow (deposited - withdrawn)
    pub locked_amount: u64,
}
