#!/bin/bash
# Fund devnet wallet with retries

set -e

WALLET_PATH="keys/devnet/deployer-keypair.json"
TARGET_BALANCE=5
AIRDROP_AMOUNT=1

echo "================================================"
echo "🪂 Devnet Wallet Funding Script"
echo "================================================"
echo ""

# Check if wallet exists
if [ ! -f "$WALLET_PATH" ]; then
    echo "❌ Wallet not found at $WALLET_PATH"
    echo "Run: solana-keygen new --outfile $WALLET_PATH"
    exit 1
fi

# Configure Solana CLI
solana config set --url devnet >/dev/null 2>&1
solana config set --keypair "$WALLET_PATH" >/dev/null 2>&1

PUBKEY=$(solana-keygen pubkey "$WALLET_PATH")
echo "💼 Wallet: $PUBKEY"
echo ""

# Check current balance
BALANCE=$(solana balance --url devnet | awk '{print $1}')
echo "💰 Current balance: $BALANCE SOL"
echo "🎯 Target balance: $TARGET_BALANCE SOL"
echo ""

# Calculate needed SOL
NEEDED=$(echo "$TARGET_BALANCE - $BALANCE" | bc -l)

if (( $(echo "$NEEDED <= 0" | bc -l) )); then
    echo "✅ Balance sufficient! No airdrop needed."
    exit 0
fi

echo "📥 Need to request: $NEEDED SOL"
echo ""

# Request airdrops
ATTEMPTS=$(echo "($NEEDED + 0.5) / 1" | bc)  # Round up
SUCCESS=0

for i in $(seq 1 $ATTEMPTS); do
    echo "Attempt $i/$ATTEMPTS: Requesting $AIRDROP_AMOUNT SOL..."
    
    if solana airdrop $AIRDROP_AMOUNT --url devnet 2>&1; then
        echo "✅ Airdrop successful"
        SUCCESS=$((SUCCESS + 1))
        
        # Wait between requests to avoid rate limiting
        if [ $i -lt $ATTEMPTS ]; then
            echo "⏳ Waiting 30 seconds..."
            sleep 30
        fi
    else
        echo "⚠️  Airdrop failed (rate limited or network issue)"
        echo "⏳ Waiting 60 seconds before retry..."
        sleep 60
    fi
    
    echo ""
done

# Check final balance
echo "================================================"
FINAL_BALANCE=$(solana balance --url devnet | awk '{print $1}')
echo "💰 Final balance: $FINAL_BALANCE SOL"

if (( $(echo "$FINAL_BALANCE >= $TARGET_BALANCE" | bc -l) )); then
    echo "✅ SUCCESS! Wallet funded"
    echo ""
    echo "🚀 Ready to run tests:"
    echo "   yarn test:devnet"
else
    echo "⚠️  Still need more SOL"
    echo ""
    echo "💡 Try these alternatives:"
    echo "   1. Wait 5 minutes and run this script again"
    echo "   2. Use web faucet: https://faucet.solana.com"
    echo "   3. Paste address: $PUBKEY"
fi

echo "================================================"
