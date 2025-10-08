# ⚡ Quick Start - Test Phase 1 on Devnet

## 🎯 Goal
Create a CP-AMM pool and initialize an honorary LP position that only collects quote token fees.

---

## 📋 Prerequisites (5 minutes)

### **1. Install Tools**
```bash
# Solana CLI
sh -c "$(curl -sSfL https://release.solana.com/stable/install)"

# Anchor CLI
cargo install --git https://github.com/coral-xyz/anchor avm --locked --force
avm install 0.31.0
avm use 0.31.0

# Node & Yarn
# Install from: https://nodejs.org & https://yarnpkg.com
```

### **2. Setup Wallet**
```bash
# Create wallet
mkdir -p keys/devnet
solana-keygen new --outfile keys/devnet/deployer-keypair.json

# Configure CLI
solana config set --url devnet
solana config set --keypair keys/devnet/deployer-keypair.json

# Get SOL (repeat 2-3 times)
solana airdrop 2
solana balance  # Should show 2+ SOL
```

---

## 🚀 Deploy & Test (3 commands)

### **Option A: Automated (Recommended)**
```bash
# Run deployment script
chmod +x scripts/deploy-devnet.sh
./scripts/deploy-devnet.sh

# Wait for completion, then run test
anchor test --skip-build --skip-deploy tests/initializePolicy.test.ts
```

### **Option B: Manual**
```bash
# 1. Build and deploy
anchor build
anchor deploy --provider.cluster devnet

# 2. Install dependencies and run test
yarn install
anchor test --skip-build --skip-deploy tests/initializePolicy.test.ts
```

---

## ✅ Expected Output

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
    
  ✓ Step 5: Verify policy rejects invalid tick config (3s)
    ✅ Invalid tick configuration correctly rejected

  5 passing (29s)

============================================================
🎉 PHASE 1 COMPLETE: Policy Initialization
============================================================
```

---

## 🔍 Verify On-Chain

### **Check Program Deployment:**
```bash
solana program show FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz --url devnet
```

### **View on Explorer:**
Open in browser:
```
https://explorer.solana.com/address/FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz?cluster=devnet
```

---

## 🐛 Troubleshooting

### **"Insufficient funds"**
```bash
# Get more SOL
solana airdrop 2
# Or use faucet: https://faucet.solana.com
```

### **"Program not found"**
```bash
# Verify cluster
solana config get  # Should show devnet

# Redeploy
anchor deploy --provider.cluster devnet
```

### **"Transaction failed"**
```bash
# Check program logs
solana logs --url devnet | grep honorary

# Verify wallet balance
solana balance  # Need 5+ SOL
```

---

## 📊 What Gets Created

| Account Type | Description |
|--------------|-------------|
| **Base Token** | Test token (token A) |
| **Quote Token** | Test token (token B, fee token) |
| **CP-AMM Config** | Pool configuration |
| **CP-AMM Pool** | Liquidity pool |
| **Policy PDA** | Honorary configuration (immutable) |
| **Progress PDA** | Distribution state (mutable) |
| **Treasury ATA** | Fee storage account |
| **Position** | Quote-only LP position |

---

## 🎯 Success Checklist

- [ ] Solana CLI installed and configured
- [ ] Wallet has 5+ SOL on devnet
- [ ] `anchor build` completes successfully
- [ ] Program deployed to devnet
- [ ] Test runs and all 5 steps pass
- [ ] Accounts visible on Solana Explorer

---

## 📚 Full Documentation

For detailed guides, see:
- **DEVNET_TESTING_GUIDE.md** - Complete testing guide
- **PHASE_1_SUMMARY.md** - Detailed phase 1 summary
- **PROJECT_STATUS.md** - Overall project status

---

## 🚀 Next Steps

After Phase 1 passes:
1. **Phase 2:** Implement fee claiming test
2. **Phase 3:** Implement distribution test with Streamflow
3. **Submit:** Prepare bounty submission

---

## 💬 Need Help?

Check these resources:
- Program logs: `solana logs --url devnet`
- Explorer: `https://explorer.solana.com/?cluster=devnet`
- Anchor docs: `https://www.anchor-lang.com`

---

**Total time: ~10 minutes from zero to working test** ⚡
