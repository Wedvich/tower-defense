import { describe, expect, it } from 'vitest';
import { atan, atan2, cos, hypot, sin, tan } from './detMath.ts';

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);

function fromBits(bits: bigint): number {
  u64[0] = bits;
  return f64[0] ?? NaN;
}

function bits(x: number): bigint {
  f64[0] = x;
  return u64[0] ?? 0n;
}

/** Doubles in order as integers, so the difference of two is their distance in ulps. */
function ordinal(x: number): bigint {
  const b = bits(x);
  return b >> 63n === 0n ? b : -(b & 0x7fffffffffffffffn);
}

function ulps(a: number, b: number): number {
  const d = ordinal(a) - ordinal(b);
  return Number(d < 0n ? -d : d);
}

/** `x` as m·2^e with integer m, for finite non-zero x. */
function decompose(x: number): { m: bigint; e: number } {
  const b = bits(Math.abs(x));
  const exponent = Number(b >> 52n);
  const fraction = b & 0xfffffffffffffn;
  return exponent === 0 ? { m: fraction, e: -1074 } : { m: fraction | 0x10000000000000n, e: exponent - 1075 };
}

function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = BigInt(Math.floor(Math.sqrt(Number(n))));
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x && x * x <= n && (x + 1n) * (x + 1n) > n) return x;
    x = y;
  }
}

/** √(a² + b²) rounded once, from exact integer arithmetic. */
function exactHypot(a: number, b: number): number {
  if (a === 0 || b === 0) return Math.abs(a === 0 ? b : a);
  const da = decompose(a);
  const db = decompose(b);
  const e = Math.min(da.e, db.e);
  const n = da.m * da.m * 4n ** BigInt(da.e - e) + db.m * db.m * 4n ** BigInt(db.e - e);
  // Scale so the root has ≥ 56 bits, then fold the remainder into a sticky bit so Number() rounds as if exact.
  const k = Math.max(0, Math.ceil((112 - n.toString(2).length) / 2));
  const scaled = n * 4n ** BigInt(k);
  const q = isqrt(scaled);
  const sticky = q * q === scaled ? 0n : 1n;
  return Number(2n * q + sticky) * 2 ** (e - k - 1);
}

/** Deterministic uniform inputs in [lo, hi). */
function* sweep(count: number, lo: number, hi: number, seed: number): Generator<number> {
  let s = seed;
  for (let i = 0; i < count; i++) {
    s = (Math.imul(s, 1103515245) + 12345) | 0;
    yield lo + (hi - lo) * ((s >>> 0) / 4294967296);
  }
}

// π/2 in 33-bit pieces, so k·PIO2_1 and k·PIO2_2 are exact for k < 2^20 and their sum rounds to the nearest k·π/2.
const PIO2_1 = fromBits(0x3ff921fb54400000n);
const PIO2_2 = fromBits(0x3dd0b4611a600000n);
const PIO2_2T = fromBits(0x3ba3198a2e037073n);
const NEAR_ULPS = 3n;

/** The doubles within 3 ulp of ±k·π/2: every k < 20,000, then k up by 1% to 2^20. */
function* nearMultiplesOfPio2(): Generator<number> {
  for (let k = 1; k < 2 ** 20; k = k < 20_000 ? k + 1 : Math.ceil(k * 1.01)) {
    const center = bits(k * PIO2_1 + (k * PIO2_2 + k * PIO2_2T));
    for (let d = -NEAR_ULPS; d <= NEAR_ULPS; d++) {
      const x = fromBits(center + d);
      yield x;
      yield -x;
    }
  }
}

function maxUlps(fn: (x: number) => number, ref: (x: number) => number, xs: Iterable<number>): number {
  let worst = 0;
  for (const x of xs) worst = Math.max(worst, ulps(fn(x), ref(x)));
  return worst;
}

