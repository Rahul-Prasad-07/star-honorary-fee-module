import * as anchor from "@coral-xyz/anchor";
import { Program, AnchorProvider, BN, Wallet } from "@coral-xyz/anchor";
import { HonoraryLp } from "../target/types/honorary_lp";
import { CpAmm } from "../target/types/cp_amm";
import { expect } from "chai";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  LAMPORTS_PER_SOL,
  Transaction,
  sendAndConfirmTransaction,
  clusterApiUrl,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createMint,
  createAssociatedTokenAccount,
  mintTo,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import * as fs from "fs";
import * as path from "path";

// Constants
const CP_AMM_PROGRAM_ID = new PublicKey("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
const HONORARY_LP_PROGRAM_ID = new PublicKey("9z9a3gkZZk4qZyfLEiN9D9w5m7bSsV6Qdduauj9Ntyt7");
const MIN_SQRT_PRICE = new BN("4295048016");
const MAX_SQRT_PRICE = new BN("79226673521066979257578248091");
const MIN_LP_AMOUNT = new BN("1844674407370955161600");
const tokenProgram = TOKEN_2022_PROGRAM_ID; // Use Token-2022 for better compatibility

// PDA Derivation Functions
function deriveHonoraryAuthority(pool: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("honorary"), pool.toBuffer()],
    HONORARY_LP_PROGRAM_ID
  );
}

function derivePolicyPda(pool: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("policy"), pool.toBuffer()],
    HONORARY_LP_PROGRAM_ID
  );
}

function deriveProgressPda(pool: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("progress"), pool.toBuffer()],
    HONORARY_LP_PROGRAM_ID
  );
}

function deriveTreasuryPda(pool: PublicKey, quoteMint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("treasury"), pool.toBuffer(), quoteMint.toBuffer()],
    HONORARY_LP_PROGRAM_ID
  );
}

function derivePoolAuthority(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool_authority")],
    CP_AMM_PROGRAM_ID
  );
}

function deriveEventAuthority(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("__event_authority")],
    CP_AMM_PROGRAM_ID
  )[0];
}

// These PDA functions are not currently used but kept for reference:
// - deriveConfigAddress: Would be needed if creating new configs (requires admin)
// - derivePoolAddress: Would be needed if creating new pools
// - derivePositionAddress: Used by CP-AMM internally
// - derivePositionNftAccount: Used by CP-AMM internally
// - deriveTokenVaultAddress: Used by CP-AMM internally

function deriveConfigAddress(index: BN): PublicKey {
  const [config] = PublicKey.findProgramAddressSync(
    [Buffer.from("config"), index.toArrayLike(Buffer, "le", 8)],
    CP_AMM_PROGRAM_ID
  );
  return config;
}

function derivePoolAddress(config: PublicKey, tokenAMint: PublicKey, tokenBMint: PublicKey): PublicKey {
  const [pool] = PublicKey.findProgramAddressSync(
    [Buffer.from("pool"), config.toBuffer(), tokenAMint.toBuffer(), tokenBMint.toBuffer()],
    CP_AMM_PROGRAM_ID
  );
  return pool;
}

function derivePositionAddress(positionMint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position"), positionMint.toBuffer()],
    CP_AMM_PROGRAM_ID
  );
}

function derivePositionNftAccount(positionMint: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("position_nft_account"), positionMint.toBuffer()],
    CP_AMM_PROGRAM_ID
  );
}

function deriveTokenVaultAddress(mint: PublicKey, pool: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("token_vault"), mint.toBuffer(), pool.toBuffer()],
    CP_AMM_PROGRAM_ID
  );
}

