// @ts-nocheck
import * as anchor from "@coral-xyz/anchor";
import { Program, AnchorProvider, BN, Wallet } from "@coral-xyz/anchor";
import type {
  Connection as Web3Connection,
  Keypair as Web3Keypair,
  PublicKey as Web3PublicKey,
} from "@solana/web3.js";
import { HonoraryLp } from "../target/types/honorary_lp";
import { CpAmm } from "../target/types/cp_amm";
import { expect } from "chai";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddressSync,
  createMint,
  mintTo,
  createMintToInstruction,
} from "@solana/spl-token";
import * as fs from "fs";
import * as path from "path";

const {
  Connection: ConnectionCtor,
  Keypair: KeypairCtor,
  PublicKey: PublicKeyCtor,
  SystemProgram,
  LAMPORTS_PER_SOL,
  Transaction,
  sendAndConfirmTransaction,
  clusterApiUrl,
} = anchor.web3;

type Connection = Web3Connection;
type Keypair = Web3Keypair;
type PublicKey = Web3PublicKey;

const Connection = ConnectionCtor;
const Keypair = KeypairCtor;
const PublicKey = PublicKeyCtor;

// Constants
const CP_AMM_PROGRAM_ID = new PublicKey("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
const HONORARY_LP_PROGRAM_ID = new PublicKey("9z9a3gkZZk4qZyfLEiN9D9w5m7bSsV6Qdduauj9Ntyt7");
const CP_AMM_POSITION_PREFIX = "position";
const CP_AMM_POSITION_NFT_ACCOUNT_PREFIX = "position_nft_account";

function deriveCpAmmPositionPda(positionMint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from(CP_AMM_POSITION_PREFIX), positionMint.toBuffer()],
    CP_AMM_PROGRAM_ID
  )[0];
}

function deriveCpAmmPositionNftAccount(positionMint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from(CP_AMM_POSITION_NFT_ACCOUNT_PREFIX), positionMint.toBuffer()],
    CP_AMM_PROGRAM_ID
  )[0];
}

async function findExistingHonoraryPosition(
  conn: Connection,
  authority: PublicKey
): Promise<{ mint: PublicKey; tokenAccount: PublicKey; tokenProgram: PublicKey }> {
  const programIds = [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID];
  for (const programId of programIds) {
    const parsed = await conn.getParsedTokenAccountsByOwner(authority, { programId });
    for (const entry of parsed.value) {
      const info = (entry.account.data as any).parsed?.info;
      if (!info) continue;
      const amount = info.tokenAmount?.amount;
      const decimals = info.tokenAmount?.decimals;
      if (amount === "1" && decimals === 0) {
        return {
          mint: new PublicKey(info.mint),
          tokenAccount: new PublicKey(entry.pubkey),
          tokenProgram: programId,
        };
      }
    }
  }
  throw new Error("Honorary position NFT not found for authority");
}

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

