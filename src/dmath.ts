// Maths that gives the same answer on every device. The browser's own Math.sin, cos, atan2, exp, pow and friends are
// only promised to be close: Chrome, Node, Safari and Firefox each round the last decimal place their own way, so the
// same match played on two of them drifts apart after a few minutes. These are built from + - * / and Math.sqrt alone,
// which every engine must work out exactly the same, so the rules (and the map they're played on) come out identical
// everywhere. That's what online play, replays and watching a match all stand on.
//
// The sums are the classic ones (fdlibm, as most of the world's maths libraries use), good to about the last decimal
// place. tools/check-maths.mjs keeps the browser's versions out of the files the rules run in.

const sqrt = Math.sqrt;
export const hypot = (x: number, y: number) => sqrt(x * x + y * y);

// ---- sine and cosine: fold the angle into a quarter turn, then a short polynomial ----
const INV_PIO2 = 6.36619772367581382433e-01;
const PIO2_1 = 1.57079632673412561417e+00, PIO2_2 = 6.07710050630396597660e-11, PIO2_2T = 2.02226624879595063154e-21; // pi/2 in three parts (the first two exact when multiplied by a whole number under 2^20)
const S1 = -1.66666666666666324348e-01, S2 = 8.33333333332248946124e-03, S3 = -1.98412698298579493134e-04, S4 = 2.75573137070700676789e-06, S5 = -2.50507602534068634195e-08, S6 = 1.58969099521155010221e-10;
const C1 = 4.16666666666666019037e-02, C2 = -1.38888888888741095749e-03, C3 = 2.48015872894767294178e-05, C4 = -2.75573143513906633035e-07, C5 = 2.08757232129817482790e-09, C6 = -1.13596475577881948265e-11;
const ksin = (x: number) => { const z = x * x; return x + z * x * (S1 + z * (S2 + z * (S3 + z * (S4 + z * (S5 + z * S6))))); };
const kcos = (x: number) => { const z = x * x, r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6))))), hz = 0.5 * z, w = 1 - hz; return w + (((1 - w) - hz) + z * r); };
let quad = 0; // the quarter turn the last angle was folded from
const fold = (x: number) => { const n = Math.round(x * INV_PIO2); quad = n & 3; return ((x - n * PIO2_1) - n * PIO2_2) - n * PIO2_2T; };
export function sin(x: number) { const y = fold(x); return quad === 0 ? ksin(y) : quad === 1 ? kcos(y) : quad === 2 ? -ksin(y) : -kcos(y); }
export function cos(x: number) { const y = fold(x); return quad === 0 ? kcos(y) : quad === 1 ? -ksin(y) : quad === 2 ? -kcos(y) : ksin(y); }
export function tan(x: number) { const y = fold(x), s = ksin(y), c = kcos(y); return quad & 1 ? -c / s : s / c; }

// ---- arctangent ----
const AT_HI = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00];
const AT_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
const T0 = 3.33333333333329318027e-01, T1 = -1.99999999998764832476e-01, T2 = 1.42857142725034663711e-01, T3 = -1.11111104054623557880e-01, T4 = 9.09088713343650656196e-02, T5 = -7.69187620504482999495e-02,
  T6 = 6.66107313738753120669e-02, T7 = -5.83357013379057348645e-02, T8 = 4.97687799461593236017e-02, T9 = -3.65315727442169155270e-02, T10 = 1.62858201153657823623e-02;