describe('detMath golden values (input bits → output bits)', () => {
  const one: readonly [string, (x: number) => number, bigint, bigint][] = [
    ['sin', sin, 0x3fe0000000000000n, 0x3fdeaee8744b05f0n],
    ['sin', sin, 0x3ff921fb54442d18n, 0x3ff0000000000000n],
    ['sin', sin, 0x400921fb54442d18n, 0x3ca1a62633145c07n],
    ['sin', sin, 0xc008000000000000n, 0xbfc210386db6d55bn],
    ['sin', sin, 0x401921fb54442d18n, 0xbcb1a62633145c07n],
    ['sin', sin, 0x4059000000000000n, 0xbfe03425b78c4db8n],
    ['cos', cos, 0x3ff0000000000000n, 0x3fe14a280fb5068cn],
    ['cos', cos, 0x3ff921fb54442d18n, 0x3c91a62633145c07n],
    ['cos', cos, 0x400921fb54442d18n, 0xbff0000000000000n],
    ['cos', cos, 0x4004000000000000n, 0xbfe9a2f7ef858b7dn],
    // #477: Chromium 0x…fd, WebKit 0x…fc for this heading during world creation.
    ['cos', cos, 0x3ff921fb54442d19n, 0xbca72cece675d1fdn],
    ['tan', tan, 0x3fd3333333333333n, 0x3fd3cc2a44e29998n],
    ['tan', tan, 0x3fe91eb851eb851fn, 0x3feff97aa571156en],
    ['tan', tan, 0xbff3333333333333n, 0xc00493c43acb164dn],
    ['tan', tan, 0x3ff8000000000000n, 0x402c33ed50b88777n],
    ['tan', tan, 0x4008000000000000n, 0xbfc23ef71254b86fn],
    // Nearest doubles to 2247·π/2, 4494·π/2 and 17106·π/2: each moves 1 ulp without the third reduction step, which
    // the near-k·π/2 sweep's 1-ulp bound alone wouldn't catch.
    ['cos', cos, 0x40ab9328a0144cfan, 0xbcf3a565295ecf02n],
    ['sin', sin, 0x40bb9328a0144cfan, 0x3d03a565295ecf02n],
    ['tan', tan, 0x40da3d82af92ce35n, 0xbcfd40920499b50en],
    // Nearest double to 263205·π/2: moves 2 ulp if the third step is skipped for |n| ≥ 20,000 (#517).
    ['tan', tan, 0x41193c05c9ed3cbcn, 0xc32f39428ed72aa4n],
    ['atan', atan, 0x3fb999999999999an, 0x3fb983e282e2cc4dn],
    ['atan', atan, 0x3feccccccccccccdn, 0x3fe77338a80603ben],
    ['atan', atan, 0x3ff0000000000000n, 0x3fe921fb54442d18n],
    ['atan', atan, 0x4000000000000000n, 0x3ff1b6e192ebbe44n],
    ['atan', atan, 0xc00c000000000000n, 0xbff4ae10fc6589a5n],
    ['atan', atan, 0x40f86a0000000000n, 0x3ff921f0d7e968a8n],
  ];
  it.each(one)('%s(%#x)', (_name, fn, input, output) => {
    expect(bits(fn(fromBits(input))).toString(16)).toBe(output.toString(16));
  });

  const two: readonly [string, (a: number, b: number) => number, bigint, bigint, bigint][] = [
    // #477's tick-6 split: exact is 0.5502432634622068108…, a near-tie; Chromium gave 0x…81, WebKit and Firefox 0x…80.
    ['atan2', atan2, 0x3fe0bb8d759a6dc0n, 0x3feb46d6cc9a8806n, 0x3fe19b97c2ad4380n],
    ['atan2', atan2, 0x3ff0000000000000n, 0xbff0000000000000n, 0x4002d97c7f3321d2n],
    ['atan2', atan2, 0xc000000000000000n, 0xc01c000000000000n, 0xc006e8062854db5en],
    ['atan2', atan2, 0x3fd3333333333333n, 0x4028000000000000n, 0x3f99983c34a774d1n],
    ['atan2', atan2, 0x4014000000000000n, 0x3f50624dd2f1a9fcn, 0x3ff921299d2d0320n],
    ['hypot', hypot, 0x4008000000000000n, 0x4010000000000000n, 0x4014000000000000n],
    ['hypot', hypot, 0x3ff0000000000000n, 0x3ff0000000000000n, 0x3ff6a09e667f3bcdn],
    ['hypot', hypot, 0x4029000000000000n, 0xc01d000000000000n, 0x402ce693c0ca8520n],
    ['hypot', hypot, 0x3fb999999999999an, 0x3fc999999999999an, 0x3fcc9f25c5bfeddan],
    // Node's Math.hypot gives 0x…71 here; 0x…72 is the correctly rounded result.
    ['hypot', hypot, 0x4059133333333333n, 0x3f3a36e2eb1c432dn, 0x4059133333340e72n],
  ];
  it.each(two)('%s(%#x, %#x)', (_name, fn, a, b, output) => {
    expect(bits(fn(fromBits(a), fromBits(b))).toString(16)).toBe(output.toString(16));
  });
});

