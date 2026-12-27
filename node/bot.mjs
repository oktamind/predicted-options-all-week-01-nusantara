// Nusantara Theta Harvest — defined-risk options income for predicted-options-all-week-01.
//
// Why this shape: the score is annualized MPPM(gamma=10) over five NYSE
// trading-day splits. Gamma 10 punishes variance roughly four times as hard
// as it rewards mean return, so the winning profile is small, steady,
// positive-theta premium collection with capped tails — not long-premium
// lottery tickets (decay + spread bleed) and not naked short vol (one gap
// day ends the week). Every structure here is defined-risk:
//
//   * BTC iron condor (Deribit, ~11 DTE): short ~0.25-delta put/call,
//     long ~0.10-delta wings, 0.20 BTC per leg. Trades 24/7, so it starts
//     earning theta immediately, including the holiday weekend.
//   * ETH iron condor (Deribit, ~11 DTE): same deltas, 4.0 ETH per leg.
//     BTC/ETH are correlated, so this is size diversification across two
//     books rather than a hedge; total crypto short-vol notional is kept
//     near 20% of equity.
//   * SPY bull put spread (US listed, ~18 DTE): short ~0.25-delta put,
//     long ~0.10-delta put, 3 contracts. Holiday week: seven calendar
//     days of theta against five trading sessions, with a bullish tilt
//     matching the prevailing uptrend and put skew (puts carry the richer
//     premium). Also satisfies the "at least one US listed fill" rule so
//     the window signs on the NYSE 252-day grid.
//   * SPY bull call spread (US listed, ~18 DTE): long ~0.40-delta call,
//     short ~0.18-delta call, 1 contract. Cheap long gamma that pays in
//     the melt-up scenario where the put spread only grinds.
//
// Execution discipline (spread cost is the silent killer at this size):
//   * Wings/long legs first, shorts only after the long leg is filled, so
//     the book is never naked, even mid-entry or after a restart.
//   * Deribit legs start as limit orders at the mid and walk toward the
//     touch over ~3 hours before crossing as market orders. Patient
//     limits can halve the entry spread cost versus crossing immediately.
//   * US legs are market orders in the first regular session (no reliable
//     free OPRA quote feed; SPY spreads are a few cents on these deltas).
//   * No closing round-trips unless risk demands it: take profit when a
//     condor/spread can be closed for <=35% of the credit collected,
//     stop a structure at 2x credit lost, flatten everything if equity
//     falls 2.5% from start, and flatten on the final session afternoon
//     so the last split is locked rather than left to the closing mark.
//
// Every race order is tagged client_order_id "mf1.<commit8>.<n>".
// Paper trading only. Keys come from the environment, never the repo.
//
// Env: CT_API_KEY (required), RACE_COMMIT8 (required),
//      BOT_STATE (state file path), DRY=1 (plan only, no orders),
//      POLL_SEC (default 300).

import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const API = 'https://api.predicted.gg';
const DERIBIT = 'https://www.deribit.com/api/v2/public';
const START_EQUITY = 100000;
const FLATTEN_AT = Date.parse('2027-01-04T20:15:00Z'); // final session afternoon ET
const RACE_END = Date.parse('2027-01-04T21:30:00Z');
const DRY = process.env.DRY === '1';
const POLL_SEC = Math.max(60, Number(process.env.POLL_SEC || 300));
const STATE_PATH = process.env.BOT_STATE || new URL('./bot-state.json', import.meta.url).pathname;

const apiKey = process.env.CT_API_KEY;
const commit8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
if (!DRY && !apiKey) throw new Error('CT_API_KEY required');
if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');

const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- state ----------
let state = { seq: Math.floor(Date.now() / 1000), legs: {}, structures: {}, done: false };
if (existsSync(STATE_PATH)) {
  try { state = { ...state, ...JSON.parse(readFileSync(STATE_PATH, 'utf8')) }; } catch { /* fresh */ }
}
function save() { if (!DRY) writeFileSync(STATE_PATH, JSON.stringify(state, null, 2)); }

