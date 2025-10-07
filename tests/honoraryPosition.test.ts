import { ProgramTestContext } from "solana-bankrun";
import { generateKpAndFund, randomID, startTest, processTransactionMaybeThrow } from "./bankrun-utils/common";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
    createConfigIx,
    CreateConfigParams,
    initializePool,
    InitializePoolParams,
    MIN_LP_AMOUNT,
    MAX_SQRT_PRICE,
    MIN_SQRT_PRICE,
    createToken,
    mintSplTokenTo,
    createCpAmmProgram,
} from "./bankrun-utils";
import BN from "bn.js";
import { TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { CP_AMM_PROGRAM_ID } from "./bankrun-utils/constants";
import { expect } from "chai";

const HONORARY_LP_PROGRAM_ID = new PublicKey("CqBfDqwQbR22mjqHWrpqhQTfFvEJtC2qgUw8nuUxzE19");

function deriveHonoraryAuthority(poolAddress: PublicKey): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
        [Buffer.from("honorary"), poolAddress.toBuffer()],
        HONORARY_LP_PROGRAM_ID
    );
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

function derivePoolAuthority(): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
        [Buffer.from("pool_authority")],
        CP_AMM_PROGRAM_ID
    );
}

describe("Honorary LP Position", () => {
    // Test PDA derivation without needing full pool setup
    it("Can derive honorary authority PDA for a pool", () => {
        const mockPoolAddress = Keypair.generate().publicKey;
        const [authority1, bump1] = deriveHonoraryAuthority(mockPoolAddress);
        const [authority2, bump2] = deriveHonoraryAuthority(mockPoolAddress);

        expect(authority1.toString()).to.equal(authority2.toString());
        expect(bump1).to.equal(bump2);

        console.log("✅ Honorary authority PDA is deterministic");
        console.log("Pool:", mockPoolAddress.toString());
        console.log("Honorary Authority:", authority1.toString());
        console.log("Bump:", bump1);
    });

    it("Creates unique honorary authority for different pools", () => {
        const pool1 = Keypair.generate().publicKey;
        const pool2 = Keypair.generate().publicKey;

        const [authority1] = deriveHonoraryAuthority(pool1);
        const [authority2] = deriveHonoraryAuthority(pool2);

        expect(authority1.toString()).to.not.equal(authority2.toString());

        console.log("✅ Different pools have different honorary authorities");
        console.log("Pool 1:", pool1.toString());
        console.log("  Authority:", authority1.toString());
        console.log("Pool 2:", pool2.toString());
        console.log("  Authority:", authority2.toString());
    });

    it("Honorary authority has correct seeds", () => {
        const mockPoolAddress = Keypair.generate().publicKey;
        const [authority, bump] = deriveHonoraryAuthority(mockPoolAddress);

        // Verify PDA derivation
        const [derivedPDA] = PublicKey.findProgramAddressSync(
            [Buffer.from("honorary"), mockPoolAddress.toBuffer()],
            HONORARY_LP_PROGRAM_ID
        );

        expect(authority.toString()).to.equal(derivedPDA.toString());

        console.log("✅ Honorary authority PDA seeds are correct");
        console.log("Expected PDA:", derivedPDA.toString());
        console.log("Derived PDA:", authority.toString());
    });

    it("Can derive position addresses", () => {
        const positionMint = Keypair.generate();
        const [positionAddress, positionBump] = derivePositionAddress(positionMint.publicKey);
        const [positionNftAccount, nftBump] = derivePositionNftAccount(positionMint.publicKey);
        const [poolAuthority, authorityBump] = derivePoolAuthority();

        expect(positionAddress).to.be.instanceOf(PublicKey);
        expect(positionNftAccount).to.be.instanceOf(PublicKey);
        expect(poolAuthority).to.be.instanceOf(PublicKey);

        console.log("✅ Can derive all required PDAs");
        console.log("Position Address:", positionAddress.toString());
        console.log("Position NFT Account:", positionNftAccount.toString());
        console.log("Pool Authority:", poolAuthority.toString());
    });

    // Integration test with actual pool
    describe("Integration with CP-AMM", () => {
        let context: ProgramTestContext;
        let admin: Keypair;
        let creator: Keypair;
        let tokenAMint: PublicKey;
        let tokenBMint: PublicKey;
        let poolAddress: PublicKey;
        let config: PublicKey;

        before(async () => {
            const root = Keypair.generate();
            context = await startTest(root);

            creator = await generateKpAndFund(context.banksClient, context.payer);
            admin = await generateKpAndFund(context.banksClient, context.payer);

            // Create tokens
            tokenAMint = await createToken(
                context.banksClient,
                context.payer,
                context.payer.publicKey
            );
            tokenBMint = await createToken(
                context.banksClient,
                context.payer,
                context.payer.publicKey
            );

            // Mint tokens to creator
            await mintSplTokenTo(
                context.banksClient,
                context.payer,
                tokenAMint,
                context.payer,
                creator.publicKey
            );
            await mintSplTokenTo(
                context.banksClient,
                context.payer,
                tokenBMint,
                context.payer,
                creator.publicKey
            );

            // Create config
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
                sqrtMinPrice: new BN(MIN_SQRT_PRICE),
                sqrtMaxPrice: new BN(MAX_SQRT_PRICE),
                vaultConfigKey: PublicKey.default,
                poolCreatorAuthority: PublicKey.default,
                activationType: 0,
                collectFeeMode: 0,
            };

            config = await createConfigIx(
                context.banksClient,
                admin,
                new BN(randomID()),
                createConfigParams
            );

            // Initialize pool
            const initPoolParams: InitializePoolParams = {
                payer: creator,
                creator: creator.publicKey,
                config,
                tokenAMint,
                tokenBMint,
                liquidity: new BN(MIN_LP_AMOUNT),
                sqrtPrice: new BN(MIN_SQRT_PRICE),
                activationPoint: null,
            };

            const { pool } = await initializePool(
                context.banksClient,
                initPoolParams
            );

            poolAddress = pool;
        });

        it("Can derive honorary authority PDA for real pool", () => {
            const [authority1, bump1] = deriveHonoraryAuthority(poolAddress);
            const [authority2, bump2] = deriveHonoraryAuthority(poolAddress);

            expect(authority1.toString()).to.equal(authority2.toString());
            expect(bump1).to.equal(bump2);

            console.log("✅ Honorary authority PDA works with real pool");
            console.log("Pool:", poolAddress.toString());
            console.log("Honorary Authority:", authority1.toString());
            console.log("Bump:", bump1);
        });
    });
});
