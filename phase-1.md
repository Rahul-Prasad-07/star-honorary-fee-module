# Phase 1 – Honorary LP Policy Initialization Report

## 🎯 Mission Recap
- **Bounty Goal:** build an honorary liquidity provider (LP) fee module that sits on top of Meteora’s CP-AMM.
- **Phase 1 Objective:** stand up the Anchor program on devnet and prove we can initialize a *quote-only* honorary policy against an existing CP-AMM pool, while rejecting unsafe configurations.

## ✅ Current Status
| Component | Status | Notes |
|-----------|--------|-------|
| `honorary-lp` Anchor program | ✅ Deployed | Program ID `9z9a3gkZZk4qZyfLEiN9D9w5m7bSsV6Qdduauj9Ntyt7`
| `cp-amm` dependency | ☑️ Rebuilt | Emits deprecated `realloc` warning (upstream issue only)
| Devnet policy init test (`tests/initializePolicy.test.ts`) | ✅ Pass (including quote-only validation) | Creates policy + position, reuses pool `9V7RGKGA3kMgN9n5p3vVA5hfrdF1BaZCzvVaw3Wu6MAu`
| Negative tick-range test | ✅ Pass | Ensures invalid ranges are rejected with `MustBeQuoteSideOnly`
| Re-run of invalid test with identical PDA seeds | ⚠️ Expected failure | Second invocation reuses PDA (`Allocate ... already in use`); needs cleanup if we want repeatable negative CPI call

## 📦 What We’ve Built So Far

### 1. Rust Program Flow (`initialize_policy.rs`)
1. **Account Validation**
   - `policy`, `progress`, `authority_pda`, `quote_treasury` PDAs are derived off the CP-AMM pool.
   - CP-AMM PDAs (`position`, `position_nft_account`, `cp_amm_event_authority`) must match Meteora’s seeds.
   - Loader borrow on `pool` is scoped tightly so CPI borrow rules are respected.
2. **Quote-Only Guardrails**
   - `validate_quote_only_position` ensures the tick range sits entirely on the quote side of price.
   - Throws `MustBeQuoteSideOnly` or `PoolConfigNotQuoteOnly` on violations.
3. **State Initialization**
   - `Policy` stores fee share, caps, and schedule parameters.
   - `Progress` tracks distribution cursors and dust carryover.
4. **CP-AMM CPI**
   - Calls `cp_amm::cpi::create_position` using the honorary authority PDA as owner.
   - Passes Meteora’s `__event_authority` PDA to satisfy the `ConstraintSeeds` check.
5. **Logging**
   - Emits success message with policy address, quote mint, investor share.

### 2. TypeScript Test Flow (`tests/initializePolicy.test.ts`)
1. **Setup**
   - Loads deployer keypair from `keys/devnet/deployer-keypair.json` and builds an Anchor provider.
   - Loads IDLs for `honorary_lp` and `cp_amm` programs.
2. **Pool Discovery**
   - Fetches all CP-AMM pools on devnet and selects the first.
   - Captures base/quote mint addresses, liquidity, and sqrt price for logging.
3. **Token Program Detection**
   - Detects whether base/quote mints live under SPL Token or Token-2022.
4. **Policy Initialization (Happy Path)**
   - Generates fresh `honoraryPositionNftMint` keypair.
   - Derives meteora PDAs (`position`, `position_nft_account`), and `cp_amm_event_authority`.
   - Calls `initializePolicy` with quote-only tick range (100-200 for SOL quote case).
   - Verifies on-chain `policy` and `progress` account data after CPI completes successfully.
5. **Negative Test**
   - Attempts to initialize with bad ticks (below current price) and expects `MustBeQuoteSideOnly` error.
   - Second attempt fails earlier because the PDA was already created—this is acceptable since we just need the rejection.

### 3. Account Graph (Devnet Session)
```
Creator (Signer)
 ├─ policy PDA (quote-only config)
 ├─ progress PDA (distribution cursors)
 ├─ honorary authority PDA (position owner)
 │   ├─ position NFT account (Token-2022)  ← created via CP-AMM CPI
 │   └─ treasury ATA (quote-mint)          ← collects claimed fees
 ├─ cp_amm pool loader (validates ticks)
 └─ cp_amm_event_authority (Meteora event PDA)
```

## 🧪 Runtime Artifacts
- **Policy address:** `88DVoXB9gxitkR9iZtfPRHhctubMxd16T8FWAjc84tLb`
- **Progress address:** `H7NvmsPiHAKseBBHyGKR8JPxaafP8T9x5yb27z5TiY5d`
- **Treasury ATA:** `GZzWufRV8j92ohDkFXssNiTvt6GvTDHtkyZUgNyypuMe`
- **Successful transaction:** [`3zLUVYv3CLF8h6ZSPZ1DF9s2UBBrLReiw3pbj5iyLH51XYd17Ddx5hncED541n7mbRJDUUSU88SkMmcoTcMoe8d4`](https://explorer.solana.com/tx/3zLUVYv3CLF8h6ZSPZ1DF9s2UBBrLReiw3pbj5iyLH51XYd17Ddx5hncED541n7mbRJDUUSU88SkMmcoTcMoe8d4?cluster=devnet)

## 🔄 Dev Workflow Snapshot
1. `anchor build`
   - Builds both CP-AMM and honorary-lp. Only warnings are upstream deprecations (safe to ignore for now).
2. `solana program deploy ...`
   - Updated devnet deployment of `honorary_lp.so` with new account constraints.
3. `yarn test:initialize`
   - Runs Phase 1 mocha suite end-to-end. Output confirms happy path success and negative path rejection.

## 🚧 Remaining Work for the Bounty
| Phase | Target | Status | Next Actions |
|-------|--------|--------|--------------|
| 1 | Initialize policy | ✅ | ✅ Complete (this report) |
| 2 | Claim fees | 🚧 | Write tests to CPI into `cp_amm::claim_position_fee`, enforce quote-only fee collection |
| 3 | Distribute fees | 🚧 | Stream treasury funds per schedule; add integration tests |
| N/A | Localnet/bankrun support | 🚧 | Mirror devnet flow under bankrun for fully offline testing |
| N/A | Documentation | 🚧 | Extend README with Phase 2/3 usage once implemented |

## 📌 Key Learnings & Decisions
- Meteora CP-AMM expects the `__event_authority` PDA; omitting it triggers `ConstraintSeeds` during CPI. We now derive and pass it explicitly.
- Allowing CP-AMM to initialize the position mint eliminates `Allocate ... already in use` conflicts.
- Quote-only validation and CPI borrow management are crucial to avoid runtime panics (`AccountBorrowFailed`).

## 🔜 What’s Next
1. **Phase 2 (Claim Fees)** — Implement TS tests that:
   - Seed a position with liquidity using Meteora helpers.
   - Trigger `initializePolicy`, accrue fees via swaps, and run `claim_fees`.
   - Assert no base token fees slip through.
2. **Phase 3 (Distribute Fees)** — Model daily caps, min payouts, and investor share distribution.
3. **Automation** — Add scripts to close/reset PDAs so tests can run idempotently or use unique seeds per run.

Once Phases 2 and 3 are green on devnet **and** localnet/bankrun, we’ll have a complete submission ready for bounty review.
