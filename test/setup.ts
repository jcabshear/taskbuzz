import { applyD1Migrations, env } from 'cloudflare:test';
import type { D1Migration } from '@cloudflare/vitest-plugin';

declare global {
  namespace Cloudflare { interface Env extends TestEnv {} }
}
type TestEnv = import('../src/worker/env').Env & { TEST_MIGRATIONS: D1Migration[] };

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
