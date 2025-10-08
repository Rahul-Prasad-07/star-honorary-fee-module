@echo off
REM Honorary LP - Complete Devnet Deployment Script (Windows)

echo ==========================================
echo  Honorary LP Devnet Deployment
echo ==========================================
echo.

REM Check prerequisites
echo Checking prerequisites...

where solana >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Solana CLI not found
    echo Install from: https://docs.solana.com/cli/install-solana-cli-tools
    exit /b 1
)

where anchor >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Anchor CLI not found
    echo Install from: https://www.anchor-lang.com/docs/installation
    exit /b 1
)

where yarn >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Yarn not found
    echo Install from: https://yarnpkg.com/getting-started/install
    exit /b 1
)

echo [OK] All tools installed
echo.

REM Check wallet
set WALLET_PATH=keys\devnet\deployer-keypair.json

if not exist "%WALLET_PATH%" (
    echo [WARNING] Wallet not found at %WALLET_PATH%
    echo Creating wallet...
    if not exist "keys\devnet" mkdir keys\devnet
    solana-keygen new --outfile "%WALLET_PATH%" --no-bip39-passphrase
    echo [OK] Wallet created
) else (
    echo [OK] Wallet found
)

REM Configure Solana CLI
echo.
echo Configuring Solana CLI...
solana config set --url devnet
solana config set --keypair "%WALLET_PATH%"

for /f "tokens=*" %%i in ('solana-keygen pubkey "%WALLET_PATH%"') do set PUBKEY=%%i
echo [OK] Using wallet: %PUBKEY%

REM Check balance
echo.
echo Checking SOL balance...
for /f "tokens=1" %%i in ('solana balance') do set BALANCE=%%i
echo Current balance: %BALANCE% SOL

REM Note: Windows batch doesn't have easy float comparison, so we skip auto-airdrop
echo If balance is low, run: solana airdrop 2
echo Or use faucet: https://faucet.solana.com
echo.
pause

REM Install dependencies
echo.
echo Installing dependencies...
call yarn install
echo [OK] Dependencies installed

REM Clean previous builds
echo.
echo Cleaning previous builds...
call anchor clean
echo [OK] Clean complete

REM Build programs
echo.
echo Building programs...
call anchor build
echo [OK] Build complete

REM Verify IDL generation
echo.
echo Verifying IDL generation...
if exist "target\idl\honorary_lp.json" (
    echo [OK] honorary_lp.json generated
) else (
    echo [ERROR] honorary_lp.json not found
    exit /b 1
)

if exist "target\idl\cp_amm.json" (
    echo [OK] cp_amm.json generated
) else (
    echo [ERROR] cp_amm.json not found
    exit /b 1
)

REM Deploy programs
echo.
echo Deploying Honorary LP program...
call anchor deploy --provider.cluster devnet --program-name honorary_lp

set PROGRAM_ID=FvtoHMQ2BakPHqGSvCoKmdyDN3rNruPqEZuFqAYCwPjz

echo.
echo Verifying deployment...
solana program show %PROGRAM_ID% --url devnet >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    echo [OK] Program deployed successfully
    echo.
    solana program show %PROGRAM_ID% --url devnet
) else (
    echo [ERROR] Program deployment failed
    exit /b 1
)

REM Display summary
echo.
echo ==========================================
echo  DEPLOYMENT COMPLETE
echo ==========================================
echo.
echo Summary:
echo   Program ID: %PROGRAM_ID%
echo   Wallet: %PUBKEY%
echo   Balance: %BALANCE% SOL
echo   Cluster: devnet
echo.
echo View on Explorer:
echo   https://explorer.solana.com/address/%PROGRAM_ID%?cluster=devnet
echo.
echo Next Steps:
echo   1. Run tests: anchor test tests\initializePolicy.test.ts
echo   2. Or: yarn test tests\initializePolicy.test.ts
echo   3. Check logs: solana logs --url devnet
echo.
echo ==========================================
pause
