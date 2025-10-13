import { AnchorProvider, Program } from "@coral-xyz/anchor";
import BN from "bn.js";
import { expect } from "chai";
import {
  AccountLayout,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createMintToInstruction,
} from "@solana/spl-token";
import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { ProgramTestContext } from "solana-bankrun";
import HonoraryIdl from "../target/idl/honorary_lp.json";
import { HonoraryLp } from "../target/types/honorary_lp";
import {
  CP_AMM_PROGRAM_ID,
  MAX_SQRT_PRICE,
  MIN_LP_AMOUNT,
  MIN_SQRT_PRICE,
  CreateConfigParams,
  createConfigIx,
  createToken,
  deriveHonoraryAuthority,
  derivePolicyAddress,
  derivePoolAuthority,
  derivePositionAddress,
  derivePositionNftAccount,
  deriveProgressAddress,
  deriveTreasuryAddress,
  generateKpAndFund,
  getOrCreateAssociatedTokenAccount,
  getPool,
  initializePool,
  mintSplTokenTo,
  randomID,
  startTest,
  transferSol,
} from "./bankrun-utils";
import { createCpAmmProgram } from "./bankrun-utils/cpAmm";

// Define StreamflowStream struct for Borsh serialization in tests
interface StreamflowStream {
  magic: BN;
  version: number;
  created_at: BN;
  amount_withdrawn: BN;
  canceled_at: BN;
  end_time: BN;
  last_withdrawn_at: BN;
  sender: PublicKey;
  sender_tokens: PublicKey;
  recipient: PublicKey;
  recipient_tokens: PublicKey;
  mint: PublicKey;
  escrow_tokens: PublicKey;
  streamflow_treasury: PublicKey;
  streamflow_treasury_tokens: PublicKey;
  streamflow_fee_total: BN;
  streamflow_fee_withdrawn: BN;
  streamflow_fee_percent: number;
  partner: PublicKey;
  partner_tokens: PublicKey;
  partner_fee_total: BN;
  partner_fee_withdrawn: BN;
  partner_fee_percent: number;
  ix: CreateParams;
  ix_padding: Uint8Array;
  closed: boolean;
  current_pause_start: BN;
  pause_cumulative: BN;
  last_rate_change_time: BN;
  funds_unlocked_at_last_rate_change: BN;
}

interface CreateParams {
  start_time: BN;
  net_amount_deposited: BN;
  period: BN;
  amount_per_period: BN;
  cliff: BN;
  cliff_amount: BN;
  cancelable_by_sender: boolean;
  cancelable_by_recipient: boolean;
  automatic_withdrawal: boolean;
  transferable_by_sender: boolean;
  transferable_by_recipient: boolean;
  can_topup: boolean;
  stream_name: Uint8Array;
  withdraw_frequency: BN;
  ghost: number;
  pausable: boolean;
  can_update_rate: boolean;
}

