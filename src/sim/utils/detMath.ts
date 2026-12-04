/**
 * Transcendental functions that give the same bits in every engine.
 *
 * ECMAScript leaves `Math.sin`, `Math.atan2`, `Math.hypot` and the like implementation-approximated, so V8, JSC and
 * SpiderMonkey disagree in the last bit on some inputs, and a long game magnifies that (#432, #477). These use only
 * `+ − × ÷`, `Math.sqrt` and exact helpers (`Math.abs`, `Math.round`, comparisons), which IEEE 754 rounds the same
 * everywhere. They are ports of FreeBSD's fdlibm (`k_sin.c`, `k_cos.c`, `k_tan.c`, `e_rem_pio2.c`, `s_atan.c`,
 * `e_atan2.c`) with the same coefficients; word-level tricks are replaced by value comparisons and Veltkamp splits.
 *
 * Accuracy, as fdlibm's: `sin`, `cos`, `tan` and `atan` under 1 ulp from the exact result, `atan2` under 1.25 ulp. The
 * trig functions hold that for |x| < 2^20·π/2; beyond it the argument reduction loses bits (still deterministically).
 * The sim's angles stay within a few turns. Against Node 22's `Math` they differ by at most 1 ulp (`tan`, `atan` and
 * `atan2` match it bit for bit; it ports fdlibm too). `hypot` is `sqrt(x² + y²)` with no overflow or underflow guard:
 * within 1 ulp of the correctly rounded result while x² + y² neither overflows nor underflows (a zero side, or a tiny
 * one next to a normal one, is fine), which tile-scale distances satisfy. Unlike `Math.hypot`, `hypot(±Infinity, NaN)` is NaN.
 */

const PIO2_HI = 1.5707963267948966; // 0x3FF921FB54442D18
const PIO2_LO = 6.123233995736766e-17; // 0x3C91A62633145C07
const PI = 3.141592653589793; // 0x400921FB54442D18
const PI_LO = 1.2246467991473532e-16; // 0x3CA1A62633145C07
const PIO4 = 0.7853981633974483; // 0x3FE921FB54442D18
const PIO4_LO = 3.061616997868383e-17; // 0x3C81A62633145C07

/** Below this, sin(x) and tan(x) round to x and cos(x) to 1. */
const TINY = 7.450580596923828e-9; // 2^-27

/** Veltkamp splitter 2^27 + 1: `hi` keeps 26 bits, so products of two `hi` parts are exact. */
const SPLITTER = 134217729;

function splitHi(a: number): number {
  const c = SPLITTER * a;
  return c - (c - a);
}

// e_rem_pio2.c: π/2 in 33-bit pieces (n·PIO2_k is exact for |n| < 2^20); PIO2_kT is everything after PIO2_k.
const INV_PIO2 = 0.6366197723675814; // 0x3FE45F306DC9C883
const PIO2_1 = 1.5707963267341256; // 0x3FF921FB54400000
const PIO2_2 = 6.077100506303966e-11; // 0x3DD0B4611A600000
const PIO2_2T = 2.0222662487959506e-21; // 0x3BA3198A2E037073
const PIO2_3 = 2.0222662487111665e-21; // 0x3BA3198A2E000000
const PIO2_3T = 8.4784276603689e-32; // 0x397B839A252049C1

/** fdlibm takes the third step when x and y0 are more than 49 binades apart; this is that test without the exponent. */
const REM_THIRD_STEP = 1.7763568394002505e-15; // 2^-49

/** Gets `x = n·π/2 + (y0 + y1)` with |y0 + y1| ≲ π/4. */
type Reduced = (n: number, y0: number, y1: number) => number;

/**
 * Cody–Waite reduction, fdlibm's medium-size path, passing its three results to `then`. fdlibm skips the second step
 * when the first leaves no cancellation; this always takes it, which only adds precision. The third step drops the
 * second's rounding error, so it is safe only when the second subtraction was exact, which the 2^-49 cancellation
 * guarantees. A continuation rather than a returned tuple or module scratch: no allocation and no state between calls.
 */
function remPio2(x: number, then: Reduced): number {
  const n = Math.round(x * INV_PIO2);
  let t = x - n * PIO2_1;
  let w = n * PIO2_2;
  let r = t - w;
  w = n * PIO2_2T - (t - r - w);
  if (Math.abs(r - w) < REM_THIRD_STEP * Math.abs(x)) {
    t = r;
    w = n * PIO2_3;
    r = t - w;
    w = n * PIO2_3T - (t - r - w);
  }
  const y0 = r - w;
  return then(n, y0, r - y0 - w);
}

