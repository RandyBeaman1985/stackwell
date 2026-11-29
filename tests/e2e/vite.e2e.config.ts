// Vite config for end-to-end runs: same as the app, but the dev server never pushes reloads.
// Source files can change while a suite runs (other work in the repo); a hot reload mid-test
// silently resets the game and fails whatever step comes next.
import { defineConfig, mergeConfig } from 'vite';
import base from '../../vite.config';

export default mergeConfig(base, defineConfig({
  server: { hmr: false, watch: null },
}));
