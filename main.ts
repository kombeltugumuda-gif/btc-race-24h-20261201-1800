// btc-race-24h-20261201-1800: "Zenith 24h" BTC bot on 1-minute bars.
//
// Idea, in one paragraph: over a full 24-hour race the 1-minute tape is
// mostly noise and every round trip costs ~26 bps in fees, slippage and
// pool impact, so the money is made by riding the multi-hour trend and the
// trade count is bought cheaply with a small sleeve. A CORE position (up to
// 100% of equity) follows the 2-hour trend: it buys only when the close
// sits above BOTH the 120-bar EMA and the 48-bar EMA (two-horizon
// confirmation, which keeps it out of short-lived spikes), holds until the
// close falls 4.0% below its trailing peak, then re-enters only above both
// EMAs again. A SATELLITE sleeve of 12% of equity flips on medium-fast
// momentum (5-bar return beyond +/-12 bps, else the EMA(6)/EMA(18) cross),
// in steps of at most $120, with a 5-bar cooldown after each satellite flip
// — but ONLY while the core is flat. Once the core is long the sleeve
// stands down (target exactly 100%), so it never churns on top of the core
// ride; while the core is flat it keeps the bot trading, so a flat or
// falling race window still clears the 1-trade guardrail instead of
// sitting out the whole day. Long only, no leverage, at most one order per
// bar, fully deterministic: every decision is a pure function of the closes
// seen so far.
//
// Differences vs the 4h "Austere Zenith" this descends from: the slow EMA
// is 48 -> 120 bars, entry needs a second confirming EMA, the trailing stop
// is 3.5% -> 4.0% (a full day moves further than four hours), the satellite
// reads 5-bar instead of 3-bar returns with a wider +/-12 bps band, its
// EMAs are 6/18 instead of 3/8, a cooldown caps its flip rate, and the
// sleeve is flat-only — on this kit's dev window a sleeve that also traded
// while the core was long cost ~$9 of PnL in churn (core-only +$35.23 vs
// sleeve-always-on +$26.25), while flat-only keeps the best of both
// (+$35.60, 4 trades). The 4h bot scored +$20.92 on this kit's dev window
// run as-is (191 trades, 2.10% max drawdown); this build is tuned for the
// 24h horizon's regime risk, not for squeezing the dev window.
//
// Runs on Node 22 via the vendored agent-fun/bars-replay/v1 shim in
// vendor/ (a byte-identical copy of the kit's sdk/makefun-bars.ts).

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const SLOW_SPAN = 120; // core trend EMA, 2 hours of bars
const CONFIRM_SPAN = 48; // confirming EMA, 48 minutes of bars
const FAST_SPAN = 6; // satellite fast EMA
const MID_SPAN = 18; // satellite slow EMA
const TRAIL_BPS = 400; // core trailing stop, 4.0% below the peak since entry
const SAT_FRAC = 0.12; // satellite sleeve: 12% of equity either side of core
const SAT_CAP_QUOTE = 120_000_000n; // satellite step cap: $120 in micro-USDC
const SAT_COOLDOWN_BARS = 5; // bars to wait after a satellite flip
const MIN_NOTIONAL_QUOTE = 100_000_000n; // $100, the market's minimum
const MAX_SLIPPAGE_BPS = 100; // 1% past the close the order was decided on

/** One EMA over closes, seeded as the mean of its first span of closes. */
class Ema {
  readonly span: number;
  private warm: number[] = [];
  value: number | null = null;

  constructor(span: number) {
    this.span = span;
  }

  push(close: number): void {
    if (this.value !== null) {
      this.value += (2 / (this.span + 1)) * (close - this.value);
      return;
    }
    this.warm.push(close);
    if (this.warm.length === this.span) {
      this.value = this.warm.reduce((a, x) => a + x, 0) / this.span;
    }
  }
}

/** Core trend state: flat or fully long, with a trailing peak. */
class Core {
  long = false;
  private peak = 0;

  /** Update on a new close; returns true when the long/flat state changed. */
  update(close: number, aboveSlow: boolean, aboveConfirm: boolean): boolean {
    if (!this.long) {
      if (aboveSlow && aboveConfirm) {
        this.long = true;
        this.peak = close;
        return true;
      }
      return false;
    }
    this.peak = Math.max(this.peak, close);
    if (close <= this.peak * (1 - TRAIL_BPS / 10_000)) {
      this.long = false;
      this.peak = 0;
      return true;
    }
    return false;
  }
}

