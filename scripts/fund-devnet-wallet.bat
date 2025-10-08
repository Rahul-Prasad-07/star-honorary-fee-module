@echo off
REM Fund devnet wallet with retries (Windows)

setlocal enabledelayedexpansion

set WALLET_PATH=keys\devnet\deployer-keypair.json
set TARGET_BALANCE=5
set AIRDROP_AMOUNT=1

echo ================================================
echo  Devnet Wallet Funding Script
echo ================================================
echo.

REM Check if wallet exists
if not exist "%WALLET_PATH%" (
    echo [ERROR] Wallet not found at %WALLET_PATH%
    echo Run: solana-keygen new --outfile %WALLET_PATH%
    exit /b 1
)

REM Configure Solana CLI
solana config set --url devnet >nul 2>nul
solana config set --keypair "%WALLET_PATH%" >nul 2>nul

for /f "tokens=*" %%i in ('solana-keygen pubkey "%WALLET_PATH%"') do set PUBKEY=%%i
echo Wallet: %PUBKEY%
echo.

REM Check current balance
for /f "tokens=1" %%i in ('solana balance --url devnet') do set BALANCE=%%i
echo Current balance: %BALANCE% SOL
echo Target balance: %TARGET_BALANCE% SOL
echo.

REM Simple check (batch doesn't do floating point well)
echo Requesting airdrops...
echo.

REM Request 5 airdrops with delays
for /L %%i in (1,1,5) do (
    echo Attempt %%i/5: Requesting %AIRDROP_AMOUNT% SOL...
    solana airdrop %AIRDROP_AMOUNT% --url devnet 2>nul
    if !ERRORLEVEL! EQU 0 (
        echo [OK] Airdrop successful
    ) else (
        echo [WARNING] Airdrop failed - rate limited or network issue
    )
    
    REM Wait between requests
    if %%i LSS 5 (
        echo Waiting 30 seconds...
        timeout /t 30 /nobreak >nul
    )
    echo.
)

REM Check final balance
echo ================================================
for /f "tokens=1" %%i in ('solana balance --url devnet') do set FINAL_BALANCE=%%i
echo Final balance: %FINAL_BALANCE% SOL
echo.

echo Try these if you need more SOL:
echo   1. Wait 5 minutes and run this script again
echo   2. Use web faucet: https://faucet.solana.com
echo   3. Paste address: %PUBKEY%
echo.

echo ================================================
echo.
echo Ready to run tests:
echo   yarn test:devnet
echo.
pause