export function atan(x: number) {
  if (x !== x) return x;
  const a = x < 0 ? -x : x;
  if (a >= 7.378697629483821e19) return x < 0 ? -AT_HI[3] - AT_LO[3] : AT_HI[3] + AT_LO[3]; // 2^66: as good as a right angle
  let id = -1, t = a;
  if (a < 0.4375) { if (a < 7.450580596923828e-9) return x; t = x; }
  else if (a < 1.1875) { if (a < 0.6875) { id = 0; t = (2 * a - 1) / (2 + a); } else { id = 1; t = (a - 1) / (a + 1); } }
  else if (a < 2.4375) { id = 2; t = (a - 1.5) / (1 + 1.5 * a); }
  else { id = 3; t = -1 / a; }
  const z = t * t, w = z * z;
  const s1 = z * (T0 + w * (T2 + w * (T4 + w * (T6 + w * (T8 + w * T10))))), s2 = w * (T1 + w * (T3 + w * (T5 + w * (T7 + w * T9))));
  if (id < 0) return t - t * (s1 + s2);
  const r = AT_HI[id] - ((t * (s1 + s2) - AT_LO[id]) - t);
  return x < 0 ? -r : r;
}
const PI = 3.14159265358979311600e+00, PI_LO = 1.2246467991473531772e-16;
export function atan2(y: number, x: number) {
  if (x !== x || y !== y) return NaN;
  if (x === 0) return y > 0 ? PI / 2 : y < 0 ? -PI / 2 : 0;
  const t = atan(y / x);
  if (x > 0) return t;
  return y < 0 ? (t - PI_LO) - PI : (t + PI_LO) + PI;
}
export const asin = (x: number) => atan2(x, sqrt((1 - x) * (1 + x)));

// ---- powers of e, logarithms and powers ----
// 2^k exactly (multiplying powers of two never rounds while they stay in range)
function pow2(k: number) { let r = 1, b = k < 0 ? 0.5 : 2; k = k < 0 ? -k : k; while (k) { if (k & 1) r *= b; k >>= 1; if (k) b *= b; } return r; }
const LN2_HI = 6.93147180369123816490e-01, LN2_LO = 1.90821492927058770002e-10, INV_LN2 = 1.44269504088896338700e+00;
const P1 = 1.66666666666666019037e-01, P2 = -2.77777777770155933842e-03, P3 = 6.61375632143793436117e-05, P4 = -1.65339022054652515390e-06, P5 = 4.13813679705723846039e-08;
export function exp(x: number) {
  if (x !== x) return x;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019411) return 0;
  const k = Math.round(x * INV_LN2), hi = x - k * LN2_HI, lo = k * LN2_LO, r = hi - lo, z = r * r;
  const c = r - z * (P1 + z * (P2 + z * (P3 + z * (P4 + z * P5))));
  const y = 1 - ((lo - (r * c) / (2 - c)) - hi);
  return k > 1000 ? y * pow2(k - 1000) * pow2(1000) : k < -1000 ? y * pow2(k + 1000) * pow2(-1000) : y * pow2(k);
}
const LG1 = 6.666666666666735130e-01, LG2 = 3.999999999940941908e-01, LG3 = 2.857142874366239149e-01, LG4 = 2.222219843214978396e-01, LG5 = 1.818357216161805012e-01, LG6 = 1.531383769920937332e-01, LG7 = 1.479819860511658591e-01;
const bits = new DataView(new ArrayBuffer(8));
export function log(x: number) {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return x;
  let k = 0;
  if (x < 2.2250738585072014e-308) { x *= 18014398509481984; k = -54; } // 2^54: lift a tiny number into the normal range first
  bits.setFloat64(0, x);
  let hx = bits.getUint32(0);
  // split x into 2^k times m, with m between 0.707 and 1.414
  hx += 0x3ff00000 - 0x3fe6a09e;
  k += (hx >>> 20) - 0x3ff;
  bits.setUint32(0, (hx & 0x000fffff) + 0x3fe6a09e);
  const f = bits.getFloat64(0) - 1, hfsq = 0.5 * f * f, s = f / (2 + f), z = s * s, w = z * z;
  const R = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7))) + w * (LG2 + w * (LG4 + w * LG6));
  return s * (hfsq + R) + k * LN2_LO - hfsq + f + k * LN2_HI;
}
export function pow(x: number, y: number) {
  if (y === 0 || x === 1) return 1;
  if (y === 1) return x;
  if (y === 2) return x * x;
  if (y === 0.5 && x >= 0) return sqrt(x);
  if (y === 1.5 && x >= 0) return x * sqrt(x);
  if (x < 0) { if (Math.floor(y) !== y) return NaN; const v = exp(y * log(-x)); return y % 2 ? -v : v; }
  if (x === 0) return y > 0 ? 0 : Infinity;
  return exp(y * log(x));
}
