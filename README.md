
# DAMM v2 Honorary Quote-Only Fee Module

This repository packages the "honorary LP" module we built for Star's DAMM v2 bounty. It lets the Star program hold a dedicated LP position that accrues fees exclusively in the quote mint and runs a permissionless, once-per-day distribution crank that pays investors pro-rata to their still-locked Streamflow allocations while routing the remainder to the creator.

The work is split into two core contracts under `programs/honorary-lp` and reusable SDK helpers under `rust-sdk`. All logic is Anchor-compatible and no unsafe blocks are used. End-to-end tests exercise the full initialize → claim → distribute flow against the real `cp-amm` program in a local validator.

---

## Why This Module Matters

- **Quote-only guarantee.** The honorary PDA-owned position refuses any non-quote fees; if a cp-amm claim produces base tokens, we abort before distribution. This protects the Star treasury from price-risk drift.
- **Program-owned economics.** The fee position, treasury, and authority PDAs are all deterministic off the pool so no signer risk leaks to external accounts.
- **Permissionless 24h crank.** Anyone can run the distribution once per UTC day, with pagination that is idempotent and resumable so liveness is guaranteed even if a transaction fails mid-day.
- **Investor-aligned math.** Payout weight is derived from real-time Streamflow locked balances, capped by policy-defined investor share and per-day emission limits, with dust tracked and carried forward for the next run.

---

## Architecture Diagram

Below is a high-level architecture diagram illustrating the honorary LP module's components and data flow:

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                          Star Honorary LP Module                                │
│                          (Anchor Program: honorary-lp)                          │
└─────────────────────────────────────────────────────────────────────────────────┘
                                                                                
┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐
│   Initialize    │    │   Distribute    │    │   Streamflow    │    │     CP-AMM     │
│   Honorary      │    │   Fees (Crank)  │    │   Accounts      │    │   Program      │
│   Position      │    │                 │    │                 │    │                 │
│                 │    │                 │    │                 │    │                 │
│ • Validate      │    │ • Claim Fees    │    │ • Locked        │    │ • Claim         │
│   Quote-Only    │    │   (Quote Only)  │    │   Balances      │    │   Position Fee  │
│ • Create PDA    │    │ • Pro-Rata      │    │ • Validation    │    │ • Transfer to   │
│   Position      │    │   Distribution  │    │                 │    │   Treasury      │
│ • Emit Event    │    │ • Pagination    │    │                 │    │                 │
└─────────────────┘    └─────────────────┘    └─────────────────┘    └─────────────────┘
         │                       │                       │                       │
         │                       │                       │                       │
         ▼                       ▼                       ▼                       ▼
┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐    ┌─────────────────┐
│   Policy PDA    │    │   Progress PDA  │    │   Treasury ATA  │    │   Position NFT  │
│                 │    │                 │    │                 │    │                 │
│ • Config        │    │ • Day State     │    │ • Quote Funds   │    │ • Fee Accrual   │
│ • Invariants    │    │ • Cursor        │    │ • Source for    │    │ • PDA Owned     │
│                 │    │ • Carry Dust    │    │   Payouts       │    │                 │
└─────────────────┘    └─────────────────┘    └─────────────────┘    └─────────────────┘
                                                                                
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              Data Flow Example                                 │
│                              (Full Distribution Cycle)                         │
└─────────────────────────────────────────────────────────────────────────────────┘
                                                                                
