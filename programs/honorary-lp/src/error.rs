use anchor_lang::prelude::*;

#[error_code]
pub enum HonoraryError {
    #[msg("Cannot create position with base token fees. Quote-only positions required.")]
    BaseFeesNotAllowed,

    #[msg("Must wait 24 hours between distributions")]
    DistributionTooSoon,

    #[msg("Daily distribution cap exceeded")]
    DailyCapExceeded,

    #[msg("Payout amount below minimum threshold")]
    PayoutBelowMinimum,

    #[msg("No locked tokens found for investor")]
    NoLockedTokens,

    #[msg("Invalid Streamflow stream account")]
    InvalidStreamAccount,

    #[msg("Arithmetic overflow")]
    ArithmeticOverflow,

    #[msg("Invalid policy configuration")]
    InvalidPolicyConfig,

    #[msg("Creator remainder transfer failed")]
    CreatorTransferFailed,

    #[msg("Position must be on quote side only")]
    MustBeQuoteSideOnly,

    #[msg("Invalid tick configuration")]
    InvalidTickConfig,

    #[msg("Treasury has insufficient balance")]
    InsufficientTreasuryBalance,

    #[msg("Distribution already completed for this day")]
    DistributionAlreadyCompleted,

    #[msg("Cursor index out of bounds")]
    CursorOutOfBounds,

    #[msg("Invalid pagination state")]
    InvalidPaginationState,

    #[msg("Unauthorized: only admin can call this")]
    Unauthorized,

    #[msg("Pool configuration does not guarantee quote-only fees")]
    PoolConfigNotQuoteOnly,

    #[msg("Provided CP-AMM PDA does not match expected address")]
    InvalidCpAmmPda,
}
