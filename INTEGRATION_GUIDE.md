# Integration Guide - Honorary LP Fee Distribution

## 🚀 Quick Start Integration

### Step 1: Install Dependencies

```bash
npm install @coral-xyz/anchor @solana/web3.js @solana/spl-token
```

### Step 2: Initialize Program

```typescript
import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { HonoraryLp } from "./target/types/honorary_lp";

const provider = anchor.AnchorProvider.env();
anchor.setProvider(provider);

const program = anchor.workspace.HonoraryLp as Program<HonoraryLp>;
```

---

## 📋 Complete Integration Flow

### Phase 1: Setup (One-time)

#### 1.1 Derive PDAs

```typescript
import { PublicKey } from "@solana/web3.js";

function derivePDAs(poolAddress: PublicKey, programId: PublicKey) {
  const [policyPda, policyBump] = PublicKey.findProgramAddressSync(
    [Buffer.from("policy"), poolAddress.toBuffer()],
    programId
  );

  const [progressPda, progressBump] = PublicKey.findProgramAddressSync(
    [Buffer.from("progress"), poolAddress.toBuffer()],
    programId
  );

  const [authorityPda, authorityBump] = PublicKey.findProgramAddressSync(
    [Buffer.from("honorary"), poolAddress.toBuffer()],
    programId
  );

  return {
    policy: { address: policyPda, bump: policyBump },
    progress: { address: progressPda, bump: progressBump },
    authority: { address: authorityPda, bump: authorityBump },
  };
}
```

#### 1.2 Initialize Policy

```typescript
import { BN } from "@coral-xyz/anchor";

async function initializePolicy(
  program: Program<HonoraryLp>,
  pool: PublicKey,
  quoteMint: PublicKey,
  creator: anchor.web3.Keypair,
  params: {
    investorFeeShareBps: number;  // 7000 = 70%
    dailyCap: BN;
    minPayout: BN;
    tickLowerIndex: number;
    tickUpperIndex: number;
  }
) {
  const pdas = derivePDAs(pool, program.programId);

  const tx = await program.methods
    .initializePolicy(params)
    .accounts({
      policy: pdas.policy.address,
      progress: pdas.progress.address,
      pool,
      quoteMint,
      creator: creator.publicKey,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .signers([creator])
    .rpc();

  console.log("Policy initialized:", tx);
  return tx;
}

// Example usage
await initializePolicy(
  program,
  poolPubkey,
  quoteM intPubkey,
  creatorKeypair,
  {
    investorFeeShareBps: 7000, // 70% to investors
    dailyCap: new BN(1_000_000_000), // 1B tokens/day
    minPayout: new BN(1_000), // 1000 minimum
    tickLowerIndex: -1000,
    tickUpperIndex: -500,
  }
);
```

---

### Phase 2: Fee Collection (Permissionless)

#### 2.1 Claim Fees

```typescript
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";

async function claimFees(
  program: Program<HonoraryLp>,
  pool: PublicKey,
  position: PublicKey,
  quoteMint: PublicKey,
  caller: anchor.web3.Keypair
) {
  const pdas = derivePDAs(pool, program.programId);

  // Derive treasury PDA
  const [treasuryPda] = PublicKey.findProgramAddressSync(
    [
      Buffer.from("treasury"),
      pool.toBuffer(),
      quoteMint.toBuffer(),
    ],
    program.programId
  );

  // Fetch pool data to get token vaults
  const poolData = await program.provider.connection.getAccountInfo(pool);
  // Parse pool data to get token_a_vault, token_b_vault, etc.
  // (This requires cp-amm IDL)

  const tx = await program.methods
    .claimFees()
    .accounts({
      caller: caller.publicKey,
      policy: pdas.policy.address,
      pool,
      position,
      authorityPda: pdas.authority.address,
      quoteTreasury: treasuryPda,
      // ... other accounts from pool data
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .signers([caller])
    .rpc();

  console.log("Fees claimed:", tx);
  return tx;
}
```

---

### Phase 3: Distribution (24h Crank)

#### 3.1 Load Investor Data

```typescript
interface InvestorInfo {
  wallet: PublicKey;
  quoteAccount: PublicKey;
  streamAccount: PublicKey;
  lockedAmount: BN;
}

async function loadInvestors(
  connection: anchor.web3.Connection,
  pool: PublicKey
): Promise<InvestorInfo[]> {
  // TODO: Query Streamflow contracts
  // 1. Find all vesting streams for this pool
  // 2. Calculate locked amounts: deposited - withdrawn
  // 3. Filter out fully unlocked
  // 4. Get investor quote token accounts
  
  // Pseudocode:
  const streamAccounts = await getStreamflowAccounts(pool);
  const investors: InvestorInfo[] = [];

  for (const stream of streamAccounts) {
    const locked = stream.deposited - stream.withdrawn;
    if (locked > 0) {
      const quoteAccount = getAssociatedTokenAddressSync(
        quoteMint,
        stream.beneficiary
      );

      investors.push({
        wallet: stream.beneficiary,
        quoteAccount,
        streamAccount: stream.pubkey,
        lockedAmount: new BN(locked),
      });
    }
  }

  return investors;
}
```

