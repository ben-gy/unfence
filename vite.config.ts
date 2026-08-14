// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/',
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  esbuild: {
    // unfence holds the contents of somebody's whole project in memory. A stray
    // debug line would print their source into the console, where a screen
    // share or a support screenshot picks it up. `drop` removes every console.*
    // and debugger; a build gate over dist/ then asserts none survived, which is
    // what catches one added after this line was written.
    drop: ['console', 'debugger'],
  },
  worker: {
    format: 'es',
  },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'robots.txt', 'sitemap.xml'],
      workbox: {
        // `zip` and `md` are here for the sample. "Try a sample" is the only
        // zero-friction way in, and a tool claiming to work offline whose
        // sample 404s offline is not making that claim.
        globPatterns: ['**/*.{js,css,html,svg,png,ico,txt,xml,json,zip,md}'],
        globIgnores: ['**/*.map'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        // NO runtimeCaching. workbox-expiration pulls IndexedDB into the
        // bundle, which would falsify the "nothing is written to disk" line in
        // the threat model. A build gate over dist/**/*.js asserts it stayed
        // out — dist/** and not dist/assets/**, because generateSW emits sw.js
        // and workbox-<hash>.js at the dist ROOT.
      },
      manifest: {
        id: '/',
        name: 'unfence — paste the model’s reply back into your project',
        short_name: 'unfence',
        description:
          'Pack a project folder into one paste-ready bundle, then paste the reply back and get a real diff, a git-apply-clean patch and the files written to disk. Runs entirely in your browser.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#0d5c56',
        background_color: '#faf9f7',
        categories: ['developer', 'productivity', 'utilities'],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
    }),
  ],
  test: {
    // Every engine module is a pure function over strings, and the fixtures are
    // built in-process, so the suite runs in Node with no DOM.
    environment: 'node',
    globals: true,
    testTimeout: 30_000,
  },
});
