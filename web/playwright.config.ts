import { defineConfig, devices } from '@playwright/test'

// PW_PORT lets parallel worktrees run e2e side by side.
const PORT = Number(process.env.PW_PORT ?? 5173)

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure'
  },
  // Edge is already on the machine; no browser download needed.
  projects: [{ name: 'msedge', use: { ...devices['Desktop Edge'], channel: 'msedge' } }],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    port: PORT,
    env: { API_PROXY: 'http://localhost:9' },
    reuseExistingServer: false // a running `pnpm dev` points at the real app
  }
})
