# Honorary LP - Quick Start Guide

Get started with the Honorary LP program in 5 minutes!

## 🚀 Quick Deploy (Localnet)

```bash
# 1. Start local validator
solana-test-validator

# 2. Build program (in another terminal)
cd "/mnt/h/Rahul Prasad 01/earn/Star/damm-v2"
anchor build

# 3. Deploy
anchor deploy --provider.cluster localnet

# 4. Run tests
anchor test --skip-local-validator
```

## 📝 Create Your First Honorary Position

### TypeScript Example

```typescript
import { PublicKey } from '@solana/web3.js';

// 1. Get pool address
const poolAddress = new PublicKey("YOUR_POOL_ADDRESS");

// 2. Derive honorary authority
const [honoraryPDA, bump] = PublicKey.findProgramAddressSync(
  [Buffer.from("honorary"), poolAddress.toBuffer()],
  new PublicKey("CqBfDqwQbR22mjqHWrpqhQTfFvEJtC2qgUw8nuUxzE19")
);

console.log("Honorary Authority:", honoraryPDA.toString());
console.log("Bump:", bump);

// 3. Create position (see full example in README)
// await program.methods.createHonoraryPosition()...
```

### CLI Quick Commands

```bash
# Check program
solana program show CqBfDqwQbR22mjqHWrpqhQTfFvEJtC2qgUw8nuUxzE19

# Get account info
solana account <HONORARY_PDA_ADDRESS>

# View balance
solana balance <YOUR_WALLET>
```

## 🧪 Run Tests

```bash
# All tests
npm test

# Specific test file
npm test -- honoraryPosition.test.ts

# With logs
RUST_LOG=debug npm test
```

## 📚 Next Steps

- Read the full [README.md](./README.md) for detailed documentation
- Check [Integration Examples](#) for production use
- Review [Security Best Practices](#) before mainnet

## ❓ Common Issues

**Build fails?**
```bash
# Clean and rebuild
anchor clean
anchor build
```

**Tests fail?**
```bash
# Ensure validator is running
solana-test-validator --reset

# Rebuild
anchor build && anchor test --skip-local-validator
```

**Need help?**
- Check the [FAQ](./README.md#faq)
- Open a [GitHub Issue](https://github.com/MeteoraAg/damm-v2/issues)

---

**Ready for production?** → See full [deployment guide](./README.md#deployment-guide)
