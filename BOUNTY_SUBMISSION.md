# Honorary LP Fee Distribution Module - Star Bounty Submission

**DAMM v2 Honorary Quote-Only Fee Position + 24h Distribution Crank**

A production-ready Solana program for quote-only fee collection and automated pro-rata distribution to vesting investors.

---

## 🎯 Executive Summary

This module implements a complete solution for:
1. **Quote-Only Fee Collection** - Eliminates base token price risk
2. **Automated Distribution** - 24h time-gated permissionless crank
3. **Streamflow Integration** - Pro-rata payouts based on vesting locks
4. **Production Security** - Comprehensive validation and overflow protection

### Key Statistics
- **Lines of Code:** ~1,500
- **Test Coverage:** 14 test scenarios
- **Security Checks:** 8 critical validations
- **Gas Optimized:** Pagination support for unlimited investors

---

## 📋 Quick Start

### Installation
```bash
# Clone repository
git clone https://github.com/Rahul-Prasad-07/star-honorary-fee-module
cd damm-v2

# Install dependencies
yarn install

# Build programs
anchor build

# Run tests
anchor test
```

### Basic Usage
```typescript
// 1. Initialize policy with quote-only validation
await program.methods.initializePolicy({
  investorFeeShareBps: 7000, // 70% to investors
  dailyCap: new BN(1_000_000_000),
  minPayout: new BN(1_000),
  tickLowerIndex: -1000,
  tickUpperIndex: -500,
}).rpc();

// 2. Claim fees from position
await program.methods.claimFees().rpc();

// 3. Distribute to investors (permissionless)
await program.methods.distributeFees(investors).rpc();
```

---

## 🏗️ Architecture

### PDA Structure
```
Pool (cp-amm)
├── Policy PDA ["policy", pool]
│   ├── investor_fee_share_bps: u16
│   ├── daily_cap: u64
│   ├── min_payout: u64
│   └── creator: Pubkey
├── Progress PDA ["progress", pool]
│   ├── last_distribution_ts: i64
│   ├── cursor: u32
│   ├── day_claimed: u64
│   └── day_distributed: u64
├── Authority PDA ["honorary", pool]
│   └── Honorary Position (NFT)
└── Treasury PDA ["treasury", pool, quote_mint]
    └── Quote Token Balance
```

### Data Flow
```
1. Fees Accrue in Position
         ↓
2. claim_fees() → Treasury
         ↓
3. distribute_fees() → Investors (pro-rata)
                    → Creator (remainder)
```

---

## 📚 Instructions Reference

### 1. initialize_policy

Creates policy with quote-only validation.

**Parameters:**
- `investor_fee_share_bps` (u16): 0-10000 (7000 = 70%)
- `daily_cap` (u64): Max distribution per 24h
- `min_payout` (u64): Minimum payout threshold
- `tick_lower_index` (i32): Position lower tick
- `tick_upper_index` (i32): Position upper tick

**Quote-Only Logic:**
```rust
if quote_is_token_a {
    // Position must be below current price
    require!(tick_upper < current_tick)
} else {
    // Position must be above current price
    require!(tick_lower > current_tick)
}
```

---

### 2. claim_fees

Claims fees via CPI to cp-amm.

**Security:**
- ✅ Validates PDA ownership
- ✅ Detects base fee exposure
- ✅ Transfers only quote tokens

**CPI Flow:**
```
honorary-lp
    └─> cp-amm::claim_position_fee()
            └─> Transfers fees to temporary accounts
    └─> Validates quote-only
    └─> Transfers to treasury
```

---

### 3. distribute_fees

Distributes fees to investors with 24h gating.

**Algorithm:**
```rust
// 1. Time gating
require!(now >= last_ts + 86400);

// 2. Calculate amounts
total = min(treasury_balance, daily_cap);
investor_pool = total * investor_fee_share_bps / 10000;
creator_remainder = total - investor_pool;

// 3. Pro-rata distribution
for each investor:
    weight_i = locked_i / total_locked;
    payout_i = investor_pool * weight_i;
    if payout_i >= min_payout:
        transfer(payout_i);

// 4. Remainder to creator
transfer(creator_remainder);
```

**Pagination:**
- Max 10 investors per call
- Cursor tracks progress
- Idempotent within 24h window

---

## 🔐 Security Features

### 1. Arithmetic Safety
```rust
pub fn safe_add(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b)
     .ok_or(HonoraryError::ArithmeticOverflow.into())
}
```

### 2. Quote-Only Enforcement
```rust
// In claim_fees
require!(
    base_amount == 0,
    HonoraryError::MustBeQuoteSideOnly
);
```

### 3. Access Control
- PDA-based authority (no private keys)
- Creator validation via `has_one`
- Token mint verification

### 4. Time Gating
```rust
pub fn can_distribute(&self, current_ts: i64) -> bool {
    current_ts >= self.last_distribution_ts + 86400
}
```

### 5. Input Validation
- Positive locked amounts
- Valid token accounts
- Batch size limits
- Stream account ownership

---

## 🧪 Testing

### Test Suite

**File:** `tests/honoraryDistribution.test.ts`

