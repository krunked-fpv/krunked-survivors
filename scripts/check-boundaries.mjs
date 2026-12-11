/**
 * Read-only Wave 0+ contract, deterministic `src/sim/` boundary, gate schema,
 * and strict clean-room IP-firewall checker.
 *
 * Writes zero files so it can run safely in CI, Gate-Watch, and read-only audits.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIM_BOUNDARY_CONTRACT, checkSimModuleSource } from '../src/contracts/index.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function fail(check, detail) {
  failures.push(`[${check}] ${detail}`);
}

function runGit(args, input) {
  return execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function walkFiles(dirPath) {
  if (!existsSync(dirPath)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(dirPath)) {
    const full = path.join(dirPath, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (stat.isFile()) {
      results.push(full);
    }
  }
  return results;
}

const ALLOWED_PACKED_ATLAS_PNGS = new Set([
  'public/art/atlas_main.png',
  'dist/art/atlas_main.png',
]);

const MAX_ATLAS_PNG_BYTES = 700 * 1024;

function validateAllowedAtlasPng(rel, fullPath, checkName) {
  const buf = readFileSync(fullPath);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 26 || !buf.subarray(0, 8).equals(sig)) {
    fail(checkName, `Allowlisted atlas ${rel} is not a valid PNG file`);
    return;
  }
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (bitDepth !== 8 || colorType !== 6) {
    fail(checkName, `Allowlisted atlas ${rel} must be 8-bit RGBA (8,6), got (${bitDepth},${colorType})`);
  }
  if (buf.length >= MAX_ATLAS_PNG_BYTES) {
    fail(checkName, `Allowlisted atlas ${rel} exceeds 700 KB budget (${buf.length} bytes)`);
  }
}

const DISALLOWED_MEDIA_AND_BINARY_EXTS = new Set([
  // Images & spritesheets
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tga', '.tif', '.tiff', '.ico', '.svg', '.avif',
  '.dds', '.ktx', '.ktx2',
  // Sprite & design project sources
  '.psd', '.psb', '.ase', '.aseprite', '.pyxel', '.kra', '.xcf', '.clip', '.ai', '.eps',
  '.atlas', '.plist', '.fnt',
  // Audio
  '.mp3', '.ogg', '.wav', '.flac', '.m4a', '.aac', '.aiff', '.opus',
  // Video
  '.mp4', '.webm', '.mov', '.mkv', '.avi',
  // Fonts
  '.ttf', '.otf', '.woff', '.woff2',
  // Engine archives, shaders & executables
  '.pck', '.pak', '.bundle', '.assets', '.ress', '.resource', '.unity3d',
  '.dat', '.dll', '.exe', '.vdf', '.shader', '.hlsl', '.glsl', '.spv',
]);

const REQUIRED_IGNORED_PROBES = [
  'probe.png',
  'nested/probe.jpg',
  'nested/probe.jpeg',
  'probe.webp',
  'probe.gif',
  'probe.bmp',
  'probe.tga',
  'probe.tiff',
  'probe.ico',
  'probe.svg',
  'probe.avif',
  'probe.ase',
  'probe.aseprite',
  'probe.psd',
  'probe.psb',
  'probe.pyxel',
  'probe.kra',
  'probe.xcf',
  'probe.atlas',
  'probe.plist',
  'probe.fnt',
  'probe.dds',
  'probe.mp3',
  'probe.ogg',
  'probe.wav',
  'probe.flac',
  'probe.mp4',
  'probe.webm',
  'probe.ttf',
  'probe.otf',
  'probe.woff',
  'probe.woff2',
  'probe.pck',
  'probe.pak',
  'probe.bundle',
  'probe.assets',
  'probe.resS',
  'probe.resource',
  'probe.unity3d',
  'probe.dll',
  'probe.exe',
  'probe.shader',
  'raw/sample.txt',
  'reference/sample.txt',
  'steam-recon/sample.txt',
  '.krunked-survivors-assets/oracle.json',
  '.krunked-qa/shot.txt',
  'dna/sample.txt',
  'SPEC.md',
  'ARCHITECTURE.md',
  'HANDOFF.md',
  'docs/notes.md',
  '.env',
  '.env.local',
  'auth.json',
  '.credentials.json',
];

// Segmented literals keep this blocklist auditable without embedding raw retail tokens.
const FORBIDDEN_CLEAN_ROOM_MARKERS = [
  ['pon', 'cle'].join(''),
  ['vampire', 'survivors'].join(''),
  ['vampire ', 'survivors'].join(''),
  ['steam', 'apps'].join(''),
  ['forest', 'texturepacked'].join(''),
  ['resources', '.assets'].join(''),
  ['shared', 'assets'].join(''),
  ['globalgame', 'managers'].join(''),
  ['program files', ' (x86)'].join(''),
  ['data:', 'image/'].join(''),
  ['data:', 'audio/'].join(''),
  ['data:', 'font/'].join(''),
];

const SECRET_BASENAMES = new Set(['.env', 'auth.json', '.credentials.json']);

const TEXT_SCAN_EXTS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx',
  '.json', '.html', '.css', '.md', '.txt', '.yml', '.yaml', '.toml', '.map',
]);

// 1. Validate .krunked-gate.json top-level schema and script wiring
const gatePath = path.join(repoRoot, '.krunked-gate.json');
const pkgPath = path.join(repoRoot, 'package.json');
const gateConfig = JSON.parse(readFileSync(gatePath, 'utf8'));
const pkgJson = JSON.parse(readFileSync(pkgPath, 'utf8'));
const allowedGateKeys = new Set(['npmScripts', 'checks']);
for (const key of Object.keys(gateConfig)) {
  if (!allowedGateKeys.has(key)) {
    fail('gate-schema', `Disallowed top-level key "${key}" in .krunked-gate.json`);
  }
}
if (!Array.isArray(gateConfig.npmScripts)) {
  fail('gate-schema', '.krunked-gate.json must declare top-level "npmScripts" array');
} else {
  const pkgScripts = pkgJson.scripts ?? {};
  for (const scriptName of ['typecheck', 'check:boundaries', 'test', 'build', 'verify']) {
    if (!gateConfig.npmScripts.includes(scriptName)) {
      fail('gate-schema', `Missing required script "${scriptName}" in .krunked-gate.json`);
    }
  }
  for (const scriptName of gateConfig.npmScripts) {
    if (typeof pkgScripts[scriptName] !== 'string' || pkgScripts[scriptName].trim() === '') {
      fail('gate-schema', `Gate script "${scriptName}" is missing from package.json`);
    }
  }
}

// 2. Validate .gitignore blocks raw/reference media, sprite projects, archives, local *.md, and secrets
let ignoredLines = [];
try {
  const output = runGit(
    ['check-ignore', '--no-index', '--stdin'],
    `${REQUIRED_IGNORED_PROBES.join('\n')}\n`,
  );
  ignoredLines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
} catch (err) {
  if (err && typeof err === 'object' && 'stdout' in err && typeof err.stdout === 'string') {
    ignoredLines = err.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  } else {
    fail('gitignore', `Failed to run git check-ignore: ${String(err)}`);
  }
}
const ignoredSet = new Set(ignoredLines);
for (const probe of REQUIRED_IGNORED_PROBES) {
  if (!ignoredSet.has(probe)) {
    fail('gitignore', `Required IP/secret/markdown firewall path is NOT ignored: ${probe}`);
  }
}
let readmeIgnored = false;
try {
  const out = runGit(['check-ignore', '--no-index', 'README.md']).trim();
  readmeIgnored = out === 'README.md';
} catch {
  readmeIgnored = false;
}
if (readmeIgnored) {
  fail('gitignore', 'README.md must remain unignored (!README.md)');
}

// 3. Validate tracked files: extensions, markdown policy, secrets, and clean-room IP markers
if (existsSync(path.join(repoRoot, 'HANDOFF.md'))) {
  fail('markdown-policy', 'HANDOFF.md must not exist');
}
const trackedFiles = runGit(['ls-files'])
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean);

for (const rel of trackedFiles) {
  const base = path.basename(rel).toLowerCase();
  const ext = path.extname(rel).toLowerCase();
  if (SECRET_BASENAMES.has(base) || base.startsWith('.env.')) {
    fail('secrets', `Tracked secret file detected: ${rel}`);
  }
  if (ext === '.md' && rel !== 'README.md') {
    fail('markdown-policy', `Only README.md may be tracked; found ${rel}`);
  }
  if (DISALLOWED_MEDIA_AND_BINARY_EXTS.has(ext)) {
    if (ALLOWED_PACKED_ATLAS_PNGS.has(rel)) {
      validateAllowedAtlasPng(rel, path.join(repoRoot, rel), 'ip-firewall');
    } else {
      fail('ip-firewall', `Tracked disallowed media/binary asset detected: ${rel}`);
    }
  }
  if (TEXT_SCAN_EXTS.has(ext) && rel !== 'package-lock.json') {
    const contentLower = readFileSync(path.join(repoRoot, rel), 'utf8').toLowerCase();
    for (const marker of FORBIDDEN_CLEAN_ROOM_MARKERS) {
      if (contentLower.includes(marker)) {
        fail('ip-firewall', `Tracked file ${rel} contains forbidden clean-room marker "${marker}"`);
      }
    }
  }
}

// 4. Validate dist/ output (when present) carries no disallowed media or clean-room markers
const distDir = path.join(repoRoot, 'dist');
const distFiles = walkFiles(distDir);
for (const full of distFiles) {
  const rel = path.relative(repoRoot, full).replace(/\\/g, '/');
  const ext = path.extname(rel).toLowerCase();
  if (DISALLOWED_MEDIA_AND_BINARY_EXTS.has(ext)) {
    if (ALLOWED_PACKED_ATLAS_PNGS.has(rel)) {
      validateAllowedAtlasPng(rel, full, 'dist-firewall');
    } else {
      fail('dist-firewall', `Built output contains disallowed media/binary file: ${rel}`);
    }
  }
  if (TEXT_SCAN_EXTS.has(ext)) {
    const contentLower = readFileSync(full, 'utf8').toLowerCase();
    for (const marker of FORBIDDEN_CLEAN_ROOM_MARKERS) {
      if (contentLower.includes(marker)) {
        fail('dist-firewall', `Built output ${rel} contains forbidden clean-room marker "${marker}"`);
      }
    }
  }
}

// 5. Enforce deterministic purity boundary on runtime modules under src/contracts/ and src/sim/
if (!Object.isFrozen(SIM_BOUNDARY_CONTRACT) || !Object.isFrozen(SIM_BOUNDARY_CONTRACT.determinism)) {
  fail('sim-boundary', 'SIM_BOUNDARY_CONTRACT must be deeply frozen');
}
const RUNTIME_CODE_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']);
const TEST_FILE_RE = /\.(?:test|spec)\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/;
const boundaryRoots = [SIM_BOUNDARY_CONTRACT.contractsRootDir, SIM_BOUNDARY_CONTRACT.simRootDir];
let scannedBoundaryFiles = 0;

for (const rootRel of boundaryRoots) {
  const files = walkFiles(path.join(repoRoot, rootRel));
  if (rootRel === SIM_BOUNDARY_CONTRACT.contractsRootDir && files.length === 0) {
    fail('sim-boundary', 'Expected runtime contract modules under src/contracts/');
  }
  for (const full of files) {
    const rel = path.relative(repoRoot, full).replace(/\\/g, '/');
    const ext = path.extname(rel).toLowerCase();
    if (!RUNTIME_CODE_EXTS.has(ext) || TEST_FILE_RE.test(rel)) {
      continue;
    }
    scannedBoundaryFiles += 1;
    const source = readFileSync(full, 'utf8');
    const violations = checkSimModuleSource(rel, source);
    for (const v of violations) {
      fail('sim-boundary', `${v.file}:${v.line} [${v.kind}/${v.category}] ${v.symbol}`);
    }
  }
}

// 6. Verify reserved live ports (4242, 4319, 5050) are never configured in runtime/tooling files
const reservedPortRe = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|port\s*[:=]|--port\s+|:)\s*(?:4242|4319|5050)\b/i;
for (const rel of trackedFiles) {
  if (rel === 'README.md' || rel === 'scripts/check-boundaries.mjs' || rel === 'package-lock.json') {
    continue;
  }
  const ext = path.extname(rel).toLowerCase();
  if (!TEXT_SCAN_EXTS.has(ext)) {
    continue;
  }
  const content = readFileSync(path.join(repoRoot, rel), 'utf8');
  if (reservedPortRe.test(content)) {
    fail('port-guard', `Reserved live port reference detected in ${rel}`);
  }
}

// 7. Verify cross-device browser target & mobile Safari viewport contract settings
const viteConfigText = readFileSync(path.join(repoRoot, 'vite.config.ts'), 'utf8');
for (const target of ['es2020', 'chrome87', 'safari14']) {
  if (!viteConfigText.includes(target)) {
    fail('compat-target', `vite.config.ts missing required build target "${target}"`);
  }
}
const indexHtmlText = readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
for (const directive of ['viewport-fit=cover', 'safe-area-inset-top', 'touch-action: none']) {
  if (!indexHtmlText.includes(directive)) {
    fail('compat-target', `index.html missing required mobile viewport directive "${directive}"`);
  }
}

if (failures.length > 0) {
  console.error(`[check-boundaries] FAILED with ${failures.length} issue(s):`);
  for (const item of failures) {
    console.error(`  - ${item}`);
  }
  process.exit(1);
}

console.log(
  `[check-boundaries] PASSED (tracked=${trackedFiles.length}, ignoredProbes=${REQUIRED_IGNORED_PROBES.length}, boundaryModules=${scannedBoundaryFiles}, distFiles=${distFiles.length})`,
);
