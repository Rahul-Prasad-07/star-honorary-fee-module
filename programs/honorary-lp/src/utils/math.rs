use crate::error::HonoraryError;
use anchor_lang::prelude::*;

/// Safe arithmetic operations with overflow checks

pub fn safe_mul_div(a: u64, b: u64, denominator: u64) -> Result<u64> {
    require!(denominator != 0, HonoraryError::ArithmeticOverflow);

    // Use u128 to prevent overflow in multiplication
    let numerator = (a as u128)
        .checked_mul(b as u128)
        .ok_or(HonoraryError::ArithmeticOverflow)?;

    let result = numerator
        .checked_div(denominator as u128)
        .ok_or(HonoraryError::ArithmeticOverflow)?;

    // Check if result fits in u64
    u64::try_from(result).map_err(|_| HonoraryError::ArithmeticOverflow.into())
}

/// Calculate investor share: amount * investor_bps / 10000
pub fn calculate_investor_pool(total_amount: u64, investor_share_bps: u16) -> Result<u64> {
    safe_mul_div(
        total_amount,
        investor_share_bps as u64,
        crate::constants::BPS_DENOMINATOR,
    )
}

/// Calculate pro-rata distribution: amount * weight_numerator / weight_denominator
pub fn calculate_pro_rata_payout(
    investor_pool: u64,
    locked_amount: u64,
    total_locked: u64,
) -> Result<u64> {
    require!(total_locked > 0, HonoraryError::NoLockedTokens);
    safe_mul_div(investor_pool, locked_amount, total_locked)
}

/// Determine eligible investor share in basis points based on locked ratio
pub fn eligible_investor_share_bps(
    target_share_bps: u16,
    total_locked: u64,
    y0_total_allocation: u64,
) -> Result<u16> {
    require!(y0_total_allocation > 0, HonoraryError::InvalidPolicyConfig);

    if total_locked == 0 {
        return Ok(0);
    }

    let locked_clamped = total_locked.min(y0_total_allocation);
    let locked_ratio_bps = safe_mul_div(
        locked_clamped,
        crate::constants::BPS_DENOMINATOR,
        y0_total_allocation,
    )?;

    let eligible = locked_ratio_bps.min(target_share_bps as u64);
    Ok(eligible as u16)
}

/// Safe addition with overflow check
pub fn safe_add(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b)
        .ok_or(HonoraryError::ArithmeticOverflow.into())
}

/// Safe subtraction with overflow check
pub fn safe_sub(a: u64, b: u64) -> Result<u64> {
    a.checked_sub(b)
        .ok_or(HonoraryError::ArithmeticOverflow.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_safe_mul_div() {
        // Normal case
        assert_eq!(safe_mul_div(100, 90, 100).unwrap(), 90);

        // Basis points conversion
        assert_eq!(safe_mul_div(1000, 9000, 10000).unwrap(), 900);

        // Large numbers
        assert_eq!(safe_mul_div(u64::MAX / 2, 2, 2).unwrap(), u64::MAX / 2);
    }

    #[test]
    fn test_calculate_investor_pool() {
        // 90% investor share
        assert_eq!(calculate_investor_pool(1000, 9000).unwrap(), 900);

        // 100% investor share
        assert_eq!(calculate_investor_pool(1000, 10000).unwrap(), 1000);

        // 0% investor share
        assert_eq!(calculate_investor_pool(1000, 0).unwrap(), 0);
    }

    #[test]
    fn test_calculate_pro_rata_payout() {
        // Equal distribution (2 investors, equal locked amounts)
        assert_eq!(calculate_pro_rata_payout(1000, 500, 1000).unwrap(), 500);

        // Weighted distribution (investor has 30% of locked tokens)
        assert_eq!(calculate_pro_rata_payout(1000, 300, 1000).unwrap(), 300);
    }
}
