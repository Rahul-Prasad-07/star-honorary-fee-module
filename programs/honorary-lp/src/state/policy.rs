use anchor_lang::prelude::*;

/// Policy PDA: Stores immutable configuration for the honorary position and fee distribution
#[account]
#[derive(InitSpace)]
pub struct Policy {
    /// The pool this policy governs
    pub pool: Pubkey,

    /// The creator who receives remainder fees
    pub creator: Pubkey,

    /// The quote mint (fees must be in this token only)
    pub quote_mint: Pubkey,

    /// Streamflow program used for vesting account reads
    pub streamflow_program: Pubkey,

    /// Investor share in basis points (e.g., 9000 = 90%)
    pub investor_fee_share_bps: u16,

    /// Maximum amount to distribute per day (in quote token lamports)
    pub daily_cap: u64,

    /// Minimum payout per investor to avoid dust (in quote token lamports)
    pub min_payout: u64,

    /// Launch timestamp (Y0) for the vesting schedule
    pub y0_launch_timestamp: i64,

    /// Total investor allocation minted at TGE (Y0 supply)
    pub y0_total_allocation: u64,

    /// PDA bump
    pub bump: u8,

    /// Reserved for future upgrades
    pub _padding: [u64; 8],
}

impl Policy {
    pub const SEED_PREFIX: &'static [u8] = b"policy";

    /// Validate policy parameters
    pub fn validate(&self) -> Result<()> {
        require!(
            self.investor_fee_share_bps <= 10_000,
            crate::error::HonoraryError::InvalidPolicyConfig
        );
        require!(
            self.daily_cap > 0,
            crate::error::HonoraryError::InvalidPolicyConfig
        );
        require!(
            self.min_payout > 0,
            crate::error::HonoraryError::InvalidPolicyConfig
        );
        require!(
            self.y0_total_allocation > 0,
            crate::error::HonoraryError::InvalidPolicyConfig
        );
        Ok(())
    }
}