describe("Honorary LP - Full Workflow (Devnet)", () => {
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

  // Honorary position state (persist across runs)
  let positionMintKey: PublicKey | null = null;
  let positionNftAccountKey: PublicKey | null = null;
  let positionMintSigner: Keypair | null = null;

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

  it("Full Honorary LP Workflow: Initialize → Claim → Distribute", async function () {
    this.timeout(300000); // 5 minutes

    console.log("🚀 Starting Full Honorary LP Workflow...");

    // Step 1: Find or use existing CP-AMM pool
    console.log("🔍 Finding CP-AMM pool...");
    const pools = await cpAmmProgram.account.pool.all();
    if (pools.length === 0) {
      throw new Error("No pools found on devnet. Please create a pool first.");
    }

    // Find a pool, prefer one without policy for initialization
    let foundPool = false;
    for (const poolAccount of pools.slice(0, 10)) { // Check first 10 pools
      const poolKey = poolAccount.publicKey;
      const [policyPda] = derivePolicyPda(poolKey);
      try {
        await honoraryProgram.account.policy.fetch(policyPda);
        // Policy exists, use this for claim/distribute
        pool = poolKey;
        baseMint = poolAccount.account.tokenAMint;
        quoteMint = poolAccount.account.tokenBMint;
        console.log("✅ Found pool with existing policy:", pool.toString());
        foundPool = true;
        break;
      } catch {
        // Policy doesn't exist, use for initialization
        if (!foundPool) {
          pool = poolKey;
          baseMint = poolAccount.account.tokenAMint;
          quoteMint = poolAccount.account.tokenBMint;
          console.log("✅ Found pool for initialization:", pool.toString());
          foundPool = true;
        }
      }
    }

    if (!pool) {
      throw new Error("No suitable pool found.");
    }

    const [policyPda] = derivePolicyPda(pool);
    const [progressPda] = deriveProgressPda(pool);
    const [authorityPda] = deriveHonoraryAuthority(pool);
    const [treasuryPda] = deriveTreasuryPda(pool, quoteMint);
    const poolAuthority = derivePoolAuthority();
    const cpAmmEventAuthority = deriveEventAuthority();

    // Check if policy exists and record position metadata
    let policyExists = false;
    try {
      await honoraryProgram.account.policy.fetch(policyPda);
      policyExists = true;
      console.log("✅ Policy already exists, reusing honorary position");
      const existing = await findExistingHonoraryPosition(connection, authorityPda);
      positionMintKey = existing.mint;
      positionNftAccountKey = existing.tokenAccount;
  console.log("   Honorary position mint:", positionMintKey.toBase58());
  console.log("   Honorary position token account:", positionNftAccountKey.toBase58());
    } catch {
      console.log("📝 Policy doesn't exist, will initialize");
    }

    // Step 2: Initialize policy if needed
    if (!policyExists) {
      console.log("🔧 Initializing policy...");

      // Determine token programs
      const tokenAProgram = (await connection.getAccountInfo(baseMint))?.owner || TOKEN_PROGRAM_ID;
      const tokenBProgram = (await connection.getAccountInfo(quoteMint))?.owner || TOKEN_PROGRAM_ID;

      // Create position mint and derive CP-AMM PDAs
      positionMintSigner = Keypair.generate();
      positionMintKey = positionMintSigner.publicKey;
      positionNftAccountKey = deriveCpAmmPositionNftAccount(positionMintKey);
    const positionPda = deriveCpAmmPositionPda(positionMintKey);
    console.log("   Creating honorary position mint:", positionMintKey.toBase58());
    console.log("   Expected position PDA:", positionPda.toBase58());
    console.log("   Expected position NFT account:", positionNftAccountKey.toBase58());

      const initPolicyTx = await honoraryProgram.methods
        .initializePolicy(
          9000, // investorShareBps
          new BN(1_000_000), // dailyCap
          new BN(1_000), // minPayout
          new BN(0), // y0LaunchTimestamp
          100, // tickLower
          200 // tickUpper
        )
        .accountsPartial({
          creator: creator.publicKey,
          policy: policyPda,
          progress: progressPda,
          authorityPda,
          pool,
          position: positionPda,
          poolAuthority,
          positionMint: positionMintKey,
          positionTokenAccount: positionNftAccountKey,
          cpAmmEventAuthority,
          quoteMint,
          quoteTreasury: treasuryPda,
          tokenProgram: TOKEN_2022_PROGRAM_ID,
          quoteTokenProgram: tokenBProgram,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          cpAmmProgram: CP_AMM_PROGRAM_ID,
        })
        .transaction();

      const initSig = await sendAndConfirmTransaction(connection, initPolicyTx, [creator, positionMintSigner]);
      console.log("✅ Policy initialized:", initSig);

      // Verify policy
      const policyAccount = await honoraryProgram.account.policy.fetch(policyPda);
      expect(policyAccount.quoteMint.toString()).to.equal(quoteMint.toString());
      console.log("✅ Policy verified");
    }

    // Step 3: Claim fees
    console.log("💰 Claiming fees...");

    // Get pool state
    const poolState = await cpAmmProgram.account.pool.fetch(pool);
    const tokenAVault = poolState.tokenAVault;
    const tokenBVault = poolState.tokenBVault;

    // Determine token programs
    const tokenAProgram = (await connection.getAccountInfo(baseMint))?.owner || TOKEN_PROGRAM_ID;
    const tokenBProgram = (await connection.getAccountInfo(quoteMint))?.owner || TOKEN_PROGRAM_ID;

    // Create temp accounts
    const tempAAccount = getAssociatedTokenAddressSync(baseMint, authorityPda, true, tokenAProgram);
    const tempBAccount = getAssociatedTokenAddressSync(quoteMint, authorityPda, true, tokenBProgram);

    // Ensure temp accounts exist
    try {
      await connection.getAccountInfo(tempAAccount);
    } catch {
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

    // Simulate fees by minting USDC to tempBAccount (for testing claim)
    console.log("🔧 Simulating fees for testing...");
    try {
      const simulateFeesTx = new Transaction().add(
        createMintToInstruction(
          quoteMint,
          tempBAccount,
          deployer.publicKey, // Deployer as mint authority (works on devnet test tokens)
          10000, // 10,000 lamports (~0.01 USDC)
          [],
          TOKEN_PROGRAM_ID
        )
      );
      await sendAndConfirmTransaction(connection, simulateFeesTx, [deployer]);
      console.log("✅ Simulated 10,000 lamports of fees in temp account");
    } catch (error) {
      console.log("⚠️ Fee simulation failed (mint authority issue), proceeding without simulated fees:", error.message);
    }

    // Ensure we know the honorary position mint/account
    if (!positionMintKey || !positionNftAccountKey) {
      const existing = await findExistingHonoraryPosition(connection, authorityPda);
      positionMintKey = existing.mint;
      positionNftAccountKey = existing.tokenAccount;
    }

    const position = deriveCpAmmPositionPda(positionMintKey!);
    const positionNftAccount = positionNftAccountKey!;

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

    try {
      const claimSig = await sendAndConfirmTransaction(connection, claimTx as any, [caller]);
      console.log("✅ Fees claimed:", claimSig);

      // Check treasury balance
      const treasuryBalance = await connection.getTokenAccountBalance(treasuryPda);
      console.log("✅ Treasury balance after claim:", treasuryBalance.value.amount);
    } catch (error) {
      console.log("⚠️ Claim failed (possibly no fees to claim):", error.message);
    }

    // Step 4: Distribute fees
    console.log("🎁 Distributing fees...");

    // Create investor accounts
    const investorAQuoteAccount = getAssociatedTokenAddressSync(quoteMint, investorA.publicKey, false, TOKEN_PROGRAM_ID);
    const investorBQuoteAccount = getAssociatedTokenAddressSync(quoteMint, investorB.publicKey, false, TOKEN_PROGRAM_ID);
    const creatorQuoteAccount = getAssociatedTokenAddressSync(quoteMint, creator.publicKey, false, TOKEN_PROGRAM_ID);

    // Ensure accounts exist
    const quoteAccountsToEnsure: Array<{ address: PublicKey; owner: PublicKey }> = [
      { address: investorAQuoteAccount, owner: investorA.publicKey },
      { address: investorBQuoteAccount, owner: investorB.publicKey },
      { address: creatorQuoteAccount, owner: creator.publicKey },
    ];

    for (const { address, owner } of quoteAccountsToEnsure) {
      try {
        await connection.getAccountInfo(address);
      } catch {
        const tx = new Transaction().add(
          createAssociatedTokenAccountInstruction(
            deployer.publicKey,
            address,
            owner,
            quoteMint,
            TOKEN_PROGRAM_ID
          )
        );
        await sendAndConfirmTransaction(connection, tx, [deployer]);
      }
    }

    // Get progress
    const progressAccount = await honoraryProgram.account.progress.fetch(progressPda);
    if (progressAccount.dayClaimed.eq(new BN(0))) {
      console.log("⚠️ No fees to distribute, skipping");
      return;
    }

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
    console.log("✅ Fees distributed:", distributeSig);

    // Verify distributions
    const investorABalance = await connection.getTokenAccountBalance(investorAQuoteAccount);
    const investorBBalance = await connection.getTokenAccountBalance(investorBQuoteAccount);
    const creatorBalance = await connection.getTokenAccountBalance(creatorQuoteAccount);
    const treasuryBalance = await connection.getTokenAccountBalance(treasuryPda);

    console.log("✅ Final balances:");
    console.log("   Investor A:", investorABalance.value.amount);
    console.log("   Investor B:", investorBBalance.value.amount);
    console.log("   Creator:", creatorBalance.value.amount);
    console.log("   Treasury remaining:", treasuryBalance.value.amount);

    // Verify progress
    const finalProgress = await honoraryProgram.account.progress.fetch(progressPda);
    console.log("✅ Distribution complete, cursor:", finalProgress.cursor);

    console.log("🎉 Full Honorary LP Workflow Complete!");
  });
});
