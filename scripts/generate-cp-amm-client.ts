import { rootNodeFromAnchor, type AnchorIdl } from '@codama/nodes-from-anchor';
import { visit } from '@codama/visitors-core';
import { renderVisitor as renderJavaScriptVisitor } from "@codama/renderers-js";
import { renderVisitor as renderRustVisitor } from "@codama/renderers-rust";
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

//@ts-ignore
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {
    console.log('🚀 Generating CP-AMM client from IDL...\n');

    // Load cp-amm IDL
    const cpAmmIdlPath = path.join(__dirname, '..', 'idl', 'cp_amm.json');

    if (!fs.existsSync(cpAmmIdlPath)) {
        console.error('❌ Error: cp_amm.json not found at:', cpAmmIdlPath);
        console.error('\nRun this first:');
        console.error('  anchor idl fetch cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG --provider.cluster devnet --out idl/cp_amm.json\n');
        process.exit(1);
    }

    console.log('📖 Reading IDL from:', cpAmmIdlPath);
    const cpAmmIdl = JSON.parse(fs.readFileSync(cpAmmIdlPath, 'utf-8')) as AnchorIdl;
    const metadata = cpAmmIdl.metadata as any;
    console.log('   Program:', metadata?.name || 'cp_amm');
    console.log('   Address:', metadata?.address || 'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG');

    // Create Codama tree
    console.log('\n🌲 Building Codama tree...');
    const root = rootNodeFromAnchor(cpAmmIdl);

    // Generate TypeScript client
    console.log('📝 Generating TypeScript client...');
    const tsOutputDir = path.join(__dirname, '..', 'clients', 'ts', 'cp-amm');
    fs.mkdirSync(tsOutputDir, { recursive: true });
    await visit(root, renderJavaScriptVisitor(tsOutputDir));
    console.log('   ✅ TypeScript client generated at:', tsOutputDir);

    // Generate Rust client
    console.log('📝 Generating Rust CPI client...');
    const rustOutputDir = path.join(__dirname, '..', 'clients', 'rust', 'cp-amm');
    fs.mkdirSync(rustOutputDir, { recursive: true });
    visit(root, renderRustVisitor(rustOutputDir));
    console.log('   ✅ Rust client generated at:', rustOutputDir);

    console.log('\n✨ Client generation complete!\n');
    console.log('Next steps:');
    console.log('1. Use in Rust: Add to Cargo.toml:');
    console.log('   cp-amm-client = { path = "../../clients/rust/cp-amm" }');
    console.log('\n2. Use in TypeScript: Import from:');
    console.log('   import { cpAmmProgram } from "./clients/ts/cp-amm"');
    console.log('\n3. Build honorary-lp standalone:');
    console.log('   anchor build --program-name honorary_lp\n');
}

main().catch((err) => {
    console.error('❌ Error:', err);
    process.exit(1);
});