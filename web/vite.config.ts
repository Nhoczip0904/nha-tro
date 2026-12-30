import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

export default defineConfig({
  plugins: [
    // Must come before react(): it generates src/routeTree.gen.ts.
    tanstackRouter({
      target: 'react',
      routesDirectory: 'src/routes',
      generatedRouteTree: 'src/routeTree.gen.ts',
      routeFileIgnorePattern: '(_components|_hooks|\\.test)',
      autoCodeSplitting: false
    }),
    react(),
    tailwindcss()
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src')
    }
  },
  server: {
    port: 5173,
    // Object form keeps the page's Host, which the server compares with Origin. Playwright sets API_PROXY to a dead
    // port, so a request a test forgot to mock never reaches the real app.
    proxy: { '/api': { target: process.env.API_PROXY ?? 'http://localhost:5287' } }
  },
  build: {
    // The .NET app serves this folder; the old UI lives in git history.
    outDir: '../src/NhaTro/wwwroot',
    emptyOutDir: true
  }
})
