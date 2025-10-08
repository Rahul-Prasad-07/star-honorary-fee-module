# 🚀 Devnet Testing Guide - Honorary LP Program

This guide walks you through testing the Honorary LP program on Solana Devnet, including pool creation and policy initialization.

---

## 📋 Prerequisites

### 1. **Solana CLI Installed**
```bash
solana --version
# Should show v1.17+ or later
```

### 2. **Anchor CLI Installed**
```bash
anchor --version
# Should show 0.31.0
```

### 3. **Node.js & Yarn**
```bash
node --version  # v18+ recommended
yarn --version
```

### 4. **Devnet Wallet with SOL**
You need a keypair file with devnet SOL at:
```
keys/devnet/deployer-keypair.json
```

**Create wallet if needed:**
```bash
# Create directory
mkdir -p keys/devnet

# Generate new keypair
solana-keygen new --outfile keys/devnet/deployer-keypair.json

# Switch to devnet
solana config set --url devnet

# Set wallet
solana config set --keypair keys/devnet/deployer-keypair.json

# Airdrop SOL (repeat if needed)
solana airdrop 2
solana balance
```

---

## 🏗️ Phase 1: Build & Deploy

### Step 1: Build Programs
```bash
# Clean previous builds
anchor clean

# Build all programs
anchor build

# Verify IDL generation
ls target/idl/
# Should show: cp_amm.json, honorary_lp.json
```

### Step 2: Deploy Honorary LP Program
```bash
# Deploy to devnet
anchor deploy --provider.cluster devnet

# Verify deployment
solana program show FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz
```

**Expected Output:**
```
Program Id: FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz
Owner: BPFLoaderUpgradeab1e11111111111111111111111
ProgramData Address: ...
Authority: <your-wallet>
Last Deployed In Slot: ...
Data Length: ... bytes
Balance: ... SOL
```

---

## 🧪 Phase 2: Run Tests

### Step 1: Install Dependencies
```bash
yarn install
```

### Step 2: Run Initialize Policy Test
```bash
# Run the complete test suite
anchor test --skip-build --skip-deploy tests/initializePolicy.test.ts

# Or use yarn
yarn test tests/initializePolicy.test.ts
```

### What the Test Does:
1. ✅ **Creates test tokens** (base and quote mints)
2. ✅ **Creates CP-AMM config** with fee parameters
3. ✅ **Initializes CP-AMM pool** with liquidity
4. ✅ **Initializes honorary policy** with quote-only position
5. ✅ **Validates tick configuration** (rejects base fee positions)

---

## 📊 Understanding Test Output

### **Successful Run:**
```
Honorary LP - Initialize Policy (Devnet)
  ✓ Step 1: Create test tokens (base and quote) (5s)
    ✅ Base token created: 8xZq...
    ✅ Quote token created: 9yKw...
    
  ✓ Step 2: Create CP-AMM config (3s)
    ✅ Config created: 7nPx...
    
  ✓ Step 3: Initialize CP-AMM pool (8s)
    ✅ Pool initialized: 6mQz...
    
  ✓ Step 4: Initialize honorary policy (10s)
    ✅ Policy initialized: 5vRw...
    ✅ Policy validation passed
      Pool: 6mQz...
      Creator: 4uTy...
      Quote mint: 9yKw...
      Investor share: 9000 bps
    ✅ Progress validation passed
      Cursor: 0
      Day claimed: 0
      Day distributed: 0
      
  ✓ Step 5: Verify policy rejects invalid tick config (3s)
    ✅ Invalid tick configuration correctly rejected
    ✅ Correct error: MustBeQuoteSideOnly

============================================================
🎉 PHASE 1 COMPLETE: Policy Initialization
============================================================
Created:
  ✅ Base token: 8xZq...
  ✅ Quote token: 9yKw...
  ✅ CP-AMM config: 7nPx...
  ✅ CP-AMM pool: 6mQz...
  ✅ Honorary policy + position

Next Steps:
  📋 Phase 2: Implement claim_fees test
  📋 Phase 3: Implement distribute_fees test
============================================================
```

---

## 🔍 Verifying On-Chain Accounts

### **Check Policy Account:**
```bash
# Get policy PDA for your pool
# PDA seeds: ["policy", pool_pubkey]

# Fetch account data
solana account <POLICY_PDA> --output json
```

### **Check Progress Account:**
```bash
# PDA seeds: ["progress", pool_pubkey]
solana account <PROGRESS_PDA> --output json
```

### **Check Treasury:**
```bash
# PDA seeds: ["treasury", pool_pubkey, quote_mint]
solana account <TREASURY_PDA> --output json

# Check token balance
spl-token account-info <TREASURY_PDA>
```

### **Check Pool State:**
```bash
# View pool details
solana account <POOL_ADDRESS> --output json

# Or use Meteora's tools if available
```

