/**
 * Distribution Crank Script
 * 
 * Automated script to run the 24h distribution crank for honorary LP fees.
 * Can be run via cron job or Clockwork automation.
 */

import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import { PublicKey, Connection } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { HonoraryLp } from "../target/types/honorary_lp";

// Configuration
const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const POOL_ADDRESS = process.env.POOL_ADDRESS;
const MAX_RETRIES = 3;
const BATCH_SIZE = 10; // MAX_INVESTORS_PER_CALL

interface InvestorData {
  wallet: PublicKey;
  quoteAccount: PublicKey;
  streamAccount: PublicKey;
  lockedAmount: BN;
}

class DistributionCrank {
  private connection: Connection;
  private program: Program<HonoraryLp>;
  private pool: PublicKey;
  
  constructor(rpcUrl: string, poolAddress: string) {
    this.connection = new Connection(rpcUrl, "confirmed");
    
    // Load program
    const provider = anchor.AnchorProvider.env();
    anchor.setProvider(provider);
    this.program = anchor.workspace.HonoraryLp as Program<HonoraryLp>;
    
    this.pool = new PublicKey(poolAddress);
  }

  /**
   * Main distribution flow
   */
  async run() {
    console.log("🚀 Starting distribution crank...");
    console.log(`Pool: ${this.pool.toString()}`);
    
    try {
      // 1. Check if distribution is due
      const isDue = await this.isDistributionDue();
      if (!isDue) {
        console.log("⏳ Distribution not due yet (24h not elapsed)");
        return;
      }

      // 2. Load investor data
      const investors = await this.loadInvestorData();
      if (investors.length === 0) {
        console.log("ℹ️  No investors found");
        return;
      }

      console.log(`Found ${investors.length} investors`);

      // 3. Run distribution in batches
      await this.distributeInBatches(investors);

      console.log("✅ Distribution complete!");
      
    } catch (error) {
      console.error("❌ Distribution failed:", error);
      throw error;
    }
  }

  /**
   * Check if 24h has elapsed since last distribution
   */
  private async isDistributionDue(): Promise<boolean> {
    const [progressPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("progress"), this.pool.toBuffer()],
      this.program.programId
    );

    try {
      const progress = await this.program.account.progress.fetch(progressPda);
      const now = Math.floor(Date.now() / 1000);
      const elapsed = now - progress.lastDistributionTs.toNumber();
      
      console.log(`Last distribution: ${new Date(progress.lastDistributionTs.toNumber() * 1000)}`);
      console.log(`Elapsed: ${elapsed / 3600} hours`);
      
      return elapsed >= 86400; // 24 hours
    } catch (error) {
      console.log("Progress account not found, first distribution");
      return true;
    }
  }

  /**
   * Load investor data from Streamflow contracts
   */
  private async loadInvestorData(): Promise<InvestorData[]> {
    // TODO: Implement actual Streamflow contract parsing
    // For now, this would need to:
    // 1. Query all Streamflow vesting contracts for this pool
    // 2. Calculate locked amounts (deposited - withdrawn)
    // 3. Filter out fully unlocked investors
    // 4. Return sorted list
    
    console.log("⚠️  TODO: Implement Streamflow contract querying");
    return [];
  }

  /**
   * Distribute fees in batches
   */
  private async distributeInBatches(investors: InvestorData[]) {
    const batches = this.chunkArray(investors, BATCH_SIZE);
    
    console.log(`Processing ${batches.length} batches...`);

    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      console.log(`\nBatch ${i + 1}/${batches.length} (${batch.length} investors)`);
      
      await this.distributeToBatch(batch, i + 1, batches.length);
      
      // Small delay between batches
      if (i < batches.length - 1) {
        await this.sleep(2000);
      }
    }
  }

  /**
   * Distribute to a single batch of investors
   */
  private async distributeToBatch(
    batch: InvestorData[],
    batchNum: number,
    totalBatches: number
  ) {
    const [policyPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("policy"), this.pool.toBuffer()],
      this.program.programId
    );

    const [progressPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("progress"), this.pool.toBuffer()],
      this.program.programId
    );

    const [authorityPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("honorary"), this.pool.toBuffer()],
      this.program.programId
    );

    const policy = await this.program.account.policy.fetch(policyPda);
    
    const [treasuryPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("treasury"), this.pool.toBuffer(), policy.quoteMint.toBuffer()],
      this.program.programId
    );

    // Prepare investor distribution data
    const investorDistributions = batch.map(inv => ({
      investor: inv.wallet,
      lockedAmount: inv.lockedAmount,
    }));

    // Prepare remaining accounts (pairs of quote account + stream account)
    const remainingAccounts = batch.flatMap(inv => [
      { pubkey: inv.quoteAccount, isSigner: false, isWritable: true },
      { pubkey: inv.streamAccount, isSigner: false, isWritable: false },
    ]);

    // Execute distribution with retries
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const tx = await this.program.methods
          .distributeFees(investorDistributions)
          .accounts({
            caller: this.program.provider.publicKey,
            policy: policyPda,
            progress: progressPda,
            authorityPda,
            creator: policy.creator,
            creatorQuoteAccount: policy.creator, // TODO: Get actual ATA
            quoteMint: policy.quoteMint,
            quoteTreasury: treasuryPda,
            tokenProgram: TOKEN_PROGRAM_ID,
            systemProgram: anchor.web3.SystemProgram.programId,
          })
          .remainingAccounts(remainingAccounts)
          .rpc();

        console.log(`  ✅ Batch ${batchNum} complete: ${tx}`);
        
        // Log individual payouts
        batch.forEach((inv, idx) => {
          console.log(`    • ${inv.wallet.toString().slice(0, 8)}... : ${inv.lockedAmount.toString()} locked`);
        });
        
        return; // Success, exit retry loop
        
      } catch (error) {
        if (attempt === MAX_RETRIES) {
          console.error(`  ❌ Batch ${batchNum} failed after ${MAX_RETRIES} attempts:`, error);
          throw error;
        }
        
        console.warn(`  ⚠️  Batch ${batchNum} attempt ${attempt} failed, retrying...`);
        await this.sleep(5000 * attempt); // Exponential backoff
      }
    }
  }

  /**
   * Helper: chunk array into batches
   */
  private chunkArray<T>(array: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
      chunks.push(array.slice(i, i + size));
    }
    return chunks;
  }

  /**
   * Helper: sleep for ms
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Main execution
async function main() {
  if (!POOL_ADDRESS) {
    console.error("❌ POOL_ADDRESS environment variable required");
    process.exit(1);
  }

  const crank = new DistributionCrank(RPC_URL, POOL_ADDRESS);
  await crank.run();
}

// Run if called directly
if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}

export { DistributionCrank };