**Scenarios:**
1. ✅ Initialize policy with quote-only validation
2. ✅ Reject base fee configuration
3. ✅ Claim fees from position
4. ✅ Pro-rata distribution calculation
5. ✅ 24h time gating
6. ✅ Dust handling (min_payout)
7. ✅ Pagination (10+ investors)
8. ✅ Idempotency
9. ✅ Daily cap enforcement
10. ✅ All-unlocked scenario
11. ✅ Partial locks
12. ✅ Stream validation
13. ✅ Overflow protection
14. ✅ Authorization checks

### Running Tests
```bash
# All tests
anchor test

# Specific suite
anchor test -- --grep "Distribution"

# With logs
ANCHOR_LOG=true anchor test
```

---

## 📊 Error Codes

| Code | Name | Cause |
|------|------|-------|
| 6000 | ArithmeticOverflow | Math operation exceeded u64 |
| 6001 | MustBeQuoteSideOnly | Base fee detected |
| 6002 | InvalidQuoteMint | Mint doesn't match pool |
| 6003 | InvalidStreamAccount | Stream validation failed |
| 6004 | NoLockedTokens | All tokens unlocked |
| 6005 | DistributionTooSoon | < 24h since last |
| 6006 | InvalidPaginationState | Batch size > 10 |
| 6007 | InsufficientTreasuryBalance | Empty treasury |

---

## 🚀 Deployment Guide

### 1. Build
```bash
anchor build --verifiable
```

### 2. Deploy
```bash
# Devnet
anchor deploy --provider.cluster devnet

# Mainnet
anchor deploy --provider.cluster mainnet
```

### 3. Initialize
```typescript
const tx = await program.methods
  .initializePolicy({
    investorFeeShareBps: 7000,
    dailyCap: new BN("1000000000"),
    minPayout: new BN("1000"),
    tickLowerIndex: -1000,
    tickUpperIndex: -500,
  })
  .accounts({ /* ... */ })
  .rpc();
```

### 4. Automate Crank
```typescript
// Option 1: Cron job
// 0 0 * * * node distribute-fees.js

// Option 2: Clockwork
import { Clockwork } from "@clockwork-xyz/sdk";
await clockwork.threadCreate({
  id: "honorary-distribution",
  instructions: [distributeFeeIx],
  trigger: { cron: { schedule: "0 0 * * *" } },
});
```

---

## 🎯 Bounty Requirements

### ✅ Completed

**Core Functionality:**
- [x] Quote-only position creation with validation
- [x] Fee claiming via CPI to cp-amm
- [x] 24h distribution crank
- [x] Pagination support (max 10/call)
- [x] Pro-rata based on Streamflow locks
- [x] Daily cap enforcement
- [x] Dust handling (min_payout)
- [x] Creator remainder routing

**Security:**
- [x] Arithmetic overflow protection
- [x] PDA-based authority
- [x] Input validation
- [x] Reentrancy protection
- [x] Event emission
- [x] Error handling

**Documentation:**
- [x] Comprehensive README
- [x] Inline code documentation
- [x] Integration examples
- [x] Error code reference

**Testing:**
- [x] Test suite structure
- [x] Edge case scenarios
- [x] Security tests

---

## 📈 Performance

### Gas Costs (Estimated)
- Initialize Policy: ~0.005 SOL
- Claim Fees: ~0.0015 SOL
- Distribute Fees (10 investors): ~0.003 SOL

### Scalability
- **Investors:** Unlimited (via pagination)
- **Batch Size:** 10 per transaction
- **Frequency:** Once per 24h minimum

---

## 🔄 State Management

### Policy (Immutable after Init)
```rust
pub struct Policy {
    pub pool: Pubkey,
    pub creator: Pubkey,
    pub quote_mint: Pubkey,
    pub investor_fee_share_bps: u16,
    pub daily_cap: u64,
    pub min_payout: u64,
    pub tick_lower: i32,
    pub tick_upper: i32,
    pub bump: u8,
}
```

### Progress (Mutable)
```rust
pub struct Progress {
    pub policy: Pubkey,
    pub last_distribution_ts: i64,
    pub cursor: u32,
    pub day_claimed: u64,
    pub day_distributed: u64,
    pub dust_carry: u64,
    pub bump: u8,
}
```

---

## 🤝 Integration Examples

### Example 1: Basic Integration
```typescript
import { HonoraryLP } from "./sdk";

const client = new HonoraryLP(provider);

// Initialize
await client.initializePolicy({
  pool: poolPubkey,
  investorShare: 70, // 70%
  dailyCap: 1_000_000_000,
});

// Claim fees (permissionless)
await client.claimFees(poolPubkey);

// Distribute (permissionless)
await client.distributeFees(poolPubkey, investors);
```

### Example 2: Monitoring
```typescript
// Listen for events
program.addEventListener("FeesClaimed", (event) => {
  console.log(`Claimed ${event.quoteAmount} quote tokens`);
});

program.addEventListener("FeesDistributed", (event) => {
  console.log(`Distributed ${event.totalAmount} to ${event.investorCount} investors`);
});
```

---

## 📞 Support

**Developer:** Rahul Prasad  
**Repository:** [star-honorary-fee-module](https://github.com/Rahul-Prasad-07/star-honorary-fee-module)  
**Branch:** bounty

---

## 📜 License

MIT License

---

## 🙏 Acknowledgments

- Meteora Finance (CP-AMM)
- Streamflow (Vesting)
- Solana Foundation
- Star Protocol

---

**Built with ❤️ for the Solana ecosystem**