// k_sin.c
const S1 = -1.66666666666666324348e-1;
const S2 = 8.33333333332248946124e-3;
const S3 = -1.98412698298579493134e-4;
const S4 = 2.75573137070700676789e-6;
const S5 = -2.50507602534068634195e-8;
const S6 = 1.58969099521155010221e-10;

/** sin(x + y) for |x + y| ≤ π/4, `y` the tail of `x` (0 for an unreduced argument). */
function kernelSin(x: number, y: number): number {
  const z = x * x;
  const w = z * z;
  const r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6);
  const v = z * x;
  if (y === 0) return x + v * (S1 + z * r);
  return x - (z * (0.5 * y - v * r) - y - v * S1);
}

// k_cos.c
const C1 = 4.16666666666666019037e-2;
const C2 = -1.38888888888741095749e-3;
const C3 = 2.48015872894767294178e-5;
const C4 = -2.75573143513906633035e-7;
const C5 = 2.08757232129817482790e-9;
const C6 = -1.13596475577881948265e-11;

/** cos(x + y) for |x + y| ≤ π/4, `y` the tail of `x`. */
function kernelCos(x: number, y: number): number {
  const z = x * x;
  const w = z * z;
  const r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6));
  const hz = 0.5 * z;
  const v = 1 - hz;
  return v + (1 - v - hz + (z * r - x * y));
}

// k_tan.c
const T0 = 3.33333333333334091986e-1;
const T1 = 1.33333333333201242699e-1;
const T2 = 5.39682539762260521377e-2;
const T3 = 2.18694882948595424599e-2;
const T4 = 8.86323982359930005737e-3;
const T5 = 3.59207910759131235356e-3;
const T6 = 1.45620945432529025516e-3;
const T7 = 5.88041240820264096874e-4;
const T8 = 2.46463134818469906812e-4;
const T9 = 7.81794442939557092300e-5;
const T10 = 7.14072491382608190305e-5;
const T11 = -1.85586374855275456654e-5;
const T12 = 2.59073051863633712884e-5;

/** k_tan.c's switch to tan(π/4 − x): |x| ≥ 0.6744 (high word 0x3FE59428). */
const TAN_BIG = 0.6743354797363281;

/** tan(x + y) if `odd` is false, −1/tan(x + y) if true, for |x + y| ≤ π/4. */
function kernelTan(x0: number, y0: number, odd: boolean): number {
  let x = x0;
  let y = y0;
  const big = Math.abs(x) >= TAN_BIG;
  if (big) {
    if (x < 0) {
      x = -x;
      y = -y;
    }
    x = PIO4 - x + (PIO4_LO - y);
    y = 0;
  }
  const z = x * x;
  const w = z * z;
  const r0 = T1 + w * (T3 + w * (T5 + w * (T7 + w * (T9 + w * T11))));
  const v0 = z * (T2 + w * (T4 + w * (T6 + w * (T8 + w * (T10 + w * T12)))));
  const s = z * x;
  const r = y + z * (s * (r0 + v0) + y) + T0 * s;
  const sum = x + r;
  if (big) {
    const iy = odd ? -1 : 1;
    const t = iy - 2 * (x - ((sum * sum) / (sum + iy) - r));
    return x0 < 0 ? -t : t;
  }
  if (!odd) return sum;
  // −1/(x + r) to full precision: split so the products are exact.
  const zh = splitHi(sum);
  const v = r - (zh - x);
  const a = -1 / sum;
  const th = splitHi(a);
  return th + a * (1 + th * zh + th * v);
}

function isNegative(x: number): boolean {
  return x < 0 || Object.is(x, -0);
}

function sinReduced(n: number, y0: number, y1: number): number {
  switch (n & 3) {
    case 0:
      return kernelSin(y0, y1);
    case 1:
      return kernelCos(y0, y1);
    case 2:
      return -kernelSin(y0, y1);
    default:
      return -kernelCos(y0, y1);
  }
}

function cosReduced(n: number, y0: number, y1: number): number {
  switch (n & 3) {
    case 0:
      return kernelCos(y0, y1);
    case 1:
      return -kernelSin(y0, y1);
    case 2:
      return -kernelCos(y0, y1);
    default:
      return kernelSin(y0, y1);
  }
}

function tanReduced(n: number, y0: number, y1: number): number {
  return kernelTan(y0, y1, (n & 1) === 1);
}

export function sin(x: number): number {
  const ax = Math.abs(x);
  if (ax < TINY) return x;
  if (ax <= PIO4) return kernelSin(x, 0);
  if (!Number.isFinite(x)) return NaN;
  return remPio2(x, sinReduced);
}

export function cos(x: number): number {
  const ax = Math.abs(x);
  if (ax < TINY) return 1;
  if (ax <= PIO4) return kernelCos(x, 0);
  if (!Number.isFinite(x)) return NaN;
  return remPio2(x, cosReduced);
}

