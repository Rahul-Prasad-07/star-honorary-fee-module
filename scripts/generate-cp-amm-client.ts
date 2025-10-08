import { createFromRoot } from '@codama/nodes';
import { rootNodeFromAnchor, type AnchorIdl } from '@codama/nodes-from-anchor';
import { renderVisitor as renderJavaScriptVisitor } from "@codama/renderers-js";
import { renderVisitor as renderRustVisitor } from "@codama/renderers-rust";
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load cp-amm IDL
const cpAmmIdlPath = path.join(__dirname, '..', 'idl', 'cp_amm.json');
const cpAmmIdl = JSON.parse(fs.readFileSync(cpAmmIdlPath, 'utf-8')) as AnchorIdl;

// Create Codama tree
const codama = createFromRoot(rootNodeFromAnchor(cpAmmIdl));

// Generate TypeScript client
const tsOutputDir = path.join(__dirname, '..', 'clients', 'ts', 'cp-amm');
codama.accept(renderJavaScriptVisitor(tsOutputDir));

console.log('✅ TypeScript client generated at:', tsOutputDir);

// Generate Rust client (optional, for CPI)
const rustOutputDir = path.join(__dirname, '..', 'clients', 'rust', 'cp-amm');
codama.accept(renderRustVisitor(rustOutputDir));

console.log('✅ Rust client generated at:', rustOutputDir);