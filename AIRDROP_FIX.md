# 🚀 Quick Fix: Running the Devnet Test

## Issue: Airdrop Failures

Devnet airdrops are rate-limited and often fail. Here's how to run the test successfully:

---

## ✅ Solution: Pre-fund Your Wallet

### **Step 1: Check Your Balance**
```bash
solana config set --url devnet
solana config set --keypair keys/devnet/deployer-keypair.json
solana balance
```

### **Step 2: Fund Wallet (Choose One)**

**Option A: Multiple Small Airdrops**
```bash
# Request multiple small airdrops with delays
solana airdrop 1 && sleep 30
solana airdrop 1 && sleep 30
solana airdrop 1 && sleep 30
solana airdrop 1 && sleep 30
solana airdrop 1 && sleep 30

# Check balance
solana balance  # Should show 5+ SOL
```

**Option B: Use Solana Faucet Website**
1. Visit https://faucet.solana.com
2. Select "Devnet"
3. Paste your wallet address: 
   ```bash
   solana address
   ```
4. Request SOL (may need to complete CAPTCHA)
5. Repeat 2-3 times to get 5+ SOL

**Option C: Use Solana CLI with Retries**
```bash
# Bash script to retry airdrops
for i in {1..10}; do
  echo "Attempt $i..."
  solana airdrop 1 && sleep 20
done

solana balance
```

---

## 🏃 Run the Test

Once you have 5+ SOL:

```bash
# Run the test
yarn test:devnet
```

---

## 📊 What the Test Does

The updated test now:
1. ✅ Uses the deployer wallet (avoids creating new accounts)
2. ✅ Checks balance before proceeding
3. ✅ Attempts one airdrop if balance is low
4. ✅ Provides clear error messages with funding instructions
5. ✅ Proceeds with test if sufficient balance

---

## 🎯 Expected Output (Success)

```
Honorary LP - Initialize Policy (Devnet)
✅ Programs loaded
   Honorary LP: FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz
   CP-AMM: cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG
   Deployer: Ct3T7FoWmz6U6PoGuE52wYS5Zw6o4PJCP8yVZUy98xm5
   Deployer balance: 5.2 SOL
✅ Creator (deployer): Ct3T7FoWmz6U6PoGuE52wYS5Zw6o4PJCP8yVZUy98xm5

  ✓ Step 1: Create test tokens (5s)
✅ Base token created: 8xZq...
✅ Quote token created: 9yKw...

  ✓ Step 2: Create CP-AMM config (3s)
✅ Config created: 7nPx...

  ✓ Step 3: Initialize CP-AMM pool (8s)
✅ Pool initialized: 6mQz...

  ✓ Step 4: Initialize honorary policy (10s)
✅ Policy initialized: 5vRw...

  ✓ Step 5: Verify policy rejects invalid tick config (3s)
✅ Invalid tick configuration correctly rejected

  5 passing (29s)

============================================================
🎉 PHASE 1 COMPLETE: Policy Initialization
============================================================
```

---

## 🐛 Common Issues

### **"Insufficient SOL balance"**
```
Error: Insufficient SOL balance. Please fund wallet and retry.
```

**Fix:**
```bash
# Check current balance
solana balance

# Request more airdrops
solana airdrop 1
sleep 30
solana airdrop 1

# Or use faucet
# https://faucet.solana.com
```

---

### **"Transaction simulation failed"**
```
Error: failed to send transaction: Transaction simulation failed
```

**Causes:**
1. Insufficient SOL
2. Network congestion
3. Invalid accounts

**Fix:**
```bash
# 1. Check balance
solana balance

# 2. Wait and retry
sleep 10
yarn test:devnet

# 3. Check devnet status
# https://status.solana.com
```

---

### **"Rate limit exceeded"**
```
Error: 429 Too Many Requests
```

**Fix:**
```bash
# Wait 30 seconds between airdrop attempts
solana airdrop 1
sleep 30
solana airdrop 1
```

---

## 💡 Pro Tips

### **1. Pre-fund Before Testing**
Always ensure 5+ SOL before running tests:
```bash
solana balance  # Check first
# If less than 5 SOL, fund it
```

### **2. Use a Dedicated Test Wallet**
Keep a well-funded devnet wallet for testing:
```bash
# Create dedicated test wallet
solana-keygen new --outfile keys/devnet/test-wallet.json

# Fund it well (10+ SOL)
solana airdrop 2 --url devnet --keypair keys/devnet/test-wallet.json
# Repeat multiple times
```

### **3. Monitor Balance During Testing**
```bash
# In another terminal
watch -n 5 'solana balance --url devnet'
```

### **4. Use Faucet for Large Amounts**
For faster funding, use the web faucet:
- https://faucet.solana.com (up to 2 SOL per request)
- Repeat multiple times
- No rate limiting on website

---

## 📋 Quick Checklist

Before running test:
- [ ] Wallet exists at `keys/devnet/deployer-keypair.json`
- [ ] Balance is 5+ SOL (`solana balance`)
- [ ] Connected to devnet (`solana config get`)
- [ ] Programs built (`anchor build`)
- [ ] Programs deployed (`anchor deploy`)

Ready to test:
- [ ] Run: `yarn test:devnet`
- [ ] Wait ~30 seconds
- [ ] All 5 tests pass
- [ ] Accounts verified on explorer

---

## 🎯 One-Line Commands

```bash
# Quick balance check and airdrop
solana balance || (for i in {1..5}; do solana airdrop 1 && sleep 30; done)

# Run test after funding
solana balance && yarn test:devnet
```

---

## 🔗 Useful Links

- **Solana Faucet:** https://faucet.solana.com
- **Devnet Status:** https://status.solana.com
- **Explorer:** https://explorer.solana.com/?cluster=devnet
- **RPC Health:** https://api.devnet.solana.com/health

---

**Updated test handles airdrop failures gracefully!** ✅