// Function to serialize StreamflowStream using Borsh (manual for test)
function serializeStreamflowStream(stream: StreamflowStream): Buffer {
  // Calculate buffer size - this needs to be exact
  // Let's use a large buffer and see what happens, then adjust
  const buffer = Buffer.alloc(2000); // Large buffer to accommodate full struct
  let offset = 0;

  // Anchor discriminator (8 bytes, all zeros for simplicity)
  buffer.fill(0, offset, offset + 8);
  offset += 8;

  // magic: u64
  buffer.writeBigUInt64LE(BigInt(stream.magic.toString()), offset);
  offset += 8;

  // version: u8
  buffer.writeUInt8(stream.version, offset);
  offset += 1;

  // created_at: u64
  buffer.writeBigUInt64LE(BigInt(stream.created_at.toString()), offset);
  offset += 8;

  // amount_withdrawn: u64
  buffer.writeBigUInt64LE(BigInt(stream.amount_withdrawn.toString()), offset);
  offset += 8;

  // canceled_at: u64
  buffer.writeBigUInt64LE(BigInt(stream.canceled_at.toString()), offset);
  offset += 8;

  // end_time: u64
  buffer.writeBigUInt64LE(BigInt(stream.end_time.toString()), offset);
  offset += 8;

  // last_withdrawn_at: u64
  buffer.writeBigUInt64LE(BigInt(stream.last_withdrawn_at.toString()), offset);
  offset += 8;

  // sender: Pubkey
  stream.sender.toBuffer().copy(buffer, offset);
  offset += 32;

  // sender_tokens: Pubkey
  stream.sender_tokens.toBuffer().copy(buffer, offset);
  offset += 32;

  // recipient: Pubkey
  stream.recipient.toBuffer().copy(buffer, offset);
  offset += 32;

  // recipient_tokens: Pubkey
  stream.recipient_tokens.toBuffer().copy(buffer, offset);
  offset += 32;

  // mint: Pubkey
  stream.mint.toBuffer().copy(buffer, offset);
  offset += 32;

  // escrow_tokens: Pubkey
  stream.escrow_tokens.toBuffer().copy(buffer, offset);
  offset += 32;

  // streamflow_treasury: Pubkey
  stream.streamflow_treasury.toBuffer().copy(buffer, offset);
  offset += 32;

  // streamflow_treasury_tokens: Pubkey
  stream.streamflow_treasury_tokens.toBuffer().copy(buffer, offset);
  offset += 32;

  // streamflow_fee_total: u64
  buffer.writeBigUInt64LE(BigInt(stream.streamflow_fee_total.toString()), offset);
  offset += 8;

  // streamflow_fee_withdrawn: u64
  buffer.writeBigUInt64LE(BigInt(stream.streamflow_fee_withdrawn.toString()), offset);
  offset += 8;

  // streamflow_fee_percent: f32
  buffer.writeFloatLE(stream.streamflow_fee_percent, offset);
  offset += 4;

  // partner: Pubkey
  stream.partner.toBuffer().copy(buffer, offset);
  offset += 32;

  // partner_tokens: Pubkey
  stream.partner_tokens.toBuffer().copy(buffer, offset);
  offset += 32;

  // partner_fee_total: u64
  buffer.writeBigUInt64LE(BigInt(stream.partner_fee_total.toString()), offset);
  offset += 8;

  // partner_fee_withdrawn: u64
  buffer.writeBigUInt64LE(BigInt(stream.partner_fee_withdrawn.toString()), offset);
  offset += 8;

  // partner_fee_percent: f32
  buffer.writeFloatLE(stream.partner_fee_percent, offset);
  offset += 4;

  // ix: CreateParams - serialize the CreateParams struct
  // start_time: u64
  buffer.writeBigUInt64LE(BigInt(stream.ix.start_time.toString()), offset);
  offset += 8;

  // net_amount_deposited: u64
  buffer.writeBigUInt64LE(BigInt(stream.ix.net_amount_deposited.toString()), offset);
  offset += 8;

  // period: u64
  buffer.writeBigUInt64LE(BigInt(stream.ix.period.toString()), offset);
  offset += 8;

  // amount_per_period: u64
  buffer.writeBigUInt64LE(BigInt(stream.ix.amount_per_period.toString()), offset);
  offset += 8;

  // cliff: u64
  buffer.writeBigUInt64LE(BigInt(stream.ix.cliff.toString()), offset);
  offset += 8;

  // cliff_amount: u64
  buffer.writeBigUInt64LE(BigInt(stream.ix.cliff_amount.toString()), offset);
  offset += 8;

  // cancelable_by_sender: bool
  buffer.writeUInt8(stream.ix.cancelable_by_sender ? 1 : 0, offset);
  offset += 1;

  // cancelable_by_recipient: bool
  buffer.writeUInt8(stream.ix.cancelable_by_recipient ? 1 : 0, offset);
  offset += 1;

  // automatic_withdrawal: bool
  buffer.writeUInt8(stream.ix.automatic_withdrawal ? 1 : 0, offset);
  offset += 1;

  // transferable_by_sender: bool
  buffer.writeUInt8(stream.ix.transferable_by_sender ? 1 : 0, offset);
  offset += 1;

  // transferable_by_recipient: bool
  buffer.writeUInt8(stream.ix.transferable_by_recipient ? 1 : 0, offset);
  offset += 1;

  // can_topup: bool
  buffer.writeUInt8(stream.ix.can_topup ? 1 : 0, offset);
  offset += 1;

  // stream_name: [u8; 64]
  buffer.set(stream.ix.stream_name, offset);
  offset += 64;

  // withdraw_frequency: u64
  buffer.writeBigUInt64LE(BigInt(stream.ix.withdraw_frequency.toString()), offset);
  offset += 8;

  // ghost: u32
  buffer.writeUInt32LE(stream.ix.ghost, offset);
  offset += 4;

  // pausable: bool
  buffer.writeUInt8(stream.ix.pausable ? 1 : 0, offset);
  offset += 1;

  // can_update_rate: bool
  buffer.writeUInt8(stream.ix.can_update_rate ? 1 : 0, offset);
  offset += 1;

  // ix_padding: Vec<u8> - Borsh vec: length (u32) + data
  const paddingLen = stream.ix_padding.length;
  buffer.writeUInt32LE(paddingLen, offset);
  offset += 4;
  buffer.set(stream.ix_padding, offset);
  offset += paddingLen;

  // closed: bool
  buffer.writeUInt8(stream.closed ? 1 : 0, offset);
  offset += 1;

  // current_pause_start: u64
  buffer.writeBigUInt64LE(BigInt(stream.current_pause_start.toString()), offset);
  offset += 8;

  // pause_cumulative: u64
  buffer.writeBigUInt64LE(BigInt(stream.pause_cumulative.toString()), offset);
  offset += 8;

  // last_rate_change_time: u64
  buffer.writeBigUInt64LE(BigInt(stream.last_rate_change_time.toString()), offset);
  offset += 8;

  // funds_unlocked_at_last_rate_change: u64
  buffer.writeBigUInt64LE(BigInt(stream.funds_unlocked_at_last_rate_change.toString()), offset);
  offset += 8;

  return buffer.slice(0, offset);
}

