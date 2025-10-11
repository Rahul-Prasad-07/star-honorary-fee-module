// PDA Seeds
pub const HONORARY_AUTHORITY_SEED: &[u8] = b"honorary";
pub const POLICY_SEED: &[u8] = b"policy";
pub const PROGRESS_SEED: &[u8] = b"progress";
pub const TREASURY_SEED: &[u8] = b"treasury";

// Time constants
pub const SECONDS_PER_DAY: i64 = 86_400;

// Distribution constants
pub const MAX_INVESTORS_PER_CALL: usize = 10; // Pagination batch size
pub const BPS_DENOMINATOR: u64 = 10_000; // Basis points (100% = 10,000 bps)
pub const MIN_PAYOUT_LAMPORTS: u64 = 1000; // Minimum payout to avoid dust

// Rounding tolerance for tests
pub const ROUNDING_TOLERANCE_LAMPORTS: u64 = 10;

// Account space sizes
pub const POLICY_SIZE: usize = 8 + // discriminator
    32 + // pool
    32 + // creator
    32 + // quote_mint
    32 + // streamflow_program
    2 +  // investor_fee_share_bps
    8 +  // daily_cap
    8 +  // min_payout
    8 +  // y0_launch_timestamp
    8 +  // y0_total_allocation
    1 +  // bump
    64; // padding

pub const PROGRESS_SIZE: usize = 8 + // discriminator
    8 +  // last_distribution_ts
    4 +  // cursor
    4 +  // day_total_investors
    8 +  // day_total_locked
    8 +  // day_locked_processed
    8 +  // day_claimed
    8 +  // day_distributed
    8 +  // day_investor_pool_target
    8 +  // day_investor_distributed
    8 +  // day_creator_remainder_target
    8 +  // day_creator_distributed
    8 +  // dust_carry
    1 +  // bump
    64; // padding
