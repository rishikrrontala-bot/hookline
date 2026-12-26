import { cpSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// MediaPipe resolves its loader and matching binary together at run time.
// Serve both from this deployment, including when hosted below /hookline/.
cpSync('node_modules/@mediapipe/tasks-vision/wasm', 'public/vision/wasm', { recursive: true });

export default defineConfig({
  // GitHub Pages serves a project site from /<repo>/, so the build needs a base
  // path. Local dev stays at the root — VITE_BASE is only set in CI.
  base: process.env.VITE_BASE ?? '/',
  plugins: [react()],
  worker: { format: "es" },
  server: { port: 5273, host: true },
  build: {
    target: 'es2022',
  },
});