---

## 🐛 Troubleshooting

### **Issue 1: "Account does not exist"**
**Cause:** Program not deployed or wrong cluster

**Fix:**
```bash
# Verify cluster
solana config get
# Should show: RPC URL: https://api.devnet.solana.com

# Verify program exists
solana program show FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz

# Redeploy if needed
anchor deploy --provider.cluster devnet
```

---

### **Issue 2: "Insufficient funds"**
**Cause:** Wallet has insufficient SOL

**Fix:**
```bash
# Check balance
solana balance

# Airdrop more (max 2 SOL per request)
solana airdrop 2
solana airdrop 2  # Repeat if needed

# Or use faucet: https://faucet.solana.com
```

---

### **Issue 3: "Transaction simulation failed"**
**Cause:** Invalid accounts or parameters

**Fix:**
1. Check Anchor.toml has correct program IDs
2. Verify wallet has sufficient SOL
3. Check program logs:
```bash
solana logs | grep "honorary"
```

---

### **Issue 4: "MustBeQuoteSideOnly" error**
**Cause:** Tick configuration allows base token fees

**This is expected!** The program correctly rejects positions that could collect base fees.

**Understanding Tick Configuration:**
```typescript
// If quote is token B (typical case):
tickLower: 100,  // Position ABOVE current price ✅
tickUpper: 200,  // Only collects quote (B) fees

// If quote is token A (reverse case):
tickLower: -200, // Position BELOW current price ✅
tickUpper: -100, // Only collects quote (A) fees

// WRONG - would collect base fees:
tickLower: -100, // Crosses current price ❌
tickUpper: 100,  // Would collect both tokens
```

---

### **Issue 5: "Program logs show panic"**
**Cause:** Logic error in program

**Debug:**
```bash
# Run with full logs
RUST_LOG=debug anchor test tests/initializePolicy.test.ts

# Check program logs in real-time
solana logs --url devnet | grep FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz
```

---

## 🎯 What Gets Created

### **On-Chain Accounts:**
1. **Policy PDA** - Immutable configuration
   - Pool reference
   - Creator address
   - Quote mint
   - Investor share (9000 bps = 90%)
   - Daily cap
   - Min payout threshold

2. **Progress PDA** - Mutable distribution state
   - Last distribution timestamp (0 initially)
   - Pagination cursor (0 initially)
   - Day claimed amount (0 initially)
   - Day distributed amount (0 initially)
   - Dust carry (0 initially)

3. **Treasury Token Account** - Holds collected fees
   - Owned by honorary authority PDA
   - Quote token mint only
   - Balance: 0 (until fees claimed)

4. **CP-AMM Position** - The honorary position
   - Owned by honorary authority PDA
   - Quote-only tick range
   - Will accrue fees from swaps

---

## 📈 Next Steps

### **Phase 2: Test Fee Claiming**
Create `claimFees.test.ts`:
1. Perform swaps on the pool to generate fees
2. Call `claim_fees` instruction
3. Verify fees transferred to treasury
4. Validate base fee check works

### **Phase 3: Test Distribution**
Create `distributeFees.test.ts`:
1. Create mock Streamflow vesting accounts
2. Call `distribute_fees` with investor data
3. Verify pro-rata calculations
4. Test pagination with 11+ investors
5. Test 24h time gating

---

## 🔗 Useful Links

- **Solana Devnet Explorer:** https://explorer.solana.com/?cluster=devnet
- **Solana Faucet:** https://faucet.solana.com
- **Anchor Docs:** https://www.anchor-lang.com
- **Meteora DAMM Docs:** https://docs.meteora.ag/

---

## 📝 Program IDs

```
CP-AMM Program (Meteora):
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG

Honorary LP Program (Ours):
  FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz
```

---

## ✅ Checklist

Before running tests:
- [ ] Solana CLI installed
- [ ] Anchor 0.31.0 installed
- [ ] Wallet with devnet SOL (5+ SOL recommended)
- [ ] `keys/devnet/deployer-keypair.json` exists
- [ ] Programs built (`anchor build`)
- [ ] Honorary LP deployed (`anchor deploy`)
- [ ] Dependencies installed (`yarn install`)

Ready to test:
- [ ] Run `anchor test tests/initializePolicy.test.ts`
- [ ] All 5 steps pass
- [ ] Accounts verified on explorer

---

## 🎉 Success Criteria

You've successfully completed Phase 1 if:
1. ✅ Test creates tokens, config, and pool
2. ✅ Policy initialization succeeds
3. ✅ Policy account has correct parameters
4. ✅ Progress account initialized with cursor=0
5. ✅ Invalid tick configs are rejected
6. ✅ All accounts visible on Solana Explorer

**Congratulations! You're ready for Phase 2: Fee Claiming** 🚀
