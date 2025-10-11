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
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddressSync,
  unpackAccount,
} from "@solana/spl-token";
import * as fs from "fs";
import * as path from "path";

// Constants
const CP_AMM_PROGRAM_ID = new PublicKey("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
const HONORARY_LP_PROGRAM_ID = new PublicKey("9z9a3gkZZk4qZyfLEiN9D9w5m7bSsV6Qdduauj9Ntyt7");
const MIN_SQRT_PRICE = new BN("4295048016");
const MAX_SQRT_PRICE = new BN("79226673521066979257578248091");
const MIN_LP_AMOUNT = new BN("1844674407370955161600");
const tokenProgram = TOKEN_2022_PROGRAM_ID;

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

function derivePoolAuthority(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pool_authority")],
    CP_AMM_PROGRAM_ID
  )[0];
}

function deriveEventAuthority(): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("__event_authority")],
    CP_AMM_PROGRAM_ID
  )[0];
}

describe("Honorary LP - Claim Fees (Devnet)", () => {
  // Test accounts
  let deployer: Keypair;
  let creator: Keypair;
  let caller: Keypair;

  // Use existing devnet pool (SOL/USDC or any meteora pool)
  let pool: PublicKey;
  let baseMint: PublicKey;
  let quoteMint: PublicKey;

  // Programs
  let honoraryProgram: Program<HonoraryLp>;
  let cpAmmProgram: Program<CpAmm>;

  // Provider and connection
  let provider: AnchorProvider;
  let connection: Connection;

  before("Setup programs and accounts", async function () {
    this.timeout(120000); // 2 minutes for setup

    // Load deployer keypair
    const deployerPath = path.join(__dirname, "..", "keys", "devnet", "deployer-keypair.json");
    const deployerSecret = JSON.parse(fs.readFileSync(deployerPath, "utf-8"));
    deployer = Keypair.fromSecretKey(new Uint8Array(deployerSecret));

    // Create provider
    connection = new Connection(clusterApiUrl("devnet"), "confirmed");
    const wallet = new Wallet(deployer);
    provider = new AnchorProvider(connection, wallet, {
      commitment: "confirmed",
      preflightCommitment: "confirmed",
    });
    // anchor.setProvider(provider);

    // Load programs
    honoraryProgram = new Program<HonoraryLp>(
      require("../target/idl/honorary_lp.json"),
      provider
    );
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

    // Use deployer as creator and caller
    creator = deployer;
    caller = deployer;
    console.log("✅ Creator (deployer):", creator.publicKey.toString());
    console.log("✅ Caller (deployer):", caller.publicKey.toString());
  });

  it("Step 1: Find existing CP-AMM pool with initialized policy", async function () {
    this.timeout(60000);

    console.log("🔍 Searching for CP-AMM pools on devnet...");

    // Get all pool accounts
    const pools = await cpAmmProgram.account.pool.all();

    if (pools.length === 0) {
      throw new Error("No pools found on devnet. Please create a pool first or use a different approach.");
    }

    console.log(`✅ Found ${pools.length} pools on devnet`);

    // Find a pool with initialized policy
    for (const poolAccount of pools) {
      const poolKey = poolAccount.publicKey;
      const [policyPda] = derivePolicyPda(poolKey);
      try {
        const policyAccount = await honoraryProgram.account.policy.fetch(policyPda);
        if (policyAccount) {
          pool = poolKey;
          baseMint = poolAccount.account.tokenAMint;
          quoteMint = poolAccount.account.tokenBMint;
          console.log("✅ Found pool with initialized policy:");
          console.log("   Pool:", pool.toString());
          console.log("   Policy:", policyPda.toString());
          console.log("   Base Mint:", baseMint.toString());
          console.log("   Quote Mint:", quoteMint.toString());
          break;
        }
      } catch (e) {
        // Policy not initialized, continue
      }
    }

    if (!pool) {
      throw new Error("No pool with initialized policy found. Please run initializePolicy test first.");
    }
  });

  it("Step 2: Claim fees from the pool", async function () {
    this.timeout(120000);

    console.log("💰 Claiming fees from pool:", pool.toString());

    const [policyPda] = derivePolicyPda(pool);
    const [progressPda] = deriveProgressPda(pool);
    const [authorityPda] = deriveHonoraryAuthority(pool);
    const [treasuryPda] = deriveTreasuryPda(pool, quoteMint);
    const poolAuthority = derivePoolAuthority();
    const cpAmmEventAuthority = deriveEventAuthority();

    // Get pool state
    const poolState = await cpAmmProgram.account.pool.fetch(pool);
    const tokenAVault = poolState.tokenAVault;
    const tokenBVault = poolState.tokenBVault;

    // Determine token programs
    const tokenAProgram = (await connection.getAccountInfo(baseMint))?.owner || TOKEN_PROGRAM_ID;
    const tokenBProgram = (await connection.getAccountInfo(quoteMint))?.owner || TOKEN_PROGRAM_ID;

    // Create temp accounts if needed
    const tempAAccount = getAssociatedTokenAddressSync(baseMint, authorityPda, true, tokenAProgram);
    const tempBAccount = getAssociatedTokenAddressSync(quoteMint, authorityPda, true, tokenBProgram);

    // Ensure temp accounts exist
    try {
      await connection.getAccountInfo(tempAAccount);
    } catch {
      console.log("Creating temp A account...");
      const createTempATx = new Transaction().add(
        createAssociatedTokenAccountInstruction(
          deployer.publicKey,
          tempAAccount,
          authorityPda,
          baseMint,
          tokenAProgram
        )
      );
      await sendAndConfirmTransaction(connection, createTempATx, [deployer]);
    }

    try {
      await connection.getAccountInfo(tempBAccount);
    } catch {
      console.log("Creating temp B account...");
      const createTempBTx = new Transaction().add(
        createAssociatedTokenAccountInstruction(
          deployer.publicKey,
          tempBAccount,
          authorityPda,
          quoteMint,
          tokenBProgram
        )
      );
      await sendAndConfirmTransaction(connection, createTempBTx, [deployer]);
    }

    // Get position from policy
    const policyAccount = await honoraryProgram.account.policy.fetch(policyPda);
    const position = policyAccount.position;
    const positionNftAccount = getAssociatedTokenAddressSync(position, deployer.publicKey, true, TOKEN_2022_PROGRAM_ID);

    // Claim fees
    const claimTx = await honoraryProgram.methods
      .claimFees()
      .accountsPartial({
        caller: caller.publicKey,
        policy: policyPda,
        progress: progressPda,
        authorityPda,
        pool,
        position,
        positionNftAccount,
        poolAuthority,
        tokenAVault,
        tokenBVault,
        tokenAMint: baseMint,
        tokenBMint: quoteMint,
        quoteMint,
        quoteTreasury: treasuryPda,
        tempAAccount,
        tempBAccount,
        tokenAProgram,
        tokenBProgram,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        cpAmmProgram: CP_AMM_PROGRAM_ID,
        cpAmmEventAuthority,
      })
      .transaction();

    const claimSig = await sendAndConfirmTransaction(connection, claimTx, [caller]);
    console.log("✅ Claim fees transaction:", claimSig);

    // Verify treasury has fees
    const treasuryAccount = await connection.getAccountInfo(treasuryPda);
    if (treasuryAccount) {
      const treasuryBalance = unpackAccount(treasuryAccount.data, treasuryPda, tokenBProgram).amount;
      console.log("✅ Treasury balance after claim:", treasuryBalance.toString());
      expect(treasuryBalance > 0n).to.be.true;
    }

    // Verify progress updated
    const progressAccount = await honoraryProgram.account.progress.fetch(progressPda);
    console.log("✅ Progress day claimed:", progressAccount.dayClaimed.toString());
    expect(progressAccount.dayClaimed > new BN(0)).to.be.true;
  });
});
