#!/bin/bash
# Script to build honorary-lp standalone (without cp-amm source)
# Usage: ./scripts/build-standalone.sh [devnet|mainnet]

set -e

NETWORK=${1:-devnet}
CP_AMM_PROGRAM_ID="cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG"

echo "🚀 Building Honorary-LP Standalone"
echo "=================================="
echo "Network: $NETWORK"
echo "CP-AMM Program ID: $CP_AMM_PROGRAM_ID"
echo ""

# Step 1: Create target/idl directory
echo "📁 Creating IDL directory..."
mkdir -p target/idl

# Step 2: Fetch cp-amm IDL
echo "📥 Fetching cp-amm IDL from $NETWORK..."
if anchor idl fetch $CP_AMM_PROGRAM_ID --provider.cluster $NETWORK --out target/idl/cp_amm.json; then
    echo "✅ IDL fetched successfully"
else
    echo "❌ Failed to fetch IDL from $NETWORK"
    echo "💡 Trying to use cached IDL..."
    
    if [ ! -f "target/idl/cp_amm.json" ]; then
        echo "❌ No cached IDL found"
        exit 1
    fi
fi

# Step 3: Verify IDL
echo "🔍 Verifying IDL structure..."
if jq -e '.instructions[] | select(.name == "createPosition")' target/idl/cp_amm.json > /dev/null; then
    echo "✅ IDL contains createPosition instruction"
else
    echo "❌ IDL missing createPosition instruction"
    exit 1
fi

# Step 4: Backup current Cargo.toml
echo "💾 Backing up Cargo.toml..."
cp programs/honorary-lp/Cargo.toml programs/honorary-lp/Cargo.toml.backup

# Step 5: Create standalone Cargo.toml
echo "📝 Creating standalone Cargo.toml..."
cat > programs/honorary-lp/Cargo.toml << 'EOF'
[package]
name = "honorary-lp"
version = "0.1.0"
description = "Honorary LP positions for CP-AMM (Standalone Build)"
edition = "2021"

[lib]
crate-type = ["cdylib", "lib"]
name = "honorary_lp"

[features]
no-entrypoint = []
no-idl = []
no-log-ix-name = []
cpi = ["no-entrypoint"]
idl-build = ["anchor-lang/idl-build", "anchor-spl/idl-build"]
default = []

[dependencies]
anchor-lang = "0.31.0"
anchor-spl = { version = "0.31.0", features = ["token_interface"] }

# Note: cp-amm is an external program - no source dependency
# Program ID: cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG
EOF

echo "✅ Standalone Cargo.toml created"

# Step 6: Build the program
echo "🔨 Building honorary-lp..."
if anchor build --program-name honorary_lp; then
    echo "✅ Build successful!"
else
    echo "❌ Build failed"
    echo "🔄 Restoring original Cargo.toml..."
    mv programs/honorary-lp/Cargo.toml.backup programs/honorary-lp/Cargo.toml
    exit 1
fi

# Step 7: Show build output
echo ""
echo "📦 Build Output:"
ls -lh target/deploy/honorary_lp.so
echo ""

# Step 8: Show program size
SIZE=$(stat -f%z target/deploy/honorary_lp.so 2>/dev/null || stat -c%s target/deploy/honorary_lp.so 2>/dev/null)
SIZE_KB=$((SIZE / 1024))
echo "Program Size: ${SIZE_KB}KB"

# Step 9: Verify program ID
echo ""
echo "🔑 Program IDs:"
echo "Honorary LP: $(solana address -k target/deploy/honorary_lp-keypair.json)"
echo "CP-AMM (External): $CP_AMM_PROGRAM_ID"

# Step 10: Restore original Cargo.toml
echo ""
echo "🔄 Restoring original Cargo.toml..."
mv programs/honorary-lp/Cargo.toml.backup programs/honorary-lp/Cargo.toml

echo ""
echo "✨ Standalone build complete!"
echo ""
echo "Next steps:"
echo "  1. Test: npm run test:honorary"
echo "  2. Deploy: anchor deploy --program-name honorary_lp --provider.cluster $NETWORK"
echo "  3. Verify: solana program show <PROGRAM_ID> --url $NETWORK"