export function tan(x: number): number {
  const ax = Math.abs(x);
  if (ax < TINY) return x;
  if (ax <= PIO4) return kernelTan(x, 0, false);
  if (!Number.isFinite(x)) return NaN;
  return remPio2(x, tanReduced);
}

// s_atan.c: atan(0.5), atan(1) and atan(1.5) as hi + lo (atan(∞) is PIO2_HI + PIO2_LO), and its kernel.
const ATAN_HALF_HI = 4.63647609000806093515e-1;
const ATAN_HALF_LO = 2.26987774529616870924e-17;
const ATAN_ONE_HI = 7.85398163397448278999e-1;
const ATAN_ONE_LO = 3.06161699786838301793e-17;
const ATAN_ONE_HALF_HI = 9.82793723247329054082e-1;
const ATAN_ONE_HALF_LO = 1.39033110312309984516e-17;
const AT0 = 3.33333333333329318027e-1;
const AT1 = -1.99999999998764832476e-1;
const AT2 = 1.42857142725034663711e-1;
const AT3 = -1.1111110405462355788e-1;
const AT4 = 9.09088713343650656196e-2;
const AT5 = -7.69187620504482999495e-2;
const AT6 = 6.66107313738753120669e-2;
const AT7 = -5.83357013379057348645e-2;
const AT8 = 4.97687799461593236017e-2;
const AT9 = -3.6531572744216915527e-2;
const AT10 = 1.62858201153657823623e-2;

/** 2^66: above it atan(x) is ±π/2 to the last bit. */
const ATAN_HUGE = 73786976294838206464;

/** t − atan(t) for |t| ≤ 7/16, as t·(s1 + s2). */
function atanTail(t: number): number {
  const z = t * t;
  const w = z * z;
  const s1 = z * (AT0 + w * (AT2 + w * (AT4 + w * (AT6 + w * (AT8 + w * AT10)))));
  const s2 = w * (AT1 + w * (AT3 + w * (AT5 + w * (AT7 + w * AT9))));
  return t * (s1 + s2);
}

/** atan(c) + atan(t) = hi + lo + atan(t), with atan(c) split as hi + lo. */
function atanFrom(hi: number, lo: number, t: number): number {
  return hi - (atanTail(t) - lo - t);
}

export function atan(x: number): number {
  const ax = Math.abs(x);
  if (Number.isNaN(x)) return x;
  if (ax >= ATAN_HUGE) return x > 0 ? PIO2_HI + PIO2_LO : -PIO2_HI - PIO2_LO;
  if (ax < 0.4375) return ax < TINY ? x : x - atanTail(x);
  let r: number;
  if (ax < 0.6875) r = atanFrom(ATAN_HALF_HI, ATAN_HALF_LO, (2 * ax - 1) / (2 + ax));
  else if (ax < 1.1875) r = atanFrom(ATAN_ONE_HI, ATAN_ONE_LO, (ax - 1) / (ax + 1));
  else if (ax < 2.4375) r = atanFrom(ATAN_ONE_HALF_HI, ATAN_ONE_HALF_LO, (ax - 1.5) / (1 + 1.5 * ax));
  else r = atanFrom(PIO2_HI, PIO2_LO, -1 / ax);
  return x < 0 ? -r : r;
}

/** Above this |y|/|x|, atan2 is π/2 to the last bit; below its inverse, 0 or ±π. fdlibm's 2^60 exponent gap. */
const ATAN2_GAP = 1152921504606846976;

export function atan2(y: number, x: number): number {
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (x === 1) return atan(y);
  const yNeg = isNegative(y);
  const xNeg = isNegative(x);
  if (y === 0) {
    if (!xNeg) return y;
    return yNeg ? -PI : PI;
  }
  if (x === 0) return yNeg ? -PIO2_HI : PIO2_HI;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  if (ax === Infinity) {
    if (ay === Infinity) {
      const q = xNeg ? 3 * PIO4 : PIO4;
      return yNeg ? -q : q;
    }
    if (!xNeg) return yNeg ? -0 : 0;
    return yNeg ? -PI : PI;
  }
  if (ay === Infinity) return yNeg ? -PIO2_HI : PIO2_HI;
  let z: number;
  if (ay > ATAN2_GAP * ax) {
    const r = PIO2_HI + 0.5 * PI_LO;
    return yNeg ? -r : r;
  }
  if (xNeg && ax > ATAN2_GAP * ay) z = 0;
  else z = atan(ay / ax);
  if (!xNeg) return yNeg ? -z : z;
  return yNeg ? z - PI_LO - PI : PI - (z - PI_LO);
}

export function hypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}
