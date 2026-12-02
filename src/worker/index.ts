import { Hono } from 'hono';
import { DEFAULT_META, MARKETING_META, SITEMAP_PATHS } from '../shared/seo';
import type { AppEnv, Env, SmsQueueMessage } from './env';
import { files, HttpError, log, recordError } from './lib/util';
import { admin } from './routes/admin';
import { auth } from './routes/auth';
import { categories, contractors, groups, onboardingLinks } from './routes/contractors';
import { dev } from './routes/dev';
import { insights } from './routes/insights';
import { jobs, templates } from './routes/jobs';
import { messages } from './routes/messages';
import { org } from './routes/org';
import { pub } from './routes/public';
import { webhooks } from './routes/webhooks';
import { processMessage } from './services/outbox';
import { runCron } from './services/tasks';

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  c.set('requestId', c.req.header('cf-ray') ?? crypto.randomUUID());
  await next();
});

app.onError(async (err, c) => {
  if (err instanceof HttpError) {
    if (err.status === 429 && (err.details as { retry_after?: number } | undefined)?.retry_after) c.header('retry-after', String((err.details as { retry_after: number }).retry_after));
    return c.json({ error: { code: err.code, message: err.message, details: err.details ?? undefined } }, err.status as 400);
  }
  // Unexpected: log with a correlation id, tell the client nothing about internals.
  await recordError(c.env, 'http.unhandled', err, { path: new URL(c.req.url).pathname, method: c.req.method, requestId: c.get('requestId') });
  return c.json({ error: { code: 'internal', message: 'Something went wrong on our side. Please try again.', request_id: c.get('requestId') } }, 500);
});

// ── API ──
const api = new Hono<AppEnv>();
api.use('*', async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
  c.header('x-content-type-options', 'nosniff');
});
api.use('/public/*', async (c, next) => {
  await next();
  c.header('referrer-policy', 'no-referrer');
  c.header('x-robots-tag', 'noindex, nofollow');
});
api.route('/auth', auth);
api.route('/org', org);
api.route('/contractors', contractors);
api.route('/categories', categories);
api.route('/groups', groups);
api.route('/onboarding-links', onboardingLinks);
api.route('/jobs', jobs);
api.route('/templates', templates);
api.route('/messages', messages);
api.route('/insights', insights);
api.route('/admin', admin);
api.route('/public', pub);
api.route('/dev', dev);
api.get('/health', async (c) => {
  await c.env.DB.prepare('SELECT 1').first();
  return c.json({ ok: true, env: c.env.APP_ENV });
});
api.all('*', () => { throw new HttpError(404, 'not_found', 'Not found'); });
app.route('/api', api);
app.route('/webhooks', webhooks);

// Organisation logos: public by design (they appear on contractor pages), addressed by unguessable keys.
app.get('/files/logo/:key', async (c) => {
  const key = c.req.param('key');
  if (!/^[A-Za-z0-9_-]{10,40}\.(png|jpg|webp)$/.test(key)) return c.notFound();
  const obj = await files(c.env).get(`logos/${key}`);
  if (!obj) return c.notFound();
  return new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'image/png', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } });
});

app.get('/robots.txt', (c) => c.text(c.env.APP_ENV === 'production'
  ? `User-agent: *\nAllow: /\nDisallow: /app/\nDisallow: /admin/\nDisallow: /api/\nDisallow: /j/\nDisallow: /join/\nDisallow: /p/\nDisallow: /dev/\nSitemap: ${c.env.APP_URL}/sitemap.xml\n`
  : 'User-agent: *\nDisallow: /\n'));
app.get('/sitemap.xml', (c) => c.body(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${SITEMAP_PATHS.map((p) => `<url><loc>${c.env.APP_URL}${p}</loc></url>`).join('')}</urlset>`, 200, { 'content-type': 'application/xml' }));

const PRIVATE_PREFIXES = ['/j/', '/join/', '/p/', '/app', '/admin', '/dev', '/invite/', '/verify-email', '/reset-password'];
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

/** Everything else is the SPA. Static files pass straight through; documents get security headers and per-page metadata. */
app.get('*', async (c) => {
  const url = new URL(c.req.url);
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('text/html')) return res;

  const path = url.pathname.replace(/\/+$/, '') || '/';
  const isPrivate = PRIVATE_PREFIXES.some((p) => path.startsWith(p));
  const meta = MARKETING_META[path] ?? DEFAULT_META;
  const headers = new Headers(res.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  headers.set('referrer-policy', isPrivate ? 'no-referrer' : 'strict-origin-when-cross-origin');
  if (isPrivate) {
    // Token-bearing and authenticated pages must never be cached, indexed, or leak their URL.
    headers.set('cache-control', 'no-store');
    headers.set('x-robots-tag', 'noindex, nofollow');
  } else headers.set('cache-control', 'public, max-age=0, must-revalidate');
  if (c.env.APP_ENV !== 'local' && c.env.APP_ENV !== 'test') {
    headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
    headers.set('content-security-policy', "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
  }
  const canonical = `${c.env.APP_URL}${path === '/' ? '' : path}`;
  const rewritten = new HTMLRewriter()
    .on('title', { element(e) { e.setInnerContent(isPrivate ? 'TaskBuzz' : meta.title); } })
    .on('meta[name="description"]', { element(e) { e.setAttribute('content', meta.description); } })
    .on('head', {
      element(e) {
        if (isPrivate) return void e.append('<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">', { html: true });
        e.append(`<link rel="canonical" href="${esc(canonical)}"><meta property="og:title" content="${esc(meta.title)}"><meta property="og:description" content="${esc(meta.description)}"><meta property="og:type" content="website"><meta property="og:url" content="${esc(canonical)}"><meta property="og:image" content="${esc(c.env.APP_URL)}/og.png"><meta name="twitter:card" content="summary_large_image">`, { html: true });
      },
    })
    .transform(new Response(res.body, { status: MARKETING_META[path] || isPrivate || res.status !== 200 ? res.status : 200, headers }));
  return rewritten;
});

export default {
  fetch: app.fetch,

  /** Queue consumer: one SMS per message. Failures are recorded on the row; the cron sweep is the safety net. */
  async queue(batch: MessageBatch<SmsQueueMessage>, env: Env): Promise<void> {
    for (const msg of batch.messages) {
      try {
        const result = await processMessage(env, msg.body.messageId);
        log('info', 'sms.processed', { messageId: msg.body.messageId, result });
        msg.ack();
      } catch (err) {
        await recordError(env, 'queue.consumer', err, { messageId: msg.body.messageId });
        msg.ack(); // processMessage already parked the row as 'ambiguous'; redelivery must not re-send
      }
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const out = await runCron(env, ctx);
    log('info', 'cron.tick', out);
  },
} satisfies ExportedHandler<Env, SmsQueueMessage>;