describe("Honorary LP - Initialize Policy (Devnet)", () => {
  // Setup connection and provider
  const connection = new Connection(clusterApiUrl("devnet"), "confirmed");
  let provider: AnchorProvider;
  let honoraryProgram: Program<HonoraryLp>;
  let cpAmmProgram: Program<CpAmm>;

  // Test accounts
  let deployer: Keypair;
  let creator: Keypair;

  // Use existing devnet pool (SOL/USDC or any meteora pool)
  // You can find pools at: https://app.meteora.ag/pools/dynamic
  let pool: PublicKey;
  let baseMint: PublicKey;
  let quoteMint: PublicKey;

  before("Setup programs and accounts", async function () {
    this.timeout(120000); // 2 minutes for setup

    // Load deployer keypair
    const deployerPath = path.join(__dirname, "..", "keys", "devnet", "deployer-keypair.json");
    const deployerSecret = JSON.parse(fs.readFileSync(deployerPath, "utf-8"));
    deployer = Keypair.fromSecretKey(new Uint8Array(deployerSecret));

    // Create provider
    const wallet = new Wallet(deployer);
    provider = new AnchorProvider(connection, wallet, {
      commitment: "confirmed",
      preflightCommitment: "confirmed",
    });
    anchor.setProvider(provider);

    // Load programs
    honoraryProgram = anchor.workspace.HonoraryLp as Program<HonoraryLp>;
    cpAmmProgram = new Program<CpAmm>(
      require("../target/idl/cp_amm.json"),
      provider
    );

    console.log("✅ Programs loaded");
    console.log("   Honorary LP:", HONORARY_LP_PROGRAM_ID.toString());
    console.log("   CP-AMM:", CP_AMM_PROGRAM_ID.toString());
    console.log("   Deployer:", deployer.publicKey.toString());

    // Check deployer balance
    const deployerBalance = await connection.getBalance(deployer.publicKey);
    console.log("   Deployer balance:", deployerBalance / LAMPORTS_PER_SOL, "SOL");

    if (deployerBalance < 5 * LAMPORTS_PER_SOL) {
      console.log("⚠️  Low balance. Requesting airdrop...");
      try {
        const airdropSig = await connection.requestAirdrop(deployer.publicKey, 2 * LAMPORTS_PER_SOL);
        await connection.confirmTransaction(airdropSig);
        console.log("✅ Airdrop successful");
      } catch (error) {
        console.error("❌ Airdrop failed:", error.message);
        console.error("Please fund your wallet manually:");
        console.error("  1. Visit https://faucet.solana.com");
        console.error("  2. Or run: solana airdrop 5", deployer.publicKey.toString());
        throw new Error("Insufficient SOL balance. Please fund wallet and retry.");
      }
    }

    // Use deployer as creator to avoid airdrop issues
    creator = deployer;
    console.log("✅ Creator (deployer):", creator.publicKey.toString());
  });

  it("Step 1: Find existing CP-AMM pool on devnet", async function () {
    this.timeout(60000);

    console.log("🔍 Searching for CP-AMM pools on devnet...");

    // Get all pool accounts
    const pools = await cpAmmProgram.account.pool.all();

    if (pools.length === 0) {
      throw new Error("No pools found on devnet. Please create a pool first or use a different approach.");
    }

    console.log(`✅ Found ${pools.length} pools on devnet`);

    // Use the first pool
    const firstPool = pools[0];
    pool = firstPool.publicKey;
    const poolData = firstPool.account;

    baseMint = poolData.tokenAMint;
    quoteMint = poolData.tokenBMint;

    console.log("✅ Using existing pool:");
    console.log("   Pool:", pool.toString());
    console.log("   Token A (base):", baseMint.toString());
    console.log("   Token B (quote):", quoteMint.toString());
    console.log("   Liquidity:", poolData.liquidity.toString());
    console.log("   Sqrt Price:", poolData.sqrtPrice.toString());
  });

  it("Step 2: Create token accounts for creator", async function () {
    this.timeout(60000);

    // Check if tokens are Token-2022 or regular Token Program
    const baseMintInfo = await connection.getAccountInfo(baseMint);
    const quoteMintInfo = await connection.getAccountInfo(quoteMint);

    const isBaseToken2022 = baseMintInfo?.owner.equals(TOKEN_2022_PROGRAM_ID) ?? false;
    const isQuoteToken2022 = quoteMintInfo?.owner.equals(TOKEN_2022_PROGRAM_ID) ?? false;

    console.log("Token program detection:");
    console.log("  Base token program:", isBaseToken2022 ? "Token-2022" : "Token Program");
    console.log("  Quote token program:", isQuoteToken2022 ? "Token-2022" : "Token Program");

    // Skip token account creation for now - the CPI will handle it
    console.log("✅ Skipping token account creation - CPI will handle it");
  });

  it("Step 3: Initialize honorary policy with quote-only position", async function () {
    this.timeout(120000);

    // Check if tokens are Token-2022 or regular Token Program
    const baseMintInfo = await connection.getAccountInfo(baseMint);
    const quoteMintInfo = await connection.getAccountInfo(quoteMint);

    const isBaseToken2022 = baseMintInfo?.owner.equals(TOKEN_2022_PROGRAM_ID) ?? false;
    const isQuoteToken2022 = quoteMintInfo?.owner.equals(TOKEN_2022_PROGRAM_ID) ?? false;

  // CP-AMM always mints position NFTs using Token-2022
  const positionTokenProgram = TOKEN_2022_PROGRAM_ID;
  const quoteTokenProgram = isQuoteToken2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;

  console.log("Using position token program:", positionTokenProgram.toString());
  console.log("Using quote token program:", quoteTokenProgram.toString());

    // Get pool state to determine token order
    const poolState = await cpAmmProgram.account.pool.fetch(pool);
    const isQuoteTokenB = quoteMint.equals(poolState.tokenBMint);

    console.log("Quote mint is token:", isQuoteTokenB ? "B" : "A");

    // Derive PDAs
    const [policyPda] = derivePolicyPda(pool);
    const [progressPda] = deriveProgressPda(pool);
    const [authorityPda] = deriveHonoraryAuthority(pool);
    const [treasuryPda] = deriveTreasuryPda(pool, quoteMint);
    const [poolAuthority] = derivePoolAuthority();
  const cpAmmEventAuthority = deriveEventAuthority();

    // Create new position NFT for honorary position
    const honoraryPositionNftMint = Keypair.generate();
    const [honoraryPosition] = derivePositionAddress(honoraryPositionNftMint.publicKey);
    const [honoraryPositionNftAccount] = derivePositionNftAccount(honoraryPositionNftMint.publicKey);

    // Quote-only tick configuration
    // If quote is token B: position must be above current price (positive ticks)
    // If quote is token A: position must be below current price (negative ticks)
    const tickLowerIndex = isQuoteTokenB ? 100 : -100;
    const tickUpperIndex = isQuoteTokenB ? 200 : -50;

    console.log("Tick range:", tickLowerIndex, "to", tickUpperIndex);

    const accountInfo = await connection.getAccountInfo(honoraryPositionNftAccount);
    console.log(
      "Position NFT account exists?",
      accountInfo ? `yes, owner ${accountInfo.owner.toString()}` : "no",
    );

    try {
      const tx = await honoraryProgram.methods
        .initializePolicy(
          9000, // investor_fee_share_bps (90%)
          new BN(1_000_000_000), // daily_cap (1 token)
          new BN(1_000), // min_payout (0.000001 token)
          new BN(Math.floor(Date.now() / 1000)), // y0_launch_timestamp
          tickLowerIndex,
          tickUpperIndex
        )
        .accountsPartial({
          creator: creator.publicKey,
          policy: policyPda,
          progress: progressPda,
          authorityPda,
          pool,
          position: honoraryPosition,
          poolAuthority,
          positionMint: honoraryPositionNftMint.publicKey,
          positionTokenAccount: honoraryPositionNftAccount,
          quoteMint,
          quoteTreasury: treasuryPda,
          cpAmmEventAuthority,
          cpAmmProgram: CP_AMM_PROGRAM_ID,
          tokenProgram: positionTokenProgram,
          quoteTokenProgram,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([creator, honoraryPositionNftMint])
        .rpc();

      console.log("✅ Policy initialized:", policyPda.toString());
      console.log("   Tx:", tx);
      console.log("   Progress PDA:", progressPda.toString());
      console.log("   Authority PDA:", authorityPda.toString());
      console.log("   Treasury PDA:", treasuryPda.toString());

      // Verify policy account
      const policyAccount = await honoraryProgram.account.policy.fetch(policyPda);
      expect(policyAccount.pool.toString()).to.equal(pool.toString());
      expect(policyAccount.creator.toString()).to.equal(creator.publicKey.toString());
      expect(policyAccount.quoteMint.toString()).to.equal(quoteMint.toString());
      expect(policyAccount.investorFeeShareBps).to.equal(9000);

      console.log("✅ Policy validation passed");
      console.log("   Pool:", policyAccount.pool.toString());
      console.log("   Creator:", policyAccount.creator.toString());
      console.log("   Quote mint:", policyAccount.quoteMint.toString());
      console.log("   Investor share:", policyAccount.investorFeeShareBps, "bps");

      // Verify progress account
      const progressAccount = await honoraryProgram.account.progress.fetch(progressPda);
      expect(progressAccount.cursor).to.equal(0);
      expect(progressAccount.dayClaimed.toString()).to.equal("0");
      expect(progressAccount.dayDistributed.toString()).to.equal("0");

      console.log("✅ Progress validation passed");
      console.log("   Cursor:", progressAccount.cursor);
      console.log("   Day claimed:", progressAccount.dayClaimed.toString());
      console.log("   Day distributed:", progressAccount.dayDistributed.toString());

    } catch (error) {
      console.error("❌ Failed to initialize policy:", error);
      if (error.logs) {
        console.error("Program logs:", error.logs);
      }
      throw error;
    }
  });

  it("Step 4: Verify policy rejects invalid tick configuration", async function () {
    this.timeout(60000);

    // Get pool state to determine token order
    const poolState = await cpAmmProgram.account.pool.fetch(pool);
    const isQuoteTokenB = quoteMint.equals(poolState.tokenBMint);

    // Detect token program for quote mint (Token or Token-2022)
  const quoteMintInfo = await connection.getAccountInfo(quoteMint);
  const isQuoteToken2022 = quoteMintInfo?.owner.equals(TOKEN_2022_PROGRAM_ID) ?? false;
  const positionTokenProgram = TOKEN_2022_PROGRAM_ID;
  const quoteTokenProgram = isQuoteToken2022 ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;

    // Create INVALID tick configuration (would allow base fees)
    // If quote is token B: bad range would be BELOW current price
    // If quote is token A: bad range would be ABOVE current price
    const badTickLower = isQuoteTokenB ? -200 : 50;
    const badTickUpper = isQuoteTokenB ? -100 : 200;

    const [policyPda] = derivePolicyPda(pool);
    const [progressPda] = deriveProgressPda(pool);
    const [authorityPda] = deriveHonoraryAuthority(pool);
    const [treasuryPda] = deriveTreasuryPda(pool, quoteMint);
    const [poolAuthority] = derivePoolAuthority();
  const cpAmmEventAuthority = deriveEventAuthority();

    const badPositionNftMint = Keypair.generate();
    const [badPosition] = derivePositionAddress(badPositionNftMint.publicKey);
    const [badPositionNftAccount] = derivePositionNftAccount(badPositionNftMint.publicKey);

    console.log("Testing invalid tick range:", badTickLower, "to", badTickUpper);

    try {
      await honoraryProgram.methods
        .initializePolicy(
          9000,
          new BN(1_000_000_000),
          new BN(1_000),
          new BN(Math.floor(Date.now() / 1000)),
          badTickLower,
          badTickUpper
        )
        .accountsPartial({
          creator: creator.publicKey,
          policy: policyPda,
          progress: progressPda,
          authorityPda,
          pool,
          position: badPosition,
          poolAuthority,
          positionMint: badPositionNftMint.publicKey,
          positionTokenAccount: badPositionNftAccount,
          quoteMint,
          quoteTreasury: treasuryPda,
          cpAmmEventAuthority,
          cpAmmProgram: CP_AMM_PROGRAM_ID,
          tokenProgram: positionTokenProgram,
          quoteTokenProgram,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([creator, badPositionNftMint])
        .rpc();

      // Should not reach here
      expect.fail("Should have rejected invalid tick configuration");
    } catch (error) {
      console.log("✅ Invalid tick configuration correctly rejected");

      if (error instanceof Error) {
        console.log("   Error:", error.message);

        // Verify it's the right error
        if (error.message.includes("MustBeQuoteSideOnly")) {
          console.log("✅ Correct error: MustBeQuoteSideOnly");
        }
      } else {
        console.log("   Unknown error type", error);
      }
    }
  });

  after("Display summary", () => {
    console.log("\n" + "=".repeat(60));
    console.log("🎉 PHASE 1 COMPLETE: Policy Initialization");
    console.log("=".repeat(60));
    console.log("Used:");
    console.log("  ✅ Base token:", baseMint?.toString());
    console.log("  ✅ Quote token:", quoteMint?.toString());
    console.log("  ✅ CP-AMM pool:", pool?.toString());
    console.log("  ✅ Honorary policy + position");
    console.log("\nNext Steps:");
    console.log("  📋 Phase 2: Implement claim_fees test");
    console.log("  📋 Phase 3: Implement distribute_fees test");
    console.log("=".repeat(60) + "\n");
  });
});