// ---------- http ----------
async function api(path, init = {}) {
  const r = await fetch(API + path, {
    ...init,
    signal: AbortSignal.timeout(60000),
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', accept: 'application/json' },
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${path}: ${t.slice(0, 300)}`);
  return JSON.parse(t);
}
async function deribit(path) {
  const r = await fetch(DERIBIT + path, { signal: AbortSignal.timeout(30000), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`deribit ${r.status} ${path}`);
  return (await r.json()).result;
}
async function yahoo(symbol) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`,
    { signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`yahoo ${r.status} ${symbol}`);
  const d = (await r.json()).chart.result[0];
  return d.meta.regularMarketPrice;
}

// ---------- black-scholes helpers (strike selection only) ----------
const ncdf = (x) => 0.5 * (1 + Math.erf(x / Math.sqrt(2)));
Math.erf = Math.erf || ((x) => { // Abramowitz-Stegun, plenty for strike picks
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
});
function bsDelta(S, K, T, iv, type) {
  const d1 = (Math.log(S / K) + 0.5 * iv * iv * T) / (iv * Math.sqrt(T));
  return type === 'C' ? ncdf(d1) : ncdf(d1) - 1;
}
function strikeForDelta(S, T, iv, target, type, grid) {
  let best = null, bestErr = 1e9;
  for (const K of grid) {
    const err = Math.abs(bsDelta(S, K, T, iv, type) - target);
    if (err < bestErr) { bestErr = err; best = K; }
  }
  return best;
}

// ---------- orders ----------
async function placeOrder({ symbol, side, qty, type = 'market', limitPrice = null }) {
  state.seq += 1;
  const clientOrderId = `mf1.${commit8}.${state.seq}`;
  const body = {
    client_order_id: clientOrderId, symbol, asset_class: 'option', side, type,
    qty: String(qty), time_in_force: type === 'limit' ? 'gtc' : 'day',
  };
  if (type === 'limit') body.limit_price = String(limitPrice);
  save();
  if (DRY) { log('DRY order', JSON.stringify(body)); return { order: { status: 'dry' } }; }
  const res = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
  log('order', side, qty, symbol, type, limitPrice ?? '', clientOrderId, res.order?.status, res.receipt?.order_id || '');
  return res;
}
async function positions() {
  const d = await api('/v1/positions');
  const m = new Map();
  for (const p of d.items || []) m.set(p.symbol, { qty: Number(p.qty), mark: p.mark_price != null ? Number(p.mark_price) : null });
  return m;
}
async function equity() {
  const a = await api('/v1/account');
  return Number(a.equity ?? a.cash ?? 0);
}

// ---------- Deribit condors ----------
async function deribitChain(base, expiryTag) {
  const all = await deribit('/get_instruments?currency=USDC&kind=option&expired=false');
  return all.filter((x) => x.instrument_name.startsWith(`${base}-${expiryTag}-`));
}
async function ticker(name) {
  const t = await deribit(`/ticker?instrument_name=${encodeURIComponent(name)}`);
  return { bid: t.best_bid_price, ask: t.best_ask_price, mark: t.mark_price, iv: t.mark_iv / 100,
           delta: t.greeks?.delta, index: t.index_price };
}

// One condor leg plan: wings (buy) first, then shorts (sell).
async function planCondor(id, base, expiryTag, qty, expiryMs) {
  if (state.structures[id]) return state.structures[id];
  const chain = await deribitChain(base, expiryTag);
  const strikes = [...new Set(chain.map((x) => x.strike))].sort((a, b) => a - b);
  const spot = (await deribit(`/get_index_price?index_name=${base.split('_')[0].toLowerCase()}_usdc`)).index_price;
  const atmStrike = strikes.reduce((a, b) => Math.abs(b - spot) < Math.abs(a - spot) ? b : a);
  const atm = await ticker(`${base}-${expiryTag}-${atmStrike}-C`).catch(() => null);
  const T = Math.max((expiryMs - Date.now()) / 86400000, 1) / 365;
  const iv = atm?.iv || 0.6;
  // Short ~0.28 delta, wings ~0.15 delta: wings closer than the textbook
  // 0.10 because far-OTM Deribit wings quote spreads over 10% of mid,
  // which the venue refuses outright.
  const ksP = strikeForDelta(spot, T, iv, -0.28, 'P', strikes);
  const klP = strikeForDelta(spot, T, iv, -0.15, 'P', strikes.filter((k) => k < ksP));
  const ksC = strikeForDelta(spot, T, iv, 0.28, 'C', strikes);
  const klC = strikeForDelta(spot, T, iv, 0.15, 'C', strikes.filter((k) => k > ksC));
  const tick = base.startsWith('BTC') ? 5 : 0.2;
  const legs = [
    { symbol: `${base}-${expiryTag}-${klP}-P`, side: 'buy', qty, role: 'wing', tick },
    { symbol: `${base}-${expiryTag}-${klC}-C`, side: 'buy', qty, role: 'wing', tick },
    { symbol: `${base}-${expiryTag}-${ksP}-P`, side: 'sell', qty, role: 'short', tick, needs: `${base}-${expiryTag}-${klP}-P` },
    { symbol: `${base}-${expiryTag}-${ksC}-C`, side: 'sell', qty, role: 'short', tick, needs: `${base}-${expiryTag}-${klC}-C` },
  ];
  state.structures[id] = { kind: 'condor', legs, plannedAt: Date.now(), credit: 0, closed: false };
  save();
  log('planned', id, 'spot', spot, 'iv', iv.toFixed(3), legs.map((l) => `${l.side} ${l.symbol}`).join(' | '));
  return state.structures[id];
}

// Walk a Deribit leg from mid toward the touch; cross after 3 hours.
async function workDeribitLeg(leg, pos) {
  const have = pos.get(leg.symbol)?.qty || 0;
  const want = leg.side === 'buy' ? leg.qty : -leg.qty;
  if (Math.abs(have - want) < 1e-9) { leg.filled = true; return true; }
  if (leg.needs) {
    const wingQty = pos.get(leg.needs)?.qty || 0;
    if (wingQty < leg.qty - 1e-9) return false; // never naked
  }
  const t = await ticker(leg.symbol);
  if (!t.bid || !t.ask) return false;
  const mid = (t.bid + t.ask) / 2, spread = t.ask - t.bid;
  if (spread / mid > 0.09) { log('skip wide spread', leg.symbol, spread.toFixed(2), mid.toFixed(2)); return false; }
  leg.firstTry = leg.firstTry || Date.now();
  const ageH = (Date.now() - leg.firstTry) / 3600000;
  const frac = Math.min(ageH / 3, 1); // 0 at mid -> 1 at touch
  const px = leg.side === 'buy' ? mid + frac * spread / 2 : mid - frac * spread / 2;
  // Cancel any resting order for this leg before repricing (best effort).
  if (leg.orderId && !DRY) { try { await api(`/v1/orders/${leg.orderId}`, { method: 'DELETE' }); } catch { /* filled/gone */ } }
  const remaining = Math.abs(want - have);
  const tick = leg.tick || 0.01;
  const limitPx = leg.side === 'buy' ? Math.ceil(px / tick) * tick : Math.floor(px / tick) * tick;
  const res = frac >= 1
    ? await placeOrder({ symbol: leg.symbol, side: leg.side, qty: remaining })
    : await placeOrder({ symbol: leg.symbol, side: leg.side, qty: remaining, type: 'limit', limitPrice: limitPx.toFixed(2) });
  leg.orderId = res.receipt?.order_id || res.order?.id || null;
  leg.lastPx = px;
  save();
  return false;
}

// ---------- SPY spreads ----------
function occ(underlying, expiryYYMMDD, type, strike) {
  return `${underlying}${expiryYYMMDD}${type}${String(Math.round(strike * 1000)).padStart(8, '0')}`;
}
async function planSpy() {
  if (state.structures.spy) return state.structures.spy;
  const spot = await yahoo('SPY');
  const vix = await yahoo('^VIX').catch(() => 16);
  const expiryMs = Date.parse('2027-01-15T21:00:00Z');
  const T = Math.max((expiryMs - Date.now()) / 86400000, 1) / 365;
  const ivPut = vix / 100 + 0.03;  // put skew
  const ivCall = vix / 100;
  const grid = [];
  for (let k = Math.floor(spot * 0.8); k <= spot * 1.2; k += 1) grid.push(k);
  const ksP = strikeForDelta(spot, T, ivPut, -0.25, 'P', grid);
  const klP = strikeForDelta(spot, T, ivPut, -0.10, 'P', grid.filter((k) => k < ksP));
  const klC = strikeForDelta(spot, T, ivCall, 0.40, 'C', grid);
  const ksC = strikeForDelta(spot, T, ivCall, 0.18, 'C', grid.filter((k) => k > klC));
  const legs = [
    { symbol: occ('SPY', '270115', 'P', klP), side: 'buy', qty: 3, role: 'wing' },
    { symbol: occ('SPY', '270115', 'C', klC), side: 'buy', qty: 1, role: 'long' },
    { symbol: occ('SPY', '270115', 'P', ksP), side: 'sell', qty: 3, role: 'short', needs: occ('SPY', '270115', 'P', klP) },
    { symbol: occ('SPY', '270115', 'C', ksC), side: 'sell', qty: 1, role: 'short', needs: occ('SPY', '270115', 'C', klC) },
  ];
  state.structures.spy = { kind: 'spy', legs, plannedAt: Date.now(), closed: false };
  save();
  log('planned spy spot', spot, 'vix', vix, legs.map((l) => `${l.side} ${l.qty} ${l.symbol}`).join(' | '));
  return state.structures.spy;
}
function nySessionOpen(now = new Date()) {
  // Regular session 9:30-16:00 ET Mon-Fri; race sessions Dec 28-31, Jan 4.
  const et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const day = et.getDay(); if (day === 0 || day === 6) return false;
  const mins = et.getHours() * 60 + et.getMinutes();
  return mins >= 570 && mins < 960;
}
async function workSpyLeg(leg, pos) {
  const have = pos.get(leg.symbol)?.qty || 0;
  const want = leg.side === 'buy' ? leg.qty : -leg.qty;
  if (Math.abs(have - want) < 1e-9) { leg.filled = true; return true; }
  if (!nySessionOpen()) return false;
  if (leg.needs && (pos.get(leg.needs)?.qty || 0) < leg.qty - 1e-9) return false;
  await placeOrder({ symbol: leg.symbol, side: leg.side, qty: Math.abs(want - have) });
  save();
  return false;
}

// ---------- risk management ----------
async function flattenAll(pos, why) {
  log('FLATTEN', why);
  for (const [symbol, p] of pos) {
    if (Math.abs(p.qty) < 1e-9) continue;
    const isUs = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(symbol);
    if (isUs && !nySessionOpen()) { log('defer US flatten, session closed', symbol); continue; }
    try {
      await placeOrder({ symbol, side: p.qty > 0 ? 'sell' : 'buy', qty: Math.abs(p.qty) });
    } catch (e) { log('flatten failed', symbol, e.message); }
  }
  state.done = true; save();
}

// Per-structure take-profit / stop from live marks. When a structure is
// first fully filled we snapshot its mark value V0 (negative = net credit
// liability for condors/put spread; the SPY book mixes a debit call spread,
// so its V0 is whatever the marks say). Close when the liability has
// decayed to 35% of V0 (bank ~65% of the credit instead of holding gamma
// into the final sessions for the last cents) or when it has grown to
// 200% of V0 (the thesis is wrong; defined-risk wings cap the rest, but
// MPPM(gamma=10) pays for cutting the left tail early). Shorts are bought
// back before wings are sold so the book is never naked while closing.
async function checkStructures(pos) {
  for (const [id, st] of Object.entries(state.structures)) {
    if (st.closed) continue;
    let value = 0, complete = true, mult = id === 'spy' ? 100 : 1;
    for (const leg of st.legs) {
      const p = pos.get(leg.symbol);
      const want = leg.side === 'buy' ? leg.qty : -leg.qty;
      if (!p || Math.abs(p.qty - want) > 1e-9 || p.mark == null) { complete = false; break; }
      value += p.qty * p.mark * mult;
    }
    if (!complete) continue;
    if (st.v0 == null) { st.v0 = value; save(); log('structure', id, 'entry mark value', value.toFixed(2)); continue; }
    if (st.v0 >= 0) continue; // net debit book: equity stop + final flatten govern it
    const takeProfit = value >= 0.35 * st.v0;
    const stop = value <= 2.0 * st.v0;
    if (!takeProfit && !stop) continue;
    log('closing structure', id, takeProfit ? 'take-profit' : 'stop', 'value', value.toFixed(2), 'v0', st.v0.toFixed(2));
    const ordered = [...st.legs].sort((a, b) => (a.side === 'sell' ? 0 : 1) - (b.side === 'sell' ? 0 : 1));
    for (const leg of ordered) {
      const p = pos.get(leg.symbol);
      if (!p || Math.abs(p.qty) < 1e-9) continue;
      const isUs = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(leg.symbol);
      if (isUs && !nySessionOpen()) { log('defer close, session closed', leg.symbol); continue; }
      try { await placeOrder({ symbol: leg.symbol, side: p.qty > 0 ? 'sell' : 'buy', qty: Math.abs(p.qty) }); }
      catch (e) { log('close failed', leg.symbol, e.message); }
    }
    st.closed = true; save();
  }
}

// ---------- main loop ----------
async function cycle() {
  const now = Date.now();
  if (now > RACE_END) { log('race over'); return false; }
  const pos = DRY ? new Map() : await positions();
  const eq = DRY ? START_EQUITY : await equity();
  log('cycle equity', eq.toFixed(2), 'positions', [...pos.entries()].map(([s, p]) => `${s}:${p.qty}`).join(' ') || 'none');

  if (!state.done && eq < START_EQUITY * 0.975) { await flattenAll(pos, 'equity stop -2.5%'); return true; }
  if (!state.done && now >= FLATTEN_AT) { await flattenAll(pos, 'final session flatten'); return true; }
  if (state.done) return true;

  await checkStructures(pos);
  const btc = await planCondor('btc', 'BTC_USDC', '8JAN27', 0.2, Date.parse('2027-01-08T08:00:00Z'));
  const eth = await planCondor('eth', 'ETH_USDC', '8JAN27', 4.0, Date.parse('2027-01-08T08:00:00Z'));
  for (const st of [btc, eth]) {
    if (st.closed) continue;
    for (const leg of st.legs) {
      try { await workDeribitLeg(leg, pos); } catch (e) { log('leg error', leg.symbol, e.message); }
    }
  }
  // SPY plan is made in the first session so strikes use live spot/VIX.
  if (nySessionOpen() || state.structures.spy) {
    const spy = await planSpy();
    for (const leg of spy.closed ? [] : spy.legs) {
      try { await workSpyLeg(leg, pos); } catch (e) { log('spy leg error', leg.symbol, e.message); }
    }
  }
  save();
  return true;
}

log('Nusantara Theta Harvest starting, commit8', commit8, DRY ? '(DRY)' : '');
while (await cycle().catch((e) => { log('cycle error', e.message); return true; })) {
  if (DRY) break;
  await sleep(POLL_SEC * 1000);
}
