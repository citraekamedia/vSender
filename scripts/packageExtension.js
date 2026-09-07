#!/usr/bin/env node
/**
 * packageExtension.js
 *
 * Packages the extension folder into a store-ready distribution ZIP.
 * Validates manifest first and excludes unwanted files (.DS_Store, etc.).
 */

import { readFileSync, existsSync, unlinkSync } from 'fs';
import { fileURLToPath } from 'url';
import { join, dirname } from 'path';
import { execSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');
const manifestPath = join(rootDir, 'extension', 'manifest.json');

// 1. Run manifest validation
console.log('🔍 Validating manifest.json...');
execSync('node scripts/validateManifest.js', { cwd: rootDir, stdio: 'inherit' });

// 2. Read version
const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
const version = manifest.version;
const zipName = `vsender-v${version}.zip`;
const zipPath = join(rootDir, zipName);

// 3. Remove old zip if exists
if (existsSync(zipPath)) {
  unlinkSync(zipPath);
  console.log(`🗑️ Removed existing ${zipName}`);
}

// 4. Build fresh zip
console.log(`📦 Creating ${zipName}...`);
execSync(
  `cd extension && zip -r "../${zipName}" . -x "*.DS_Store" -x "__MACOSX/*" -x "*.crx" -x "*.pem"`,
  { cwd: rootDir, stdio: 'inherit' }
);

console.log(`\n🎉 Successfully packaged: ${zipName}`);
console.log('Ready for Chrome Web Store upload or GitHub release!\n');