describe('detMath special values', () => {
  const PI = Math.PI;

  it('keeps the sign of zero, gives 1 for cos(±0) and NaN for NaN', () => {
    for (const fn of [sin, tan, atan]) {
      expect(fn(0)).toBe(0);
      expect(fn(-0)).toBe(-0);
      expect(fn(NaN)).toBeNaN();
    }
    expect(cos(0)).toBe(1);
    expect(cos(-0)).toBe(1);
    expect(cos(NaN)).toBeNaN();
  });

  it('gives NaN for sin, cos and tan of ±Infinity, and ±π/2 for atan', () => {
    for (const fn of [sin, cos, tan]) {
      expect(fn(Infinity)).toBeNaN();
      expect(fn(-Infinity)).toBeNaN();
    }
    expect(atan(Infinity)).toBe(PI / 2);
    expect(atan(-Infinity)).toBe(-PI / 2);
  });

  it('gives atan2 its quadrants, axes and signed zeros as Math.atan2 does', () => {
    const cases: readonly [number, number, number][] = [
      [0, 0, 0],
      [-0, 0, -0],
      [0, -0, PI],
      [-0, -0, -PI],
      [0, -3, PI],
      [-0, -3, -PI],
      [0, 3, 0],
      [-0, 3, -0],
      [3, 0, PI / 2],
      [3, -0, PI / 2],
      [-3, 0, -PI / 2],
      [-3, -0, -PI / 2],
      [1, 1, PI / 4],
      [1, -1, (3 * PI) / 4],
      [-1, -1, (-3 * PI) / 4],
      [-1, 1, -PI / 4],
      [Infinity, Infinity, PI / 4],
      [Infinity, -Infinity, (3 * PI) / 4],
      [-Infinity, -Infinity, (-3 * PI) / 4],
      [-Infinity, Infinity, -PI / 4],
      [1, Infinity, 0],
      [-1, Infinity, -0],
      [1, -Infinity, PI],
      [-1, -Infinity, -PI],
      [Infinity, 1, PI / 2],
      [-Infinity, -1, -PI / 2],
    ];
    for (const [y, x, expected] of cases) {
      expect(atan2(y, x), `atan2(${y}, ${x})`).toBe(expected);
      expect(atan2(y, x), `atan2(${y}, ${x}) vs Math`).toBe(Math.atan2(y, x));
    }
    expect(atan2(NaN, 1)).toBeNaN();
    expect(atan2(1, NaN)).toBeNaN();
  });

  it('gives hypot +0 for zeros, Infinity for an infinite side and NaN for NaN', () => {
    expect(hypot(0, 0)).toBe(0);
    expect(hypot(-0, -0)).toBe(0);
    expect(hypot(-Infinity, 2)).toBe(Infinity);
    expect(hypot(2, Infinity)).toBe(Infinity);
    expect(hypot(NaN, 2)).toBeNaN();
    // Math.hypot gives Infinity here; the sim never passes either.
    expect(hypot(Infinity, NaN)).toBeNaN();
  });
});

