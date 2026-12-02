import { defineConfig, devices } from '@playwright/test';

// Browser tests run against the real Worker (vite dev → workerd, local D1, mock SMS adapter).
// No text message or email leaves the machine.
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5173', trace: 'off' },
  webServer: { command: 'npm run db:migrate:local && npm run dev', url: 'http://localhost:5173/api/health', reuseExistingServer: true, timeout: 120_000 },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