const closes: number[] = [];
const slow = new Ema(SLOW_SPAN);
const confirm = new Ema(CONFIRM_SPAN);
const fast = new Ema(FAST_SPAN);
const mid = new Ema(MID_SPAN);
const core = new Core();

let satUp = true; // satellite direction: true = sleeve long, false = sleeve flat
let satCooldown = 0; // bars remaining before the satellite may flip again
let prevCoreLong: boolean | null = null;

/** Quantity of the symbol, in raw base units, worth `amountQuote` at `priceRaw`. */
function qtyForValue(state: BarsState, amountQuote: bigint, priceRaw: bigint): bigint {
  const sym = state.symbols.get(SYMBOL);
  if (sym === undefined) return 0n;
  const quoteScale = BigInt(state.hello.capital.quote_scale);
  const num = amountQuote * 10n ** BigInt(sym.qty_scale + sym.price_scale);
  const den = priceRaw * 10n ** quoteScale;
  return num / den;
}

await runBars({
  onBatch(state, batch) {
    const bar = batch.bars.find((b: Bar) => b.symbol === SYMBOL);
    if (bar === undefined) return []; // no bar this minute: nothing to decide on
    const close = Number(bar.c);
    closes.push(close);
    slow.push(close);
    confirm.push(close);
    fast.push(close);
    mid.push(close);
    if (state.warmingUp) return [];
    if (closes.length < SLOW_SPAN + 1 || slow.value === null || confirm.value === null) return [];
    if (satCooldown > 0) satCooldown -= 1;

    // --- core: patient two-horizon trend holder -------------------------
    core.update(close, close > slow.value, close > confirm.value);

    // --- satellite: medium-fast momentum sleeve, flat-only, with a cooldown
    // While the core is long the sleeve stands down (see target below), so
    // it never churns on top of the core ride; while the core is flat it
    // keeps the bot trading through chop instead of sitting out the day. ---
    const r5bps = (close / closes[closes.length - 6] - 1) * 10_000;
    const emaUp = fast.value !== null && mid.value !== null && fast.value > mid.value;
    const wanted = r5bps > 12 ? true : r5bps < -12 ? false : emaUp;
    if (wanted !== satUp && satCooldown === 0) {
      satUp = wanted;
      satCooldown = SAT_COOLDOWN_BARS;
    }

    const target = Math.max(0, Math.min(1,
      (core.long ? 1 : 0) + (core.long ? 0 : (satUp ? SAT_FRAC : -SAT_FRAC))));

    // --- trade toward the target -----------------------------------------
    const held = state.positions.get(SYMBOL);
    const heldQty = held === undefined ? 0n : held.qty;
    const heldValue = state.value(SYMBOL, heldQty);
    const equity = Number(state.equity);
    if (equity <= 0) return [];
    const curFrac = Number(heldValue) / equity;
    const diff = target - curFrac;
    const diffQuote = Math.abs(diff) * equity;
    if (diffQuote < Number(MIN_NOTIONAL_QUOTE)) return [];

    const coreJustChanged = prevCoreLong !== core.long;
    prevCoreLong = core.long;
    let amt = diffQuote;
    if (!coreJustChanged) {
      // Satellite-only move: cap the step so one flip can never be large.
      amt = Math.min(amt, Number(SAT_CAP_QUOTE));
      if (amt < Number(MIN_NOTIONAL_QUOTE)) return [];
    }
    const amtQuote = BigInt(Math.floor(amt));

    if (diff > 0) {
      // Buy: spend at most the cash on hand and the weight cap.
      let notional = amtQuote;
      if (notional > state.cash) notional = state.cash;
      const room = state.weightRoom(SYMBOL);
      if (notional > room) notional = room;
      if (notional < MIN_NOTIONAL_QUOTE) return [];
      const order: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS };
      return [order];
    }

    // Sell: empty the position when the target is zero, else sell `amt` worth.
    let qty: bigint;
    if (target <= 0) {
      qty = heldQty;
    } else {
      qty = qtyForValue(state, amtQuote, BigInt(bar.c));
      if (qty > heldQty) qty = heldQty;
    }
    if (qty <= 0n) return [];
    if (qty < heldQty && state.value(SYMBOL, qty) < MIN_NOTIONAL_QUOTE) return [];
    const order: SellInput = { side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
    return [order];
  },
});