#### 3.2 Distribute Fees

```typescript
async function distributeFees(
  program: Program<HonoraryLp>,
  pool: PublicKey,
  investors: InvestorInfo[],
  caller: anchor.web3.Keypair
) {
  const pdas = derivePDAs(pool, program.programId);

  // Fetch policy to get creator and quote mint
  const policy = await program.account.policy.fetch(pdas.policy.address);

  // Derive treasury
  const [treasuryPda] = PublicKey.findProgramAddressSync(
    [
      Buffer.from("treasury"),
      pool.toBuffer(),
      policy.quoteMint.toBuffer(),
    ],
    program.programId
  );

  // Get creator's quote account
  const creatorQuoteAccount = getAssociatedTokenAddressSync(
    policy.quoteMint,
    policy.creator
  );

  // Prepare investor distribution data
  const investorDistributions = investors.map(inv => ({
    investor: inv.wallet,
    lockedAmount: inv.lockedAmount,
  }));

  // Prepare remaining accounts (pairs of quote account + stream account)
  const remainingAccounts = investors.flatMap(inv => [
    { pubkey: inv.quoteAccount, isSigner: false, isWritable: true },
    { pubkey: inv.streamAccount, isSigner: false, isWritable: false },
  ]);

  const tx = await program.methods
    .distributeFees(investorDistributions)
    .accounts({
      caller: caller.publicKey,
      policy: pdas.policy.address,
      progress: pdas.progress.address,
      authorityPda: pdas.authority.address,
      creator: policy.creator,
      creatorQuoteAccount,
      quoteMint: policy.quoteMint,
      quoteTreasury: treasuryPda,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: anchor.web3.SystemProgram.programId,
    })
    .remainingAccounts(remainingAccounts)
    .signers([caller])
    .rpc();

  console.log("Fees distributed:", tx);
  return tx;
}
```

#### 3.3 Handle Pagination

```typescript
async function distributeToAllInvestors(
  program: Program<HonoraryLp>,
  pool: PublicKey,
  allInvestors: InvestorInfo[],
  caller: anchor.web3.Keypair
) {
  const BATCH_SIZE = 10; // MAX_INVESTORS_PER_CALL
  
  console.log(`Distributing to ${allInvestors.length} investors in batches of ${BATCH_SIZE}`);

  for (let i = 0; i < allInvestors.length; i += BATCH_SIZE) {
    const batch = allInvestors.slice(i, i + BATCH_SIZE);
    console.log(`Processing batch ${Math.floor(i / BATCH_SIZE) + 1}...`);

    try {
      await distributeFees(program, pool, batch, caller);
      console.log(`✅ Batch ${Math.floor(i / BATCH_SIZE) + 1} complete`);
    } catch (error) {
      console.error(`❌ Batch ${Math.floor(i / BATCH_SIZE) + 1} failed:`, error);
      throw error;
    }

    // Small delay between batches
    await new Promise(resolve => setTimeout(resolve, 2000));
  }

  console.log("✅ All batches complete");
}
```

---

## 🔄 Complete Example

```typescript
import * as anchor from "@coral-xyz/anchor";
import { PublicKey, Keypair } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

async function completeIntegration() {
  // Setup
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.HonoraryLp;

  const pool = new PublicKey("YOUR_POOL_ADDRESS");
  const quoteMint = new PublicKey("QUOTE_MINT_ADDRESS");
  const creator = Keypair.fromSecretKey(/* creator key */);
  const caller = Keypair.fromSecretKey(/* any wallet */);

  // Phase 1: Initialize (one-time)
  console.log("📋 Step 1: Initialize policy...");
  await initializePolicy(program, pool, quoteMint, creator, {
    investorFeeShareBps: 7000,
    dailyCap: new anchor.BN(1_000_000_000),
    minPayout: new anchor.BN(1_000),
    tickLowerIndex: -1000,
    tickUpperIndex: -500,
  });

  // Phase 2: Fee collection (permissionless, run as needed)
  console.log("💰 Step 2: Claim fees...");
  const position = new PublicKey("POSITION_ADDRESS");
  await claimFees(program, pool, position, quoteMint, caller);

  // Phase 3: Distribution (permissionless, 24h crank)
  console.log("🎁 Step 3: Distribute fees...");
  const investors = await loadInvestors(provider.connection, pool);
  await distributeToAllInvestors(program, pool, investors, caller);

  console.log("✅ Integration complete!");
}

completeIntegration().catch(console.error);
```

