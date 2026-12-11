import { spawnSync } from 'node:child_process';

const steps = ['typecheck', 'test', 'build', 'check:boundaries'];
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

for (const script of steps) {
  console.log(`[verify] running npm run ${script}`);
  const result = spawnSync(npmCmd, ['run', script], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) {
    console.error(`[verify] failed to spawn ${script}:`, result.error);
    process.exit(1);
  }
  if ((result.status ?? 1) !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log('[verify] all Wave 0 checks passed');