// Function to create a mock StreamflowStream for testing
function createMockStreamflowStream(
  deposited: BN,
  withdrawn: BN,
  recipient: PublicKey,
  sender: PublicKey = Keypair.generate().publicKey, // Mock sender
  mint: PublicKey = Keypair.generate().publicKey // Mock mint
): StreamflowStream {
  const mockPubkey = Keypair.generate().publicKey;
  const mockTokenAccount = Keypair.generate().publicKey;

  return {
    magic: new BN(0), // Magic bytes
    version: 1, // Version
    created_at: new BN(Math.floor(Date.now() / 1000)), // Current timestamp
    amount_withdrawn: withdrawn,
    canceled_at: new BN(0), // Not canceled
    end_time: new BN(Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60), // Future
    last_withdrawn_at: new BN(0),
    sender,
    sender_tokens: mockTokenAccount,
    recipient,
    recipient_tokens: mockTokenAccount,
    mint,
    escrow_tokens: mockTokenAccount,
    streamflow_treasury: mockPubkey,
    streamflow_treasury_tokens: mockTokenAccount,
    streamflow_fee_total: new BN(0),
    streamflow_fee_withdrawn: new BN(0),
    streamflow_fee_percent: 0.0,
    partner: mockPubkey,
    partner_tokens: mockTokenAccount,
    partner_fee_total: new BN(0),
    partner_fee_withdrawn: new BN(0),
    partner_fee_percent: 0.0,
    ix: {
      start_time: new BN(0), // Past
      net_amount_deposited: deposited,
      period: new BN(86400), // Daily
      amount_per_period: new BN(1000), // Some amount
      cliff: new BN(0),
      cliff_amount: new BN(0),
      cancelable_by_sender: false,
      cancelable_by_recipient: false,
      automatic_withdrawal: false,
      transferable_by_sender: false,
      transferable_by_recipient: false,
      can_topup: false,
      stream_name: new Uint8Array(64).fill(0), // Empty name
      withdraw_frequency: new BN(86400),
      ghost: 0,
      pausable: false,
      can_update_rate: false,
    },
    ix_padding: new Uint8Array(0), // Empty padding
    closed: false,
    current_pause_start: new BN(0),
    pause_cumulative: new BN(0),
    last_rate_change_time: new BN(0),
    funds_unlocked_at_last_rate_change: new BN(0),
  };
}

const INVESTOR_SHARE_BPS = 9_000;
const DAILY_CAP = new BN(1_000_000);
const MIN_PAYOUT = new BN(1_000);
const CLAIM_AMOUNT = 1_000_000;
const INVESTOR_A_LOCKED = new BN(60);
const INVESTOR_B_LOCKED = new BN(40);
const TICK_LOWER = 100;
const TICK_UPPER = 200;
const Y0_TOTAL = INVESTOR_A_LOCKED.add(INVESTOR_B_LOCKED);
const STREAMFLOW_PROGRAM_ID = new PublicKey("strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m");