---

## 🛠️ Helper Functions

### Check if Distribution is Due

```typescript
async function isDistributionDue(
  program: Program<HonoraryLp>,
  pool: PublicKey
): Promise<boolean> {
  const [progressPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("progress"), pool.toBuffer()],
    program.programId
  );

  try {
    const progress = await program.account.progress.fetch(progressPda);
    const now = Math.floor(Date.now() / 1000);
    const elapsed = now - progress.lastDistributionTs.toNumber();
    return elapsed >= 86400; // 24 hours
  } catch {
    return true; // First distribution
  }
}
```

### Get Treasury Balance

```typescript
async function getTreasuryBalance(
  connection: anchor.web3.Connection,
  pool: PublicKey,
  quoteMint: PublicKey,
  programId: PublicKey
): Promise<BN> {
  const [treasuryPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("treasury"), pool.toBuffer(), quoteMint.toBuffer()],
    programId
  );

  const accountInfo = await connection.getTokenAccountBalance(treasuryPda);
  return new BN(accountInfo.value.amount);
}
```

### Listen for Events

```typescript
function setupEventListeners(program: Program<HonoraryLp>) {
  program.addEventListener("policyInitialized", (event, slot) => {
    console.log(`Policy initialized at slot ${slot}:`, event);
  });

  program.addEventListener("feesClaimed", (event, slot) => {
    console.log(`Fees claimed at slot ${slot}:`, event);
  });

  program.addEventListener("feesDistributed", (event, slot) => {
    console.log(`Fees distributed at slot ${slot}:`, event);
  });
}
```

---

## ⚙️ Automation Options

### Option 1: Cron Job

```bash
# /etc/cron.d/honorary-distribution
# Run daily at midnight
0 0 * * * cd /path/to/project && node scripts/distribution-crank.js >> /var/log/distribution.log 2>&1
```

### Option 2: Clockwork (Recommended)

```typescript
import { Clockwork, ClockworkProvider } from "@clockwork-xyz/sdk";

async function setupClockwork(provider: anchor.AnchorProvider) {
  const clockwork = ClockworkProvider.fromAnchorProvider(provider);

  // Create thread for automated distribution
  await clockwork.threadCreate({
    id: "honorary-distribution",
    authority: provider.wallet.publicKey,
    trigger: {
      cron: {
        schedule: "0 0 * * *", // Daily at midnight
        skippable: true,
      },
    },
    instructions: [{
      programId: HONORARY_LP_PROGRAM_ID,
      accounts: [/* distribution accounts */],
      data: [/* instruction data */],
    }],
  });

  console.log("✅ Clockwork automation setup complete");
}
```

### Option 3: Custom Service

```typescript
// server.ts
import express from "express";

const app = express();

app.post("/distribute", async (req, res) => {
  try {
    const isDue = await isDistributionDue(program, pool);
    if (!isDue) {
      return res.json({ status: "skipped", reason: "24h not elapsed" });
    }

    const tx = await distributeToAllInvestors(program, pool, investors, caller);
    res.json({ status: "success", transaction: tx });
  } catch (error) {
    res.status(500).json({ status: "error", error: error.message });
  }
});

app.listen(3000);
```

---

## 🧪 Testing Integration

```typescript
describe("Integration Tests", () => {
  it("should complete full flow", async () => {
    // 1. Initialize
    await initializePolicy(/*...*/);

    // 2. Claim fees
    await claimFees(/*...*/);

    // 3. Check treasury
    const balance = await getTreasuryBalance(/*...*/);
    assert.ok(balance.gt(new BN(0)));

    // 4. Distribute
    await distributeFees(/*...*/);

    // 5. Verify investor balances increased
    for (const investor of investors) {
      const account = await getAccount(connection, investor.quoteAccount);
      assert.ok(account.amount > 0);
    }
  });
});
```

---

## 📞 Support & Troubleshooting

### Common Issues

**Issue:** `Error: Distribution too soon`  
**Solution:** 24h hasn't elapsed. Check `progress.last_distribution_ts`

**Issue:** `Error: Insufficient treasury balance`  
**Solution:** Run `claim_fees()` first to collect fees

**Issue:** `Error: Invalid stream account`  
**Solution:** Verify Streamflow account ownership and structure

**Issue:** Transaction fails with compute budget exceeded  
**Solution:** Reduce batch size or request more compute units

---

**For more help, see BOUNTY_SUBMISSION.md or open an issue on GitHub.**
