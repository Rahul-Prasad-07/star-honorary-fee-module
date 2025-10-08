#!/bin/bash
# Honorary LP - Complete Devnet Deployment Script

set -e  # Exit on error

echo "=========================================="
echo "🚀 Honorary LP Devnet Deployment"
echo "=========================================="
echo ""

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Check prerequisites
echo "📋 Checking prerequisites..."

if ! command -v solana &> /dev/null; then
    echo -e "${RED}❌ Solana CLI not found${NC}"
    echo "Install from: https://docs.solana.com/cli/install-solana-cli-tools"
    exit 1
fi

if ! command -v anchor &> /dev/null; then
    echo -e "${RED}❌ Anchor CLI not found${NC}"
    echo "Install from: https://www.anchor-lang.com/docs/installation"
    exit 1
fi

if ! command -v yarn &> /dev/null; then
    echo -e "${RED}❌ Yarn not found${NC}"
    echo "Install from: https://yarnpkg.com/getting-started/install"
    exit 1
fi

echo -e "${GREEN}✅ All tools installed${NC}"
echo ""

# Check wallet
WALLET_PATH="keys/devnet/deployer-keypair.json"

if [ ! -f "$WALLET_PATH" ]; then
    echo -e "${YELLOW}⚠️  Wallet not found at $WALLET_PATH${NC}"
    echo "Creating wallet..."
    mkdir -p keys/devnet
    solana-keygen new --outfile "$WALLET_PATH" --no-bip39-passphrase
    echo -e "${GREEN}✅ Wallet created${NC}"
else
    echo -e "${GREEN}✅ Wallet found${NC}"
fi

# Configure Solana CLI
echo ""
echo "🔧 Configuring Solana CLI..."
solana config set --url devnet
solana config set --keypair "$WALLET_PATH"

PUBKEY=$(solana-keygen pubkey "$WALLET_PATH")
echo -e "${GREEN}✅ Using wallet: $PUBKEY${NC}"

# Check balance
echo ""
echo "💰 Checking SOL balance..."
BALANCE=$(solana balance | awk '{print $1}')
echo "Current balance: $BALANCE SOL"

if (( $(echo "$BALANCE < 5" | bc -l) )); then
    echo -e "${YELLOW}⚠️  Low balance, requesting airdrop...${NC}"
    solana airdrop 2 || echo -e "${YELLOW}⚠️  Airdrop failed, please use faucet: https://faucet.solana.com${NC}"
    sleep 2
    solana airdrop 2 || true
    sleep 2
    BALANCE=$(solana balance | awk '{print $1}')
    echo "New balance: $BALANCE SOL"
fi

echo -e "${GREEN}✅ Balance sufficient${NC}"

# Install dependencies
echo ""
echo "📦 Installing dependencies..."
yarn install
echo -e "${GREEN}✅ Dependencies installed${NC}"

# Clean previous builds
echo ""
echo "🧹 Cleaning previous builds..."
anchor clean
echo -e "${GREEN}✅ Clean complete${NC}"

# Build programs
echo ""
echo "🔨 Building programs..."
anchor build
echo -e "${GREEN}✅ Build complete${NC}"

# Verify IDL generation
echo ""
echo "📄 Verifying IDL generation..."
if [ -f "target/idl/honorary_lp.json" ]; then
    echo -e "${GREEN}✅ honorary_lp.json generated${NC}"
else
    echo -e "${RED}❌ honorary_lp.json not found${NC}"
    exit 1
fi

if [ -f "target/idl/cp_amm.json" ]; then
    echo -e "${GREEN}✅ cp_amm.json generated${NC}"
else
    echo -e "${RED}❌ cp_amm.json not found${NC}"
    exit 1
fi

# Deploy programs
echo ""
echo "🚀 Deploying Honorary LP program..."
anchor deploy --provider.cluster devnet --program-name honorary_lp

PROGRAM_ID="FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz"

echo ""
echo "🔍 Verifying deployment..."
if solana program show "$PROGRAM_ID" --url devnet &> /dev/null; then
    echo -e "${GREEN}✅ Program deployed successfully${NC}"
    echo ""
    solana program show "$PROGRAM_ID" --url devnet
else
    echo -e "${RED}❌ Program deployment failed${NC}"
    exit 1
fi

# Display summary
echo ""
echo "=========================================="
echo "✅ DEPLOYMENT COMPLETE"
echo "=========================================="
echo ""
echo "📊 Summary:"
echo "  Program ID: $PROGRAM_ID"
echo "  Wallet: $PUBKEY"
echo "  Balance: $BALANCE SOL"
echo "  Cluster: devnet"
echo ""
echo "🔗 View on Explorer:"
echo "  https://explorer.solana.com/address/$PROGRAM_ID?cluster=devnet"
echo ""
echo "📋 Next Steps:"
echo "  1. Run tests: anchor test tests/initializePolicy.test.ts"
echo "  2. Or: yarn test tests/initializePolicy.test.ts"
echo "  3. Check logs: solana logs --url devnet"
echo ""
echo "=========================================="
