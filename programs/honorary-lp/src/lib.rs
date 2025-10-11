use anchor_lang::prelude::*;

declare_id!("9z9a3gkZZk4qZyfLEiN9D9w5m7bSsV6Qdduauj9Ntyt7");

pub mod constants;
pub mod error;
pub mod instructions;
pub mod events;
pub mod state;
pub mod utils;

use instructions::*;

/// Honorary LP Position Program - Quote-Only Fee Distribution System
///
/// Features:
/// 1. Quote-only fee collection (base fees rejected)
/// 2. 24h distribution crank with pagination
/// 3. Pro-rata payouts based on Streamflow vesting locks
/// 4. Creator remainder distribution
/// 5. Daily caps and minimum payout thresholds
///
/// Security:
/// - PDA-controlled position ownership
/// - Time-gated distributions (24h minimum)
/// - Quote-only validation at position creation
/// - Safe arithmetic with overflow protection
/// - Idempotent pagination (cursor-based)
#[program]
pub mod honorary_lp {
    use super::*;

    /// Initialize policy and create quote-only honorary position
    ///
    /// Args:
    /// - investor_fee_share_bps: Investor share in basis points (e.g., 9000 = 90%)
    /// - daily_cap: Maximum distribution amount per day (in quote token lamports)
    /// - min_payout: Minimum payout per investor (avoid dust)
    /// - y0_launch_timestamp: Launch timestamp for vesting schedule
    /// - tick_lower_index: Lower tick boundary (must ensure quote-only)
    /// - tick_upper_index: Upper tick boundary (must ensure quote-only)
    pub fn initialize_policy(
        ctx: Context<InitializePolicy>,
        investor_fee_share_bps: u16,
        daily_cap: u64,
        min_payout: u64,
        y0_launch_timestamp: i64,
        y0_total_allocation: u64,
        tick_lower_index: i32,
        tick_upper_index: i32,
    ) -> Result<()> {
        instructions::handle_initialize_policy(
            ctx,
            investor_fee_share_bps,
            daily_cap,
            min_payout,
            y0_launch_timestamp,
            y0_total_allocation,
            tick_lower_index,
            tick_upper_index,
        )
    }

    /// Claim accumulated fees from position to treasury
    ///
    /// Permissionless: Anyone can call to claim fees
    /// Security: Fails if any base token fees detected
    pub fn claim_fees(ctx: Context<ClaimFees>) -> Result<()> {
        instructions::handle_claim_fees(ctx)
    }

    /// Distribute fees to investors (with pagination support)
    ///
    /// Cranking mechanism:
    /// 1. First call: validates 24h gate, starts new distribution cycle
    /// 2. Subsequent calls: process batches of investors (up to MAX_INVESTORS_PER_CALL)
    /// 3. Final call: distributes remainder to creator
    ///
    /// Args:
    /// - investor_accounts: Batch of investors with locked amounts from Streamflow
    pub fn distribute_fees<'info>(
        ctx: Context<'_, '_, '_, 'info, DistributeFees<'info>>,
        params: DistributeFeesParams,
        investor_accounts: Vec<InvestorDistribution>,
    ) -> Result<()> {
        instructions::handle_distribute_fees(ctx, params, investor_accounts)
    }
}