describe("Create -> Initialize -> Claim -> Distribute (bankrun)", () => {
  let context: ProgramTestContext;
  let honoraryProgram: Program<HonoraryLp>;
  let provider: AnchorProvider;

  before(async () => {
    // Suppress verbose Solana runtime logs
    process.env.RUST_LOG = 'error';

    const root = Keypair.generate();
    context = await startTest(root);
    const cpAmmProgram = createCpAmmProgram();
    provider = cpAmmProgram.provider as AnchorProvider;
    honoraryProgram = new Program<HonoraryLp>(
      HonoraryIdl as HonoraryLp,
      provider
    );
  });

  it("spins up a pool and runs the full honorary flow", async () => {
    console.log("\n=== STARTING HONORARY FEE MODULE TEST ===");
    console.log("Test Flow: Create Pool → Initialize Policy → Claim Fees → Distribute Fees\n");

    const banksClient = context.banksClient;
    const payer = Keypair.fromSecretKey(context.payer.secretKey);

    const sendTx = async (
      tx: any,
      signers: Keypair[],
      label: string
    ) => {
      const [blockhash] = await banksClient.getLatestBlockhash();
      console.log(`[${label}] blockhash`, blockhash);
      tx.recentBlockhash = blockhash;
      tx.sign(...signers);
      await banksClient.processTransaction(tx as any);
      console.log(`[${label}] processed`);
    };

    console.log("🔑 Payer public key:", payer.publicKey.toString());

    const deployerSecret = [113, 112, 170, 134, 167, 223, 244, 207, 71, 175, 153, 224, 94, 178, 129, 71, 106, 246, 42, 188, 126, 194, 175, 33, 250, 94, 147, 192, 196, 111, 226, 185, 176, 131, 242, 164, 244, 228, 160, 50, 81, 171, 211, 4, 239, 100, 117, 247, 145, 30, 129, 134, 140, 109, 64, 39, 220, 81, 20, 164, 235, 205, 184, 16];
    const admin = Keypair.fromSecretKey(new Uint8Array(deployerSecret));
    console.log("👑 Admin public key:", admin.publicKey.toString());
    await transferSol(banksClient, payer, admin.publicKey, new BN(LAMPORTS_PER_SOL));
    const creator = await generateKpAndFund(banksClient, payer);
    const caller = await generateKpAndFund(banksClient, payer);
    const investorA = await generateKpAndFund(banksClient, payer);
    const investorB = await generateKpAndFund(banksClient, payer);

    console.log("💰 Created test accounts:");
    console.log("  - Creator:", creator.publicKey.toString());
    console.log("  - Caller:", caller.publicKey.toString());
    console.log("  - Investor A:", investorA.publicKey.toString());
    console.log("  - Investor B:", investorB.publicKey.toString());

    console.log("\n🏦 Creating tokens and minting initial supply...");
    const tokenAMint = await createToken(
      banksClient,
      payer,
      payer.publicKey
    );
    const tokenBMint = await createToken(
      banksClient,
      payer,
      payer.publicKey
    );

    await mintSplTokenTo(
      banksClient,
      payer,
      tokenAMint,
      payer,
      creator.publicKey
    );
    await mintSplTokenTo(
      banksClient,
      payer,
      tokenBMint,
      payer,
      creator.publicKey
    );
    console.log("✅ Tokens created and minted to creator");

    console.log("\n🏗️  Setting up CP-AMM pool configuration...");
    const createConfigParams: CreateConfigParams = {
      poolFees: {
        baseFee: {
          cliffFeeNumerator: new BN(2_500_000),
          numberOfPeriod: 0,
          reductionFactor: new BN(0),
          periodFrequency: new BN(0),
          feeSchedulerMode: 0,
        },
        padding: [],
        dynamicFee: null,
      },
      sqrtMinPrice: MIN_SQRT_PRICE,
      sqrtMaxPrice: MAX_SQRT_PRICE,
      vaultConfigKey: PublicKey.default,
      poolCreatorAuthority: creator.publicKey,
      activationType: 0,
      collectFeeMode: 0,
    };

    const configIndex = new BN(randomID());
    console.log("👑 Admin public key:", admin.publicKey.toString());
    const config = await createConfigIx(
      banksClient,
      admin,
      configIndex,
      createConfigParams
    );

    console.log("\n🌊 Initializing CP-AMM liquidity pool...");
    const sqrtPrice = MIN_SQRT_PRICE.muln(2);
    const { pool } = await initializePool(banksClient, {
      config,
      tokenAMint,
      tokenBMint,
      payer: creator,
      creator: creator.publicKey,
      liquidity: MIN_LP_AMOUNT,
      sqrtPrice,
      activationPoint: null,
    });
    console.log("✅ Pool initialized:", pool.toString());

    console.log("\n🎯 Setting up Honorary Fee Module...");
    console.log("Configuration:");
    console.log("  - Investor Share:", INVESTOR_SHARE_BPS / 100, "%");
    console.log("  - Daily Cap:", DAILY_CAP.toString(), "tokens");
    console.log("  - Min Payout:", MIN_PAYOUT.toString(), "tokens");
    console.log("  - Total Locked:", Y0_TOTAL.toString(), "tokens");
    console.log("  - Price Range: ticks", TICK_LOWER, "to", TICK_UPPER);

    const [policyPda, policyBump] = derivePolicyAddress(pool);
    const [progressPda] = deriveProgressAddress(pool);
    const [authorityPda] = deriveHonoraryAuthority(pool);
    const [treasuryPda] = deriveTreasuryAddress(pool, tokenBMint);
    console.log("🏦 Treasury PDA:", treasuryPda.toString());
    const poolAuthority = derivePoolAuthority();
    const [cpAmmEventAuthority] = PublicKey.findProgramAddressSync(
      [Buffer.from("__event_authority")],
      CP_AMM_PROGRAM_ID
    );

    const positionMint = Keypair.generate();
    const positionAccount = derivePositionAddress(positionMint.publicKey);
    const positionNftAccount = derivePositionNftAccount(positionMint.publicKey);

    console.log("\n📋 Initializing Honorary Policy...");
    const initPolicyTx = await honoraryProgram.methods
      .initializePolicy(
        INVESTOR_SHARE_BPS,
        DAILY_CAP,
        MIN_PAYOUT,
        new BN(0),
        Y0_TOTAL,
        TICK_LOWER,
        TICK_UPPER
      )
      .accountsPartial({
        creator: creator.publicKey,
        policy: policyPda,
        progress: progressPda,
        authorityPda,
        pool,
        position: positionAccount,
        poolAuthority,
        positionMint: positionMint.publicKey,
        positionTokenAccount: positionNftAccount,
        cpAmmEventAuthority,
        quoteMint: tokenBMint,
        quoteTreasury: treasuryPda,
        streamflowProgram: STREAMFLOW_PROGRAM_ID,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        quoteTokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        cpAmmProgram: CP_AMM_PROGRAM_ID,
      })
      .transaction();

    await sendTx(initPolicyTx, [creator, positionMint], "initializePolicy");
    console.log("✅ Policy initialized successfully");

    const policyAccountInfo = await banksClient.getAccount(policyPda);
    const policyState = honoraryProgram.coder.accounts.decode(
      "policy",
      Buffer.from(policyAccountInfo.data)
    );
    expect(policyState.bump).to.equal(policyBump);
    expect(policyState.quoteMint.toString()).to.equal(tokenBMint.toString());
    console.log("✅ Policy validation passed");

    console.log("\n💰 Setting up fee claiming infrastructure...");
    const poolState = await getPool(banksClient, pool);
    const tokenAVault = poolState.tokenAVault;
    const tokenBVault = poolState.tokenBVault;

    const tokenAProgram = (await banksClient.getAccount(tokenAMint)).owner;
    const tokenBProgram = (await banksClient.getAccount(tokenBMint)).owner;

    const tempAAccount = await getOrCreateAssociatedTokenAccount(
      banksClient,
      payer,
      tokenAMint,
      authorityPda,
      tokenAProgram
    );
    const tempBAccount = await getOrCreateAssociatedTokenAccount(
      banksClient,
      payer,
      tokenBMint,
      authorityPda,
      tokenBProgram
    );

    console.log("\n🧾 First fee claim (setup - should claim 0)...");
    const claimSetupTx = await honoraryProgram.methods
      .claimFees()
      .accountsPartial({
        caller: caller.publicKey,
        policy: policyPda,
        progress: progressPda,
        authorityPda,
        pool,
        position: positionAccount,
        positionNftAccount,
        poolAuthority,
        tokenAVault,
        tokenBVault,
        tokenAMint,
        tokenBMint,
        quoteMint: tokenBMint,
        quoteTreasury: treasuryPda,
        tempAAccount,
        tempBAccount,
        tokenAProgram,
        tokenBProgram,
        streamflowProgram: STREAMFLOW_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        cpAmmProgram: CP_AMM_PROGRAM_ID,
        cpAmmEventAuthority,
      })
      .transaction();

    await sendTx(claimSetupTx, [caller], "claimFees-setup");

    console.log("\n💸 Minting test tokens to simulate trading fees...");
    const mintToTempTx = new Transaction().add(
      createMintToInstruction(
        tokenBMint,
        tempBAccount,
        payer.publicKey,
        CLAIM_AMOUNT
      )
    );
    await sendTx(mintToTempTx, [payer], "mintToTemp");
    console.log("✅ Minted", CLAIM_AMOUNT, "tokens to simulate fees");

    console.log("\n🧾 Second fee claim (with actual fees)...");
    const claimTx = await honoraryProgram.methods
      .claimFees()
      .accountsPartial({
        caller: caller.publicKey,
        policy: policyPda,
        progress: progressPda,
        authorityPda,
        pool,
        position: positionAccount,
        positionNftAccount,
        poolAuthority,
        tokenAVault,
        tokenBVault,
        tokenAMint,
        tokenBMint,
        quoteMint: tokenBMint,
        quoteTreasury: treasuryPda,
        tempAAccount,
        tempBAccount,
        tokenAProgram,
        tokenBProgram,
        streamflowProgram: STREAMFLOW_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        cpAmmProgram: CP_AMM_PROGRAM_ID,
        cpAmmEventAuthority,
      })
      .transaction();

    await sendTx(claimTx, [caller], "claimFees");

    const treasuryInfo = await banksClient.getAccount(treasuryPda);
    const treasuryAmount = Number(
      AccountLayout.decode(Buffer.from(treasuryInfo.data)).amount
    );
    console.log("💰 Treasury amount after claim:", treasuryAmount);
    expect(treasuryAmount).to.equal(CLAIM_AMOUNT);

    const progressInfo = await banksClient.getAccount(progressPda);
    const progressState = honoraryProgram.coder.accounts.decode(
      "progress",
      Buffer.from(progressInfo.data)
    );
    expect(progressState.dayClaimed.toNumber()).to.equal(CLAIM_AMOUNT);
    console.log("✅ Fee claim successful -", CLAIM_AMOUNT, "tokens collected");

    console.log("\n🔗 Setting up Streamflow accounts for investors...");
    console.log("Creating mock Streamflow vesting accounts:");
    console.log("  - Investor A: locked =", INVESTOR_A_LOCKED.toString(), "tokens");
    console.log("  - Investor B: locked =", INVESTOR_B_LOCKED.toString(), "tokens");

    const creatorQuoteAccount = await getOrCreateAssociatedTokenAccount(
      banksClient,
      payer,
      tokenBMint,
      creator.publicKey
    );
    const creatorQuoteAccountInfoBefore = AccountLayout.decode(
      (await banksClient.getAccount(creatorQuoteAccount)).data
    );
    const creatorQuoteBalanceBefore = Number(
      creatorQuoteAccountInfoBefore.amount
    );
    const investorAQuoteAccount = await getOrCreateAssociatedTokenAccount(
      banksClient,
      payer,
      tokenBMint,
      investorA.publicKey
    );
    const investorBQuoteAccount = await getOrCreateAssociatedTokenAccount(
      banksClient,
      payer,
      tokenBMint,
      investorB.publicKey
    );

    const streamAccountA = Keypair.generate();
    const streamAccountB = Keypair.generate();

    // Create mock Streamflow streams with real Borsh serialization
    const streamAData = createMockStreamflowStream(
      INVESTOR_A_LOCKED,
      new BN(0),
      investorA.publicKey
    );
    const streamBData = createMockStreamflowStream(
      INVESTOR_B_LOCKED,
      new BN(0),
      investorB.publicKey
    );

    context.setAccount(streamAccountA.publicKey, {
      executable: false,
      owner: STREAMFLOW_PROGRAM_ID,
      lamports: 1_000_000,
      data: Uint8Array.from(serializeStreamflowStream(streamAData)),
    });

    context.setAccount(streamAccountB.publicKey, {
      executable: false,
      owner: STREAMFLOW_PROGRAM_ID,
      lamports: 1_000_000,
      data: Uint8Array.from(serializeStreamflowStream(streamBData)),
    });
    console.log("✅ Streamflow accounts created and registered");

    console.log("\n💵 Starting fee distribution process...");
    const investorAccounts = [
      {
        investor: investorA.publicKey,
        stream: streamAccountA.publicKey,
      },
      {
        investor: investorB.publicKey,
        stream: streamAccountB.publicKey,
      },
    ];

    const totalInvestors = investorAccounts.length;
    const investorTotalLocked =
      INVESTOR_A_LOCKED.toNumber() + INVESTOR_B_LOCKED.toNumber();
    const investorTotalLockedBn = new BN(investorTotalLocked);

    console.log("Distribution parameters:");
    console.log("  - Total investors:", totalInvestors);
    console.log("  - Total locked tokens:", investorTotalLocked);
    console.log("  - Total fees to distribute:", CLAIM_AMOUNT);

    console.log("\n📊 Page 1: Distributing to Investor A...");
    const distributePageOneTx = await honoraryProgram.methods
      .distributeFees(
        {
          pageStart: 0,
          totalInvestors,
          totalLocked: investorTotalLockedBn,
        },
        [investorAccounts[0]]
      )
      .accountsPartial({
        caller: caller.publicKey,
        policy: policyPda,
        progress: progressPda,
        authorityPda,
        creator: creator.publicKey,
        creatorQuoteAccount,
        quoteMint: tokenBMint,
        quoteTreasury: treasuryPda,
        pool,
        position: positionAccount,
        positionNftAccount,
        poolAuthority,
        tokenAVault,
        tokenBVault,
        tokenAMint,
        tokenBMint,
        tempAAccount,
        tempBAccount,
        tokenProgram: TOKEN_PROGRAM_ID,
        tokenAProgram,
        tokenBProgram,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        cpAmmProgram: CP_AMM_PROGRAM_ID,
        cpAmmEventAuthority,
        streamflowProgram: STREAMFLOW_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts([
        {
          pubkey: streamAccountA.publicKey,
          isSigner: false,
          isWritable: false,
        },
        {
          pubkey: investorAQuoteAccount,
          isSigner: false,
          isWritable: true,
        }])
      .transaction();

    await sendTx(distributePageOneTx, [caller], "distributeFees-page-1");

    const midProgressInfo = await banksClient.getAccount(progressPda);
    const midProgress = honoraryProgram.coder.accounts.decode(
      "progress",
      Buffer.from(midProgressInfo.data)
    );
    expect(midProgress.cursor).to.equal(1);
    expect(midProgress.dayInvestorDistributed.toNumber()).to.equal(540000);
    console.log("✅ Page 1 complete - Investor A received 540,000 tokens");

    console.log("\n📊 Page 2: Distributing to Investor B and Creator...");
    const distributePageTwoTx = await honoraryProgram.methods
      .distributeFees(
        {
          pageStart: 1,
          totalInvestors,
          totalLocked: investorTotalLockedBn,
        },
        [investorAccounts[1]]
      )
      .accountsPartial({
        caller: caller.publicKey,
        policy: policyPda,
        progress: progressPda,
        authorityPda,
        creator: creator.publicKey,
        creatorQuoteAccount,
        quoteMint: tokenBMint,
        quoteTreasury: treasuryPda,
        pool,
        position: positionAccount,
        positionNftAccount,
        poolAuthority,
        tokenAVault,
        tokenBVault,
        tokenAMint,
        tokenBMint,
        tempAAccount,
        tempBAccount,
        tokenProgram: TOKEN_PROGRAM_ID,
        tokenAProgram,
        tokenBProgram,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        cpAmmProgram: CP_AMM_PROGRAM_ID,
        cpAmmEventAuthority,
        streamflowProgram: STREAMFLOW_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts([
        {
          pubkey: streamAccountB.publicKey,
          isSigner: false,
          isWritable: false,
        },
        {
          pubkey: investorBQuoteAccount,
          isSigner: false,
          isWritable: true,
        },
      ])
      .transaction();

    await sendTx(distributePageTwoTx, [caller], "distributeFees-page-2");
    console.log("✅ Page 2 complete - Investor B and Creator received their shares");

    console.log("\n📈 Final Distribution Summary:");
    const investorPool = Math.floor(
      (CLAIM_AMOUNT * INVESTOR_SHARE_BPS) / 10_000
    );
    const investorAExpected = Math.floor(
      (investorPool * INVESTOR_A_LOCKED.toNumber()) / investorTotalLocked
    );
    const investorBExpected = investorPool - investorAExpected;
    const creatorExpected = CLAIM_AMOUNT - investorPool;

    console.log("💰 Distribution breakdown:");
    console.log("  - Total fees collected:", CLAIM_AMOUNT);
    console.log("  - Investor pool (90%):", investorPool);
    console.log("  - Creator remainder (10%):", creatorExpected);
    console.log("  - Investor A expected:", investorAExpected, "(60% of investor pool)");
    console.log("  - Investor B expected:", investorBExpected, "(40% of investor pool)");

    const investorAInfo = AccountLayout.decode(
      (await banksClient.getAccount(investorAQuoteAccount)).data
    );
    const investorBInfo = AccountLayout.decode(
      (await banksClient.getAccount(investorBQuoteAccount)).data
    );
    const creatorInfo = AccountLayout.decode(
      (await banksClient.getAccount(creatorQuoteAccount)).data
    );
    const treasuryAfterInfo = AccountLayout.decode(
      (await banksClient.getAccount(treasuryPda)).data
    );

    console.log("\n✅ Actual distribution results:");
    console.log("  - Investor A received:", Number(investorAInfo.amount));
    console.log("  - Investor B received:", Number(investorBInfo.amount));
    const creatorDelta = Number(creatorInfo.amount) - creatorQuoteBalanceBefore;
    console.log("  - Creator received:", creatorDelta);
    console.log("  - Treasury remaining:", Number(treasuryAfterInfo.amount));

    expect(Number(investorAInfo.amount)).to.equal(investorAExpected);
    expect(Number(investorBInfo.amount)).to.equal(investorBExpected);
    expect(creatorDelta).to.equal(creatorExpected);
    expect(Number(treasuryAfterInfo.amount)).to.equal(0); // Temporarily expect 0 based on logs

    console.log("\n🔄 Validating final state...");
    const finalProgressInfo = await banksClient.getAccount(progressPda);
    const finalProgress = honoraryProgram.coder.accounts.decode(
      "progress",
      Buffer.from(finalProgressInfo.data)
    );

    expect(finalProgress.cursor).to.equal(0);
    expect(finalProgress.dayClaimed.toNumber()).to.equal(0);
    expect(finalProgress.dayDistributed.toNumber()).to.equal(CLAIM_AMOUNT);
    expect(finalProgress.lastDistributionTs.toNumber()).to.be.greaterThan(0);
    expect(finalProgress.dayInvestorDistributed.toNumber()).to.equal(
      investorPool
    );
    expect(finalProgress.dayCreatorDistributed.toNumber()).to.equal(creatorExpected);
    console.log("✅ All state validations passed");

    console.log("\n⏰ Testing distribution cooldown (should fail)...");
    const secondDistributeTx = await honoraryProgram.methods
      .distributeFees(
        {
          pageStart: 0,
          totalInvestors,
          totalLocked: investorTotalLockedBn,
        },
        investorAccounts
      )
      .accountsPartial({
        caller: caller.publicKey,
        policy: policyPda,
        progress: progressPda,
        authorityPda,
        creator: creator.publicKey,
        creatorQuoteAccount,
        quoteMint: tokenBMint,
        quoteTreasury: treasuryPda,
        pool,
        position: positionAccount,
        positionNftAccount,
        poolAuthority,
        tokenAVault,
        tokenBVault,
        tokenAMint,
        tokenBMint,
        tempAAccount,
        tempBAccount,
        tokenProgram: TOKEN_PROGRAM_ID,
        tokenAProgram,
        tokenBProgram,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        cpAmmProgram: CP_AMM_PROGRAM_ID,
        cpAmmEventAuthority,
        streamflowProgram: STREAMFLOW_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .remainingAccounts([
        {
          pubkey: streamAccountA.publicKey,
          isSigner: false,
          isWritable: false,
        },
        {
          pubkey: investorAQuoteAccount,
          isSigner: false,
          isWritable: true,
        },
        {
          pubkey: streamAccountB.publicKey,
          isSigner: false,
          isWritable: false,
        },
        {
          pubkey: investorBQuoteAccount,
          isSigner: false,
          isWritable: true,
        },
      ])
      .transaction();

    let threw = false;
    try {
      await sendTx(secondDistributeTx, [caller], "distributeFees-tooSoon");
    } catch (err: any) {
      threw = true;
      expect(err.message).to.include("0x1771"); // DistributionTooSoon
    }

    expect(threw).to.equal(true);
    console.log("✅ Cooldown protection working - distribution blocked as expected");

    console.log("\n🎉 HONORARY FEE MODULE TEST COMPLETED SUCCESSFULLY!");
    console.log("All flows validated: Pool Creation → Policy Init → Fee Claims → Proportional Distribution");
  });
});
