import { defineConfig } from 'vitest/config';
import { loadTestEnv } from './test/global-setup.ts';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    globalSetup: ['./test/global-setup.ts'],
    env: loadTestEnv(),
    fileParallelism: false,
    unstubEnvs: true,
  },
});
