#!/usr/bin/env node
/**
 * Cross-platform entry point for build.py.
 * Tries the usual Python 3 command names so `npm run build` works on
 * Windows (python), Linux/macOS (python3) and Vercel's build image alike.
 */
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const fallback = process.platform === 'win32'
  ? ['python', 'py', 'python3']
  : ['python3', 'python'];
const candidates = [process.env.PYTHON, ...fallback].filter(Boolean);

for (const cmd of candidates) {
  const res = spawnSync(cmd, ['build.py', ...args], { stdio: 'inherit' });
  if (res.error && res.error.code === 'ENOENT') continue;
  // Windows Store stubs exit with 9009 when Python isn't installed under that alias.
  if (res.status === 9009) continue;
  process.exit(typeof res.status === 'number' ? res.status : 1);
}

console.error('Could not find Python 3. Install Python or run: python build.py');
process.exit(1);
