# Research notes — Nusantara Theta Harvest

## Objective
Annualized MPPM(gamma=10) over five NYSE trading-day splits (Dec 28, 29, 30,
31, Jan 4). Expansion: MPPM ≈ 252·(μ − 4σ²) on daily returns, so variance is
penalized ~4x as hard as mean is rewarded, and one −3% day costs more than
several +0.2% days earn. Paid places need MPPM > 0. The design goal is
therefore a high probability of a small positive week, not a big swing.

## Market snapshot at build (2026-12-27)
- BTC ≈ $50,157, Deribit ATM IV ≈ 59% (Jan 8/29), spreads ~1.6–3.5% of
  premium. Realized vol: 7d 61%, 14d 57%, 30d 89% (crash window). No clear
  vol-risk-premium edge in crypto right now — IV ≈ forward RV is the honest
  assumption, so crypto condors are sized for theta carry with capped tails,
  not as a presumed edge.
- ETH ≈ $1,607, IV ≈ 62–64%, RV 7d 46% / 14d 62%.
- SPY ≈ $740.2, VIX 14.8, SPY RV 5d 8.2% / 20d 20.4%, strong uptrend
  (+0.5%/day over the last 10 sessions). Holiday week: 7 calendar days of
  theta decay against 5 trading sessions — the one structural tailwind for
  short premium, and put skew makes the bull put spread the richest leg.

## Simulation (Black-Scholes marks, correlated SPY/BTC/ETH, jump mix)
4,000 paths per scenario, exact MPPM(gamma=10) on the five splits, entry
spread/fees charged. Portfolio: SPY bull put x2–3 + bull call x1 (Jan 15),
BTC condor 0.20 (Jan 8), ETH condor 4.0 (Jan 8), short ~0.25Δ / wing ~0.10Δ.

| scenario | mean MPPM | median MPPM | P(MPPM>0) | 5th pct P&L |
|---|---|---|---|---|
| RV = IV−3, SPY drift +8%/yr | +0.04 | +0.09 | 59% | −$1,284 |
| RV = IV, no drift | −0.03 | +0.03 | 52% | −$1,756 |
| RV = IV+8, drift down (stress) | −0.17 | −0.07 | 46% | −$2,565 |
| Trend continues | +0.11 | +0.15 | 65% | −$1,155 |

Entry crossing costs (~$120 if every leg crosses immediately) erase most of
the base-case edge, which is why Deribit legs work limit orders from the mid
toward the touch over ~3 hours and why the book avoids closing round-trips
unless take-profit/stop/flatten rules fire. Doubling size raises median MPPM
but lowers mean MPPM (left tail), so size stays at the simulated level:
worst defined-risk loss across all structures is bounded near 2–3% of the
$100k paper equity, and the −2.5% equity stop flattens before that.

## Rules the bot enforces
- Options only; the only non-option order is the $1 BTC-USD bind limit,
  which never fills.
- Long wings filled before any short leg (never naked, even on restart).
- ≥10 window fills from the 12 opening legs alone; every race order tagged
  `mf1.<commit8>.<n>`.
- Take profit at ~65% of credit banked, stop a structure at 2x credit,
  flatten all at −2.5% equity or on the final session afternoon.
- Paper trading only; no wallet, no funding, no fees beyond the venue's
  paper-market option fees.
