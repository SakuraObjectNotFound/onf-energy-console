// SPDX-FileCopyrightText: 2026 object not found
// SPDX-License-Identifier: MIT

import {defineConfig} from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  build: { license: { fileName: 'THIRD-PARTY.txt' } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': { target: process.env.ONF_BACKEND || 'http://127.0.0.1:8710', changeOrigin: true } }
  }
})
