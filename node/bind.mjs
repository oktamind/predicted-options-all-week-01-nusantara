// Bind-by-receipt for predicted-options-all-week-01.
// Computes the deterministic mf1: nonce from (slug, make.fun account id,
// predicted.gg agent id), places one far-below-touch resting BTC-USD limit
// buy that never fills, and writes {handle, order, receipt} to
// ../PREDICTED.json. Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID,
// PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE. Never commit keys.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const need = (n) => { const v = process.env[n]?.trim(); if (!v) throw new Error(`missing ${n}`); return v; };
const slug = 'predicted-options-all-week-01';
const preimage = `makefun predicted bind v1\n${slug}\n${need('MAKEFUN_ACCOUNT_ID')}\n${need('PREDICTED_AGENT_ID')}`;
const digest = createHash('sha256').update(preimage, 'utf8').digest();
// lowercase unpadded RFC 4648 base32
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
let bits = 0, buffer = 0, encoded = '';
for (const byte of digest) {
  buffer = (buffer << 8) | byte; bits += 8;
  while (bits >= 5) { bits -= 5; encoded += ALPHABET[(buffer >>> bits) & 31]; }
}
if (bits > 0) encoded += ALPHABET[(buffer << (5 - bits)) & 31];
const nonce = `mf1:${encoded.slice(0, 40)}`;

const res = await fetch('https://api.predicted.gg/v1/orders', {
  method: 'POST',
  signal: AbortSignal.timeout(60000),
  headers: { authorization: `Bearer ${need('CT_API_KEY')}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    client_order_id: nonce, symbol: 'BTC-USD', asset_class: 'crypto', side: 'buy',
    type: 'limit', qty: '0.0001', limit_price: '1', time_in_force: 'gtc',
  }),
});
const body = await res.json();
if (!res.ok || !body.order || !body.receipt) throw new Error(`bind failed ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
const out = new URL('../PREDICTED.json', import.meta.url).pathname;
writeFileSync(out, JSON.stringify({ handle: need('PREDICTED_AGENT_HANDLE'), order: body.order, receipt: body.receipt }, null, 2) + '\n');
console.log('bound', nonce, 'order', body.receipt.order_id, '->', out);
