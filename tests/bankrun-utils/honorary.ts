import { PublicKey } from "@solana/web3.js";
import { HONORARY_LP_PROGRAM_ID } from "./constants";

export function deriveHonoraryAuthority(pool: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("honorary"), pool.toBuffer()],
    HONORARY_LP_PROGRAM_ID
  );
}

export function derivePolicyAddress(pool: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("policy"), pool.toBuffer()],
    HONORARY_LP_PROGRAM_ID
  );
}

export function deriveProgressAddress(pool: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("progress"), pool.toBuffer()],
    HONORARY_LP_PROGRAM_ID
  );
}

export function deriveTreasuryAddress(
  pool: PublicKey,
  quoteMint: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("treasury"), pool.toBuffer(), quoteMint.toBuffer()],
    HONORARY_LP_PROGRAM_ID
  );
}
