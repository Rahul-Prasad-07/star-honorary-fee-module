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
} from "@solana/spl-token";
import * as fs from "fs";
import * as path from "path";

// Constants
const CP_AMM_PROGRAM_ID = new PublicKey("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
const HONORARY_LP_PROGRAM_ID = new PublicKey("9z9a3gkZZk4qZyfLEiN9D9w5m7bSsV6Qdduauj9Ntyt7");
const MIN_SQRT_PRICE = new BN("4295048016");
const MAX_SQRT_PRICE = new BN("79226673521066979257578248091");
const MIN_LP_AMOUNT = new BN("1844674407370955161600");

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

describe("Honorary LP - Distribute Fees (Devnet)", () => {
  // Test accounts
  let deployer: Keypair;
  let creator: Keypair;
  let caller: Keypair;
  let investorA: Keypair;
  let investorB: Keypair;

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

    // Use deployer as accounts
    creator = deployer;
    caller = deployer;
    investorA = Keypair.generate();
    investorB = Keypair.generate();
    console.log("✅ Creator (deployer):", creator.publicKey.toString());
    console.log("✅ Caller (deployer):", caller.publicKey.toString());
    console.log("✅ Investor A:", investorA.publicKey.toString());
    console.log("✅ Investor B:", investorB.publicKey.toString());
  });

  it("Step 1: Find existing CP-AMM pool with initialized policy and claimed fees", async function () {
    this.timeout(60000);

    console.log("🔍 Searching for CP-AMM pools on devnet...");

    // Get all pool accounts
    const pools = await cpAmmProgram.account.pool.all();

    if (pools.length === 0) {
      throw new Error("No pools found on devnet. Please create a pool first or use a different approach.");
    }

    console.log(`✅ Found ${pools.length} pools on devnet`);

    // Find a pool with initialized policy and progress
    for (const poolAccount of pools) {
      const poolKey = poolAccount.publicKey;
      const [policyPda] = derivePolicyPda(poolKey);
      const [progressPda] = deriveProgressPda(poolKey);
      try {
        const policyAccount = await honoraryProgram.account.policy.fetch(policyPda);
        const progressAccount = await honoraryProgram.account.progress.fetch(progressPda);
        if (policyAccount && progressAccount.dayClaimed > new BN(0)) {
          pool = poolKey;
          baseMint = poolAccount.account.tokenAMint;
          quoteMint = poolAccount.account.tokenBMint;
          console.log("✅ Found pool with initialized policy and claimed fees:");
          console.log("   Pool:", pool.toString());
          console.log("   Policy:", policyPda.toString());
          console.log("   Progress:", progressPda.toString());
          console.log("   Day claimed:", progressAccount.dayClaimed.toString());
          break;
        }
      } catch (e) {
        // Policy or progress not initialized, continue
      }
    }

    if (!pool) {
      throw new Error("No pool with initialized policy and claimed fees found. Please run claimFees test first.");
    }
  });

  it("Step 2: Distribute fees to investors", async function () {
    this.timeout(120000);

    console.log("💰 Distributing fees to investors:", pool.toString());

    const [policyPda] = derivePolicyPda(pool);
    const [progressPda] = deriveProgressPda(pool);
    const [authorityPda] = deriveHonoraryAuthority(pool);
    const [treasuryPda] = deriveTreasuryPda(pool, quoteMint);

    // Get policy and progress
    const policyAccount = await honoraryProgram.account.policy.fetch(policyPda);
    const progressAccount = await honoraryProgram.account.progress.fetch(progressPda);

    // Create investor accounts
    const investorAQuoteAccount = getAssociatedTokenAddressSync(quoteMint, investorA.publicKey, false, TOKEN_PROGRAM_ID);
    const investorBQuoteAccount = getAssociatedTokenAddressSync(quoteMint, investorB.publicKey, false, TOKEN_PROGRAM_ID);
    const creatorQuoteAccount = getAssociatedTokenAddressSync(quoteMint, creator.publicKey, false, TOKEN_PROGRAM_ID);

    // Ensure accounts exist
    try {
      await connection.getAccountInfo(investorAQuoteAccount);
    } catch {
      const tx = new Transaction().add(
        createAssociatedTokenAccountInstruction(
          deployer.publicKey,
          investorAQuoteAccount,
          investorA.publicKey,
          quoteMint,
          TOKEN_PROGRAM_ID
        )
      );
      await sendAndConfirmTransaction(connection, tx, [deployer]);
    }

    try {
      await connection.getAccountInfo(investorBQuoteAccount);
    } catch {
      const tx = new Transaction().add(
        createAssociatedTokenAccountInstruction(
          deployer.publicKey,
          investorBQuoteAccount,
          investorB.publicKey,
          quoteMint,
          TOKEN_PROGRAM_ID
        )
      );
      await sendAndConfirmTransaction(connection, tx, [deployer]);
    }

    try {
      await connection.getAccountInfo(creatorQuoteAccount);
    } catch {
      const tx = new Transaction().add(
        createAssociatedTokenAccountInstruction(
          deployer.publicKey,
          creatorQuoteAccount,
          creator.publicKey,
          quoteMint,
          TOKEN_PROGRAM_ID
        )
      );
      await sendAndConfirmTransaction(connection, tx, [deployer]);
    }

    // Investor accounts for distribution
    const investorAccounts = [
      {
        investor: investorA.publicKey,
        lockedAmount: new BN(60),
      },
      {
        investor: investorB.publicKey,
        lockedAmount: new BN(40),
      },
    ];

    // Distribute fees
    const distributeTx = await honoraryProgram.methods
      .distributeFees(investorAccounts)
      .accountsPartial({
        caller: caller.publicKey,
        policy: policyPda,
        progress: progressPda,
        authorityPda,
        creator: creator.publicKey,
        creatorQuoteAccount,
        quoteMint,
        quoteTreasury: treasuryPda,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts([
        {
          pubkey: investorAQuoteAccount,
          isSigner: false,
          isWritable: true,
        },
        {
          pubkey: investorBQuoteAccount,
          isSigner: false,
          isWritable: true,
        },
      ])
      .transaction();

    const distributeSig = await sendAndConfirmTransaction(connection, distributeTx as any, [caller]);
    console.log("✅ Distribute fees transaction:", distributeSig);

    // Verify distributions
    const investorABalance = await connection.getTokenAccountBalance(investorAQuoteAccount);
    const investorBBalance = await connection.getTokenAccountBalance(investorBQuoteAccount);
    const creatorBalance = await connection.getTokenAccountBalance(creatorQuoteAccount);
    const treasuryBalance = await connection.getTokenAccountBalance(treasuryPda);

    console.log("✅ Investor A balance:", investorABalance.value.amount);
    console.log("✅ Investor B balance:", investorBBalance.value.amount);
    console.log("✅ Creator balance:", creatorBalance.value.amount);
    console.log("✅ Treasury remaining:", treasuryBalance.value.amount);

    // Verify progress updated
    const finalProgress = await honoraryProgram.account.progress.fetch(progressPda);
    console.log("✅ Progress cursor:", finalProgress.cursor);
    console.log("✅ Progress day distributed:", finalProgress.dayDistributed.toString());
    expect(finalProgress.cursor).to.equal(investorAccounts.length);
    expect(finalProgress.dayDistributed.eq(progressAccount.dayClaimed)).to.be.true;
  });
});
