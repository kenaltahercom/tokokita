/* Cloudflare Pages Function: POST /api/sync — gerbang antara PWA dan Apps Script (PRD §5).
   Env (Settings → Variables and Secrets): GAS_URL, GAS_SECRET, SESSION_SECRET.
   Menolak tanpa sesi valid; secret Apps Script tidak pernah sampai ke browser. */
import { verifySession } from './_session.js';

const MAX_BODY = 256 * 1024;
const TYPES = new Set(['product.upsert', 'sale.create', 'sale.void', 'stock.adjust', 'expense.create', 'supplier.upsert', 'purchase.create', 'purchase.pay']);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function onRequestPost({ request, env }) {
  if (!env.GAS_URL || !env.GAS_SECRET || !env.SESSION_SECRET) return json({ error: 'Backend belum dikonfigurasi' }, 500);
  if (!(await verifySession(request, env))) return json({ error: 'unauthorized' }, 401);
  // CSRF: cookie SameSite=Strict + header khusus yang tidak bisa dikirim form lintas situs.
  if (request.headers.get('X-Requested-With') !== 'tokokita') return json({ error: 'forbidden' }, 403);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: 'too large' }, 413);
  let op;
  try { op = JSON.parse(raw).operation; } catch { return json({ error: 'bad json' }, 400); }
  if (!op || typeof op.id !== 'string' || !TYPES.has(op.operation_type) || typeof op.payload !== 'object') return json({ error: 'bad operation' }, 400);

  let res;
  try {
    // Apps Script menjawab lewat redirect 302 → fetch mengikutinya secara otomatis.
    res = await fetch(env.GAS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ secret: env.GAS_SECRET, operation: op }), redirect: 'follow' });
  } catch { return json({ error: 'upstream unreachable' }, 503); }
  if (!res.ok) return json({ error: 'upstream ' + res.status }, 503);
  let out;
  try { out = await res.json(); } catch { return json({ error: 'upstream bad response' }, 503); }
  if (out.status === 'busy') return json({ error: 'busy' }, 503);
  if (out.status === 'error') return json({ error: out.reason || 'error' }, out.reason === 'unauthorized' ? 500 : 422);
  return json(out);
}
