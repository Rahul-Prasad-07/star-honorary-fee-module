use anchor_lang::prelude::*;

/// Progress PDA: Tracks distribution state across cranks with pagination support
#[account]
#[derive(InitSpace)]
pub struct Progress {
    /// Last distribution timestamp (used for 24h gating)
    pub last_distribution_ts: i64,

    /// Current pagination cursor (investor index)
    pub cursor: u32,

    /// Total investors expected in the current daily window
    pub day_total_investors: u32,

    /// Total locked amount across all investors for the day
    pub day_total_locked: u64,

    /// Locked amount processed so far in the current day
    pub day_locked_processed: u64,

    /// Total fees claimed from position today (resets each distribution cycle)
    pub day_claimed: u64,

    /// Total fees distributed to investors + creator today
    pub day_distributed: u64,

    /// Investor pool target for the day (total available for investors)
    pub day_investor_pool_target: u64,

    /// Sum already paid out to investors in the current day
    pub day_investor_distributed: u64,

    /// Creator remainder target for the day (paid once at end)
    pub day_creator_remainder_target: u64,

    /// Creator amount already distributed today
    pub day_creator_distributed: u64,

    /// Accumulated dust from rounding (carried forward)
    pub dust_carry: u64,

    /// PDA bump
    pub bump: u8,

    /// Reserved for future upgrades
    pub _padding: [u64; 8],
}

impl Progress {
    pub const SEED_PREFIX: &'static [u8] = b"progress";

    /// Check if 24 hours have passed since last distribution
    pub fn can_distribute(&self, current_ts: i64) -> bool {
        current_ts >= self.last_distribution_ts + crate::constants::SECONDS_PER_DAY
    }

    /// Reset for new distribution cycle
    pub fn reset_for_new_day(&mut self, current_ts: i64) {
        self.last_distribution_ts = current_ts;
        self.cursor = 0;
        self.day_total_investors = 0;
        self.day_total_locked = 0;
        self.day_locked_processed = 0;
        self.day_claimed = 0;
        self.day_distributed = 0;
        self.day_investor_pool_target = 0;
        self.day_investor_distributed = 0;
        self.day_creator_remainder_target = 0;
        self.day_creator_distributed = 0;
        // Dust carries forward
    }

    /// Check if distribution is complete (cursor reached end)
    pub fn is_complete(&self, total_investors: u32) -> bool {
        self.cursor >= total_investors
    }
}
