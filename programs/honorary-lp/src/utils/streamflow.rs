use anchor_lang::prelude::*;
use crate::error::HonoraryError;

/// Streamflow stream account structure (simplified for CPI reads)
/// We only need the fields required to calculate locked amounts
#[derive(AnchorDeserialize, AnchorSerialize, Clone, Debug)]
pub struct StreamflowStream {
    /// Amount initially deposited
    pub deposited: u64,
    
    /// Amount withdrawn so far
    pub withdrawn: u64,
    
    /// Recipient/investor address
    pub recipient: Pubkey,
    
    // Other fields exist but we don't need them
}

/// Calculate currently locked amount for an investor
/// locked(t) = deposited - withdrawn
pub fn calculate_locked_amount(stream: &StreamflowStream) -> Result<u64> {
    stream.deposited
        .checked_sub(stream.withdrawn)
        .ok_or(HonoraryError::ArithmeticOverflow.into())
}

/// Validate that the stream account matches expected investor
pub fn validate_stream_for_investor(
    stream: &StreamflowStream,
    expected_investor: &Pubkey,
) -> Result<()> {
    require_keys_eq!(
        stream.recipient,
        *expected_investor,
        HonoraryError::InvalidStreamAccount
    );
    Ok(())
}

/// Parse Streamflow account data
/// NOTE: This is a simplified version. Real implementation needs to match
/// Streamflow's exact account layout. See Streamflow docs for layout details.
pub fn parse_streamflow_account(account_info: &AccountInfo) -> Result<StreamflowStream> {
    // In production, use proper Streamflow SDK deserialization
    // For now, we provide a placeholder that can be replaced with actual SDK
    
    let data = account_info.try_borrow_data()?;
    
    // Verify account is from Streamflow program
    // require_keys_eq!(account_info.owner, streamflow::ID, HonoraryError::InvalidStreamAccount);
    
    // Deserialize with proper layout
    // This is simplified - actual implementation needs Streamflow's borsh layout
    let stream = StreamflowStream::try_from_slice(&data[8..]) // Skip discriminator
        .map_err(|_| HonoraryError::InvalidStreamAccount)?;
    
    Ok(stream)
}
