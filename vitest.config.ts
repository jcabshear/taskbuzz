import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          // Tests never talk to Twilio: the provider is the in-memory mock, and "twilio" webhooks are signed with this throwaway token.
          bindings: { TEST_MIGRATIONS: migrations, APP_ENV: 'test', APP_URL: 'https://test.taskbuzz.app', APP_SECRET: 'test-secret-not-used-anywhere-else', SMS_PROVIDER: 'mock', EMAIL_PROVIDER: 'log', TWILIO_AUTH_TOKEN: 'test-twilio-token', PLATFORM_ADMIN_EMAILS: 'root@taskbuzz.test' },
        },
      }),
    ],
    test: { include: ['test/**/*.test.ts'], setupFiles: ['./test/setup.ts'], testTimeout: 30_000 },
  };
});
