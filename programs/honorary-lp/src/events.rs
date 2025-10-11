use anchor_lang::prelude::*;

/// Emitted when the honorary policy and position are initialized
#[event]
pub struct HonoraryPositionInitialized {
    pub pool: Pubkey,
    pub policy: Pubkey,
    pub quote_mint: Pubkey,
    pub investor_fee_share_bps: u16,
    pub daily_cap: u64,
    pub min_payout: u64,
}

/// Emitted whenever quote fees are claimed from the honorary position
#[event]
pub struct QuoteFeesClaimed {
    pub pool: Pubkey,
    pub amount: u64,
}

/// Emitted after each investor payout page is processed
#[event]
pub struct InvestorPayoutPage {
    pub pool: Pubkey,
    pub page_start: u32,
    pub page_end: u32,
    pub investors_processed: u32,
    pub investor_amount: u64,
}

/// Emitted when the creator remainder is settled and the day closes
#[event]
pub struct CreatorPayoutDayClosed {
    pub pool: Pubkey,
    pub creator_amount: u64,
    pub investor_amount: u64,
    pub carry_forward: u64,
}
