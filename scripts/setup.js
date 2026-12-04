#!/usr/bin/env node
'use strict';

/**
 * Local dev setup for this extension.
 *
 *   1. npm install --legacy-peer-deps
 *      @types/node is pinned to 16.x to match VS Code 1.78's Node runtime,
 *      but vitest 1.6.x declares an optional peer of ^18 || >=20, so plain
 *      `npm install` fails with ERESOLVE. CI uses the same flag.
 *   2. npm run build in the sibling ../data-viewer checkout.
 *   3. Replace node_modules/@winse/data-viewer with a link (junction on
 *      Windows) to that checkout, so tsc and esbuild pick up the local dist.
 *      If no sibling checkout exists, the npm-installed copy is kept.
 *
 * Usage:
 *   node scripts/setup.js                 # install, build, link
 *   node scripts/setup.js --no-install    # build + link only
 *   node scripts/setup.js --no-link       # install only
 *   DATA_VIEWER_PATH=/path/to/data-viewer node scripts/setup.js
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const projectRoot = path.resolve(__dirname, '..');
const cliArgs = new Set(process.argv.slice(2));
const skipInstall = cliArgs.has('--no-install');
const skipLink = cliArgs.has('--no-link');

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const dataViewerDir = path.resolve(
  projectRoot,
  process.env.DATA_VIEWER_PATH || path.join('..', 'data-viewer'),
);
const linkPath = path.join(projectRoot, 'node_modules', '@winse', 'data-viewer');

function fail(message) {
  console.error(`\n[setup] ERROR: ${message}`);
  process.exit(1);
}

function run(cmd, cmdArgs, cwd) {
  const printable = `${cmd} ${cmdArgs.join(' ')}`;
  console.log(`[setup] > ${printable}`);
  const options = { cwd, stdio: 'inherit' };
  const result = process.platform === 'win32'
    // npm.cmd must run through the shell on Windows
    ? spawnSync(printable, { ...options, shell: true })
    : spawnSync(cmd, cmdArgs, options);
  if (result.error) fail(result.error.message);
  if (result.status !== 0) fail(`"${printable}" exited with code ${result.status}`);
}

function installProjectDeps() {
  console.log('[setup] 1/3 Installing dependencies (--legacy-peer-deps)');
  run(npm, ['install', '--legacy-peer-deps'], projectRoot);
}

function buildDataViewer() {
  console.log('[setup] 2/3 Building @winse/data-viewer');
  const pkgPath = path.join(dataViewerDir, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    console.warn(`[setup] WARNING: no data-viewer checkout at ${dataViewerDir}, skipping local link.`);
    return false;
  }
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (pkg.name !== '@winse/data-viewer') {
    fail(`${dataViewerDir} is not @winse/data-viewer (found "${pkg.name}").`);
  }
  if (!fs.existsSync(path.join(dataViewerDir, 'node_modules', 'typescript'))) {
    run(npm, ['install'], dataViewerDir);
  }
  run(npm, ['run', 'build'], dataViewerDir);
  if (!fs.existsSync(path.join(dataViewerDir, 'dist', 'core.d.ts'))) {
    fail(`build finished but ${path.join(dataViewerDir, 'dist', 'core.d.ts')} is missing.`);
  }
  return true;
}

function removeExistingPackage() {
  let stat;
  try {
    stat = fs.lstatSync(linkPath);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) {
    try {
      fs.unlinkSync(linkPath);
    } catch {
      // Windows junctions occasionally need rmdir instead of unlink
      fs.rmdirSync(linkPath);
    }
  } else {
    fs.rmSync(linkPath, { recursive: true, force: true });
  }
}

function linkDataViewer() {
  console.log('[setup] 3/3 Linking node_modules/@winse/data-viewer');
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  removeExistingPackage();
  fs.symlinkSync(dataViewerDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
  if (!fs.existsSync(path.join(linkPath, 'dist', 'core.d.ts'))) {
    fail('link created, but dist/core.d.ts is not reachable through it.');
  }
  console.log(`[setup] Linked: ${linkPath} -> ${dataViewerDir}`);
}

if (!skipInstall) installProjectDeps();
if (!skipLink && buildDataViewer()) linkDataViewer();
console.log('\n[setup] Done. Next: npm run compile');
