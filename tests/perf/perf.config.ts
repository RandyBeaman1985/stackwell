// Frame-pacing harness config: the e2e setup (same dev server, same SwiftShader GL flags), pointed at tests/perf.
// Run: npx playwright test --config tests/perf/perf.config.ts   (PERF_LABEL=before|after names the JSON output)
// Not part of the default `npx playwright test` run (that one only looks in tests/e2e).
// PERF_GL=metal renders with the machine's GPU (ANGLE on Metal, macOS) instead of SwiftShader: frame pacing
// then resembles what a player sees. The default (SwiftShader) is GPU-bound at a few fps, so only its CPU
// timings mean anything.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import base from '../../playwright.config';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const web = Array.isArray(base.webServer) ? base.webServer[0]! : base.webServer!;
const gl = process.env['PERF_GL'] === 'metal'
  ? ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu']
  : (base.use?.launchOptions?.args ?? []);

export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: /.*\.perf\.ts$/,
  timeout: 15 * 60_000,
  outputDir: resolve(root, 'test-results/perf'),
  use: { ...base.use, launchOptions: { ...base.use?.launchOptions, args: gl } },
  projects: (base.projects ?? []).map((p) => ({ ...p, use: { ...p.use, launchOptions: { args: gl } } })),
  webServer: { ...web, cwd: root },
});
