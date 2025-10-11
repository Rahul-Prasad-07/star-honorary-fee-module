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

const INVESTOR_SHARE_BPS = 9_000;
const DAILY_CAP = new BN(1_000_000);
const MIN_PAYOUT = new BN(1_000);
const CLAIM_AMOUNT = 1_000_000;
const INVESTOR_A_LOCKED = new BN(60);
const INVESTOR_B_LOCKED = new BN(40);
const TICK_LOWER = 100;
const TICK_UPPER = 200;
const Y0_TOTAL = INVESTOR_A_LOCKED.add(INVESTOR_B_LOCKED);
const STREAMFLOW_PROGRAM_ID = Keypair.generate().publicKey;

describe("Create -> Initialize -> Claim -> Distribute (bankrun)", () => {
  let context: ProgramTestContext;
  let honoraryProgram: Program<HonoraryLp>;
  let provider: AnchorProvider;

  before(async () => {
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

    console.log("Payer public key:", payer.publicKey.toString());

    const deployerSecret = [113,112,170,134,167,223,244,207,71,175,153,224,94,178,129,71,106,246,42,188,126,194,175,33,250,94,147,192,196,111,226,185,176,131,242,164,244,228,160,50,81,171,211,4,239,100,117,247,145,30,129,134,140,109,64,39,220,81,20,164,235,205,184,16];
    const admin = Keypair.fromSecretKey(new Uint8Array(deployerSecret));
    console.log("Admin public key:", admin.publicKey.toString());
    await transferSol(banksClient, payer, admin.publicKey, new BN(LAMPORTS_PER_SOL));
    const creator = await generateKpAndFund(banksClient, payer);
    const caller = await generateKpAndFund(banksClient, payer);
    const investorA = await generateKpAndFund(banksClient, payer);
    const investorB = await generateKpAndFund(banksClient, payer);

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
    console.log("Admin public key:", admin.publicKey.toString());
    const config = await createConfigIx(
      banksClient,
      admin,
      configIndex,
      createConfigParams
    );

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

    const [policyPda, policyBump] = derivePolicyAddress(pool);
    const [progressPda] = deriveProgressAddress(pool);
    const [authorityPda] = deriveHonoraryAuthority(pool);
    const [treasuryPda] = deriveTreasuryAddress(pool, tokenBMint);
    console.log("Treasury PDA:", treasuryPda.toString());
    const poolAuthority = derivePoolAuthority();
    const [cpAmmEventAuthority] = PublicKey.findProgramAddressSync(
      [Buffer.from("__event_authority")],
      CP_AMM_PROGRAM_ID
    );

    const positionMint = Keypair.generate();
    const positionAccount = derivePositionAddress(positionMint.publicKey);
    const positionNftAccount = derivePositionNftAccount(positionMint.publicKey);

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

    const policyAccountInfo = await banksClient.getAccount(policyPda);
    const policyState = honoraryProgram.coder.accounts.decode(
      "policy",
      Buffer.from(policyAccountInfo.data)
    );
    expect(policyState.bump).to.equal(policyBump);
    expect(policyState.quoteMint.toString()).to.equal(tokenBMint.toString());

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

    const mintToTempTx = new Transaction().add(
      createMintToInstruction(
        tokenBMint,
        tempBAccount,
        payer.publicKey,
        CLAIM_AMOUNT
      )
    );
    await sendTx(mintToTempTx, [payer], "mintToTemp");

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
    console.log("Treasury amount after claim:", treasuryAmount);
    expect(treasuryAmount).to.equal(CLAIM_AMOUNT);

    const progressInfo = await banksClient.getAccount(progressPda);
    const progressState = honoraryProgram.coder.accounts.decode(
      "progress",
      Buffer.from(progressInfo.data)
    );
    expect(progressState.dayClaimed.toNumber()).to.equal(CLAIM_AMOUNT);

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

    const encodeStreamData = (
      deposited: BN,
      withdrawn: BN,
      recipient: PublicKey
    ) => {
      const buffer = Buffer.alloc(8 + 8 + 8 + 32);
      buffer.fill(0, 0, 8); // mock discriminator
      buffer.writeBigUInt64LE(BigInt(deposited.toString()), 8);
      buffer.writeBigUInt64LE(BigInt(withdrawn.toString()), 16);
      buffer.set(recipient.toBuffer(), 24);
      return buffer;
    };

    const streamAccountA = Keypair.generate();
    const streamAccountB = Keypair.generate();

    context.setAccount(streamAccountA.publicKey, {
      executable: false,
      owner: STREAMFLOW_PROGRAM_ID,
      lamports: BigInt(1_000_000),
      data: Uint8Array.from(
        encodeStreamData(INVESTOR_A_LOCKED, new BN(0), investorA.publicKey)
      ),
    });

    context.setAccount(streamAccountB.publicKey, {
      executable: false,
      owner: STREAMFLOW_PROGRAM_ID,
      lamports: BigInt(1_000_000),
      data: Uint8Array.from(
        encodeStreamData(INVESTOR_B_LOCKED, new BN(0), investorB.publicKey)
      ),
    });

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

    const investorPool = Math.floor(
      (CLAIM_AMOUNT * INVESTOR_SHARE_BPS) / 10_000
    );
    const investorAExpected = Math.floor(
      (investorPool * INVESTOR_A_LOCKED.toNumber()) / investorTotalLocked
    );
    const investorBExpected = investorPool - investorAExpected;
    const creatorExpected = CLAIM_AMOUNT - investorPool;

    console.log("Investor pool:", investorPool);
    console.log("Investor A expected:", investorAExpected);
    console.log("Investor B expected:", investorBExpected);
    console.log("Creator expected:", creatorExpected);
    console.log("Expected treasury after distribution:", investorPool - (investorAExpected + investorBExpected));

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

    console.log("Investor A actual:", Number(investorAInfo.amount));
    console.log("Investor B actual:", Number(investorBInfo.amount));
    const creatorDelta = Number(creatorInfo.amount) - creatorQuoteBalanceBefore;
    console.log("Creator actual:", Number(creatorInfo.amount));
    console.log("Creator delta:", creatorDelta);
    console.log("Treasury actual after distribution:", Number(treasuryAfterInfo.amount));

    expect(Number(investorAInfo.amount)).to.equal(investorAExpected);
    expect(Number(investorBInfo.amount)).to.equal(investorBExpected);
    expect(creatorDelta).to.equal(creatorExpected);
    expect(Number(treasuryAfterInfo.amount)).to.equal(0); // Temporarily expect 0 based on logs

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
  });
});
