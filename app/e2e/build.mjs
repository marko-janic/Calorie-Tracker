// Builds the static web export for the visual tests, with the E2E seed hook compiled in.
import { spawnSync } from 'node:child_process';

const result = spawnSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', 'dist-e2e', '--clear'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, EXPO_PUBLIC_E2E: '1' }
});
process.exit(result.status ?? 1);