describe('detMath accuracy over the ranges the sim uses', () => {
  const N = 20_000;
  const TURN = 2 * Math.PI;

  it('keeps sin and cos within 1 ulp of Math over a few turns either way', () => {
    expect(maxUlps(sin, Math.sin, sweep(N, -4 * TURN, 4 * TURN, 1))).toBeLessThanOrEqual(1);
    expect(maxUlps(cos, Math.cos, sweep(N, -4 * TURN, 4 * TURN, 2))).toBeLessThanOrEqual(1);
  });

  it('keeps tan within 1 ulp of Math over pitches and beyond', () => {
    expect(maxUlps(tan, Math.tan, sweep(N, -1.5, 1.5, 3))).toBeLessThanOrEqual(1);
    expect(maxUlps(tan, Math.tan, sweep(N, -4 * TURN, 4 * TURN, 4))).toBeLessThanOrEqual(1);
  });

  it('keeps atan within 1 ulp of Math over slopes', () => {
    expect(maxUlps(atan, Math.atan, sweep(N, -50, 50, 5))).toBeLessThanOrEqual(1);
    expect(maxUlps(atan, Math.atan, sweep(N, -1, 1, 6))).toBeLessThanOrEqual(1);
  });

  it('keeps atan2 within 1 ulp of Math over tile-scale offsets', () => {
    const ys = [...sweep(N, -300, 300, 7)];
    const xs = [...sweep(N, -300, 300, 8)];
    let worst = 0;
    for (let i = 0; i < N; i++) worst = Math.max(worst, ulps(atan2(ys[i] ?? 0, xs[i] ?? 0), Math.atan2(ys[i] ?? 0, xs[i] ?? 0)));
    expect(worst).toBeLessThanOrEqual(1);
  });

  // Against an exact reference, not Math.hypot: V8's is itself up to ~1.8 ulp off, so the two differ by 2 ulp on ~1%.
  it('keeps hypot within 1 ulp of the correctly rounded result over tile-scale offsets', () => {
    const as = [...sweep(N, -300, 300, 9)];
    const bs = [...sweep(N, -300, 300, 10)];
    const small = [...sweep(N, -0.01, 0.01, 11)];
    let worst = 0;
    for (let i = 0; i < N; i++) {
      const a = as[i] ?? 0;
      worst = Math.max(worst, ulps(hypot(a, bs[i] ?? 0), exactHypot(a, bs[i] ?? 0)));
      worst = Math.max(worst, ulps(hypot(a, small[i] ?? 0), exactHypot(a, small[i] ?? 0)));
    }
    expect(worst).toBeLessThanOrEqual(1);
  });

  // Reduction cancels most near k·π/2, the only inputs that take its third Cody–Waite step; uniform sweeps miss them.
  it('keeps sin, cos and tan within 1 ulp of Math within 3 ulp of ±k·π/2', () => {
    const xs = [...nearMultiplesOfPio2()];
    expect(maxUlps(sin, Math.sin, xs)).toBeLessThanOrEqual(1);
    expect(maxUlps(cos, Math.cos, xs)).toBeLessThanOrEqual(1);
    expect(maxUlps(tan, Math.tan, xs)).toBeLessThanOrEqual(1);
  });

  it('checks the exact hypot reference itself', () => {
    expect(exactHypot(3, 4)).toBe(5);
    expect(exactHypot(1, 1)).toBe(Math.SQRT2);
    expect(exactHypot(-5, 12)).toBe(13);
  });
});