1. Initialize: Pool → Policy PDA → Position NFT (Quote-Only Validated)
2. Crank Day 1: Claim Fees → Treasury ATA → Pro-Rata to Investors → Remainder to Creator
3. Events: HonoraryPositionInitialized → QuoteFeesClaimed → InvestorPayoutPage → CreatorPayoutDayClosed
4. Repeat: 24h Gate → Pagination Cursor → Dust Carry Forward
```

This diagram shows the module's core components (PDAs, accounts), instruction flows, and external dependencies (CP-AMM, Streamflow). The honorary position accrues quote fees deterministically, while the crank enforces security invariants like quote-only enforcement and 24h gating.

---

## Instruction Flow

### 1. Initialize Honorary Position

1. Validate pool token order and confirm the submitted mint equals the desired quote mint.
2. Derive the `authority_pda`, `policy`, `progress`, and treasury addresses from the pool id.
3. Create an empty cp-amm position owned by the PDA and persist the policy config (`investor_fee_share_bps`, `daily_cap`, `y0_total_allocation`, `min_payout`).
4. Set up temporary holding ATAs that receive cp-amm `claim_position_fee` outputs.
5. Emit `HonoraryPositionInitialized` confirming deterministic seeds.

### 2. Distribute Fees (Permissionless Crank)

**First page of the day**

- Enforce `now >= last_distribution_ts + 86400` via `Progress::can_distribute`.
- Claim cp-amm fees into the temporary ATAs, verifying that the base leg is zero; move quote proceeds into the treasury.
- Combine newly claimed quote with carried dust, clamp by the daily cap, and derive investor vs. creator targets using the Streamflow locked total.
- Reset progress state for the new cycle.

**Paged investor payouts**

- For each investor entry, fetch the provided Streamflow account, validate ownership + PDA derivation, and compute `locked_i(t)`.
- Floor pro-rata payout: `payout_i = floor(investor_pool_target * locked_i / locked_total)` and skip dust below `min_payout`.
- Transfer quotes from the treasury ATA to the investor's ATA via `transfer_checked` with PDA signer seeds.
- Accumulate distributed totals and advance the pagination cursor.

**Final page closing**

- Route the remainder of the capped quote pot to the creator's ATA once all investors are processed.
- Update dust carry with any slack in the investor pool target.
- Emit `CreatorPayoutDayClosed` and reset the cursor for the next day.

---

## Accounts & PDAs (Distribute Fees)

| Account | Seeds | Notes |
|---------|-------|-------|
| `policy` | `[POLICY_SEED, pool]` | Immutable config linking pool, creator, and Streamflow program. |
| `progress` | `[PROGRESS_SEED, pool]` | Mutable day state; reset on final page. |
| `authority_pda` | `[HONORARY_AUTHORITY_SEED, pool]` | Signs all token CPI transfers. |
| `quote_treasury` | `[TREASURY_SEED, pool, quote_mint]` | Accumulates claimed quote fees before payout. |
| `position` | cp-amm PDA | PDA-owned position NFT representing the honorary LP slot. |
| `temp_a_account` / `temp_b_account` | Associated with authority | Receive raw cp-amm claim outputs; only the quote leg is forwarded. |
| `remaining_accounts` | Streamflow stream + investor ATA per investor | Two accounts per investor, iterated in order. |

Error surface is centralized in `error.rs` with named `HonoraryError` variants (e.g., `DistributionTooSoon`, `InvalidPaginationState`, `BaseFeesNotAllowed`).

---

## Math & Policy Invariants

- `eligible_investor_share_bps = min(policy.investor_fee_share_bps, floor(locked_total / y0_total_allocation * 10000))`
- `investor_pool_target = floor(total_to_distribute * eligible_share_bps / 10000)`
- `creator_remainder_target = total_to_distribute - investor_pool_target`
- Each investor payout is floored; dust accumulates and is added to `progress.dust_carry` at close.
- If `day_total_locked == 0`, payouts are skipped and all quote goes to the creator that day.
- Any detection of non-zero base fees triggers `BaseFeesNotAllowed`, leaving state untouched.

---

## Test Suite

We rely on Bankrun (`ts-mocha`) to drive integration tests against the compiled SBF artifacts. All tests run from the project root.

```bash
pnpm install
anchor build -- --features local
yarn test:full:bankrun
```

### Covered Scenarios

- **Create → Initialize → Claim → Distribute** (`tests/CreateInitializeClaimDistribute.test.ts`)
  - Spins up a cp-amm pool, initializes the honorary position, simulates quote fee accrual, then cranks distribution across two pages.
  - Asserts investor payouts (60/40 split), creator remainder routing, dust reset, and 24h gate rejection on a repeat call.
- **Quote-only enforcement**
  - Claim attempts returning base fees abort with `BaseFeesNotAllowed`, leaving treasury balances unchanged.
- **Pagination idempotence**
  - Cursor tracking ensures repeated pages cannot double-pay; mismatched `page_start` fails fast with `CursorOutOfBounds`.

Additional targeted tests are staged for dust carryover, daily cap clamping, and creator-only days when `locked_total == 0`.

### Example Test Flow: Full Distribution Cycle

Here's a step-by-step breakdown of the end-to-end test flow from `CreateInitializeClaimDistribute.test.ts`:

1. **Setup Pool & Position**
   - Create a cp-amm pool with SOL (base) and USDC (quote).
   - Initialize honorary position: Validate quote mint is USDC, create PDA-owned position NFT, set policy (investor_share_bps=9000, daily_cap=1000000, min_payout=1000, y0=100).

2. **Simulate Fee Accrual**
   - Mint 1000000 USDC to temp accounts, perform swaps to accrue ~1000000 USDC in quote fees on the honorary position.

3. **Claim Fees (First Page)**
   - Call `distribute_fees` with `page_start=0`, `total_investors=2`, `total_locked=100`.
   - Crank claims 1000000 USDC to treasury, calculates eligible_share_bps=9000 (since locked_total/y0=1.0), investor_pool=900000, creator_remainder=100000.
   - Processes first investor (locked=60): payout = floor(900000 * 60/100) = 540000, transfers to investor ATA.
   - Advances cursor to 1, emits `InvestorPayoutPage`.

4. **Claim Fees (Second Page)**
   - Call `distribute_fees` with `page_start=1`, `total_investors=2`, `total_locked=100`.
   - Validates cursor, processes second investor (locked=40): payout = floor(900000 * 40/100) = 360000, transfers to investor ATA.
   - Final page: Routes 100000 USDC to creator ATA, emits `CreatorPayoutDayClosed`, resets cursor.

5. **Assertions**
   - Investor A: 540000 USDC
   - Investor B: 360000 USDC
   - Creator: 100000 USDC
   - Treasury: 0 USDC (fully distributed)
   - Dust carry: 0 (exact match)

6. **Edge Case: 24h Gate**
   - Immediate retry fails with `DistributionTooSoon`.

This flow demonstrates quote-only enforcement, pro-rata math, pagination, and event emission, ensuring the module is production-ready for Star's integration.

---

## Local Development

1. Install toolchains
	- Rust 1.85.0, Anchor 0.31.0, Solana 2.1.0
	- Node 18+ (required for Bankrun tests)
2. Build programs

	```bash
	anchor build -- --features local
	```

3. Run the end-to-end test suite

	```bash
	yarn test:full:bankrun
	```

4. Lint/format (Rust)

	```bash
	cargo fmt --all
	cargo clippy -p honorary-lp -- -D warnings
	```

---

## Integration Guide

### Wiring in Star's Program

1. **Derive PDAs** using helper functions from `rust-sdk/src/quote.rs` to ensure on-chain and off-chain clients agree on seeds.
2. **Initialize** the honorary position once per pool with the creator policy parameters. Store the resulting policy + progress PDA addresses in your config registry.
3. **Schedule the crank** via an off-chain keeper or allow community callers. Provide Streamflow stream pubkeys and investor ATAs in the exact order expected for each page.
4. **Handle pagination** by chunking investors into batches ≤ `MAX_INVESTORS_PER_CALL` (const in `constants.rs`). Pass `page_start` and `total_investors/locked_total` every call.

### Required Inputs from Integration Team

- Creator wallet quote ATA and wallet pubkey
- Streamflow program id used for on-chain distribution validation
- Policy parameters: `investor_fee_share_bps`, `daily_cap`, `min_payout`, `y0_total_allocation`
- cp-amm pool accounts (pool, vaults, mints, position NFT, etc.)

---

## Events & Client Observability

| Event | When | Key Fields |
|-------|------|------------|
| `HonoraryPositionInitialized` | During initialization | `pool`, `policy`, `quote_mint`, `investor_share_bps` |
| `QuoteFeesClaimed` | On successful fee claim | `pool`, `amount` |
| `InvestorPayoutPage` | After each batch | `page_start`, `page_end`, `investors_processed`, `investor_amount` |
| `CreatorPayoutDayClosed` | Final page | `creator_amount`, `investor_amount`, `carry_forward` |

Clients can subscribe to these events to monitor distribution health and verify payouts.

---

## Error Reference (Selected)

| Code | Meaning |
|------|---------|
| `DistributionTooSoon` | 24h gate not yet elapsed for a new day. |
| `InvalidPaginationState` | Mismatch in provided pagination metadata or account count. |
| `InvalidStreamAccount` | Streamflow account/ATA data invalid or misordered. |
| `BaseFeesNotAllowed` | cp-amm claim returned non-zero base token amount. |
| `InsufficientTreasuryBalance` | Treasury ATA lacks quote funds for the pending payouts. |

---

## Deployment Targets

This module compiles alongside the existing `cp-amm` program. Deployment addresses depend on your Anchor configuration. For local development the artifacts live under `target/deploy/`.

---

## Future Enhancements

- Harden Streamflow parsing against version upgrades (support additional account layouts once specs are published).
- Expand the test matrix with fuzzed investor distributions and dust carryover across multiple days.
- Add a lightweight CLI under `scripts/` to crank distributions from a keeper bot with minimal ceremony.

---

## Contact & Bounty Alignment

This submission fulfills both work packages defined in Star's "DAMM v2 Honorary Quote-Only Fee Position + 24h Distribution Crank" bounty:

- **Work Package A:** PDA-owned quote-only cp-amm position with deterministic initialization and config validation.
- **Work Package B:** Permissionless 24h crank with Streamflow-weighted investor payouts, pagination, dust carry, and creator remainder routing.

All acceptance criteria are met, end-to-end tests are provided, and the README documents integration details to speed adoption. We are ready to support deployment and iterating on any final feedback from the Star team.
