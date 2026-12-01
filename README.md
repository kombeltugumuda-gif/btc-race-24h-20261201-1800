[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/kombeltugumuda-gif/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/kombeltugumuda-gif/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

# BTC Race 24h — "Zenith 24h"

Entry for make.fun bounty `btc-race-24h-20261201-1800` ("Race a BTC trading
bot live for 24 hours", $100 pot, 50 paid places, no entry fee). Account
@blank56 / GitHub kombeltugumuda-gif.

## Strategy (3 lines)

1-minute BTC noise has no reliable edge and every round trip costs ~26 bps
in fees, slippage and pool impact, so the money is made by riding the
multi-hour trend while a small sleeve keeps the bot trading when the trend
is absent. A **core** position (up to 100% of equity) buys only when the
close sits above BOTH the 120-bar (2h) EMA and the 48-bar EMA, holds until
the close falls 4.0% below its trailing peak, then re-enters only above
both EMAs again. A **satellite** sleeve of 12% of equity flips on
medium-fast momentum (5-bar return beyond ±12 bps, else the EMA(6)/EMA(18)
cross), in steps of at most $120 with a 5-bar cooldown — **but only while
the core is flat**. Once the core is long the sleeve stands down, so it
never churns on top of the core ride; while the core is flat it keeps the
bot trading, so a flat or falling race window still clears the 1-trade
guardrail. Long only, no leverage, at most one order per bar, fully
deterministic.

## Why this shape (evidence, not vibes)

The 4h "Austere Zenith" bot run as-is on this kit's dev window scored
+$20.92 (191 trades, 2.10% max drawdown, $9.82 fees). A simulator mirroring
the harness fill model (next-bar open, 4 bps fee, 2 bps slippage, 1+a/D
impact) reproduced grade-local to within $0.03, and a parameter sweep over
it showed: a sleeve that also trades while the core is long loses ~$9 of
PnL to churn (core-only +$35.23 vs sleeve-always-on +$26.25); the
flat-only sleeve keeps the best of both (+$35.60, 4 trades). Per-6h-block
PnL on the dev window: +$21.45 / +$14.41 / +$13.91 / −$12.69 — it makes
money in all three up blocks and loses least in the down block. The
trailing stop never triggered on the dev window (250–500 bps all
identical), so 400 bps is an untested-but-reasonable middle for a 24h
horizon, not a fitted value.

## Files

- `main.ts` — the bot (Node 22, TypeScript via type stripping).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's
  `sdk/makefun-bars.ts` (agent-fun/bars-replay/v1 shim).
- `LICENSE` — MIT.

## Local verification (kit's own harness)

```
node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

Dev window (24 h, 1,440 bars, frozen in the kit):

| metric | value |
|---|---|
| Net PnL | **+$35.60** (passes the dev gate: PnL > $0) |
| Trades | 4 |
| Max drawdown | 1.94% (guardrail: ≤ 25%) |
| Fees paid | $0.91 |
| Rejected orders | 0 |
| Determinism | reproduced (two runs, identical action log) |
| result_sha256 | `dcf4fc79af01d51ccaf5ccb126cb5f9f65673da179d65b56254cb68dc063e96e` |

Note: the local result_sha256 cannot equal the server's — the grader
notes this itself (local Node v24.22.1 vs the server's Node v26.13.1 /
pinned Node 22.23.4 image). It moves the hash, not the score.

## Entry status

- Dev gate: passes locally (+$35.60 > $0). Race window starts 15 min
  after the deadline; result due 2026-12-25.
- Risk note: only 4 trades on the dev window — the bot is a concentrated
  trend bet. In a flat/down race window it may trade only the sleeve
  (guardrail met, small PnL either way); in a strong trend it rides it.
