// The map: a grid of cells of 24 pixels (about 7 m each). The playable ground is the diamond inside it
// (|x - c| + |y - c| within HALF), which the isometric view shows as a rectangle; the corners are off the map.
// Cells say what the ground is and how high (low, ramp, high plateau). The ground is painted
// pixel by pixel into big canvases once at load, with ragged natural edges, and then marked as
// the battle goes on: tank tracks, stumps, fallen trees.
import * as dm from './dmath'; // maths that comes out the same on every device (never the browser's own Math.sin and the like in the rules)
import { hash3 } from './hash';
import { touch } from './surface';

// The map's size (in cells) is picked on the title screen and stored; the background painters are
// told it through their worker name, since they can't read storage.
export const SIZES = [272, 362, 452]; // grid sides: the playable diamond holds half the grid, as much ground as the old square maps of 192, 256 and 320
function mapSize() {
  try {
    if (typeof localStorage !== 'undefined') { const v = Number(localStorage.getItem('conquer-size')); if (SIZES.includes(v)) return v; }
    else { const m = /^n=(\d+)w?$/.exec((self as unknown as { name: string }).name ?? ''); if (m && SIZES.includes(Number(m[1]))) return Number(m[1]); }
  } catch {}
  return 362;
}
// WILD WEST: the same war on a frontier map (prairie, sand, red rock, cactus), with its own looks, words and sides.
// (Workers learn it from a 'w' at the end of their name, as they can't read storage.)
function wildWest() {
  try {
    if (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) return false; // (a touch screen plays only AUTOPILOT)
    if (typeof localStorage !== 'undefined') return localStorage.getItem('conquer-rules') === 'west';
    return /w$/.test((self as unknown as { name: string }).name ?? '');
  } catch { return false; }
}
export const WEST = wildWest();
// The worker name that tells a paint worker the map's size and kind
export const PAINTER = () => `n=${N}${WEST ? 'w' : ''}`;
export const CELL = 24, N = mapSize(), MAP = CELL * N, LIFT = 8, HALF = N / 2 - 1, PLAY = N / Math.SQRT2; // HALF: the playable diamond's reach from the middle; PLAY: the side of the square of ground it matches (layout distances scale by it) // LIFT: pixels per elevation step
// which squares are on the playable ground (Terrain.inside, which never changes), as a table, made when first asked for
let inMask: Uint8Array | null = null;
export function insideMask() {
  if (!inMask) { inMask = new Uint8Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) inMask[y * N + x] = Terrain.prototype.inside(x, y) ? 1 : 0; }
  return inMask;
}
export const enum T { GRASS, DIRT, SCRAP, WATER, BRIDGE, FORD, ROCK, ROAD, FIELD, PAVED } // PAVED: road laid during the game
export const CH = 512; const OY = -24; // CH: chunk size; the painted area starts a little above row 0 for raised ground

// The classic isometric view: the map turned 45° on screen so every building shows two sides equally, and the
// ground squashed to half height (2:1 diamonds), as a camera looking down at a slant sees it. Ground (x, y) -> screen (sx, sy).
export const YAW = (45 * Math.PI) / 180, YC = dm.cos(YAW), YS = dm.sin(YAW), SQ = 0.5; // SQ: the ground squashed top to bottom, as a camera looking down at a slant sees it
const SX0 = YS * MAP; // keeps screen x positive
export const SW = Math.ceil((YC + YS) * MAP), SH = Math.ceil((YC + YS) * MAP * SQ);
export const MINI = { s: 128 }; // the radar's size in panel pixels: the side panel sets it to fill its width
export function toScreen(gx: number, gy: number): [number, number] { return [YC * gx - YS * gy + SX0, (YS * gx + YC * gy) * SQ]; }
export function toGround(sx: number, sy: number): [number, number] { const x = sx - SX0, y = sy / SQ; return [YC * x + YS * y, -YS * x + YC * y]; }
// The playable diamond on screen: a rectangle (VIEW, in screen pixels). The camera keeps to it, and the minimap
// shows it stretched back to a square (the view's turn without the squash), so it fills the radar's box.
export const VIEW = (() => { const m = MAP / 2, h = HALF * CELL, v = [[m - h, m], [m + h, m], [m, m - h], [m, m + h]].map(([x, y]) => toScreen(x, y)); const x0 = Math.min(...v.map((p) => p[0])), x1 = Math.max(...v.map((p) => p[0])), y0 = Math.min(...v.map((p) => p[1])), y1 = Math.max(...v.map((p) => p[1])); return { x0, y0, w: x1 - x0, h: y1 - y0 }; })();
// where the camera may go: the playable rectangle
export const CAM = VIEW;
export function fromMini(x: number, y: number, s: number): [number, number] { return toGround(VIEW.x0 + (x / s) * VIEW.w, VIEW.y0 + (y / s) * VIEW.h); } // a point on an s-pixel minimap -> ground

// Smooth noise in 0..1 (mean 0.5), features about s across. Gradient (Perlin) noise: each grid point
// gets a random slope rather than a random height, which makes round, organic blobs. (Height noise
// makes squarish blobs with straight runs along the grid: the stair-stepped look.) Its spread matches
// the old noise's, so maps keep the same share of earth, woods and rock.
const GRAD = Float64Array.from({ length: 512 }, (_, i) => ((i & 1) ? dm.sin : dm.cos)(((i >> 1) / 256) * Math.PI * 2)); // 256 evenly spread directions
function vnoise(x: number, y: number, s: number, seed: number) {
  const fx = x / s, fy = y / s, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  const u = tx * tx * tx * (tx * (tx * 6 - 15) + 10), v = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
  const a = ((hash3(ix, seed, iy) * 256) | 0) << 1, b = ((hash3(ix + 1, seed, iy) * 256) | 0) << 1, c = ((hash3(ix, seed, iy + 1) * 256) | 0) << 1, d = ((hash3(ix + 1, seed, iy + 1) * 256) | 0) << 1; // (each corner's slope, written out: the painter asks this many millions of times)
  return 0.5 + ((GRAD[a] * tx + GRAD[a + 1] * ty) * (1 - u) + (GRAD[b] * (tx - 1) + GRAD[b + 1] * ty) * u) * (1 - v) + ((GRAD[c] * tx + GRAD[c + 1] * (ty - 1)) * (1 - u) + (GRAD[d] * (tx - 1) + GRAD[d + 1] * (ty - 1)) * u) * v;
}
type P = [number, number];
type Peak = [number, number, number, number]; // a mountain's peak: x, y, radius, and how tall for its size (a range's main summit 1)
// Symmetry: a duel map is mirrored through the centre; a map for three or four is turned four ways.
function orbitFor(players: number) { const M = (p: P): P => [N - 1 - p[0], N - 1 - p[1]], Rot = (p: P): P => [N - 1 - p[1], p[0]]; return (p: P): P[] => (players > 2 ? [p, Rot(p), M(p), Rot(M(p))] : [p, M(p)]); }
const lerp = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
// Seeds. A map's seed is a 64-bit whole number, as Minecraft's are: about 18 quintillion worlds, each its own (kept as
// its decimal text, since a JavaScript number can't hold 64 bits exactly). Everything that makes the map is drawn from
// all 64 bits: the layout's dice, its type, the turn of its dials and the salt of every noise field, so no two seeds
// share a map, a texture or a coincidence. All of it is whole-number arithmetic, the same on every device.
const U64 = (1n << 64n) - 1n;
export function seedKey(s: number | string | bigint): string { // any seed, in its one canonical form
  try { return BigInt.asIntN(64, typeof s === 'number' ? BigInt(Math.trunc(s)) : BigInt(s)).toString(); } catch { return seedFrom(String(s)); }
}
// A seed from what a player typed: a whole number (up to 64 bits) is itself; anything else (a word, a name, a sentence)
// is hashed to a full 64-bit seed (FNV-1a), so "dragon" is always the same map, and no two words are likely to share one.
export function seedFrom(text: string): string {
  const t = text.trim();
  if (/^-?\d{1,20}$/.test(t)) { const b = BigInt(t); if (b >= -(1n << 63n) && b < 1n << 64n) return BigInt.asIntN(64, b).toString(); } // (signed or unsigned 64-bit, as Minecraft players write them)
  let h = 0xcbf29ce484222325n; for (const c of t.toUpperCase()) { h ^= BigInt(c.codePointAt(0)!); h = (h * 0x100000001b3n) & U64; }
  return BigInt.asIntN(64, h).toString();
}
function halves(seed: string): [number, number] { const b = BigInt.asUintN(64, BigInt(seed)); return [Number(b & 0xffffffffn) | 0, Number(b >> 32n) | 0]; } // the seed's low and high 32 bits
const fmix = (h: number) => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return h ^ (h >>> 16); }; // scrambles 32 bits thoroughly
const mix = (lo: number, hi: number, k: number) => fmix(fmix(lo ^ Math.imul(k + 1, 0x9e3779b1)) ^ Math.imul(hi ^ 0x27d4eb2f, 0x165667b1) ^ k) >>> 0; // one steady 32-bit number from the whole seed (k: which one)
// the layout's dice: a 128-bit generator (sfc32), its state filled from both halves of the seed
function rng(lo: number, hi: number) {
  let a = mix(lo, hi, 101) | 0, b = mix(lo, hi, 102) | 0, c = mix(lo, hi, 103) | 0, d = 1;
  const next = () => { const t = (((a + b) | 0) + d) | 0; d = (d + 1) | 0; a = b ^ (b >>> 9); b = (c + (c << 3)) | 0; c = (c << 21) | (c >>> 11); c = (c + t) | 0; return (t >>> 0) / 4294967296; };
  for (let i = 0; i < 15; i++) next();
  return next;
}
// gradient noise like vnoise, but its corners hashed with a 32-bit salt by whole-number mixing, so every seed's field is its own
function snoise(x: number, y: number, s: number, salt: number) {
  const fx = x / s, fy = y / s, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  const u = tx * tx * tx * (tx * (tx * 6 - 15) + 10), v = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
  const g = (cx: number, cy: number) => (fmix(Math.imul(cx, 0x27d4eb2d) ^ Math.imul(cy, 0x165667b1) ^ salt) >>> 24) << 1; // (a corner's slope: one of the 256)
  const a = g(ix, iy), b = g(ix + 1, iy), c = g(ix, iy + 1), d = g(ix + 1, iy + 1);
  return 0.5 + ((GRAD[a] * tx + GRAD[a + 1] * ty) * (1 - u) + (GRAD[b] * (tx - 1) + GRAD[b + 1] * ty) * u) * (1 - v) + ((GRAD[c] * tx + GRAD[c + 1] * (ty - 1)) * (1 - u) + (GRAD[d] * (tx - 1) + GRAD[d + 1] * (ty - 1)) * u) * v;
}
// Map types. Every seed rolls one: most maps are CLASSIC, some lean one way, a few are rare, and now and then one is
// legendary: something you may never see again. Each type is only a set of dials on the one generator (the same
// mirrored layout, citadel, flanks and towns), so every map stays fair, and the generator then makes sure it's playable.
// weight: how often it comes up (out of 100). river: river width. ponds, peaks, ridges: how many. peakR: how big
// the mountains. lakes: how many sets of lakes. high: how much plateau (the noise level above which ground is high;
// lower is more). ramps: how many ways up a plateau. woods: how much forest (lower is more). rocks: scattered rocks.
// sea: how far a sea creeps in from the edges (0: none). range: peaks crowd into ranges and massifs.
// The rarer dials: ring (a ring round the citadel: of mountains, a caldera, or water, an inland sea crossed by
// causeways), wall (a mountain wall between the sides, broken by a few passes), isles (how much of the land is sea:
// an archipelago), gap (room between peaks), tall (how tall a peak for its size), foot (foothills round peaks; on
// unless false), dirt (how much bare earth; lower is more), mesa (its peaks are flat-topped red sandstone mesas),
// rivers (the chance a map of this type has a river at all: a dry map has none, no moat and no crossings).
// Each map then decides: dry (no river), inlet (its rivers run in from the edge and end in a lake, so none crosses the
// middle: no island), townRing (how far out its towns sit), towns (how many sets of them).
export type MapKind = { id: string; name: string; rare: string; note: string; weight: number; river: number; ponds: number; lakes: number; peaks: number; peakR: number; ridges: number; high: number; ramps: number; woods: number; rocks: number; sea: number; range?: boolean; mesa?: boolean; ring?: 'rock' | 'water'; wall?: boolean; isles?: number; gap?: number; tall?: number; foot?: boolean; dirt?: number; rivers?: number; dry?: boolean; inlet?: boolean; townRing?: number; towns?: number };
const base = { river: 1, ponds: 1, lakes: 1, peaks: 1, peakR: 1, ridges: 1, high: 0.64, ramps: 0.05, woods: 0.67, rocks: 1, sea: 0 };
export const KINDS: MapKind[] = [
  { ...base, id: 'classic', name: 'CLASSIC', rare: 'COMMON', note: 'RIVERS, RIDGES, WOODS AND HILLS IN BALANCE.', weight: 40 , rivers: 0.65},
  { ...base, id: 'highlands', name: 'HIGHLANDS', rare: 'UNCOMMON', note: 'MOUNTAIN RANGES AND LONG RIDGES: FEW WAYS THROUGH, AND HIGH GROUND WORTH HOLDING.', weight: 8, river: 0.9, ponds: 0.5, peaks: 3, peakR: 1.1, ridges: 1.7, high: 0.58, ramps: 0.06, woods: 0.7, rocks: 3, range: true , rivers: 0.6},
  { ...base, id: 'lakelands', name: 'LAKELANDS', rare: 'UNCOMMON', note: 'A WIDE RIVER AND MANY LAKES: WATER SHAPES EVERY FIGHT.', weight: 8, river: 1.5, ponds: 3, lakes: 2, peaks: 0.5, ridges: 0.6, high: 0.68, woods: 0.66, rocks: 0.5 },
  { ...base, id: 'wildwood', name: 'WILDWOOD', rare: 'UNCOMMON', note: 'DEEP FOREST EVERYWHERE: AMBUSHES, AND TANKS CRUSHING THEIR OWN ROADS.', weight: 8, peaks: 0.5, ridges: 0.6, high: 0.66, woods: 0.52, rocks: 0.5 , rivers: 0.7},
  { ...base, id: 'plains', name: 'OPEN PLAINS', rare: 'UNCOMMON', note: 'WIDE OPEN GROUND, NO RIDGES AND THIN WOODS: TANK COUNTRY.', weight: 8, river: 0.9, ponds: 0.5, peaks: 0.5, peakR: 0.8, ridges: 0, high: 0.78, woods: 0.75, rocks: 0.3 , rivers: 0},
  { ...base, id: 'badlands', name: 'BADLANDS', rare: 'UNCOMMON', note: 'TOWERING RED MESAS AND DRY CANYONS: A MAZE OF ROCK TO AMBUSH IN, AND HIGH GROUND BETWEEN.', weight: 8, river: 0.8, ponds: 0.3, peaks: 9, peakR: 0.72, ridges: 0.5, high: 0.58, ramps: 0.04, woods: 0.8, rocks: 2, dirt: 0.52, gap: 4, foot: false, mesa: true , rivers: 0},
  { ...base, id: 'coast', name: 'DROWNED COAST', rare: 'RARE', note: 'A SEA HAS SWALLOWED THE EDGES OF THE WORLD: A NARROW LAND OF LAKES AND SHALLOWS.', weight: 3.5, river: 1.8, ponds: 2.5, lakes: 2, peaks: 0.5, ridges: 0.5, high: 0.7, woods: 0.66, rocks: 0.5, sea: 1 },
  { ...base, id: 'roof', name: 'ROOF OF THE WORLD', rare: 'RARE', note: 'GIANT MOUNTAINS AND HIGH PLATEAUS: EVERY PASS IS A FORTRESS.', weight: 3.5, river: 0.8, ponds: 0.5, peaks: 6, peakR: 1.3, ridges: 2, high: 0.52, ramps: 0.08, woods: 0.72, rocks: 4, range: true , rivers: 0.6},
  { ...base, id: 'needles', name: 'STONE FOREST', rare: 'RARE', note: 'HUNDREDS OF FEET OF SHEER STONE: A FOREST OF SNOW-TIPPED NEEDLES TO HIDE AN ARMY IN.', weight: 3.5, ponds: 0.5, peaks: 16, peakR: 0.42, ridges: 0.3, woods: 0.62, rocks: 2, gap: 2, tall: 2.6, foot: false , rivers: 0.5},
  { ...base, id: 'inland', name: 'INLAND SEA', rare: 'RARE', note: 'THE CITADEL STANDS ON AN ISLAND IN A GREAT LAKE, REACHED ONLY BY LONG CAUSEWAYS.', weight: 3.5, ponds: 0.5, ridges: 0.8, ring: 'water' , rivers: 0.5},
  { ...base, id: 'isles', name: 'THOUSAND ISLANDS', rare: 'LEGENDARY', note: 'MORE SEA THAN LAND: ISLANDS JOINED BY SHALLOWS, WITH ROADS WADING BETWEEN THEM.', weight: 2, river: 1.3, ponds: 0, lakes: 0, peaks: 0.5, ridges: 0.4, high: 0.72, rocks: 0.5, isles: 0.47 },
  { ...base, id: 'caldera', name: 'THE CALDERA', rare: 'LEGENDARY', note: 'THE MIDDLE OF THE WORLD IS AN OLD VOLCANO: A RING OF MOUNTAINS WITH ONE GATE FOR EACH SIDE.', weight: 2, ponds: 0.5, peaks: 1, ridges: 0.6, high: 0.66, rocks: 2, ring: 'rock' , rivers: 0.5},
  { ...base, id: 'divide', name: 'THE GREAT DIVIDE', rare: 'LEGENDARY', note: 'A WALL OF MOUNTAINS STANDS BETWEEN THE ARMIES, BROKEN BY A FEW NARROW PASSES.', weight: 2, ponds: 0.5, peaks: 1, ridges: 0.5, high: 0.62, rocks: 2, wall: true },
];
// which type a seed makes (its own mix of the seed's bits, so it doesn't follow the noise or the layout's dice)
export function kindOf(seed: number | string): MapKind {
  const [lo, hi] = halves(seedKey(seed));
  let roll = (mix(lo, hi, 0) / 4294967296) * 100;
  for (const k of KINDS) { if (roll < k.weight) return k; roll -= k.weight; }
  return KINDS[0];
}
// and how this map turns the dials of its type a little either way, so no two maps of a type are alike
function dialsOf(seed: string): MapKind {
  const [s0, s1] = halves(seed), k = kindOf(seed), v = (i: number, lo: number, hi: number) => lo + (mix(s0, s1, i) / 4294967296) * (hi - lo);
  return { ...k, river: Math.max(0.85, k.river * v(1, 0.88, 1.15)), ponds: k.ponds * v(2, 0.6, 1.5), peaks: k.peaks * v(3, 0.7, 1.35), peakR: k.peakR * v(4, 0.9, 1.12), ridges: k.ridges * v(5, 0.6, 1.4), high: k.high + v(6, -0.03, 0.03), woods: k.woods + v(7, -0.025, 0.025), dry: v(9, 0, 1) >= (k.rivers ?? 1), inlet: !k.wall && !k.isles && v(12, 0, 1) < 0.5, townRing: v(10, 0.31, 0.41), towns: 3 + Math.floor(v(11, 0, 2.99)) };
}
// a lake's shore distance from its centre in a direction: a smooth, wavy outline (turned with each symmetric copy)
function shoreR(lk: number[], a: number) { const t = a - lk[3]; return lk[2] * (0.8 + 0.12 * dm.sin(2 * t + lk[4]) + 0.08 * dm.sin(3 * t + lk[5]) + 0.04 * dm.sin(5 * t + lk[6])); }
// Round off a line's corners (Chaikin's method, ends kept): each pass cuts every corner, so a few
// passes turn a zigzag into a natural curve.
export function smoothLine(pts: P[], passes = 3): P[] {
  let out = pts;
  for (let k = 0; k < passes && out.length > 2; k++) {
    const next: P[] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) { const [ax, ay] = out[i], [bx, by] = out[i + 1]; next.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]); }
    next.push(out[out.length - 1]); out = next;
  }
  return out;
}
// The distance from a point to the nearest of some lines, fast: each 8x8-square area lists the line
// segments within `margin` squares of it, so a lookup checks only those. If none is that close it
// searches outward ring by ring until nothing further out could be nearer, so the answer is always
// exactly what checking every segment would give.
// (Rivers are smooth curves of hundreds of short segments: checking all of them for every pixel and
// every square was over half of all painting time.)
function segIndex(lines: P[][], margin: number, upTo = Infinity) { // upTo: distances beyond this (no more than margin) need only be known to be beyond it
  const BS = 8, nb = Math.ceil(N / BS) + 2, buckets: number[][] = Array.from({ length: nb * nb }, () => []), all: number[] = [];
  const BO = 32, no = Math.ceil(N / BO) + 2, own: number[][] = Array.from({ length: no * no }, () => []); // each segment filed under every (bigger) area its box touches, no margin, for the outward search
  for (const l of lines) for (let i = 0; i < l.length - 1; i++) {
    const [ax, ay] = l[i], [bx, by] = l[i + 1]; all.push(ax, ay, bx, by);
    { const x0 = Math.max(0, Math.floor(Math.min(ax, bx) / BO) + 1), x1 = Math.min(no - 1, Math.floor(Math.max(ax, bx) / BO) + 1), y0 = Math.max(0, Math.floor(Math.min(ay, by) / BO) + 1), y1 = Math.min(no - 1, Math.floor(Math.max(ay, by) / BO) + 1);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) own[y * no + x].push(ax, ay, bx, by); }
    const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - margin) / BS) + 1), x1 = Math.min(nb - 1, Math.floor((Math.max(ax, bx) + margin) / BS) + 1);
    const y0 = Math.max(0, Math.floor((Math.min(ay, by) - margin) / BS) + 1), y1 = Math.min(nb - 1, Math.floor((Math.max(ay, by) + margin) / BS) + 1);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) buckets[y * nb + x].push(ax, ay, bx, by);
  }
  const near = (x: number, y: number, s: number[]) => {
    let best = 1e9;
    for (let k = 0; k < s.length; k += 4) { const ax = s[k], ay = s[k + 1], dx = s[k + 2] - ax, dy = s[k + 3] - ay, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0, d = dm.hypot(x - ax - dx * t, y - ay - dy * t); if (d < best) best = d; }
    return best;
  };
  return (x: number, y: number) => {
    const bx = Math.floor(x / BS) + 1, by = Math.floor(y / BS) + 1;
    if (bx >= 0 && by >= 0 && bx < nb && by < nb) { const d = near(x, y, buckets[by * nb + bx]); if (d <= margin || upTo <= margin) return d; }
    const ox = Math.floor(x / BO) + 1, oy = Math.floor(y / BO) + 1;
    if (ox < 0 || oy < 0 || ox >= no || oy >= no) return near(x, y, all);
    // further out: a segment not yet seen lies wholly beyond the rings searched, so at least that far away
    let best = 1e9;
    const edge = Math.min(x - (ox - 1) * BO, ox * BO - x, y - (oy - 1) * BO, oy * BO - y), look = (i: number, j: number) => { if (i >= 0 && j >= 0 && i < no && j < no && own[j * no + i].length) best = Math.min(best, near(x, y, own[j * no + i])); };
    for (let r = 0; r < no; r++) {
      if (!r) look(ox, oy);
      else { for (let i = ox - r; i <= ox + r; i++) { look(i, oy - r); look(i, oy + r); } for (let j = oy - r + 1; j < oy + r; j++) { look(ox - r, j); look(ox + r, j); } }
      if (best <= r * BO + edge) return best;
    }
    return best;
  };
}
function lineDist(x: number, y: number, pts: P[]) {
  let best = 1e9, bx = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [cx, cy] = pts[i + 1];
    const dx = cx - ax, dy = cy - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    const d = dm.hypot(x - ax - dx * t, y - ay - dy * t);
    if (d < best) { best = d; bx = ax + dx * t; }
  }
  return [best, bx];
}

// ---- hand-picked natural palette ----
// Grass blends between a lush and a dry family; every material has a light and a dark accent
// so detail can be drawn as bright pixels sitting right next to dark ones.
const LUSH = [0x46622f, 0x4c6a33, 0x41592b], DRY = [0x737544, 0x6a6c3e, 0x7c7c48], HIGH = [0x5b6e3a, 0x63743e, 0x566838];
const TIP = 0x8aa25a, TIP_DRY = 0xa8a466, BASE = 0x2c3e1f, FLOWERS = [0xe8dc8a, 0xd8d4c4, 0xc890a0];
const FOREST = [0x39472a, 0x404c2c, 0x47432e], NEEDLE = 0x5e4c32;
const SOIL = [0x6e5a40, 0x76624a, 0x665238], SOIL_HI = 0x9c8664, SOIL_LO = 0x463a29;
const SCRAPBED = [0x524434, 0x5a4a38];
const SCRAP = WEST ? [0x7a6a58, 0x8c7c66, 0x5e5044, 0x9a8a72, 0x6a5a4a, 0xb08a3a] : [0x8a5030, 0x9c5e36, 0x6c4028, 0x7a7c80, 0x5a5e64, 0x8e6a3c]; // (WILD WEST: the diggings, broken rock with a fleck of gold)
export const WATER_A = 248; // the alpha open water is painted with (the rest of the ground is 255): the battlefield's tag for it
const DEEP = 0x26445a, MID = 0x2e5266, SHAL = 0x46706e, RIPPLE = 0x6a909a, FOAM = 0xd2dacc, SAND = 0xa69872, SAND_LO = 0x857858;
const ROCK = [0x7c786c, 0x868276, 0x6e6a60], ROCK_HI = 0xaaa494, ROCK_LO = 0x4c4a44, CRACK = 0x3a3832, MOSS = 0x5c6a3a;
const PLANK = [0x7a6040, 0x6c5438], PLANK_HI = 0x9c8058, RAIL = 0x3c2e20;
// dark-to-light ramps the painter picks shades from (tone)
const MUD_RAMP = [0x372e22, 0x42372a, 0x4e4130, 0x5a4a36, 0x66553d], PEAK_RAMP = [0x3e3c38, ROCK_LO, ROCK[2], ROCK[0], ROCK[1], ROCK_HI, 0xc0bab0];
const SLAB_RAMP = [shadeHex(ROCK[2], 0.86), ROCK[2], ROCK[0], ROCK[1], shadeHex(ROCK[1], 1.1)], SOIL_RAMP = [shadeHex(SOIL[2], 0.85), SOIL[2], SOIL[0], SOIL[1], shadeHex(SOIL[1], 1.12)];
const WOODS_RAMP = [shadeHex(FOREST[0], 0.82), FOREST[0], FOREST[1], FOREST[2]], GRIME = shadeHex(SOIL[2], 0.78);

// WILD WEST: the painted map is regraded into desert as it's painted. Green turns to sun-baked sand and dry
// scrub, grey rock to red sandstone, snow to pale caps; water and the dark of the map's edge stay as they are.
const deserted = new Map<number, number>();
export function desert(col: number) {
  let v = deserted.get(col); if (v !== undefined) return v;
  const r = (col >> 16) / 255, g = ((col >> 8) & 255) / 255, b = (col & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn;
  const s = dd === 0 ? 0 : dd / (1 - Math.abs(2 * l - 1));
  let h = dd === 0 ? 0 : mx === r ? ((g - b) / dd + 6) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4; h *= 60;
  let H = h, S = s, L = l;
  if (l < 0.07) { deserted.set(col, col); return col; } // the dark off the map, deep shadow
  if (h >= 165 && h <= 250 && b > r && l < 0.6) { deserted.set(col, col); return col; } // water (pale blue-grey is snow, not water)
  if (h >= 165 && h <= 250 && b > r) { H = 24; S = 0.3; L = l * 0.9; } // snow catching the sky: pale caps too
  else if (h >= 50 && h < 165 && s > 0.08) { H = 36 - (h - 50) * 0.06 + (l < 0.3 ? -3 : 2); S = Math.min(0.42, s * 0.4 + 0.2); L = Math.min(0.8, l * 0.95 + 0.27); } // grass and woods: sand, a little darker where it was lush
  else if (s < 0.14 && l > 0.72) { H = 24; S = 0.32; L = l * 0.9; } // snow: pale caps
  else if (s < 0.16) { H = 14; S = 0.3 + (0.16 - s); L = l * 1.08; } // grey rock: red sandstone
  else if (h < 50 || h >= 330) { H = Math.max(h, 22); S = Math.min(0.45, s * 0.9); L = Math.min(0.8, l * 1.1 + 0.06); } // soil and roads: sun-bleached
  const c = (1 - Math.abs(2 * L - 1)) * S, x = c * (1 - Math.abs(((H / 60) % 2) - 1)), m = L - c / 2;
  const [R, G, B] = H < 60 ? [c, x, 0] : H < 120 ? [x, c, 0] : H < 180 ? [0, c, x] : H < 240 ? [0, x, c] : H < 300 ? [x, 0, c] : [c, 0, x];
  v = (Math.round((R + m) * 255) << 16) | (Math.round((G + m) * 255) << 8) | Math.round((B + m) * 255);
  deserted.set(col, v); return v;
}

// WILD WEST: the frontier isn't all desert. Much of it is open prairie, where the buffalo graze: tall grass gone golden-green,
// cottonwoods in place of cactus. prairieAt says how much prairie there is at a ground point (0 desert, 1 prairie), in big
// sweeping regions laid out the same for every side (the map's own symmetry). Looks only: the ground's rules don't change.
let prairieCells: Float32Array | null = null; // (worked out once per square, then blended between squares)
function prairieCell(x: number, y: number) {
  prairieCells ??= new Float32Array(N * N).fill(-1);
  const cx = Math.max(0, Math.min(N - 1, x)), cy = Math.max(0, Math.min(N - 1, y)), i = cy * N + cx;
  if (prairieCells[i] < 0) {
    const M = N - 1, n = (a: number, b: number) => vnoise(a * CELL, b * CELL, 48 * CELL, 301) * 0.75 + vnoise(a * CELL, b * CELL, 17 * CELL, 302) * 0.25;
    const v = (n(cx, cy) + n(M - cx, M - cy) + n(M - cy, cx) + n(cy, M - cx)) / 4; // (the same in every side's quarter)
    const k = Math.max(0, Math.min(1, (v - 0.44) / 0.1)); prairieCells[i] = k * k * (3 - 2 * k);
  }
  return prairieCells[i];
}
export function prairieAt(gx: number, gy: number) {
  const fx = gx / CELL - 0.5, fy = gy / CELL - 0.5, x = Math.floor(fx), y = Math.floor(fy), tx = fx - x, ty = fy - y;
  return (prairieCell(x, y) * (1 - tx) + prairieCell(x + 1, y) * tx) * (1 - ty) + (prairieCell(x, y + 1) * (1 - tx) + prairieCell(x + 1, y + 1) * tx) * ty;
}
const grassed = new Map<number, number>();
function prairie(col: number) {
  let v = grassed.get(col); if (v !== undefined) return v;
  const r = (col >> 16) / 255, g = ((col >> 8) & 255) / 255, b = (col & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn, s = dd === 0 ? 0 : dd / (1 - Math.abs(2 * l - 1));
  let h = dd === 0 ? 0 : mx === r ? ((g - b) / dd + 6) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4; h *= 60;
  if (l < 0.07 || (h >= 165 && h <= 250 && b > r && l < 0.6) || !(h >= 50 && h < 165 && s > 0.08)) { v = desert(col); grassed.set(col, v); return v; } // only the grass and woods turn to prairie; rock, soil, water and snow as the desert has them
  const H = l < 0.28 ? 92 : 70 - (h - 60) * 0.08, S = Math.min(0.55, s * 0.6 + 0.24), L = Math.min(0.6, l * 1.0 + 0.1); // tall grass, green going gold in the sun; the woods a deeper green
  const c = (1 - Math.abs(2 * L - 1)) * S, x = c * (1 - Math.abs(((H / 60) % 2) - 1)), m = L - c / 2;
  const [R, G, B] = H < 60 ? [c, x, 0] : H < 120 ? [x, c, 0] : [0, c, x];
  v = (Math.round((R + m) * 255) << 16) | (Math.round((G + m) * 255) << 8) | Math.round((B + m) * 255);
  grassed.set(col, v); return v;
}
// The frontier's colour for a painted pixel at a ground point: prairie, desert, or a blend where one gives way to the other
export function frontier(col: number, gx: number, gy: number) {
  const w = prairieAt(gx, gy); if (w <= 0.01) return desert(col); if (w >= 0.99) return prairie(col);
  const a = desert(col), b = prairie(col), mix = (sh: number) => Math.round(((a >> sh) & 255) * (1 - w) + ((b >> sh) & 255) * w);
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

export const PRIZES = new Set(['townHall', 'fuelDepot', 'motorPool', 'recruitOffice', 'bunker', 'powerPlant', 'commTower', 'repairYard', 'uplink']); // the sites that can be taken: every one must be reachable
export class Terrain {
  type = new Uint8Array(N * N);
  elev = new Uint8Array(N * N); // 0 low, 1 ramp, 2 high
  forest = new Uint8Array(N * N); // standing trees in the cell
  occupied = new Uint8Array(N * N); // buildings
  // Each change play makes to type, elev, forest or occupied, as the box of squares it touched (x0, y0, x1, y1): route-finding
  // keeps its answers while nothing changes inside the ground they searched. ver: how many changes so far
  ver = 0; changes: number[] = [];
  changed(x0 = 0, y0 = 0, x1 = N - 1, y1 = N - 1) { this.changes.push(x0, y0, x1, y1); this.ver++; }
  changedAt(i: number) { const x = i % N, y = (i / N) | 0; this.changed(x, y, x, y); }
  scrap = new Uint16Array(N * N);
  chunks: HTMLCanvasElement[] = [];
  // The map changes during a game. Those changes are painted in the background as layers.
  paintMode: null | 'patch' = null; patchMask = new Set<number>(); bridgeCols: number[] = []; // patch: repaint just these squares as they now are (a fallen or rebuilt bridge)
  // which painted pieces of the map show some of these squares
  chunksOver(cells: (i: number) => boolean) {
    const out: number[] = [];
    for (let i = 0; i < this.chunkCount; i++) {
      const cx = i % this.cw, cy = Math.floor(i / this.cw);
      let hit = false;
      for (let a = 0; a <= 6 && !hit; a++) for (let b = 0; b <= 6 && !hit; b++) {
        const [gx, gy] = toGround(cx * CH + (a * CH) / 6, cy * CH + OY + (b * CH) / 6), x = Math.floor(gx / CELL), y = Math.floor(gy / CELL);
        for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1 && !hit; dx++) if (this.inside(x + dx, y + dy) && cells(this.idx(x + dx, y + dy))) hit = true;
      }
      if (hit) out.push(i);
    }
    return out;
  }
  // a layer back from the painters (a patch), baked into the map
  putLayer(i: number, d: Uint8ClampedArray) {
    this.flushMarks();
    const c = document.createElement('canvas');
    c.width = CH; c.height = CH;
    c.getContext('2d')!.putImageData(new ImageData(d as Uint8ClampedArray<ArrayBuffer>, CH, CH), 0, 0);
    if (this.chunks[i]) { this.chunks[i].getContext('2d')!.drawImage(c, 0, 0); touch(this.chunks[i]); }
    else this.later(i, (ctx) => ctx.drawImage(c, 0, 0)); // (a loaded save's changes can come back before the map itself is painted there)
  }
  cw = Math.ceil(SW / CH); chh = Math.ceil((SH - OY) / CH);
  minimap: HTMLCanvasElement;
  trees: P[] = [];
  bases: P[] = [];
  roadLines: P[][] = []; // dirt roads: the loop between the towns, their streets and the citadel drives (cell coordinates)
  villages: P[] = [];
  rivers: P[][] = [];
  causeways: [number, number][] = []; // an inland sea's causeways (the first side's): the gate's direction and how far out from the middle it reaches the shore
  moat = true; // the citadel has a moat (a river meets in the middle, or an inland sea): a dry map's stands on open ground
  island = 13; gates: number[] = []; gateW = 4; // the citadel's radius, in squares, the directions of its gates, and how far each gate's shallows reach either side of its line
  flanks: P[] = []; // the middle of each flank compound (a fuel depot, a repair yard and a power plant halfway between neighbouring bases)
  fordPts: P[] = []; // the middle of each ford
  height = new Float32Array(N * N); // the lie of the land (higher is higher): water runs down it, plants read its slopes
  lakes: number[][] = []; peaks: Peak[] = []; riverHW = new Float32Array(N * N); // lakes: x, y, radius, turn, three wave phases; peaks: x, y, radius; riverHW: the river's half-width near each square // big lakes and mountain massifs: x, y, radius
  kind: MapKind = KINDS[0]; // what type of map the seed made (see KINDS)
  orbit: (p: P) => P[] = (p) => [p]; // the symmetric copies of a square (set when the map is made)
  // civilian buildings and capturable sites: kind + footprint in cells
  sites: { kind: string; cx: number; cy: number; w: number; h: number }[] = [];
  // hidden oil: a different scatter every game. Found when a vehicle rolls close.
  oil: { cx: number; cy: number; big: boolean; found: boolean; tapped: boolean }[] = [];
  private wE: Float32Array; private wT: Float32Array; // precomputed edge-warp fields (quarter res)

  seed: string; // the map's seed, a 64-bit whole number in its decimal text (see seedKey)
  constructor(seed: number | string = 1, public players = 2) { this.seed = seedKey(seed); this.generate(); }
  // The made map as plain data, to hand to the paint workers (making it again in each costs seconds,
  // and a few touches use true randomness, so a remade map can differ in small ways).
  toData() { const skip = new Set(['chunks', 'minimap', 'pixel', 'ground', 'wE', 'wT', 'dotCtx', 'pending', 'glints', 'worn']); return Object.fromEntries(Object.entries(this).filter(([k, v]) => !skip.has(k) && typeof v !== 'function')); }
  static fromData(d: Record<string, unknown>): Terrain { const t = Object.create(Terrain.prototype) as Terrain; Object.assign(t, { chunks: [], glints: [], pending: new Map(), dotCtx: [], pixel: null, ground: null, aim: null }, d); t.orbit = orbitFor(t.players); return t; }

  idx(cx: number, cy: number) { return cy * N + cx; }
  cellOf(px: number) { return Math.floor(px / CELL); }
  inside(cx: number, cy: number) { return Math.abs(cx - (N - 1) / 2) + Math.abs(cy - (N - 1) / 2) <= HALF; } // on the playable diamond (and so on the grid)
  edge(x: number, y: number) { const d = (HALF - Math.abs(x - (N - 1) / 2) - Math.abs(y - (N - 1) / 2)) / Math.SQRT2; return d; } // squares to the nearest edge of the playable ground (negative: off it)
  elevAt(px: number, py: number) { const cx = this.cellOf(px), cy = this.cellOf(py); return this.inside(cx, cy) ? this.elev[this.idx(cx, cy)] : 0; }
  lift(px: number, py: number) { return this.elevAt(px, py) * LIFT; }

  // Can a unit stand in this cell? Crushers (tanks) may drive into forest and flatten it.
  open(cx: number, cy: number, crush: boolean) {
    if (!this.inside(cx, cy)) return false;
    const i = this.idx(cx, cy), t = this.type[i];
    if (t === T.ROCK || this.occupied[i]) return false;
    if (t === T.WATER) return false;
    return crush || !this.forest[i];
  }
  step(ax: number, ay: number, bx: number, by: number, crush: boolean) {
    return this.open(bx, by, crush) && Math.abs(this.elev[this.idx(ax, ay)] - this.elev[this.idx(bx, by)]) <= 1;
  }
  // A move from one square into the next, as the route-finder allows it (src/path.ts, waysAt): across a corner only with both
  // squares beside it open and within a step of both ends (slipping between two corners used to put units in pockets no
  // route leads out of)
  pass(ax: number, ay: number, bx: number, by: number, crush: boolean) {
    if (!this.step(ax, ay, bx, by, crush)) return false;
    if (ax === bx || ay === by) return true;
    const e = this.elev[this.idx(bx, by)];
    return this.step(ax, ay, bx, ay, crush) && this.step(ax, ay, ax, by, crush) && Math.abs(e - this.elev[this.idx(bx, ay)]) <= 1 && Math.abs(e - this.elev[this.idx(ax, by)]) <= 1;
  }

  // ------------------------------------------------------------ layout
  // A new map from the seed every game, mirrored through the centre so neither side is favoured:
  // a river splits the map with only a few crossings, an island in the middle with the richest
  // prize, rocky ridges with narrow passes, plateaus, villages on a loop road, scrap fields and
  // capture sites in mirrored pairs.
  generate() {
    const [lo, hi] = halves(this.seed), R = rng(lo, hi), r = (a: number, b: number) => a + R() * (b - a);
    const salts: number[] = [], salt = (k: number) => (salts[k] ??= mix(lo, hi, 1000 + k)); // each noise field's own salt, from the whole seed
    const K = this.kind = WEST ? KINDS[0] : dialsOf(this.seed); // its type: a set of dials on what follows (the Wild West is its own kind of land)
    const four = this.players > 2, C: P = [N / 2 - 0.5, N / 2 - 0.5], SP = PLAY; // SP: distances across the map are set against the playable ground's size
    const pick = (m: number): P => { for (;;) { const x = r(0, N), y = r(0, N); if (this.edge(x, y) >= m) return [x, y]; } }; // a random spot at least m squares in from the edge
    const outTo = (p: P, past: number): P => { const dx = p[0] - C[0], dy = p[1] - C[1], k = (HALF + past * Math.SQRT2) / (Math.abs(dx) + Math.abs(dy)); return [C[0] + dx * k, C[1] + dy * k]; }; // out from the middle that way, to just past the edge
    // Symmetry: a duel map is mirrored through the centre; a map for three or four is turned four ways.
    const orbit = orbitFor(this.players), M = (p: P): P => [N - 1 - p[0], N - 1 - p[1]];
    this.orbit = orbit;
    // the one square in each symmetric set used for "random" choices, so all copies choose alike
    const canon = (x: number, y: number) => { let bx = x, by = y; for (const [a, b] of orbit([x, y])) if (b * N + a < by * N + bx) { bx = a; by = b; } return [bx, by]; };
    const ch = (x: number, y: number, k: number) => { const [a, b] = canon(x, y); return (fmix(Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ salt(500 + k)) >>> 0) / 4294967296; };
    // symmetric noise: averaged over the symmetric copies, so it matches everywhere and stays smooth
    const sn = (x: number, y: number, s: number, k: number) => { // (the copies worked out in place, in orbit's order: called for every square many times over)
      const mx = N - 1 - x, my = N - 1 - y, z = salt(k); let v = snoise(x, y, s, z);
      if (four) { v += snoise(N - 1 - y, x, s, z); v += snoise(mx, my, s, z); v += snoise(N - 1 - my, mx, s, z); } else v += snoise(mx, my, s, z);
      return Math.max(0, Math.min(1, 0.5 + (v / (four ? 4 : 2) - 0.5) * (four ? 2.3 : 1.7)));
    };
    // Which of a list of round things (ponds, fields, peaks) can reach each square: a square asks only those whose box (x and y
    // within reach) covers its block of 8 by 8, in the list's own order, so every sum and every "the last one wins" comes out
    // exactly as when it asked them all (most of making a map was asking every square about every scrap field on it)
    const reachOf = <F extends number[]>(list: F[], reach: (f: F) => number) => {
      const B = 8, W = Math.ceil(N / B), cells: number[][] = Array.from({ length: W * W }, () => []);
      list.forEach((f, k) => { const R = reach(f) + 1, x0 = Math.max(0, Math.floor((f[0] - R) / B)), x1 = Math.min(W - 1, Math.floor((f[0] + R) / B)), y0 = Math.max(0, Math.floor((f[1] - R) / B)), y1 = Math.min(W - 1, Math.floor((f[1] + R) / B)); for (let by = y0; by <= y1; by++) for (let bx = x0; bx <= x1; bx++) cells[by * W + bx].push(k); });
      return (x: number, y: number) => cells[(y >> 3) * W + (x >> 3)];
    };
    const be = r(18, 26), bd = (HALF - be * Math.SQRT2) / 2, b0: P = [Math.round(C[0] - bd), Math.round(C[1] + bd)]; // the first base: at the left end of the screen's rectangle, be squares in from the edge
    this.bases = orbit(b0);
    const dBase = (x: number, y: number) => { let d = Infinity; for (const [bx, by] of this.bases) d = Math.min(d, dm.hypot(x - bx, y - by)); return d; };
    // rivers: a duel has one, corner to corner between the bases; four players get a cross that
    // splits the map into four quarters. Both meet at the island in the middle.
    const half: P[] = [outTo(four ? [-3, C[1] + r(-SP * 0.08, SP * 0.08)] : [-3 + C[0] - SP / 2, C[1] - SP / 2 + r(SP * 0.05, SP * 0.25)], 3)]; // (from just past the edge)
    for (let k = 1; k < 5; k++) {
      const f = k / 5, [sx, sy] = half[0], j = r(-1, 1) * SP * 0.06;
      half.push([sx + (C[0] - sx) * f + j * 0.7, sy + (C[1] - sy) * f - j * 0.7]);
    }
    // the flanks: halfway between neighbouring bases (a duel's two, on the line through the middle across the
    // one between the bases; four players' four, between each pair of neighbours), each with a compound of
    // prizes. The rivers divide the sides, so they'd run right through them: a river keeps a bank's width
    // to one side of each flank line, the side it starts on.
    const a0 = dm.atan2(b0[1] - C[1], b0[0] - C[0]), fa = a0 + (four ? Math.PI / 4 : Math.PI / 2);
    const flankDirs = orbit([C[0] + dm.cos(fa) * 40, C[1] + dm.sin(fa) * 40]).map(([x, y]) => dm.atan2(y - C[1], x - C[0]));
    for (const d of flankDirs) {
      const ux = dm.cos(d), uy = dm.sin(d), lat = (p: P) => -(p[0] - C[0]) * uy + (p[1] - C[1]) * ux, side = lat(half[0]) < 0 ? -1 : 1;
      for (let k = 1; k < half.length; k++) {
        const p = half[k], al = (p[0] - C[0]) * ux + (p[1] - C[1]) * uy, l = lat(p);
        if (al > SP * 0.14 && al < SP * 0.46 && l * side < 16) half[k] = [C[0] + ux * al - uy * side * 16, C[1] + uy * al + ux * side * 16];
      }
    }
    half.push(C);
    half.splice(0, half.length, ...smoothLine(half, 3)); // a river bends in curves, never corners (ends kept, so the halves meet straight through the middle)
    // Or the rivers run in from the map's edge and end in a lake partway in, one for each side, so none crosses the middle: the land
    // is shaped by water without being cut in two (no crossings, no moat, no island). Laid for the first side, clear of its base, its
    // flank compound and the middle, and turned onto the others.
    const inletEnds: [number, number, number][] = [];
    if (!K.dry && K.inlet) {
      const flankAt = orbit([C[0] + dm.cos(fa) * SP * 0.28, C[1] + dm.sin(fa) * SP * 0.28]);
      let line: P[] | null = null;
      for (let tries = 0; tries < 150 && !line; tries++) {
        const sa = a0 + (R() < 0.5 ? -1 : 1) * r(0.45, 1.0) * (four ? 0.5 : 1), start = outTo([C[0] + dm.cos(sa) * 40, C[1] + dm.sin(sa) * 40], 3);
        const ea = sa + r(-0.3, 0.3), ed = SP * r(0.18, 0.3), end: P = [C[0] + dm.cos(ea) * ed, C[1] + dm.sin(ea) * ed];
        const L = dm.hypot(end[0] - start[0], end[1] - start[1]), px = -(end[1] - start[1]) / L, py = (end[0] - start[0]) / L, pts: P[] = [start];
        for (let k = 1; k < 5; k++) { const f = k / 5, j = r(-1, 1) * SP * 0.05; pts.push([start[0] + (end[0] - start[0]) * f + px * j, start[1] + (end[1] - start[1]) * f + py * j]); }
        pts.push(end);
        const fine = smoothLine(pts, 3), ok = fine.every(([x, y]) => (this.edge(x, y) < 6 || dBase(x, y) > 24) && flankAt.every(([fx, fy]) => dm.hypot(x - fx, y - fy) > 20) && dm.hypot(x - C[0], y - C[1]) > 13 + 22); // (13: the citadel's reach)
        if (ok && dBase(end[0], end[1]) > 34) line = fine;
      }
      if (line) { this.rivers = orbit(line[0]).map((_, o) => line!.map((p) => orbit(p)[o])); const er = r(8, 11); for (const [x, y] of orbit(line[line.length - 1])) inletEnds.push([x, y, er]); }
      else { K.dry = true; K.inlet = false; } // (nowhere a river fits: this one's dry)
    } else this.rivers = K.dry ? [] : four ? [0, 1, 2, 3].map((k) => half.map((p) => orbit(p)[k])) : [[...half, ...half.slice(0, -1).reverse().map(M)]]; // (a dry map has none: its line above is only a guide)
    if (K.dry) this.rivers = [];
    const cross = !K.dry && !K.inlet; // a river crosses the middle (and so meets there, round the citadel's island)
    const riverAt = !this.rivers.length ? () => 1e9 : segIndex(this.rivers, 48), riverMemo = new Float64Array(N * N).fill(-1); // (asked of every square several times over: each answer kept)
    const riverD = (x: number, y: number) => { if (!Number.isInteger(x) || !Number.isInteger(y) || !this.inside(x, y)) return riverAt(x, y); const i = this.idx(x, y); if (riverMemo[i] < 0) riverMemo[i] = riverAt(x, y); return riverMemo[i]; };
    // crossings: bridges (duels only: straight decks) and fords, all in symmetric sets
    const along = (f: number): P => { const i = Math.min(half.length - 2, Math.floor(f * (half.length - 1))), t = f * (half.length - 1) - i; return [half[i][0] + (half[i + 1][0] - half[i][0]) * t, half[i][1] + (half[i + 1][1] - half[i][1]) * t]; };
    const RING = SP * (K.townRing ?? 0.36); // towns sit in a loose ring this far out from the middle (nearer or further, map to map), and the main road loops through them
    // the bridges, on that ring, where the river runs across a bridge's deck (decks run north-south on the grid), not along it
    const bridgeCost = (f: number) => { const [x, y] = along(f), [ax, ay] = along(Math.max(0, f - 0.02)), [bx, by] = along(Math.min(1, f + 0.02)); return Math.abs(dm.hypot(x - C[0], y - C[1]) - RING) + Math.max(0, Math.abs(by - ay) / (Math.abs(bx - ax) + 1e-6) - 0.8) * 20 + deckLong(x, y) * 4 + (Math.abs(f - 0.62) < 0.1 ? 40 : 0); }; // (and a short deck square across the river, away from the fords: a long one lies half along it, and its roads hug the bank)
    const deckLong = (x: number, y: number) => { const cx = Math.round(x); let n = 0; for (let yy = Math.round(y) - 18; yy <= Math.round(y) + 18; yy++) if (this.inside(cx, yy) && riverD(cx, yy) < 3.6 * K.river) n++; return Math.max(0, n - 8); }; // how much longer than a plain crossing the deck there would be
    let fb = 0.3; for (let f = 0.22; f < 0.85; f += 0.01) if (bridgeCost(f) < bridgeCost(fb)) fb = f;
    const bridges = four || K.isles || !cross ? [] : [Math.round(along(fb)[0]), N - 2 - Math.round(along(fb)[0])];
    this.bridgeCols = bridges;
    const inSea = K.ring === 'water', fords: P[] = !cross ? [] : four ? [...orbit(along(0.3)), ...orbit(along(inSea ? 0.47 : 0.66))] : inSea ? [] : orbit(along(0.62)); // (an inland sea swallows the inner fords: four players' sit out past its shore, and a duel's river is crossed at its bridges)
    const island = 13; this.island = island; this.moat = cross || K.ring === 'water'; // the citadel: a big island with a moat, and wide shallow gates on every side
    // Its gates: a duel's two facing each base, four players' one; and on the flanks, one where each river
    // meets the moat, its mouth gone shallow, so the citadel opens onto both banks of the flank. Worked out
    // for the first side, then turned onto the others (so the list is the first side's gates, then each copy's).
    const ang = (p: P) => dm.atan2(p[1] - C[1], p[0] - C[0]), adiff = (a: number, b: number) => dm.atan2(dm.sin(a - b), dm.cos(a - b));
    const mouthAt = (d: number): P => { for (let k = half.length - 1; k > 0; k--) if (dm.hypot(half[k - 1][0] - C[0], half[k - 1][1] - C[1]) >= d) { const [ax, ay] = half[k - 1], [bx, by] = half[k], da = dm.hypot(ax - C[0], ay - C[1]), db = dm.hypot(bx - C[0], by - C[1]), t = (da - d) / (da - db || 1); return [ax + (bx - ax) * t, ay + (by - ay) * t]; } return half[0]; };
    const m0 = ang(mouthAt(island + 2)), mouthDirs = !cross ? [] : orbit(mouthAt(island + 2)).map(ang), rMid = island + 1.5;
    const keepOff = (g: number) => { for (const m of mouthDirs) { const d = adiff(g, m), sep = (this.gateW * 2 + 3) / rMid; if (Math.abs(d) < sep) g = m + (d < 0 ? -sep : sep); } return g; }; // a base's gate stays clear of a river's
    const own = !cross ? (four ? [a0, a0 + Math.PI / 4] : [a0 - 0.42, a0 + 0.42, fa]) : four ? [keepOff(m0 + (adiff(a0, m0) < 0 ? -1 : 1) * Math.PI / 4), m0] : [keepOff(a0 - 0.42), keepOff(a0 + 0.42), m0]; // (a dry map's: one for each base, and one toward each flank)
    if (cross && !four && Math.abs(adiff(m0, fa)) > 0.6) own.push(keepOff(fa)); // the river met the moat well round from the flank: a gate of its own faces the flank compound // (four: the base's gate halfway between the rivers either side)
    const turned = (g: number) => orbit([C[0] + dm.cos(g) * 40, C[1] + dm.sin(g) * 40]).map(ang);
    const gates = this.gates = Array.from({ length: orbit([0, 0]).length }, (_, o) => own.map((g) => turned(g)[o])).flat();
    const gate = (x: number, y: number) => { const a = dm.atan2(y - C[1], x - C[0]), dc = dm.hypot(x - C[0], y - C[1]); return gates.some((g) => Math.abs(adiff(a, g)) * dc < this.gateW); };
    const mouths = orbit(mouthAt(island + 5.5)); // the river mouths' shallows, out past the moat
    this.fordPts = [...fords, ...(K.ring === 'water' || !cross ? [] : mouths)]; // (an inland sea's rivers just flow into it)
    this.flanks = orbit([C[0] + dm.cos(fa) * SP * 0.28, C[1] + dm.sin(fa) * SP * 0.28]); // (where each compound aims to go; kept clear of ponds, lakes, mountains, ridges, scrap, rocks and rises)
    const dFlank = (x: number, y: number) => { let d = Infinity; for (const [fx, fy] of this.flanks) d = Math.min(d, dm.hypot(x - fx, y - fy)); return d; };
    // the sea (a rare map's): how far it reaches in from the edge here, ragged along the coast; it keeps off the bases and flank compounds
    const SEA = K.sea * 28, seaD = (x: number, y: number) => (K.sea ? K.sea * (6 + sn(x, y, 24, 33) * 22) : 0), sea = (x: number, y: number) => K.sea > 0 && this.edge(x, y) < seaD(x, y) && dBase(x, y) > 44 && dFlank(x, y) > 16 && crossPts.every(([cx, cy]) => dm.hypot(x - cx, y - cy) > 18); // (and it leaves the river's crossings on dry land)
    // a ring round the citadel (a caldera's rim, or an inland sea's far shore): how far out it reaches; and the inland sea's own reach here, ragged
    const ringR = K.ring === 'water' ? SP * 0.2 : K.ring ? SP * 0.17 : 0, lakeR = (x: number, y: number) => (K.ring === 'water' ? SP * 0.07 + (sn(x, y, 16, 37) * 0.65 + sn(x, y, 6, 38) * 0.35) * SP * 0.12 : 0);
    // an inland sea's causeways: straight raised roads of earth from the far shore to the citadel, one in front of each gate that faces a base
    // (the rivers' gates have the river), laid out to just past the shore along their line
    const cwDirs = K.ring === 'water' ? gates.filter((g) => mouthDirs.every((m) => Math.abs(adiff(g, m)) > 0.35)) : [];
    const cwEnd = cwDirs.map((g) => { let far = island + 3; for (let d = island; d < SP * 0.3; d += 0.5) { const x = C[0] + dm.cos(g) * d, y = C[1] + dm.sin(g) * d; if (d < island + 3 + lakeR(x, y) + 1.5) far = d; } return far + 2.5; });
    const causeway = (x: number, y: number) => cwDirs.some((g, k) => { const ox = x - C[0], oy = y - C[1], along = ox * dm.cos(g) + oy * dm.sin(g), across = Math.abs(-ox * dm.sin(g) + oy * dm.cos(g)); return along > island - 2 && along < cwEnd[k] && across < 1.7; });
    this.causeways = cwDirs.slice(0, cwDirs.length / orbit([0, 0]).length).map((g, k) => [g, cwEnd[k]]);
    // an archipelago: the sea everywhere the noise runs low, except round the bases, the flank compounds and the citadel
    const crossPts = [...(bridges.length ? orbit(along(fb)) : []), ...fords], isleAt = new Uint8Array(K.isles ? N * N : 0); // (the river's crossings keep dry land round them, so roads reach them)
    const isle = (x: number, y: number) => !!K.isles && crossPts.every(([cx, cy]) => dm.hypot(x - cx, y - cy) > 14) && dBase(x, y) > 30 && dFlank(x, y) > 15 && dm.hypot(x - C[0], y - C[1]) > island + 9 && sn(x, y, 26, 51) * 0.7 + sn(x, y, 9, 52) * 0.3 < K.isles;
    // ponds
    const ponds: [number, number, number][] = [...inletEnds], pondGap = Math.max(18, 30 / Math.sqrt(K.ponds));
    for (let k = 0; k < 1500 && ponds.length < (four ? 8 : 4) * K.ponds; k++) {
      const [x, y] = pick(20 + SEA), rad = r(3, 6);
      if (dBase(x, y) < 30 || riverD(x, y) < rad + 10 || dFlank(x, y) < rad + 12 || dm.hypot(x - C[0], y - C[1]) < Math.max(ringR + rad + 8, island + 5 + rad * 1.2) || orbit([x, y]).some(([a, b]) => ponds.some(([px, py]) => dm.hypot(px - a, py - b) < pondGap))) continue;
      for (const [a, b] of orbit([x, y])) ponds.push([a, b, rad]);
    }
    // big lakes and mountain massifs: a symmetric set of each, clear of bases, rivers, the middle and each other
    const lakes: number[][] = [], peaks: Peak[] = [];
    // is there room here? mine: the range being laid, whose peaks may overlap this one (that's what makes a range);
    // a mountain land's ranges may also crowd up against each other into great massifs
    const clear = (x: number, y: number, rad: number, mine: Peak[] | null = null, peaking = mine !== null) => dBase(x, y) > rad + 26 && dFlank(x, y) > rad + 14 && riverD(x, y) > rad + 9 && dm.hypot(x - C[0], y - C[1]) > rad + 22 + ringR && this.edge(x, y) > rad + 6 + SEA
      && orbit([x, y]).every(([a, b]) => [...lakes, ...peaks, ...ponds, ...(mine ?? [])].every((q) => dm.hypot(q[0] - a, q[1] - b) > (mine?.includes(q as Peak) ? (q[2] + rad) * 0.3 : mine && K.range && peaks.includes(q as Peak) ? (q[2] + rad) * 0.75 : q[2] + rad + (peaking && lakes.includes(q as number[]) ? 22 : peaking && peaks.includes(q as Peak) ? K.gap ?? 10 : 10)))); // (a range keeps well off a lake, so its shore stays open ground)
    if (K.ring === 'rock') { // the caldera's rim: overlapping peaks round the middle, open where each side's gate faces out and where the rivers run
      const sector = (Math.PI * 2) / orbit([0, 0]).length;
      for (let a = a0 - sector / 2; a < a0 + sector / 2;) {
        const rad = r(9, 12), rr = SP * 0.165 + r(-3, 3), x = C[0] + dm.cos(a) * rr, y = C[1] + dm.sin(a) * rr, open = Math.abs(adiff(a, a0)) < 0.2;
        a += (rad * 0.95) / rr;
        if (open || riverD(x, y) < rad + 4 || dFlank(x, y) < rad * 1.3 + 14) continue; // (clear of the flank compounds, rock and all)
        const tall = r(1.05, 1.4); for (const [px, py] of orbit([x, y])) peaks.push([px, py, rad, tall]);
      }
    }
    if (K.wall) { // the great divide: a wall of mountains well in from the river on each side's bank, a few passes through it, so each side's flank compound lies beyond one wall
      const pts: P[] = []; for (let k = 1; k < half.length; k++) { const [ax, ay] = half[k - 1], [bx, by] = half[k], L = dm.hypot(bx - ax, by - ay); for (let t = 0; t < L; t += 1) pts.push([ax + ((bx - ax) * t) / L, ay + ((by - ay) * t) / L]); }
      const passes = [r(0.26, 0.34), r(0.55, 0.66)].map((f) => f * pts.length);
      for (let s0 = 0; s0 < pts.length;) {
        const rad = r(9, 12), k = Math.floor(s0), [px, py] = pts[k], [qx, qy] = pts[Math.min(pts.length - 1, k + 2)], L = dm.hypot(qx - px, qy - py) || 1;
        let nx = -(qy - py) / L, ny = (qx - px) / L; if ((b0[0] - px) * nx + (b0[1] - py) * ny < 0) { nx = -nx; ny = -ny; } // toward this side's base
        const d = 34 + rad * 0.5 + r(-3, 3), x = px + nx * d, y = py + ny * d;
        s0 += rad * 1.0;
        if (passes.some((g) => Math.abs(k - g) < 9) || dBase(x, y) < rad + 18 || dFlank(x, y) < rad + 8 || this.edge(x, y) < rad + 2 || dm.hypot(x - C[0], y - C[1]) < island + 14 + rad) continue;
        const tall = r(1, 1.35); for (const [a2, b2] of orbit([x, y])) peaks.push([a2, b2, rad, tall]);
      }
    }
    if (!WEST) { // lakes go where the action is: partway out from the middle, close to the routes between bases (WILD WEST: open plains, no mountain lakes)
      for (let set = 0; set < K.lakes; set++) { // (a lakeland's second set finds the next best spot, clear of the first)
      let best: number[] | null = null, bs = -1e9;
      for (let k = 0; k < 900; k++) {
        const rad = r(13, 18), [x, y] = pick(20);
        if (!clear(x, y, rad)) continue;
        const dc = dm.hypot(x - C[0], y - C[1]), route = Math.min(...this.bases.map(([bx, by]) => lineDist(x, y, [[bx, by], C])[0]));
        const score = -Math.abs(dc - SP * 0.26) * 0.6 - Math.max(0, route - rad - 6) * 1.2 + r(0, 4);
        if (score > bs) { bs = score; best = [x, y, rad]; }
      }
      if (best) { const ph = [r(0, 6.28), r(0, 6.28), r(0, 6.28)]; orbit([best[0], best[1]]).forEach(([a, b], o) => lakes.push([a, b, best![2], o * (four ? Math.PI / 2 : Math.PI), ...ph])); }
      }
    }
    if (WEST) for (let k = 0; k < 800 && peaks.length < (four ? 8 : 4) / 2; k++) { const rad = r(6, 9), [x, y] = pick(20); if (clear(x, y, rad)) for (const [a, b] of orbit([x, y])) peaks.push([a, b, rad, 1]); } // (WILD WEST: a few lone mesas, not mountains)
    else { // mountain ranges: each a chain of peaks along a winding spine, one tall main summit and lower peaks either side, saddles between
      const sets = Math.round(2 * K.peaks), lone = (K.tall ?? 1) > 1.5, lenLo = K.range ? 3 : 1, lenHi = K.range ? 7 : lone ? 1 : 3; // (a needle stands alone)
      for (let k = 0, made = 0; k < 400 * Math.max(1, sets) && made < sets; k++) {
        const rad = r(9, 14) * K.peakR, [x0, y0] = pick(20), n = Math.floor(r(lenLo, lenHi + 0.99)), top = Math.floor(r(0, n - 0.01));
        if (!clear(x0, y0, rad, null, true)) continue;
        const mine: Peak[] = []; let x = x0, y = y0, a = r(0, Math.PI * 2);
        for (let q = 0; q < n; q++) {
          const big = q === top, pr = big ? rad : rad * r(0.5, 0.85), tall = (big ? 1 : r(0.6, 0.88)) * (K.tall ?? 1) * (lone ? r(0.75, 1.15) : 1);
          if (q && !clear(x, y, pr, mine)) break;
          mine.push([x, y, pr, tall]);
          a += r(-0.45, 0.45); const st = (pr + rad * 0.6) * 0.62; x += dm.cos(a) * st; y += dm.sin(a) * st;
        }
        for (const [px, py, pr, tall] of mine) for (const [a2, b2] of orbit([px, py])) peaks.push([a2, b2, pr, tall]);
        made++;
      }
    }
    this.lakes = lakes; this.peaks = peaks;
    // scrap: a field near each base, symmetric sets out in the open, and the rich island in the middle
    const fields: [number, number, number, number][] = []; // x, y, radius, richness
    { const a = dm.atan2(C[1] - b0[1], C[0] - b0[0]) + r(-0.9, 0.9), d = r(13, 16); for (const [x, y] of orbit([b0[0] + dm.cos(a) * d, b0[1] + dm.sin(a) * d])) fields.push([x, y, 5, 1]); }
    for (let k = 0; k < 1000 && fields.length < (four ? 18 : 12); k++) {
      const [x, y] = pick(10), rad = r(3.5, 5.5);
      if (dBase(x, y) < 24 || riverD(x, y) < rad + 4 || dFlank(x, y) < rad + 9 || orbit([x, y]).some(([a, b]) => fields.some(([fx, fy]) => dm.hypot(fx - a, fy - b) < 22)) || [...ponds, ...lakes, ...peaks].some(([px, py, pr]) => dm.hypot(px - x, py - y) < pr + rad + 3)) continue;
      const rich = 1 + Math.min(1, (dBase(x, y) - 24) / (SP * 0.4)) * 0.6; // further from home, richer
      for (const [a, b] of orbit([x, y])) fields.push([a, b, rad, rich]);
    }
    fields.push([C[0], C[1], 4.5, 2.2]);
    // foothills: a shelf of high ground round every range, ragged at its edge, so a mountain rises off a plateau worth holding (ramps are cut into it below, as into any plateau)
    const foot = (x: number, y: number) => { if (WEST || K.foot === false) return false; for (const [px, py, pr] of peaks) { const R = pr * 1.25 + 7; if (Math.abs(x - px) < R && Math.abs(y - py) < R && dm.hypot(x - px, y - py) < pr * 1.2 + 1 + sn(x, y, 9, 17) * 6) return true; } return false; };
    const pondsAt = reachOf(ponds, (p) => p[2] * 1.25), fieldsAt = reachOf(fields, (f) => f[2] * 1.3);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (!this.inside(x, y)) continue; // off the map: left as it is
      const i = this.idx(x, y), db = dBase(x, y), dr = riverD(x, y);
      const hw = (1.8 + sn(x, y, 11, 4) * 1.8) * K.river, dc = dm.hypot(x - C[0], y - C[1]);
      this.riverHW[i] = hw;
      let t = T.GRASS;
      if (sn(x, y, 13, 6) > (K.dirt ?? 0.74) || db < 7) t = T.DIRT;
      const lr = lakeR(x, y);
      if ((dr < hw || (this.moat && dc < island + 3 + lr)) && dc >= island) { // (a dry map's citadel stands on open ground: no river, no moat)
        t = T.WATER;
        if ((bridges.includes(x) || bridges.includes(x - 1)) && dc > island + 5 + lr) t = T.BRIDGE;
        else if (this.fordPts.some(([fx, fy]) => dm.hypot(x - fx, y - fy) < 3.5 * Math.max(1, K.river)) || (dc < island + 3 && gate(x, y) && K.ring !== 'water')) t = T.FORD; // wide shallow gates across the moat (an inland sea has causeways instead)
        if (K.ring === 'water' && causeway(x, y)) t = dr < hw ? T.FORD : T.DIRT; // (a causeway is dry land, fording the river where it meets it)
      }
      if (t !== T.FORD && t !== T.BRIDGE && (sea(x, y) || isle(x, y))) { t = T.WATER; if (K.isles && isle(x, y)) isleAt[i] = 1; }
      for (const k of pondsAt(x, y)) { const [px, py, pr] = ponds[k]; if (Math.abs(x - px) < pr * 1.25 && Math.abs(y - py) < pr * 1.25 && dm.hypot(x - px, y - py) < pr * (0.8 + sn(x, y, 4, 12) * 0.4)) t = T.WATER; } // (the first tests skip squares out of reach of any noise)
      for (const lk of lakes) if (Math.abs(x - lk[0]) < lk[2] * 1.1 && Math.abs(y - lk[1]) < lk[2] * 1.1 && dm.hypot(x - lk[0], y - lk[1]) < shoreR(lk, dm.atan2(y - lk[1], x - lk[0]))) t = T.WATER; // lakes, with smooth wavy shores
      for (const k of fieldsAt(x, y)) { const [sx, sy, sr, rich] = fields[k];
        if (t !== T.WATER && t !== T.BRIDGE && t !== T.FORD && Math.abs(x - sx) < sr * 1.3 && Math.abs(y - sy) < sr * 1.3 && dm.hypot(x - sx, y - sy) < sr * (0.75 + sn(x, y, 3, 8) * 0.5)) { t = T.SCRAP; this.scrap[i] = Math.round((300 + ch(x, y, 1) * 400) * rich); } }
      if (t === T.GRASS && db > 14 && dr > 5 && dc > island + 4 && dFlank(x, y) > 9 && ch(x, y, 2) < 0.004 * K.rocks) t = T.ROCK; // scattered rocks (never on the citadel's island)
      this.type[i] = t;
      let e = 0;
      if ((sn(x, y, 30, 5) > K.high || foot(x, y)) && db > 20 && dr > 6 && dc > island + 4 && dFlank(x, y) > 10 && this.edge(x, y) > 3 && t !== T.SCRAP && t !== T.WATER && t !== T.FORD && t !== T.BRIDGE && dc > ringR + 4 && lakes.every((lk) => dm.hypot(x - lk[0], y - lk[1]) > lk[2] * 1.9)) e = 2; // (lakes lie in low ground, never sunk in a plateau)
      this.elev[i] = e;
    }
    // square off each bridge: both columns span the same rows and rest one cell onto each bank
    for (const bx of bridges) {
      let y0 = N, y1 = -1;
      for (let y = 0; y < N; y++) if (this.type[this.idx(bx, y)] === T.BRIDGE || this.type[this.idx(bx + 1, y)] === T.BRIDGE) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      for (let y = 0; y < N; y++) for (const x of [bx, bx + 1]) {
        const i = this.idx(x, y);
        if (y >= y0 - 1 && y <= y1 + 1) { this.type[i] = T.BRIDGE; this.elev[i] = 0; }
        else if (this.type[i] === T.BRIDGE) this.type[i] = T.WATER;
      }
    }
    // tidy plateaus: drop lone high cells (worked out first, then applied, so it stays symmetric), then cut ramps
    for (let pass = 0; pass < 2; pass++) {
      const drop: number[] = [];
      for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
        const i = this.idx(x, y);
        if (this.elev[i] !== 2) continue;
        let n = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (this.elev[this.idx(x + dx, y + dy)] === 2) n++;
        if (n < 2) drop.push(i);
      }
      for (const i of drop) this.elev[i] = 0;
    }
    const ramps: number[] = [];
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const i = this.idx(x, y);
      if (this.elev[i] !== 2) continue;
      const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => this.elev[this.idx(x + dx, y + dy)] === 0);
      if (edge && ch(x, y, 3) < K.ramps) ramps.push(i); // few ramps: high ground is worth taking and holding
    }
    for (const i of ramps) this.elev[i] = 1;
    // rocky ridges with gaps (the passes), in symmetric sets
    const ridges: P[][] = [];
    for (let k = 0; k < 900 * Math.max(1, K.ridges) && ridges.length < (four ? 24 : 16) * K.ridges; k++) {
      const [x, y] = pick(10);
      if (dBase(x, y) < 26 || riverD(x, y) < 10) continue;
      const a = r(0, Math.PI * 2), len = r(26, 50), pts: P[] = [[x, y]];
      for (let s = 1; s <= 3; s++) { const b = a + r(-0.5, 0.5); pts.push([pts[s - 1][0] + dm.cos(b) * len / 3, pts[s - 1][1] + dm.sin(b) * len / 3]); }
      if (this.flanks.some(([fx, fy]) => lineDist(fx, fy, pts)[0] < 12) || lakes.some((lk) => lineDist(lk[0], lk[1], pts)[0] < lk[2] * 1.7 + 3) || lineDist(C[0], C[1], pts)[0] < island + ringR + 6 || pts.some(([px, py]) => dBase(px, py) < 22 || dm.hypot(px - C[0], py - C[1]) < ringR + 4 || riverD(px, py) < 8 || this.edge(px, py) < 3)) continue;
      const gap = r(0.35, 0.65), pieces: P[][] = [pts.slice(0, 2).concat([lerp(pts[1], pts[2], gap - 0.12)]), [lerp(pts[1], pts[2], gap + 0.12), ...pts.slice(2)]];
      for (const pc of pieces) for (let o = 0; o < orbit(pc[0]).length; o++) ridges.push(pc.map((p) => orbit(p)[o]));
    }
    const ridgeBox = ridges.map((rd) => [Math.min(...rd.map((p) => p[0])) - 2.5, Math.min(...rd.map((p) => p[1])) - 2.5, Math.max(...rd.map((p) => p[0])) + 2.5, Math.max(...rd.map((p) => p[1])) + 2.5]); // (a ridge is at most 2.4 squares wide either side)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = this.idx(x, y), t = this.type[i];
      if (t === T.WATER || t === T.BRIDGE || t === T.FORD || t === T.SCRAP) continue;
      for (let k = 0; k < ridges.length; k++) { const b = ridgeBox[k]; if (x < b[0] || y < b[1] || x > b[2] || y > b[3]) continue; if (lineDist(x, y, ridges[k])[0] < 1.3 + sn(x, y, 5, 14) * 1.1) { this.type[i] = T.ROCK; this.elev[i] = 2; break; } } // (each ridge's box, widened past its widest, skips the squares out of its reach)
    }
    const peaksAt = reachOf(peaks, (p) => p[2] * 1.3);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { // mountain massifs: impassable rock
      const i = this.idx(x, y), t = this.type[i];
      if (t === T.WATER || t === T.BRIDGE || t === T.FORD) continue;
      for (const k of peaksAt(x, y)) { const [px, py, pr] = peaks[k]; if (Math.abs(x - px) < pr * 1.3 && Math.abs(y - py) < pr * 1.3 && dm.hypot(x - px, y - py) < pr * (0.65 + sn(x, y, 6, 23) * 0.6)) { this.type[i] = T.ROCK; this.elev[i] = 2; this.scrap[i] = 0; break; } }
    }
    // The lie of the land: a smooth height for every square, so water can run downhill and plants can
    // tell a sunny slope from a shaded one. Plateaus and mountains stand high, river valleys and lake
    // basins sink low, and gentle rolls run between (symmetric noise, so twins match).
    {
      const H = this.height, pondsNear = reachOf(ponds, (p) => p[2] * 2.5);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const i = this.idx(x, y), e = this.elev[i];
        let h = sn(x, y, 70, 41) * 1.4 + sn(x, y, 26, 42) * 0.4 + (e === 2 ? 2.6 : e === 1 ? 1.3 : 0) + (this.type[i] === T.ROCK ? 1.5 : 0);
        h -= 1.8 * dm.exp(-riverD(x, y) / 10); // the river's valley
        if (K.sea) h -= 2.2 * dm.exp(-Math.max(0, this.edge(x, y) - seaD(x, y)) / 8); // the land falls away to the sea
        for (const lk of lakes) { const d = dm.hypot(x - lk[0], y - lk[1]) / lk[2]; if (d < 2) h -= 1.6 * dm.pow(1 - d / 2, 1.5); } // lake basins
        for (const k of pondsNear(x, y)) { const [px, py, pr] = ponds[k]; const d = dm.hypot(x - px, y - py) / pr; if (d < 2.5) h -= 0.8 * (1 - d / 2.5); }
        H[i] = h;
      }
      for (let pass = 0; pass < 2; pass++) { const c = H.slice(); for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) { const i = this.idx(x, y); if (this.elev[i]) continue; let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += c[i + dy * N + dx]; H[i] = s / 9; } } // soften the low ground (cliff edges stay sharp)
    }
    this.layoutSettlements(R, bridges, fords, C, riverD, RING);
    { // where a road meets water it wades: between islands the sea under it is shallows (a causeway), and a road that clips the edge of a ford's water widens the ford a little to take it
      const byFord = (x: number, y: number) => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (this.inside(x + dx, y + dy) && this.type[this.idx(x + dx, y + dy)] === T.FORD) return true; return false; };
      const wade: number[] = [];
      for (const l of this.roadLines) for (let k = 1; k < l.length; k++) {
        const [ax, ay] = l[k - 1], [bx, by] = l[k], n = Math.ceil(dm.hypot(bx - ax, by - ay) * 4);
        for (let j = 0; j <= n; j++) { const px = ax + ((bx - ax) * j) / n, py = ay + ((by - ay) * j) / n; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const x = Math.round(px) + dx, y = Math.round(py) + dy; if (!this.inside(x, y) || dm.hypot(x - px, y - py) > (K.isles ? 1.8 : 1)) continue; const i = this.idx(x, y); if (this.type[i] === T.WATER && ((K.isles && isleAt[i]) || byFord(x, y))) wade.push(i); } }
      }
      for (const i of wade) this.type[i] = T.FORD; // (worked out first, then laid, so one widening doesn't lead to the next)
    }
    const specks = () => { // no stray specks of water: a pool of fewer than nine squares (a leftover of the shapes above) becomes grass
      const seen = new Uint8Array(N * N);
      for (let i = 0; i < N * N; i++) {
        if (seen[i] || this.type[i] !== T.WATER) continue;
        const q = [i], comp: number[] = []; seen[i] = 1;
        while (q.length) { const c = q.pop()!; comp.push(c); const x = c % N, y = (c / N) | 0; for (const [ddx, ddy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + ddx, ny = y + ddy; if (!this.inside(nx, ny)) continue; const jj = this.idx(nx, ny); if (!seen[jj] && this.type[jj] === T.WATER) { seen[jj] = 1; q.push(jj); } } }
        if (comp.length < 9) for (const c of comp) this.type[c] = T.GRASS;
      }
    };
    specks();
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!this.inside(x, y)) { const i = this.idx(x, y); this.type[i] = T.GRASS; this.elev[i] = 0; this.scrap[i] = 0; } // off the map: bare (shapes above ran on past the edge)
    this.openWays();
    { // and every prize has room at its door: at least two open squares beside it (a crag cut back, the water beside it made shallows), on every twin alike
      const CAP = PRIZES;
      const ring = (cx: number, cy: number, w: number, h: number) => { const out: number[] = []; for (let y = cy - 1; y <= cy + h; y++) for (let x = cx - 1; x <= cx + w; x++) if (this.inside(x, y) && (x < cx || y < cy || x >= cx + w || y >= cy + h)) out.push(this.idx(x, y)); return out; };
      const doors = this.sites.filter((st) => CAP.has(st.kind)).map((st) => ring(st.cx, st.cy, st.w, st.h));
      for (const r of doors) {
        const open = (i: number) => !this.occupied[i] && !this.forest[i] && this.type[i] !== T.WATER && this.type[i] !== T.ROCK;
        if (r.filter(open).length >= 2) continue;
        for (const i of r.filter((i) => !this.occupied[i] && !open(i)).slice(0, 3)) for (const [a, b] of this.orbit([i % N, (i / N) | 0])) { const j = this.idx(a, b); if (this.occupied[j]) continue; if (this.type[j] === T.ROCK) { this.type[j] = T.GRASS; this.elev[j] = Math.min(this.elev[j], 1); } else if (this.type[j] === T.WATER) { this.type[j] = T.FORD; this.elev[j] = 0; } this.forest[j] = 0; }
      }
    }
    specks(); // (and again, now passes, shallows and wading roads may have split a pool)
    // forests
    // (the ground kept clear round every building: marked first, then a square is clear if it's clear on any twin, since a building
    // isn't turned with its copies, its footprint differs by a square from twin to twin, and the woods round it would too)
    const byBuilt = new Uint8Array(N * N);
    for (const st of this.sites) for (let y = st.cy - 2; y < st.cy + st.h + 2; y++) for (let x = st.cx - 2; x < st.cx + st.w + 2; x++) if (this.inside(x, y)) byBuilt[this.idx(x, y)] = 1;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (this.nearVillage(x, y, 9)) byBuilt[this.idx(x, y)] = 1;
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      if (this.edge(x, y) < 0.5) continue; // none off the map
      const i = this.idx(x, y);
      if (this.type[i] !== T.GRASS || this.elev[i] === 1 || dBase(x, y) < 16 || orbit([x, y]).some(([a, b]) => this.inside(a, b) && byBuilt[this.idx(a, b)] === 1)) continue;
      const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => { const t = this.type[this.idx(x + dx, y + dy)]; return t === T.WATER || t === T.BRIDGE || t === T.FORD; });
      if (near) continue;
      // (woods once grew thicker on sunny south-facing slopes, but a mirrored map turns those to face north on the far side, so one side
      // got different cover: where woods grow, and how thick, now come from the mirrored noise alone, the same on every side)
      const dense = sn(x, y, 12, 9);
      if (dense > K.woods || ch(x, y, 4) < 0.01) {
        const count = dense > K.woods + 0.09 ? 3 : dense > K.woods ? 2 : 1;
        this.forest[i] = count;
        for (let k = 0; k < count; k++)
          this.trees.push([x * CELL + 4 + hash3(x, 10 + k, y) * 16, y * CELL + 5 + ((k + hash3(x, 20 + k, y)) / count) * 15]);
      }
    }
  }

  // Every map must be playable whatever its type: an army from the first base can reach every other base and every
  // prize. Where mountains or water seal one off, a pass is cut through the rock (or shallows laid across the water)
  // along the cheapest way in, on every twin alike, and it checks again until nothing is sealed off.
  openWays() {
    const n = N * N, CAP = PRIZES; // (every site that can be taken: a motor pool or recruiters walled off by a plateau was a prize nobody could reach)
    const box = (cx: number, cy: number, w: number, h: number) => { const out: number[] = []; for (let y = cy - 1; y <= cy + h; y++) for (let x = cx - 1; x <= cx + w; x++) if (this.inside(x, y) && (x < cx || y < cy || x >= cx + w || y >= cy + h)) out.push(this.idx(x, y)); return out; }; // the squares round it
    const goals = [...this.bases.slice(1).map(([x, y]) => box(x - 2, y - 2, 4, 4)), ...this.sites.filter((s) => CAP.has(s.kind)).map((s) => box(s.cx, s.cy, s.w, s.h))];
    const inLake = (i: number) => { const x = i % N, y = (i / N) | 0; return this.lakes.some((lk) => dm.hypot(x - lk[0], y - lk[1]) < lk[2] * 1.3); };
    const carvable = (i: number) => (this.type[i] === T.ROCK || (this.type[i] === T.WATER && !inLake(i))) && !this.occupied[i]; // (never across a lake: a lake is crossed by going round it)
    for (let round = 0; round < 12; round++) {
      const seen = new Uint8Array(n), st: number[] = [];
      const [bx, by] = this.bases[0];
      for (let r = 0; r < 6 && !st.length; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (!st.length && this.open(bx + dx, by + dy, true)) { const i = this.idx(bx + dx, by + dy); seen[i] = 1; st.push(i); }
      while (st.length) { const c = st.pop()!, x = c % N, y = (c / N) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = (y + dy) * N + x + dx; if (!seen[j] && this.step(x, y, x + dx, y + dy, true)) { seen[j] = 1; st.push(j); } } }
      const lost = goals.find((g) => !g.some((i) => seen[i]));
      if (!lost) return;
      // the cheapest way in from what's reached: walking 1 a square, rock 6 to cut, water 8 to lay shallows (never through a building)
      const dist = new Int32Array(n).fill(1 << 30), prev = new Int32Array(n).fill(-1), buckets: number[][] = [[]];
      for (let i = 0; i < n; i++) if (seen[i]) { dist[i] = 0; buckets[0].push(i); }
      const goal = new Set(lost); let end = -1;
      for (let d = 0; d < buckets.length && end < 0; d++) for (const c of buckets[d] ?? []) {
        if (dist[c] !== d) continue;
        if (goal.has(c)) { end = c; break; }
        const x = c % N, y = (c / N) | 0, cutC = carvable(c);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy; if (!this.inside(nx, ny)) continue;
          const j = this.idx(nx, ny), cutJ = carvable(j);
          if (this.occupied[j]) continue;
          const cliff = !cutJ && !cutC && !this.step(x, y, nx, ny, true);
          if (cliff && !(this.open(x, y, true) && this.open(nx, ny, true))) continue; // (ground to ground: as a tank drives; up a cliff only by cutting a ramp)
          if (!cutJ && cutC && this.type[c] === T.WATER && this.elev[j] > 1) continue; // (shallows lie low)
          if (!cutJ && this.type[j] === T.WATER) continue;
          const nd = d + (cutJ ? (this.type[j] === T.ROCK ? 6 : 8) : cliff ? 6 : 1);
          if (nd < dist[j]) { dist[j] = nd; prev[j] = c; (buckets[nd] ??= []).push(j); }
        }
      }
      if (end < 0) return; // (nothing could reach it: leave it, and the map checker will say so)
      const cut: number[] = [];
      for (let c = end; c >= 0 && dist[c] > 0; c = prev[c]) { // a cliff on the way: a ramp cut into its top, three squares wide (on every twin)
        const q = prev[c]; if (q < 0 || carvable(c) || carvable(q) || Math.abs(this.elev[c] - this.elev[q]) < 2) continue;
        const hi = this.elev[c] > this.elev[q] ? c : q, hx = hi % N, hy = (hi / N) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (const [a, b] of this.orbit([hx + dx, hy + dy])) { if (!this.inside(a, b)) continue; const i = this.idx(a, b); if (this.elev[i] === 2 && this.type[i] !== T.ROCK && !this.occupied[i]) this.elev[i] = 1; }
      }
      for (let c = end; c >= 0 && dist[c] > 0; c = prev[c]) { const x = c % N, y = (c / N) | 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (const [a, b] of this.orbit([x + dx, y + dy])) if (this.inside(a, b) && carvable(this.idx(a, b))) cut.push(this.idx(a, b)); } // three squares wide
      const once = [...new Set(cut)], rock = once.filter((i) => this.type[i] === T.ROCK); // (each square once: the 3x3 round every step overlaps, and a second visit made the new shallows dry land)
      for (const i of once) { if (this.type[i] === T.WATER) { this.type[i] = T.FORD; this.elev[i] = 0; } else { this.type[i] = T.GRASS; this.scrap[i] = 0; } }
      for (const i of rock) { const x = i % N, y = (i / N) | 0; this.elev[i] = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => this.inside(x + dx, y + dy) && this.type[this.idx(x + dx, y + dy)] !== T.ROCK && this.elev[this.idx(x + dx, y + dy)] === 2) ? 1 : 0; } // the pass's floor: a ramp up onto high ground beside it, else low
    }
  }

  // The ground an army from the first base can drive to, as the map was made (every base can reach the same, see openWays):
  // where crates and oil may be put, so none sits on a plateau with no ramp or an island no one can reach
  landReach: Uint8Array | null = null;
  driveable() {
    if (this.landReach) return this.landReach;
    const seen = new Uint8Array(N * N), st: number[] = [], [bx, by] = this.bases[0];
    for (let r = 0; r < 6 && !st.length; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (!st.length && this.open(bx + dx, by + dy, true)) { const i = this.idx(bx + dx, by + dy); seen[i] = 1; st.push(i); }
    while (st.length) { const c = st.pop()!, x = c % N, y = (c / N) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (!this.inside(nx, ny)) continue; const j = ny * N + nx; if (!seen[j] && this.step(x, y, nx, ny, true)) { seen[j] = 1; st.push(j); } } }
    return (this.landReach = seen);
  }
  hideOil() {
    // in symmetric sets, so every side has the same luck
    for (let k = 0; k < 3000 && this.oil.length < (this.players > 2 ? 24 : 16); k++) {
      const cx = 4 + Math.floor(Math.random() * (N - 8)), cy = 4 + Math.floor(Math.random() * (N - 8)), set = this.orbit([cx, cy]);
      if (this.edge(cx, cy) < 4) continue;
      if (Math.min(...this.bases.map(([bx, by]) => dm.hypot(cx - bx, cy - by))) < 14) continue;
      let ok = true;
      for (const [ox, oy] of set) for (let y = oy - 1; y <= oy + 1; y++) for (let x = ox - 1; x <= ox + 1; x++) { if (!this.inside(x, y)) { ok = false; continue; } const i = this.idx(x, y), t = this.type[i]; if ((t !== T.GRASS && t !== T.DIRT) || this.occupied[i] || this.forest[i] || this.elev[i] !== this.elev[this.idx(ox, oy)] || this.elev[i] === 1) ok = false; } // (all one height: a Derrick must fit on it)
      if (!ok || set.some(([a, b]) => !this.driveable()[this.idx(a, b)]) || set.some(([a, b], i) => set.some(([c, d], j) => i < j && dm.hypot(a - c, b - d) < 16)) || set.some(([a, b]) => this.oil.some((o) => dm.hypot(o.cx - a, o.cy - b) < 18))) continue;
      const big = Math.random() < 0.35;
      for (const [a, b] of set) this.oil.push({ cx: a, cy: b, big, found: false, tapped: false });
    }
  }

  // A glossy black pool where oil came up: dark pixels with a few bright sky reflections.
  oilPool(cx: number, cy: number, big: boolean) {
    const r = big ? 15 : 10, ox = (cx + 0.5) * CELL, oy = (cy + 0.5) * CELL;
    for (let gy = oy - r - 3; gy <= oy + r + 3; gy++) for (let gx = ox - r - 3; gx <= ox + r + 3; gx++) {
      const d = dm.hypot(gx - ox, (gy - oy) * 1.2) + (vnoise(gx, gy, 5, 71) - 0.5) * 6;
      if (d > r + 2) continue;
      const [sx, sy] = toScreen(gx, gy), px = Math.round(sx), py = Math.round(sy - this.lift(gx, gy));
      const c = d > r ? '#3a3226' : hash3(gx, 2, gy) < 0.04 ? '#6a7a86' : d < r * 0.5 && hash3(gx, 3, gy) < 0.08 ? '#2e3438' : '#141210';
      this.stamp(px, py, (ctx, x, y) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), 1, 1); }, 2);
    }
  }

  nearVillage(x: number, y: number, r: number) { return this.villages.some(([vx, vy]) => dm.hypot(x - vx, y - vy) < r); }

  // Roads, villages with fields, and the capturable sites. Deterministic, so workers agree.
  layoutSettlements(R: () => number, bridges: number[], fords: P[], C: P, riverD: (x: number, y: number) => number, RING: number) {
    const wet = (t: number) => t === T.WATER || t === T.BRIDGE || t === T.FORD, orbit = this.orbit;
    const r = (a: number, b: number) => a + R() * (b - a), b0 = this.bases[0];
    const pick = (m: number): P => { for (;;) { const x = r(0, N), y = r(0, N); if (this.edge(x, y) >= m) return [x, y]; } }; // a random spot at least m squares in from the edge
    const dBase = (x: number, y: number) => Math.min(...this.bases.map(([bx, by]) => dm.hypot(x - bx, y - by)));
    const free = (cx: number, cy: number, w: number, h: number) => {
      for (let y = cy - 1; y <= cy + h; y++) for (let x = cx - 1; x <= cx + w; x++) {
        if (!this.inside(x, y)) return false;
        const i = this.idx(x, y), t = this.type[i];
        if (this.occupied[i] || (y >= cy && y < cy + h && x >= cx && x < cx + w && (t !== T.GRASS && t !== T.DIRT || this.elev[i] !== 0))) return false;
        if (t === T.ROAD && y >= cy && y < cy + h && x >= cx && x < cx + w) return false;
      }
      return true;
    };
    const claim = (kind: string, x: number, y: number, w: number, h: number) => {
      this.sites.push({ kind, cx: x, cy: y, w, h });
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.occupied[this.idx(xx, yy)] = 1;
    };
    // place a site and its symmetric twins together, on the nearest spot where all of them fit
    // (each copy keeps its own footprint the same way round, so the art matches)
    const copies = (x: number, y: number, w: number, h: number): P[] => orbit([x, y]).map((_, o) => { const c = [[x, y], [x + w - 1, y], [x, y + h - 1], [x + w - 1, y + h - 1]].map((p) => orbit(p as P)[o]); return [Math.min(...c.map((q) => q[0])), Math.min(...c.map((q) => q[1]))] as P; });
    const pair = (kind: string, cx: number, cy: number, w: number, h: number, fit = (_x: number, _y: number) => true) => { // fit: where it may go
      for (let rr = 0; rr < 9; rr++) for (let a = 0; a < 16; a++) {
        const x = Math.round(cx + dm.cos((a / 16) * Math.PI * 2) * rr), y = Math.round(cy + dm.sin((a / 16) * Math.PI * 2) * rr), set = copies(x, y, w, h);
        if (set.some(([a1, b1], i) => set.some(([a2, b2], j) => i < j && Math.abs(a1 - a2) < w + 2 && Math.abs(b1 - b2) < h + 2))) continue;
        if (!set.every(([sx, sy]) => free(sx, sy, w, h) && fit(sx, sy))) continue;
        for (const [sx, sy] of set) claim(kind, sx, sy, w, h);
        return true;
      }
      return false;
    };
    // the flank compounds, first, so towns and roads keep clear of them: a fuel depot, a repair yard and a power
    // plant in a line along the flank, halfway between neighbouring bases (so each is as far from both). Laid for
    // the first flank on the nearest dry level spot along its line where all three fit, then copied to its twins.
    const keep: [number, number, number, number][] = []; // each compound's ground (x0, y0, x1, y1), which roads go round
    {
      const [f0x, f0y] = this.flanks[0], fd = dm.atan2(f0y - C[1], f0x - C[0]), ux = dm.cos(fd), uy = dm.sin(fd);
      const parts: [string, number, number, number][] = [['repairYard', -5, 2, 2], ['fuelDepot', 0, 2, 2], ['powerPlant', 5.5, 3, 2]]; // kind, how far out along the line, footprint
      const lay = (d: number, l: number) => parts.map(([kind, o, w, h]) => { const x = C[0] + ux * (d + o) - uy * l, y = C[1] + uy * (d + o) + ux * l; return { kind, w, h, x: Math.round(x - w / 2 + 0.5), y: Math.round(y - h / 2 + 0.5) }; });
      let best: ReturnType<typeof lay> | null = null; const before = this.sites.length, aim = this.flanks;
      const offOne = (bs: { x: number; y: number; w: number; h: number }[]) => { const x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y)), x1 = Math.max(...bs.map((b) => b.x + b.w)), y1 = Math.max(...bs.map((b) => b.y + b.h)), d = this.bases.map(([bx, by]) => dm.hypot(bx - (x0 + x1 - 1) / 2, by - (y0 + y1 - 1) / 2)).sort((p, q) => p - q); return d[1] - d[0]; }; // how much nearer one base a compound is
      const off = (plan: ReturnType<typeof lay>) => Math.max(...orbit([0, 0]).map((_, o) => offOne(plan.map((b) => { const [x, y] = copies(b.x, b.y, b.w, b.h)[o]; return { x, y, w: b.w, h: b.h }; })))); // (its worst twin: each copy keeps its footprint the same way round, so on a quarter turn the 3x2 plant lies across the line, and only the first was measured)
      for (const gap of [10, 8]) { if (best) break; // (clear of the fords; a little nearer only where nothing fits at ten: laid piece by piece instead, a compound came out 3 squares nearer one base)
        for (const f of [0.28, 0.3, 0.26, 0.32, 0.24, 0.34, 0.22, 0.36, 0.27, 0.29, 0.25, 0.31, 0.23, 0.33]) for (const l of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2]) {
          if (best && off(best) < 1.2) break;
          const plan = lay(PLAY * f, l);
          if (plan.every((b) => copies(b.x, b.y, b.w, b.h).every(([sx, sy]) => free(sx, sy, b.w, b.h)) && fords.every(([fx, fy]) => dm.hypot(b.x + b.w / 2 - fx, b.y + b.h / 2 - fy) > gap)) && (!best || off(plan) < off(best))) best = plan;
        }
      }
      if (best) for (const o of orbit([0, 0]).keys()) { // each twin: the plan copied, the whole compound moved a square where that sits fairer between its bases (a turned twin's 3x2 plant lies across the line, off-centre by half a square, which no one layout could square for all four)
        const bs = best.map((b) => { const [x, y] = copies(b.x, b.y, b.w, b.h)[o]; return { ...b, x, y }; });
        let pick = bs, po = offOne(bs);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const sh = bs.map((b) => ({ ...b, x: b.x + dx, y: b.y + dy })), v = offOne(sh); if (v < po - 0.5 && sh.every((b) => free(b.x, b.y, b.w, b.h))) { pick = sh; po = v; } }
        for (const b of pick) claim(b.kind, b.x, b.y, b.w, b.h);
      }
      else for (const b of lay(PLAY * 0.28, 0)) pair(b.kind, b.x, b.y, b.w, b.h); // (nowhere it all fits: each finds its own spot nearby)
      const mine = this.sites.slice(before), nearest = (b: { cx: number; cy: number }) => aim.map(([x, y], o) => [dm.hypot(b.cx - x, b.cy - y), o]).sort((p, q) => p[0] - q[0])[0][1]; // this compound's buildings, every twin
      this.flanks = aim.map((_, o) => { const bs = mine.filter((b) => nearest(b) === o); const x0 = Math.min(...bs.map((b) => b.cx)), y0 = Math.min(...bs.map((b) => b.cy)), x1 = Math.max(...bs.map((b) => b.cx + b.w)), y1 = Math.max(...bs.map((b) => b.cy + b.h)); keep.push([x0, y0, x1, y1]); return [(x0 + x1 - 1) / 2, (y0 + y1 - 1) / 2] as P; });
    }
    const nearKeep = (x: number, y: number, m: number) => keep.some(([x0, y0, x1, y1]) => x > x0 - 1 - m && x < x1 + m && y > y0 - 1 - m && y < y1 + m);
    // villages in symmetric sets, on dry open ground, in a loose ring round the middle
    const vs: P[] = [];
    for (let k = 0; k < 600 && vs.length < (this.kind?.towns ?? 4); k++) {
      const [x0, y0] = pick(12), x = Math.round(x0), y = Math.round(y0), t = this.type[this.idx(x, y)];
      const set = orbit([x, y]);
      if (Math.abs(dm.hypot(x - C[0], y - C[1]) - RING) > PLAY * 0.08 || dBase(x, y) < 28 || this.flanks.some(([fx, fy]) => dm.hypot(x - fx, y - fy) < 24) || t === T.WATER || t === T.ROCK || t === T.SCRAP || riverD(x, y) < 8 || set.some(([a, b], i) => i > 0 && dm.hypot(a - x, b - y) < 30)) continue;
      if (this.kind?.isles) { let wet = 0, n = 0; for (let dy = -9; dy <= 9; dy += 3) for (let dx = -9; dx <= 9; dx += 3) { if (dx * dx + dy * dy > 81) continue; n++; const q = this.inside(x + dx, y + dy) ? this.type[this.idx(x + dx, y + dy)] : T.WATER; if (q === T.WATER || q === T.ROCK || q === T.FORD) wet++; } if (wet > n * 0.12) continue; } // an archipelago's town needs dry, open ground round it for its streets (elsewhere the shores leave room)
      if (vs.flatMap((v) => orbit(v)).some(([vx, vy]) => set.some(([a, b]) => dm.hypot(vx - a, vy - b) < 26))) continue;
      vs.push([x, y]);
    }
    this.villages = vs.flatMap((v) => orbit(v));
    // Roads belong to the towns, not the armies. One main road loops round the map through the towns,
    // crossing rivers only at bridges or fords, and keeps well clear of every base and of the citadel.
    // It passes each town by: a short side street turns off it into the town, where one street runs
    // past the hall with houses along it.
    // Worked out for one of each symmetric set, then copied exactly to its twins.
    const s = orbit([0, 0]).length, lines: P[][] = [];
    const segD = (x: number, y: number, a: P, b: P) => lineDist(x, y, [a, b])[0];
    const cut = (a: P, b: P, c: P, d: P) => { const o = (p: P, q: P, w: P) => Math.sign((q[0] - p[0]) * (w[1] - p[1]) - (q[1] - p[1]) * (w[0] - p[0])); return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b); };
    const isl = this.island, at = (a: number, d: number): P => [C[0] + dm.cos(a) * d, C[1] + dm.sin(a) * d];
    // the network's points, in symmetric sets: point (k, o) is copy o of set k
    const sets: { p: P; need: boolean }[] = [], decks: (P | null)[] = [], forced: [number, number][] = [];
    const id = (k: number, o: number) => k * s + o, pt = (n: number) => orbit(sets[(n / s) | 0].p)[n % s], turn = (n: number, g: number) => id((n / s) | 0, ((n % s) + g) % s);
    for (const v of vs) sets.push({ p: v, need: true });
    vs.forEach(() => decks.push(null));
    if (bridges.length) { // a bridge: a road onto each end of its deck (one bridge; its mirror is the other)
      const bx = bridges[0], rows: number[] = [];
      for (let y = 0; y < N; y++) if (this.type[this.idx(bx, y)] === T.BRIDGE) rows.push(y);
      if (rows.length) {
        const x = bx + 0.5, y0 = rows[0], y1 = rows[rows.length - 1], kt = sets.length;
        sets.push({ p: [x, y0 - 6], need: true }, { p: [x, y1 + 6], need: true }); decks.push([x, y0], [x, y1]);
        forced.push([kt, kt + 1]);
      }
    }
    for (let k = 0; k < fords.length; k += s) { // a ford: the road runs straight through, if the loop uses it
      const f = fords[k], rv = this.rivers.slice().sort((a, b) => lineDist(f[0], f[1], a)[0] - lineDist(f[0], f[1], b)[0])[0];
      let seg = [0, 1] as [number, number], best = 1e9;
      for (let q = 0; q < rv.length - 1; q++) { const d = lineDist(f[0], f[1], [rv[q], rv[q + 1]])[0]; if (d < best) { best = d; seg = [rv[q + 1][0] - rv[q][0], rv[q + 1][1] - rv[q][1]]; } }
      const L = dm.hypot(seg[0], seg[1]) || 1, px = -seg[1] / L, py = seg[0] / L, A: P = [f[0] - px * 7, f[1] - py * 7], B: P = [f[0] + px * 7, f[1] + py * 7], ka = sets.length;
      sets.push({ p: A, need: false }, { p: B, need: false }); decks.push(f, f);
      forced.push([ka, ka + 1]);
    }
    for (const g of this.gates.slice(0, this.gates.length / s)) { const cw = this.causeways.find(([a]) => Math.abs(a - g) < 1e-9); lines.push([at(g, cw ? cw[1] : isl - 2), at(g, 3.6)]); } // the citadel's own drives: in from each gate to a ring round the uplink (the first side's gates; the copies follow)
    lines.push(Array.from({ length: 17 }, (_, k) => at((k / 16) * Math.PI * 2, 3.6))); // the ring
    const n = sets.length * s;
    const adj = Array.from({ length: n }, () => new Set<number>());
    const link = (a: number, b: number) => { adj[a].add(b); adj[b].add(a); };
    for (const [a, b] of forced) for (let o = 0; o < s; o++) link(id(a, o), id(b, o));
    // the main road: one loop round the map, town to town in turn round the middle (civilians have no
    // business in the citadel). Where the next town is across a river, it goes by the handiest crossing.
    const clear = (A: P, B: P) => !this.rivers.some((rv) => rv.some((p, q) => q > 0 && cut(A, B, rv[q - 1], p))) && segD(C[0], C[1], A, B) >= isl + 5;
    const add = (a: number, b: number) => { for (let g = 0; g < s; g++) link(turn(a, g), turn(b, g)); };
    // the rivers cut the land into parts (two halves, or four quarters): label each square with its part
    const part = new Int32Array(N * N).fill(-1), dryLand = (i: number) => { const q = this.type[i]; return q !== T.WATER && q !== T.BRIDGE && q !== T.FORD; };
    for (let i0 = 0, lab = 0; i0 < N * N; i0++) {
      if (part[i0] >= 0 || !dryLand(i0)) continue;
      const q = [i0]; part[i0] = lab;
      while (q.length) { const c = q.pop()!, x = c % N, y = (c / N) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { if (!this.inside(x + dx, y + dy)) continue; const j = this.idx(x + dx, y + dy); if (part[j] < 0 && dryLand(j)) { part[j] = lab; q.push(j); } } }
      lab++;
    }
    const partOf = (p: P) => { for (let r2 = 0; r2 < 4; r2++) for (let dy = -r2; dy <= r2; dy++) for (let dx = -r2; dx <= r2; dx++) { const x = Math.round(p[0]) + dx, y = Math.round(p[1]) + dy; if (this.inside(x, y) && part[this.idx(x, y)] >= 0) return part[this.idx(x, y)]; } return -1; };
    const home = partOf(vs[0] ?? C), here = vs.flatMap((_, k) => Array.from({ length: s }, (_, o) => id(k, o))).filter((i) => partOf(pt(i)) === home);
    const dist = (a: number, b: number) => { const A = pt(a), B = pt(b); return dm.hypot(B[0] - A[0], B[1] - A[1]) + (clear(A, B) ? 0 : 1000) + (this.bases.some((bp) => segD(bp[0], bp[1], A, B) < 24) ? 300 : 0) };
    // in this part, the loop runs from one crossing to the next through the towns, the shortest way; a town far off
    // that way is reached by a short spur instead. Every other part is a twin, so this one decides the whole loop.
    let way: { path: number[]; spurs: [number, number][]; cost: number } | null = null;
    const perms = (xs: number[]): number[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r2) => [x, ...r2])));
    forced.forEach(([ka, kb]) => {
      const ends = Array.from({ length: s }, (_, g) => [turn(id(ka, 0), g), turn(id(kb, 0), g)]).flat().filter((i) => partOf(pt(i)) === home);
      if (ends.length !== 2) return;
      const extra = sets[ka].need || !bridges.length ? 0 : 60; // a bridge is a proper road's crossing: a ford only if it's much handier
      for (let m = 1; m < 1 << here.length; m++) {
        const on = here.filter((_, i) => m & (1 << i)), off = here.filter((_, i) => !(m & (1 << i)));
        for (const order of perms(on)) {
          const path = [ends[0], ...order, ends[1]];
          let cost = extra; for (let i = 1; i < path.length; i++) cost += dist(path[i - 1], path[i]);
          const spurs: [number, number][] = off.map((t) => [t, order.slice().sort((p, q) => dist(t, p) - dist(t, q))[0]]);
          if (spurs.some(([, t]) => t === undefined)) continue;
          for (const [t, u] of spurs) cost += dist(t, u) * 1.2;
          if (!way || cost < way.cost) way = { path, spurs, cost };
        }
      }
    });
    // the roads as chains of points (towns, crossing banks): the loop through this part, and spurs off it
    const chains: { ids: number[]; spur: boolean }[] = [];
    if (way) { const { path, spurs } = way as { path: number[]; spurs: [number, number][] }; for (let i = 1; i < path.length; i++) add(path[i - 1], path[i]); chains.push({ ids: path, spur: false }); for (const [t, u] of spurs) { add(t, u); chains.push({ ids: [t, u], spur: true }); } }
    if (!way && !forced.length && vs.length) { // no river, so no crossings to run between: the main road simply loops round the middle through every town in turn
      const all = vs.flatMap((_, k) => Array.from({ length: s }, (_, o) => id(k, o))), start = dm.atan2(b0[1] - C[1], b0[0] - C[0]), TAU = Math.PI * 2;
      const rel = (i: number) => { const p = pt(i); return (((dm.atan2(p[1] - C[1], p[0] - C[0]) - start) % TAU) + TAU) % TAU; }; // how far round from the first base
      const round = all.slice().sort((p, q) => rel(p) - rel(q)), mine = round.filter((i) => rel(i) < TAU / s), next = round.find((i) => rel(i) >= TAU / s);
      if (mine.length && next !== undefined) { const path = [...mine, next]; for (let i = 1; i < path.length; i++) add(path[i - 1], path[i]); chains.push({ ids: path, spur: false }); } // (this side's stretch, on to the next side's first town: its twins close the loop)
    }
    // a bridge the loop doesn't use still gets a road: on to the nearest town on its bank
    for (const [ka, kb] of forced) for (const k of [ka, kb]) {
      const i = id(k, 0); if (!sets[k].need || adj[i].size > 1) continue;
      const X = pt(i), far = (j: number) => dm.hypot(pt(j)[0] - X[0], pt(j)[1] - X[1]) + (clear(X, pt(j)) ? 0 : 1e4), t = vs.flatMap((_, k) => Array.from({ length: s }, (_, o) => id(k, o))).filter((j) => clear(X, pt(j)) || partOf(pt(j)) === partOf(X)).sort((p, q) => far(p) - far(q))[0]; // (a town in a clear line first; else the nearest on its bank, the road finding its way round)
      if (t !== undefined) { add(i, t); chains.push({ ids: [i, t], spur: true }); }
    }
    // where each town meets the road: a junction a little way out, on the side its roads come from
    // (or beside it, if they pass on both sides), so the main road runs by the town, not through it
    const towns = vs.map((v, k) => {
      const nb = [...adj[id(k, 0)]].map(pt), us = nb.map(([x, y]) => { const L = dm.hypot(x - v[0], y - v[1]) || 1; return [(x - v[0]) / L, (y - v[1]) / L]; });
      let ux = us.reduce((t, u) => t + u[0], 0), uy = us.reduce((t, u) => t + u[1], 0), L = dm.hypot(ux, uy);
      if (!us.length) { ux = C[0] - v[0]; uy = C[1] - v[1]; L = dm.hypot(ux, uy); }
      else if (L < 0.6) { ux = -us[0][1]; uy = us[0][0]; L = 1; if (ux * (C[0] - v[0]) + uy * (C[1] - v[1]) < 0) { ux = -ux; uy = -uy; } }
      ux /= L; uy /= L;
      return { v, ux, uy, j: [v[0] + ux * 8, v[1] + uy * 8] as P, linked: us.length > 0 };
    });
    const end = (i: number): P => { const k = (i / s) | 0; return k < vs.length ? orbit(towns[k].j)[i % s] : pt(i); };
    const deck = (i: number): P | null => { const d = decks[(i / s) | 0]; return d ? orbit(d)[i % s] : null; };
    // a gentle wander between two points: a few nudges either side of the straight line, rounded off later
    const wander = (A: P, B: P): P[] => { const L = dm.hypot(B[0] - A[0], B[1] - A[1]), nx = -(B[1] - A[1]) / (L || 1), ny = (B[0] - A[0]) / (L || 1), out: P[] = []; const k = Math.max(1, Math.round(L / 14)); for (let q = 1; q < k + 1; q++) { const f = q / (k + 1), o = r(-1, 1) * Math.min(5, L * 0.06); out.push([A[0] + (B[0] - A[0]) * f + nx * o, A[1] + (B[1] - A[1]) * f + ny * o]); } return out; };
    const curvy: { li: number; spur: boolean }[] = [];
    for (const { ids, spur } of chains) { // onto a crossing it runs straight off the deck's end, so the curve eases into it
      const line: P[] = [], d0 = deck(ids[0]), d1 = deck(ids[ids.length - 1]);
      if (d0) line.push(d0);
      line.push(end(ids[0]));
      for (let i = 1; i < ids.length; i++) line.push(...wander(end(ids[i - 1]), end(ids[i])), end(ids[i]));
      if (d1) line.push(d1);
      curvy.push({ li: lines.length, spur }); lines.push(line);
    }
    const sideStreets: number[] = [];
    for (const { v, ux, uy, j, linked } of towns) { // the town's own streets: in from the junction, then one across in front of the hall
      const P0: P = [v[0] + ux * 2.5, v[1] + uy * 2.5];
      if (linked) { sideStreets.push(lines.length); lines.push([j, P0]); }
      lines.push([[P0[0] - uy * 6, P0[1] + ux * 6], P0, [P0[0] + uy * 6, P0[1] - ux * 6]]);
    }
    // tracks never run through water (nor through a base): a stretch that would is re-laid on the ground round it (hugging
    // the shore), crossing rivers only where there's a ford, a bridge or a citadel gate
    const wetAt = (x: number, y: number) => { const cx = Math.round(x), cy = Math.round(y); if (!this.inside(cx, cy)) return true; const q = this.type[this.idx(cx, cy)]; return q === T.WATER; };
    const near = (x: number, y: number) => wetAt(x, y) || wetAt(x + 1, y) || wetAt(x - 1, y) || wetAt(x, y + 1) || wetAt(x, y - 1) || dBase(x, y) < 20 || nearKeep(x, y, 5); // a track is about a square wide, and keeps out of the bases
    const crossing = (x: number, y: number) => { const cx = Math.round(x), cy = Math.round(y); if (!this.inside(cx, cy)) return false; const i = this.idx(cx, cy), q = this.type[i]; return q === T.FORD || q === T.BRIDGE; };
    const clearSeg = (a: P, b: P) => { const n = Math.ceil(dm.hypot(b[0] - a[0], b[1] - a[1]) * 2); for (let k = 0; k <= n; k++) { const x = a[0] + ((b[0] - a[0]) * k) / n, y = a[1] + ((b[1] - a[1]) * k) / n; if (!crossing(x, y) && near(x, y)) return false; } return true; };
    const dryNear = (p: P): P => { for (let r = 0; r < 30; r++) for (let a = 0; a < 16; a++) { const x = Math.round(p[0] + dm.cos((a / 16) * Math.PI * 2) * r), y = Math.round(p[1] + dm.sin((a / 16) * Math.PI * 2) * r); if (this.inside(x, y) && (crossing(x, y) || !near(x, y))) return [x, y]; } return p; };
    const around = (a: P, b: P, ford = 40): P[] | null => { // A* on the squares, water (with a square of bank) off limits except at crossings (ford: what wading a stream costs)
      const s = this.idx(Math.round(a[0]), Math.round(a[1])), goal = this.idx(Math.round(b[0]), Math.round(b[1]));
      const g = new Map<number, number>([[s, 0]]), from = new Map<number, number>(), done = new Set<number>(), heap: number[] = [s], hf: number[] = [0];
      const push = (i: number, f: number) => { heap.push(i); hf.push(f); for (let k = heap.length - 1; k > 0;) { const q = (k - 1) >> 1; if (hf[q] <= hf[k]) break; [heap[q], heap[k]] = [heap[k], heap[q]]; [hf[q], hf[k]] = [hf[k], hf[q]]; k = q; } };
      const pop = () => { const top = heap[0], li2 = heap.pop()!, lf = hf.pop()!; if (heap.length) { heap[0] = li2; hf[0] = lf; for (let k = 0; ;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < heap.length && hf[l] < hf[m]) m = l; if (r < heap.length && hf[r] < hf[m]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; [hf[m], hf[k]] = [hf[k], hf[m]]; k = m; } } return top; };
      let n = 0;
      while (heap.length && n++ < 40000) {
        const cur = pop();
        if (cur === goal) break;
        if (done.has(cur)) continue; done.add(cur);
        const cx = cur % N, cy = (cur / N) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx, y = cy + dy; if ((!dx && !dy) || !this.inside(x, y) || (!crossing(x, y) && near(x, y))) continue;
          const ni = this.idx(x, y), ng = g.get(cur)! + (dx && dy ? 1.414 : 1) + (dBase(x, y) < 22 ? 30 : 0); // (a base's own ground is no place for a town road: 18 squares, and the road's own width)
          if (ng < (g.get(ni) ?? 1e9)) { g.set(ni, ng); from.set(ni, cur); push(ni, ng + dm.hypot(x - b[0], y - b[1])); }
        }
      }
      if (!from.has(goal)) return null;
      const cells: P[] = []; for (let c = goal; c !== s; c = from.get(c)!) cells.push([c % N, (c / N) | 0]);
      cells.reverse();
      const out: P[] = []; let at = a; // keep only the turns: from each point, the farthest square still in a clear line
      for (let k = 0; k < cells.length;) { let j = Math.min(cells.length - 1, k + 30); while (j > k && !clearSeg(at, cells[j])) j--; out.push(cells[j]); at = cells[j]; k = j + 1; }
      return out;
    };
    for (let li = 0; li < lines.length; li++) {
      const wetPt = (p: P) => !crossing(p[0], p[1]) && near(p[0], p[1]), line = lines[li].filter((p, k, l) => k === 0 || k === l.length - 1 || !wetPt(p)).map((p) => (wetPt(p) ? dryNear(p) : p)), out: P[] = [line[0]]; // no point of a track sits in the water (a bend that would is dropped; an end is moved to dry ground)
      for (let k = 1; k < line.length; k++) { const a = out[out.length - 1], b = line[k]; if (clearSeg(a, b) && this.bases.every(([bx, by]) => segD(bx, by, a, b) >= 22)) { out.push(b); continue; } const r = around(a, b); if (r) out.push(...r); else out.push(b); } // (round water, and round a base's ground)
      lines[li] = out;
    }
    // main roads curve: every corner is rounded off, as wide as it can be without running into water or a
    // base (a corner by a lake gets a tighter bend). The run onto a crossing's deck stays straight, so the
    // curve meets it head on.
    const round = (l0: P[]): P[] => {
      const l = l0.filter((p, k) => k === 0 || k === l0.length - 1 || dm.hypot(p[0] - l0[k - 1][0], p[1] - l0[k - 1][1]) > 0.5), out: P[] = [l[0]]; let fixes = 0; // (crumbs from the detours dropped)
      for (let k = 1; k < l.length - 1; k++) { const [p, v, q] = [l[k - 1], l[k], l[k + 1]], c = ((v[0] - p[0]) * (q[0] - v[0]) + (v[1] - p[1]) * (q[1] - v[1])) / (dm.hypot(v[0] - p[0], v[1] - p[1]) * dm.hypot(q[0] - v[0], q[1] - v[1]) || 1); if (c < -0.5 && fixes++ < 40) { const r = clearSeg(p, q) ? [] : around(p, q)?.slice(0, -1); if (r) { l.splice(k, 1, ...r); k = Math.max(0, k - 2); } } } // and any doubling back (straight across, or the short way round)
      for (let k = 1; k < l.length - 1; k++) {
        const v = l[k], p = l[k - 1], q = l[k + 1], la = dm.hypot(v[0] - p[0], v[1] - p[1]), lb = dm.hypot(q[0] - v[0], q[1] - v[1]);
        if (la < 1e-6 || lb < 1e-6) continue;
        const ca = ((v[0] - p[0]) * (q[0] - v[0]) + (v[1] - p[1]) * (q[1] - v[1])) / (la * lb); if (ca > 0.995) { out.push(v); continue; } // straight on
        const room = (len: number, i: number) => (i === 0 || i === l.length - 1 ? (crossing(l[i][0], l[i][1]) ? Math.max(len - 3, len / 2) : len) : len / 2); // shared with the next corner, or kept clear of a deck
        let d = Math.min(8, room(la, k - 1), room(lb, k + 1)), curve: P[] | null = null;
        for (; d > 0.1 && !curve; d /= 2) {
          const A: P = [v[0] - ((v[0] - p[0]) / la) * d, v[1] - ((v[1] - p[1]) / la) * d], B: P = [v[0] + ((q[0] - v[0]) / lb) * d, v[1] + ((q[1] - v[1]) / lb) * d], c: P[] = [];
          for (let j = 0; j <= 8; j++) { const t = j / 8, u = 1 - t; c.push([u * u * A[0] + 2 * u * t * v[0] + t * t * B[0], u * u * A[1] + 2 * u * t * v[1] + t * t * B[1]]); }
          if (c.every((pt2, j) => j === 0 || clearSeg(c[j - 1], pt2))) curve = c;
        }
        out.push(...(curve ?? [v]));
      }
      out.push(l[l.length - 1]);
      return out;
    };
    for (const { li } of curvy) lines[li] = round(lines[li]);
    // the rounded road no longer runs through the junctions exactly, so whatever turns off it is brought to meet it
    const meet = (p: P, ls: P[][]): P => { let best = p, bd = 1e9; for (const l of ls) for (let k = 1; k < l.length; k++) { const [ax, ay] = l[k - 1], dx = l[k][0] - ax, dy = l[k][1] - ay, t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1))), q: P = [ax + dx * t, ay + dy * t], d = dm.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = q; } } return best; };
    const twins = (ls: P[][]) => ls.flatMap((l) => orbit(l[0]).map((_, o) => l.map((p) => orbit(p)[o]))); // a road's twins count too: a town may sit on a twin of the road worked out here
    const loopLines = twins(curvy.filter((c) => !c.spur).map((c) => lines[c.li]));
    // (an end brought a long way may now cross water to get there: that piece is laid again round it)
    const mend = (l: P[]): P[] => { if (l.length < 2 || clearSeg(l[0], l[1])) return l; const r = around(l[0], l[1]); return r ? [l[0], ...r, ...l.slice(2)] : l; };
    // (and an end brought over leaves no kink: points just before it that would make a sharp corner are dropped)
    const ease = (l: P[]): P[] => { while (l.length > 2) { const p = l[l.length - 3], v = l[l.length - 2], q = l[l.length - 1], ax = v[0] - p[0], ay = v[1] - p[1], bx = q[0] - v[0], by = q[1] - v[1], la = dm.hypot(ax, ay), lb = dm.hypot(bx, by); if (la > 0.05 && lb > 0.05 && (ax * bx + ay * by) / (la * lb) >= dm.cos((45 * Math.PI) / 180)) break; l.splice(l.length - 2, 1); } return l; };
    for (const { li, spur } of curvy) if (spur && loopLines.length) { const l = lines[li]; l[l.length - 1] = meet(l[l.length - 1], loopLines); lines[li] = mend(ease(l).reverse()).reverse(); }
    for (const li of sideStreets) { lines[li][0] = meet(lines[li][0], twins(curvy.map((c) => lines[c.li]))); lines[li] = mend(ease(lines[li].reverse()).reverse()); }
    lines.forEach((l, li) => { if (!curvy.some((c) => c.li === li)) lines[li] = round(l); }); // a town street that had to go round water bends too
    const tidy = (l: P[]): P[] => { const o: P[] = [l[0]]; for (let k = 1; k < l.length; k++) { const p = o[o.length - 1], q = o[o.length - 2], dx = l[k][0] - p[0], dy = l[k][1] - p[1]; if (q && k < l.length - 1 && dm.hypot(dx, dy) < 0.5 && dx * (p[0] - q[0]) + dy * (p[1] - q[1]) < 0) continue; o.push(l[k]); } return o; }; // a short step back (a crumb a cramped bend leaves) reads as a hairpin: dropped
    // (a last pass: a point still making a sharp corner (more than 50 degrees) is eased toward its neighbours, a few times over)
    const soften = (l: P[]): P[] => {
      for (let pass = 0; pass < 6; pass++) for (let k = 1; k < l.length - 1; k++) {
        const p = l[k - 1], v = l[k], q = l[k + 1], ax = v[0] - p[0], ay = v[1] - p[1], bx = q[0] - v[0], by = q[1] - v[1], la = dm.hypot(ax, ay), lb = dm.hypot(bx, by);
        if (la > 0.05 && lb > 0.05 && (ax * bx + ay * by) / (la * lb) < dm.cos((48 * Math.PI) / 180)) l[k] = [(p[0] + 2 * v[0] + q[0]) / 4, (p[1] + 2 * v[1] + q[1]) / 4];
      }
      return l;
    };
    const clearOfBases = (l: P[]): P[] => { // (and no road through a base's ground: a point that strays inside, the road's width and all, is nudged out onto dry land, the line first cut fine so a long straight can bend round)
      const fine: P[] = [l[0]]; for (let k = 1; k < l.length; k++) { const [ax, ay] = fine[fine.length - 1], [bx, by] = l[k], n = Math.ceil(dm.hypot(bx - ax, by - ay) / 2); for (let j = 1; j <= n; j++) fine.push([ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n]); }
      let moved = false;
      const out = fine.map((p, k) => { if (k === 0 || k === fine.length - 1) return p; for (const [bx, by] of this.bases) { const d = dm.hypot(p[0] - bx, p[1] - by); if (d < 21.5 && d > 0) { const q: P = [bx + ((p[0] - bx) / d) * 21.5, by + ((p[1] - by) / d) * 21.5]; if (!near(q[0], q[1]) && this.inside(Math.round(q[0]), Math.round(q[1])) && this.type[this.idx(Math.round(q[0]), Math.round(q[1]))] !== T.ROCK) { moved = true; return q; } } } return p; });
      return moved ? soften(out) : l;
    };
    const wetRun = (l: P[]) => l.some((p, k) => { if (!k) return false; const [ax, ay] = l[k - 1], n = Math.ceil(dm.hypot(p[0] - ax, p[1] - ay) * 3); for (let j = 0; j <= n; j++) { const x = Math.round(ax + ((p[0] - ax) * j) / n), y = Math.round(ay + ((p[1] - ay) * j) / n); if (this.inside(x, y) && this.type[this.idx(x, y)] === T.WATER) return true; } return false; });
    const deckEnds = bridges.map((bx) => { const rows: number[] = []; for (let y = 0; y < N; y++) if (this.type[this.idx(bx, y)] === T.BRIDGE) rows.push(y); return rows.length ? [[bx + 0.5, rows[0] - 0.5], [bx + 0.5, rows[rows.length - 1] + 0.5]] as P[] : null; }).filter((d): d is P[] => !!d);
    const dry = (l: P[]): P[] => { // (and a road that still runs into deep water, after all the bending, is laid again end to end: round it or over a crossing, and if it set off from the wrong end of a bridge, from the other)
      if (!wetRun(l)) return l;
      const other = (p: P) => { for (const [a, b] of deckEnds) { if (dm.hypot(p[0] - a[0], p[1] - a[1]) < 2) return b; if (dm.hypot(p[0] - b[0], p[1] - b[1]) < 2) return a; } return null; };
      const starts = [l[0], other(l[0])].filter((p): p is P => !!p), ends = [l[l.length - 1], other(l[l.length - 1])].filter((p): p is P => !!p);
      for (const a of starts) for (const b of ends) { const r = around(a, b); if (!r) continue; const l2 = soften(tidy([a, ...r])); if (!wetRun(l2)) return l2; }
      return l;
    };
    if (bridges.length) { // (last of all, a guarantee: each end of a bridge's deck meets a road. An end with none gets a short straight run off the deck, over dry ground only, then on to the nearest road ahead of it, so it never doubles back)
      const bx = bridges[0], rows: number[] = []; for (let y = 0; y < N; y++) if (this.type[this.idx(bx, y)] === T.BRIDGE) rows.push(y);
      const laid = lines.map(tidy).map(soften).map(clearOfBases).map(dry), x = bx + 0.5;
      if (rows.length) for (const [yEnd, dir] of [[rows[0], -1], [rows[rows.length - 1], 1]] as [number, number][]) {
        const tip: P = [x, yEnd + dir * 0.5], off: P = [x, yEnd + dir * 6];
        const beyond = (l: P[]) => l.some((p, k) => { if (!k) return false; const [ax, ay] = l[k - 1], n = Math.ceil(dm.hypot(p[0] - ax, p[1] - ay) * 2); for (let j = 0; j <= n; j++) { const qx = ax + ((p[0] - ax) * j) / n, qy = ay + ((p[1] - ay) * j) / n, out = (qy - yEnd) * dir; if (out >= 1 && out <= 3.5 && Math.abs(qx - x) <= 2) return true; } return false; });
        if (twins(laid).some(beyond)) continue; // (it has one, past the end of the deck)
        let dry = true; for (let d = 1; d <= 7; d++) { const q = this.type[this.idx(Math.floor(x), yEnd + dir * d)]; if (q === T.WATER || q === T.ROCK) dry = false; } if (!dry) continue;
        let best: P | null = null, bd = 1e9; for (const l of laid) for (const p of l) { const d = dm.hypot(p[0] - off[0], p[1] - off[1]); if (d > 3 && d < bd && (p[1] - off[1]) * dir > Math.abs(p[0] - off[0]) * 0.6) { bd = d; best = p; } }
        const r = best ? around(off, best) : null;
        lines.push(r ? [tip, off, ...r] : [tip, off]);
      }
    }
    this.roadLines = lines.map(tidy).map(soften).map(clearOfBases).map(dry).flatMap((l) => orbit(l[0]).map((_, o) => l.map((p) => orbit(p)[o])));
    const roadDist = segIndex(this.roadLines, 4, 4); // (only nearer than 3 matters)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = this.idx(x, y);
      const d = roadDist(x, y);
      if (d < 3 - 1e-6 && !wet(this.type[i])) this.elev[i] = 0;          // roads run on level ground (and cut passes through ridges)
      if (d < 1.1 - 1e-6 && !wet(this.type[i])) { this.type[i] = T.ROAD; this.scrap[i] = 0; }
      if ((this.nearVillage(x, y, 7) || dBase(x, y) < 9) && !wet(this.type[i])) { // villages and bases sit on clear level ground
        this.elev[i] = 0;
        if (this.type[i] !== T.ROAD && this.type[i] !== T.SCRAP) this.type[i] = dBase(x, y) < 7 ? T.DIRT : T.GRASS;
      }
    }
    const homes = ['cottage', 'cottage2', 'townhouse', 'cottage', 'shop', 'barn', 'townhouse', 'cottage2'];
    vs.forEach(([vx, vy], v) => { // every town has a hall in the middle: hold it and the town trades with you
      pair('townHall', vx - 1, vy - 1, 2, 2);
    });
    const inland = (x: number, y: number) => this.edge(x, y) >= 5; // (a town's houses and tower stand clear of the map's edge: a tower stood on it)
    vs.forEach(([vx, vy], v) => {
      // houses face the street, on both sides of it, the hall's side a little further along; the water tower at its end
      const { ux, uy } = towns[v], P0: P = [vx + ux * 2.5, vy + uy * 2.5];
      const slots: [number, number][] = [[1, -2.5], [1, 2.5], [-1, -3.5], [-1, 3.5], [1, -4.5], [1, 4.5], [-1, -5.5], [-1, 5.5]];
      slots.forEach(([side, along], k) => {
        const kind = homes[(k + v * 3) % homes.length], w = kind === 'barn' || kind === 'townhouse' ? 2 : 1;
        pair(kind, Math.round(P0[0] + ux * side * 2.4 - uy * along - (w - 1) / 2), Math.round(P0[1] + uy * side * 2.4 + ux * along), w, 1, inland);
      });
      pair('waterTower', Math.round(P0[0] - ux * 2.4 + uy * 7.5), Math.round(P0[1] - uy * 2.4 - ux * 7.5), 1, 1, inland);
      // farm fields behind the town (and its twin)
      const fx = Math.round(vx - ux * 8 - 3), fy = Math.round(vy - uy * 8 - 2);
      for (let y = fy; y < fy + 5; y++) for (let x = fx; x < fx + 7; x++) for (const [xx, yy] of orbit([x, y]))
        if (this.inside(xx, yy) && this.type[this.idx(xx, yy)] === T.GRASS && this.elev[this.idx(xx, yy)] === 0 && !this.occupied[this.idx(xx, yy)]) this.type[this.idx(xx, yy)] = T.FIELD;
    });
    // capture sites: mirrored pairs out in the contested ground, the big prize on the island
    const spot = (lo: number, hi: number): P => {
      for (let k = 0; k < 200; k++) {
        const [x, y] = pick(12), d = dm.hypot(x - b0[0], y - b0[1]), D = dm.hypot(N - 1 - 2 * b0[0], N - 1 - 2 * b0[1]);
        if (d > D * lo && d < D * hi && dBase(x, y) > 20 && riverD(x, y) > 5 && dm.hypot(x - C[0], y - C[1]) > isl + 12) return [Math.round(x), Math.round(y)];
      }
      return [Math.round(b0[0] + (C[0] - b0[0]) * lo), Math.round(b0[1] + (C[1] - b0[1]) * lo)];
    };
    const plan: [string, number, number, number, number][] = [['fuelDepot', 2, 2, 0.3, 0.45], ['motorPool', 3, 2, 0.3, 0.5], ['recruitOffice', 2, 2, 0.2, 0.35], ['commTower', 1, 1, 0.25, 0.45], ['commTower', 1, 1, 0.35, 0.48], ['bunker', 1, 1, 0.2, 0.4], ['bunker', 1, 1, 0.3, 0.48], ['bunker', 1, 1, 0.4, 0.48],
      ['commTower', 1, 1, 0.15, 0.48], ['commTower', 1, 1, 0.3, 0.5], ['repairYard', 2, 2, 0.22, 0.45], ['repairYard', 2, 2, 0.35, 0.5]];
    for (const [kind, w, h, lo, hi] of plan) for (let k = 0; k < 6; k++) { const [x, y] = spot(lo, hi); if (pair(kind, x, y, w, h, (sx, sy) => this.edge(sx + w / 2, sy + h / 2) >= 5 && this.flanks.every(([fx, fy]) => dm.hypot(sx - fx, sy - fy) > 12))) break; } // (no power plants: they're all out on the flanks; none pushed to the map's very edge, or crowding a flank compound)
    // the citadel: the orbital uplink dead centre, a comm tower (radar) for each side, and a bunker beside
    // each gate, each taken on its own. The money and repairs are out on the flanks, so armies split three ways.
    for (let y = N / 2 - 1; y <= N / 2; y++) for (let x = N / 2 - 1; x <= N / 2; x++) { const i = this.idx(x, y); this.type[i] = T.DIRT; this.scrap[i] = 0; this.elev[i] = 0; }
    claim('uplink', N / 2 - 1, N / 2 - 1, 2, 2);
    { const at = (a: number, d: number): P => [Math.round(C[0] + dm.cos(a) * d), Math.round(C[1] + dm.sin(a) * d)];
      pair('commTower', ...at(dm.atan2(b0[1] - C[1], b0[0] - C[0]), 5.5), 1, 1);
      for (const g of this.gates.slice(0, this.gates.length / s)) pair('bunker', ...at(g + 0.3, 9.5), 1, 1, (x, y) => dm.hypot(x - C[0], y - C[1]) < isl - 1.5); } // (just off the gate's drive; at 10, some gate angles rounded a corner onto the moat's edge)
  }

  // ------------------------------------------------------------ painting
  // Painting is split into chunks so the title screen can show progress: prepare(), then
  // paintChunk(i) for i < chunkCount, then finish().
  get chunkCount() { return this.cw * this.chh; }
  // The chunks that actually show some map (the turned map leaves the corners of the canvas empty),
  // nearest a point first, so the ground around your base is ready soonest.
  neededChunks(nearX: number, nearY: number) {
    const out: number[] = [];
    for (let i = 0; i < this.chunkCount; i++) {
      const cx = i % this.cw, cy = Math.floor(i / this.cw);
      let hit = false;
      for (let a = 0; a <= 8 && !hit; a++) for (let b = 0; b <= 8 && !hit; b++) {
        const [gx, gy] = toGround(cx * CH + (a * CH) / 8, cy * CH + OY + (b * CH) / 8);
        hit = gx > -64 && gy > -64 && gx < MAP + 64 && gy < MAP + 64;
      }
      if (hit) out.push(i);
    }
    const mid = (i: number) => [(i % this.cw + 0.5) * CH, (Math.floor(i / this.cw) + 0.5) * CH + OY];
    return out.sort((p, q) => dm.hypot(mid(p)[0] - nearX, mid(p)[1] - nearY) - dm.hypot(mid(q)[0] - nearX, mid(q)[1] - nearY));
  }
  private pixel: ((px: number, py: number) => number) | null = null;
  private aim: ((i: number) => void) | null = null; // (after prepare(): set up to paint chunk i)
  ground: ((px: number, py: number) => number) | null = null; // the painted ground type at a ground pixel (after prepare(); for the map checker)
  prepare() {
    // warp fields make cell edges ragged and natural
    const Q = 4, qw = Math.ceil(MAP / Q) + 2, qh = Math.ceil((MAP - OY) / Q) + 2;
    // The painting tables below (warps, colour patterns, lumps, road distance, water distance) are
    // at quarter size, and filled in by patches the first time painting reads from one: a worker only
    // paints part of the map, so working them out for all of it (as before) wasted seconds each.
    // A patch also fills one row and column of its neighbours, so a smooth read between four cells
    // never lands on an unfilled one.
    const riverAt = segIndex(this.rivers, 8); // (the painter only asks within a few squares of a river)
    const B = 32, nbx = Math.ceil(qw / B), nby = Math.ceil(qh / B), ready = new Uint8Array(nbx * nby), readyW = new Uint8Array(nbx * nby);
    const clampQ = (v: number, hi: number) => (v < 0 ? 0 : v > hi ? hi : v);
    // Where feet and wheels wade through water: every ford and river mouth's shallows and each citadel gate
    // (x, y, radius of the shallows, in squares). Their banks
    // are churned to mud; wadeSq marks the squares near enough to ask. Where a road runs down into the
    // shallows (landings), the mud runs further up it.
    const wades: [number, number, number][] = this.fordPts.map(([x, y]): [number, number, number] => [x, y, 3.3]), wadeSq = new Uint8Array(N * N), landings: P[] = [];
    { const C0 = N / 2 - 0.5, mid = this.island + 1.5; for (const g of this.gates) for (const o of [-2.6, 0, 2.6]) wades.push([C0 + dm.cos(g) * mid - dm.sin(g) * o, C0 + dm.sin(g) * mid + dm.cos(g) * o, 2.3]); }
    for (const l of this.roadLines) for (let k = 1; k < l.length; k++) {
      const [ax, ay] = l[k - 1], [bx, by] = l[k], n = Math.ceil(dm.hypot(bx - ax, by - ay) * 4);
      for (let j = 1; j <= n; j++) {
        const p = (f: number): P => [ax + (bx - ax) * f, ay + (by - ay) * f], [x0, y0] = p((j - 1) / n), [x1, y1] = p(j / n), i0 = this.idx(Math.round(x0), Math.round(y0)), i1 = this.idx(Math.round(x1), Math.round(y1));
        if ((this.type[i0] === T.FORD) === (this.type[i1] === T.FORD)) continue;
        landings.push([(x0 + x1) / 2, (y0 + y1) / 2]);
      }
    }
    for (const [wx, wy, r] of wades) for (let y = Math.floor(wy - r - 3); y <= wy + r + 3; y++) for (let x = Math.floor(wx - r - 3); x <= wx + r + 3; x++) if (this.inside(x, y)) wadeSq[this.idx(x, y)] = 1;
    const ens = (qx: number, qy: number) => { const b = (clampQ(qy, qh - 1) >> 5) * nbx + (clampQ(qx, qw - 1) >> 5); if (!ready[b]) { ready[b] = 1; fillBlock(b % nbx, (b / nbx) | 0); } };
    this.wE = new Float32Array(qw * qh * 2); this.wT = new Float32Array(qw * qh * 2);
    const wE = this.wE, wT = this.wT;
    const wq = qw;
    const warp = (f: Float32Array, px: number, py: number, o: number) => { const qx = Math.floor(px / Q), qy = Math.floor((py - OY) / Q); ens(qx, qy); return f[(qy * wq + qx) * 2 + o] ?? 0; };
    // Smooth edges between squares: a value read at any point is blended from the 4x4 nearest squares
    // along a smooth curve that still passes exactly through each square's own value at its centre
    // (Catmull-Rom). So the ground at a square's middle is what the game says it is, and the edges
    // between squares curve instead of stepping in a staircase.
    const crW = new Float64Array(8);
    const crAt = (fx: number, fy: number) => { // weights for the 4x4 squares round (fx, fy), in squares; returns the top-left square
      const ix = Math.floor(fx), iy = Math.floor(fy);
      for (let k = 0; k < 2; k++) { const t = k ? fy - iy : fx - ix, t2 = t * t, t3 = t2 * t, o = k * 4; crW[o] = (-t3 + 2 * t2 - t) / 2; crW[o + 1] = (3 * t3 - 5 * t2 + 2) / 2; crW[o + 2] = (-3 * t3 + 4 * t2 + t) / 2; crW[o + 3] = (t3 - t2) / 2; }
      return [ix - 1, iy - 1];
    };
    // which squares sit in the middle of even ground (the 4x4 round them all alike), where blending changes nothing: 1 ground, 2 woods, 4 height
    const calm = new Uint8Array(N * N), cl = (v: number) => Math.max(0, Math.min(N - 1, v)), gk = (q: number) => (q === T.GRASS || q === T.DIRT || q === T.SCRAP || q === T.ROCK ? q : T.GRASS);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i0 = cl(y - 1) * N + cl(x - 1), t0 = gk(this.type[i0]), f0 = this.forest[i0] >= 2, e0 = this.elev[i0]; let m = 7;
      for (let j = -1; j <= 2 && m; j++) for (let k = -1; k <= 2; k++) { const i = cl(y + j) * N + cl(x + k); if (gk(this.type[i]) !== t0) m &= ~1; if ((this.forest[i] >= 2) !== f0) m &= ~2; if (this.elev[i] !== e0) m &= ~4; }
      calm[y * N + x] = m;
    }
    const calmAt = (fx: number, fy: number, bit: number) => (calm[cl(Math.floor(fy)) * N + cl(Math.floor(fx))] & bit) !== 0;
    const smooth = (fx: number, fy: number, val: (a: number, b: number) => number) => { const [x0, y0] = crAt(fx, fy); let s = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += crW[i] * crW[4 + j] * val(Math.max(0, Math.min(N - 1, x0 + i)), Math.max(0, Math.min(N - 1, y0 + j))); return s; };
    const NAT = [T.GRASS, T.DIRT, T.SCRAP, T.ROCK], natural = (q: number) => q === T.GRASS || q === T.DIRT || q === T.SCRAP || q === T.ROCK;
    const votes = new Float64Array(10);
    const blendType = (fx: number, fy: number) => { // the natural ground (grass, earth, salvage, rock) with the most weight here; built and wet squares count as grass
      if (calmAt(fx, fy, 1)) return gk(this.type[cl(Math.floor(fy)) * N + cl(Math.floor(fx))]);
      const [x0, y0] = crAt(fx, fy); votes.fill(0);
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const q = this.type[Math.max(0, Math.min(N - 1, y0 + j)) * N + Math.max(0, Math.min(N - 1, x0 + i))]; votes[natural(q) ? q : T.GRASS] += crW[i] * crW[4 + j]; }
      let best = T.GRASS; for (const q of NAT) if (votes[q] > votes[best]) best = q; return best;
    };
    const elevW = (px: number, py: number) => { // plateau edges from a smooth blend of the nearest squares' heights, so cliffs curve instead of stepping
      const wx = px + warp(this.wE, px, py, 0), wy = py + warp(this.wE, px, py, 1), e0 = this.elevAt(wx, wy);
      if (e0 === 1) return 1; // ramps stay exactly where they are
      const ex = wx / CELL - 0.5, ey = wy / CELL - 0.5; if (calmAt(ex, ey, 4)) return e0;
      const f = smooth(ex, ey, (a, b) => { const q = this.elev[b * N + a]; return q === 2 ? 1 : q === 1 ? 0.5 : 0; });
      return f > 0.5 ? 2 : f < 0.5 ? 0 : e0;
    };
    // Ground type at a pixel (soft = ragged blend edges, hard = nearly exact), worked out on demand.
    const PW = MAP;
    // Each pixel asks about the ground round it too, so the same spots are asked about several times: while a chunk
    // is painted (aim), the answers for the ground under it are kept. Hard and soft ground type per ground pixel
    // (-1: not yet worked out), and the painted height per screen pixel.
    const GW = Math.ceil((YC + 2 * YS) * (CH + 40)) + 40, memoH = new Int8Array(GW * GW), memoS = new Int8Array(GW * GW), memoM = new Float64Array(GW * GW); // (memoM: a mountain's height, asked five times a pixel at whole ground points)
    const EW = CH + 16, EH = CH + 2 * LIFT + 16, memoE = new Int8Array(EW * EH);
    let gx0 = 1e9, gy0 = 1e9, sx0 = 1e9, sy0 = 1e9;
    this.aim = (i: number) => {
      sx0 = (i % this.cw) * CH - 8; sy0 = Math.floor(i / this.cw) * CH + OY - 8;
      gx0 = Math.floor(toGround(sx0, sy0)[0]) - 20; gy0 = Math.floor(toGround(sx0 + EW, sy0)[1]) - 20; // (the window's left and top corners, with room for the neighbours asked about)
      memoH.fill(-1); memoS.fill(-1); memoE.fill(-1); if (this.peaks.length) memoM.fill(NaN);
    };
    const typeW = (px: number, py: number, isSoft: boolean) => {
      px = Math.round(px); py = Math.round(py);
      const x = px - gx0, y = py - gy0;
      if (x >= 0 && y >= 0 && x < GW && y < GW) { const m = isSoft ? memoS : memoH, i = y * GW + x; let v = m[i]; if (v < 0) m[i] = v = typeAt(px, py, isSoft); return v; }
      return typeAt(px, py, isSoft);
    };
    const typeAt = (px: number, py: number, isSoft: boolean) => {
      if (px < 0 || px >= PW || py < OY || py >= MAP) return T.GRASS;
      const f = isSoft ? 1 : 0.3, qi = (Math.floor((py - OY) / Q) * qw + Math.floor(px / Q)) * 2; ens(Math.floor(px / Q), Math.floor((py - OY) / Q));
      const w0 = wT[qi] ?? 0, w1 = wT[qi + 1] ?? 0, cx = Math.floor((px + w0 * f) / CELL), cy = Math.floor((py + w1 * f) / CELL);
      const tc = cx >= 0 && cy >= 0 && cx < N && cy < N ? this.type[cy * N + cx] : T.GRASS;
      if (tc === T.BRIDGE) return tc;
      const t = natural(tc) ? blendType((px + w0 * f) / CELL - 0.5, (py + w1 * f) / CELL - 0.5) : tc; // natural ground edges curve (built ground keeps its square edges)
      let moatBank = false;
      const inland = this.kind?.ring === 'water', inSea = inland && (tc === T.WATER || tc === T.FORD) && dm.hypot(cx - (N / 2 - 0.5), cy - (N / 2 - 0.5)) < PLAY * 0.2 + 2; // an inland sea round the citadel: its water is its own, not the river's or the moat's
      if (this.moat) { // the citadel's moat and gates, drawn from their true shapes: a wavy ring of water with round shallows at each gate (a dry map's citadel has none)
        const gx = px / CELL - 0.5 - (N / 2 - 0.5), gy = py / CELL - 0.5 - (N / 2 - 0.5), dc = dm.hypot(gx, gy), isl = this.island;
        if (dc < isl - 1.2) return t === T.WATER || t === T.FORD ? T.GRASS : t; // well inside the moat's least reach (its wobble moves the edges under 0.8): the island itself
        if (dc < isl + 3.8) { // (and past its greatest reach, only its bank is left, below)
          const wob = (vnoise(px, py, 40, 78) - 0.5) * 1.2 + (vnoise(px, py, 14, 79) - 0.5) * 0.4, inner = isl - 0.3 + wob * 0.7, outer = isl + 2.9 + (vnoise(px, py, 50, 80) - 0.5) * 1.1;
          if (dc >= inner && dc <= outer && inland) return tc === T.WATER ? T.WATER : tc === T.FORD ? T.FORD : t; // (an inland sea's moat is only its inner shore: its causeways cross it as land)
          if (dc >= inner && dc <= outer) {
            const mid = isl + 1.5, gate = this.gates.some((g) => { const ox = gx - dm.cos(g) * mid, oy = gy - dm.sin(g) * mid, rad = ox * dm.cos(g) + oy * dm.sin(g), tan = -ox * dm.sin(g) + oy * dm.cos(g); return dm.hypot(rad / 1.3, tan) < this.gateW + 0.3 + wob; });
            return gate ? T.FORD : T.WATER;
          }
          if (dc < inner) return t === T.WATER || t === T.FORD ? T.GRASS : t; // the island itself
        }
        if (dc < isl + 4.5 && !inland) {
          if ((t === T.WATER || t === T.FORD) && dm.hypot(cx - (N / 2 - 0.5), cy - (N / 2 - 0.5)) < isl + 3.2) moatBank = true; // the moat's squares past its true edge are bank (unless the river runs on into it, below)
        }
      }
      { // lakes and rivers from their true shapes: smooth shores, not squares
        const gx = px / CELL - 0.5, gy = py / CELL - 0.5;
        for (let lkNo = 0; lkNo < this.lakes.length; lkNo++) { const lk = this.lakes[lkNo], ox = gx - lk[0], oy = gy - lk[1], far = lk[2] * 1.21; if (ox * ox + oy * oy > far * far) continue; const d = dm.hypot(ox, oy); if (d < lk[2] * 0.55 - 1.6) return T.WATER; if (d < lk[2] * 1.2) { const sr = shoreR(lk, dm.atan2(gy - lk[1], gx - lk[0])); if (d < sr - 1.6) return T.WATER; if (d < sr + 1.6 && d < sr + (vnoise(px, py, 70, 75) - 0.5) * 1.6 + (vnoise(px, py, 20, 76) - 0.5) * 0.5) return T.WATER; return t === T.WATER ? T.GRASS : t; } } // the shore wobbles naturally (by under 1.5 squares: further from it than that, it's not worked out)
        if (this.rivers.length && (moatBank || t === T.WATER || t === T.FORD || this.type[Math.max(0, Math.min(N - 1, cy + 1)) * N + cx] === T.WATER || this.type[Math.max(0, Math.min(N - 1, cy - 1)) * N + cx] === T.WATER || this.type[cy * N + Math.max(0, Math.min(N - 1, cx + 1))] === T.WATER || this.type[cy * N + Math.max(0, Math.min(N - 1, cx - 1))] === T.WATER)) {
          { // (runs right on into the citadel's moat, so no strip of bank is left between them)
            const d = riverAt(gx, gy);
            const ix = Math.floor(gx), iy = Math.floor(gy), tx = gx - ix, ty = gy - iy, at = (a: number, b: number) => this.riverHW[Math.max(0, Math.min(N - 1, b)) * N + Math.max(0, Math.min(N - 1, a))];
            const hw = (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
            const bank = (vnoise(px, py, 60, 73) - 0.5) * 1.6 + (vnoise(px, py, 17, 74) - 0.5) * 0.4; // banks that wander (into the odd little curl and pocket, on purpose)
            if (d < hw + bank) return this.fordPts.some(([fx, fy]) => dm.hypot(gx - fx, gy - fy) < 3.3 + (vnoise(px, py, 40, 77) - 0.5) * 1.2) ? T.FORD : T.WATER; // round shallows, inside the river's own banks
            if (moatBank || (d < hw + 2.5 && !inSea)) return t === T.WATER || t === T.FORD ? T.GRASS : t; // near a river its true banks alone decide: no second, square-shaped shore beside them (which left thin strips of land between the two)
          }
        }
      }
      if (moatBank) return T.GRASS;
      if (inSea) { // an inland sea's causeways: shallows and deep water blended like a shore, so their edges curve instead of stepping square to square
        const fx = (px + w0 * 1.6) / CELL - 0.5, fy = (py + w1 * 1.6) / CELL - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
        const q = (a: number, b: number) => this.type[Math.max(0, Math.min(N - 1, b)) * N + Math.max(0, Math.min(N - 1, a))], deep = (a: number, b: number) => (q(a, b) === T.WATER ? 1 : 0), wet = (a: number, b: number) => q(a, b) === T.WATER || q(a, b) === T.FORD;
        if (wet(ix, iy) && wet(ix + 1, iy) && wet(ix, iy + 1) && wet(ix + 1, iy + 1)) { // (by the land, the shore below decides)
          const w = (deep(ix, iy) * (1 - tx) + deep(ix + 1, iy) * tx) * (1 - ty) + (deep(ix, iy + 1) * (1 - tx) + deep(ix + 1, iy + 1) * tx) * ty;
          return w > 0.5 + (vnoise(px, py, 7, 76) - 0.5) * 0.3 ? T.WATER : T.FORD;
        }
      }
      // shorelines: blend the four nearest squares' water so lakes, ponds and rivers get smooth, rounded edges
      const fx = (px + w0 * 0.6) / CELL - 0.5, fy = (py + w1 * 0.6) / CELL - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      const wet = (a: number, b: number) => { const q = this.type[Math.max(0, Math.min(N - 1, b)) * N + Math.max(0, Math.min(N - 1, a))]; return q === T.WATER ? 1 : 0; };
      const w = (wet(ix, iy) * (1 - tx) + wet(ix + 1, iy) * tx) * (1 - ty) + (wet(ix, iy + 1) * (1 - tx) + wet(ix + 1, iy + 1) * tx) * ty;
      if (w <= 0 || w >= 1) return t;
      if (w > 0.5) return T.WATER;
      if (t !== T.WATER) return t;
      for (const [a, b] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) { const q = this.type[Math.max(0, Math.min(N - 1, b)) * N + Math.max(0, Math.min(N - 1, a))]; if (q !== T.WATER && q !== T.BRIDGE && q !== T.FORD) return q; }
      return T.GRASS;
    };
    // big, slow colour patterns (lush vs dry, light vs dark), pre-computed at quarter size
    const fld = new Float32Array(qw * qh * 2);
    const field = (px: number, py: number, o: number) => {
      const fx = px / Q, fy = (py - OY) / Q, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      ens(ix, iy);
      const at = (a: number, b: number) => fld[(Math.min(qh - 1, Math.max(0, b)) * qw + Math.min(qw - 1, Math.max(0, a))) * 2 + o];
      return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
    };
    // ground lumps and patch fields at quarter size (bytes): 0 lit (the top of a lump, from above), 1 tuft clumps,
    // 2 worn patches, 3 grime, 4 pebble patches
    const QC = 5, lumps = new Uint8Array(qw * qh * QC);
    const lump = (px: number, py: number, o: number) => {
      const fx = px / Q, fy = (py - OY) / Q, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      ens(ix, iy);
      const at = (a: number, b: number) => lumps[(Math.min(qh - 1, Math.max(0, b)) * qw + Math.min(qw - 1, Math.max(0, a))) * QC + o];
      return ((at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty) / 255;
    };
    // distance to the nearest road centre line, pre-computed at quarter size
    const roadD = new Float32Array(qw * qh);
    const segs = this.roadLines.flatMap((l) => l.slice(1).map((p, k) => [l[k][0] * CELL + 12, l[k][1] * CELL + 12, p[0] * CELL + 12, p[1] * CELL + 12]));
    // only the segments near each patch matter (a road only shows within a few pixels), so file them in a coarse grid first
    const TS = 96, gw = Math.ceil(MAP / TS) + 1, grid: number[][][] = Array.from({ length: gw * gw }, () => []);
    for (const sg of segs) {
      const x0 = Math.max(0, Math.floor((Math.min(sg[0], sg[2]) - 24) / TS)), x1 = Math.min(gw - 1, Math.floor((Math.max(sg[0], sg[2]) + 24) / TS));
      const y0 = Math.max(0, Math.floor((Math.min(sg[1], sg[3]) - 24) / TS)), y1 = Math.min(gw - 1, Math.floor((Math.max(sg[1], sg[3]) + 24) / TS));
      for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) grid[gy * gw + gx].push(sg);
    }
    // one patch of every table but the water distance
    const fillBlock = (bx: number, by: number) => {
      for (let y = by * B, ye = Math.min(qh - 1, by * B + B); y <= ye; y++) for (let x = bx * B, xe = Math.min(qw - 1, bx * B + B); x <= xe; x++) {
        const px = x * Q, py = y * Q + OY, i = y * qw + x, k = i * 2, kl = i * QC;
        wE[k] = (vnoise(px, py, 13, 21) - 0.5) * 16 + (vnoise(px, py, 4, 27) - 0.5) * 4; wE[k + 1] = (vnoise(px, py, 13, 22) - 0.5) * 16 + (vnoise(px, py, 4, 28) - 0.5) * 4;
        wT[k] = (vnoise(px, py, 17, 23) - 0.5) * 18 + (vnoise(px, py, 5, 25) - 0.5) * 5;
        wT[k + 1] = (vnoise(px, py, 17, 24) - 0.5) * 18 + (vnoise(px, py, 5, 26) - 0.5) * 5;
        fld[k] = vnoise(px, py, 61, 37); fld[k + 1] = vnoise(px, py, 11, 33);
        // light from straight above: tops of lumps bright, hollows dark, no side favoured (the game's moving sun does the rest)
        const lit = (vnoise(px, py, 6, 91) - (vnoise(px + 3, py, 6, 91) + vnoise(px - 3, py, 6, 91) + vnoise(px, py + 3, 6, 91) + vnoise(px, py - 3, 6, 91)) / 4) * 2.9;
        lumps[kl] = Math.max(0, Math.min(255, Math.round((lit + 0.5) * 255)));
        lumps[kl + 1] = vnoise(px, py, 13, 94) * 255; lumps[kl + 2] = vnoise(px, py, 7, 93) * 255;
        lumps[kl + 3] = vnoise(px, py, 6, 96) * 255; lumps[kl + 4] = vnoise(px, py, 9, 95) * 255;
        let best = 99;
        for (const [ax, ay, sx, sy] of grid[Math.min(gw - 1, Math.max(0, Math.floor(py / TS))) * gw + Math.min(gw - 1, Math.max(0, Math.floor(px / TS)))]) {
          const dx = sx - ax, dy = sy - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1))); // (a road's line can repeat a point: 0/0 made the distance NaN, and the road wasn't painted for a stretch round it)
          best = Math.min(best, dm.hypot(px - ax - dx * t, py - ay - dy * t));
        }
        roadD[i] = best + (vnoise(px, py, 9, 61) - 0.5) * 2;
      }
    };
    const roadAt = (px: number, py: number) => {
      const fx = px / Q, fy = (py - OY) / Q, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      ens(ix, iy);
      const at = (a: number, b: number) => roadD[Math.min(qh - 1, Math.max(0, b)) * qw + Math.min(qw - 1, Math.max(0, a))];
      return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
    };
    const isWet = (t: number) => t === T.WATER || t === T.BRIDGE || t === T.FORD;
    const water4 = new Uint8Array(N * N); // the squares with open water within 4 (the furthest a beach reaches), so the rest skip looking
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (this.type[y * N + x] === T.WATER) for (let b = Math.max(0, y - 4); b <= Math.min(N - 1, y + 4); b++) for (let a = Math.max(0, x - 4); a <= Math.min(N - 1, x + 4); a++) water4[b * N + a] = 1;
    // how far each spot is from the painted water, in pixels (a quarter-size distance map, exact
    // straight-line distance): beaches follow the shore round every bend instead of stepping
    const wd = new Uint8Array(qw * qh).fill(255);
    const nearSq = new Uint8Array(N * N); // only ground within a couple of squares of water need be looked at
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (isWet(this.type[y * N + x])) for (let j = -3; j <= 3; j++) for (let k = -3; k <= 3; k++) { const a = x + k, b = y + j; if (a >= 0 && b >= 0 && a < N && b < N) nearSq[b * N + a] = 1; }
    // one patch of it, worked out over the patch and a margin of 12 cells (48 pixels): exact for every
    // distance under that, which is all a beach ever asks (it's at most 39 pixels wide)
    const WM = 12, WW = B + 1 + WM * 2, INF = 1e9, wf = new Float64Array(WW * WW), wv = new Int32Array(WW), wz = new Float64Array(WW + 1), wg = new Float64Array(WW), wdd = new Float64Array(WW);
    const pass = (n: number, get: (k: number) => number, put: (k: number, val: number) => void) => { // squared distances along a line (Felzenszwalb & Huttenlocher)
      for (let q = 0; q < n; q++) wg[q] = get(q);
      let k = 0; wv[0] = 0; wz[0] = -INF; wz[1] = INF;
      for (let q = 1; q < n; q++) { if (wg[q] >= INF) continue; let sct = 0; for (;;) { const r = wv[k]; sct = wg[r] >= INF ? -INF : ((wg[q] + q * q) - (wg[r] + r * r)) / (2 * q - 2 * r); if (sct <= wz[k] && k > 0) k--; else break; } if (wg[wv[k]] >= INF) { wv[k] = q; wz[k] = -INF; wz[k + 1] = INF; continue; } k++; wv[k] = q; wz[k] = sct; wz[k + 1] = INF; }
      if (wg[wv[0]] >= INF) { for (let q = 0; q < n; q++) put(q, INF); return; }
      k = 0; for (let q = 0; q < n; q++) { while (wz[k + 1] < q) k++; const r = wv[k]; wdd[q] = (q - r) * (q - r) + wg[r]; }
      for (let q = 0; q < n; q++) put(q, wdd[q]);
    };
    const fillWater = (bx: number, by: number) => {
      const x0 = bx * B - WM, y0 = by * B - WM; let any = false;
      for (let y = 0; y < WW; y++) for (let x = 0; x < WW; x++) { const qx = x0 + x, qy = y0 + y, px = qx * Q, py = qy * Q + OY, cx = Math.floor(px / CELL), cy = Math.floor(py / CELL); const w = qx >= 0 && qy >= 0 && qx < qw && qy < qh && cx >= 0 && cy >= 0 && cx < N && cy < N && nearSq[cy * N + cx] && isWet(typeW(px, py, false)); wf[y * WW + x] = w ? 0 : INF; if (w) any = true; }
      if (!any) return; // no water near: it all stays "far"
      for (let y = 0; y < WW; y++) pass(WW, (x) => wf[y * WW + x], (x, val) => { wf[y * WW + x] = val; });
      for (let x = 0; x < WW; x++) pass(WW, (y) => wf[y * WW + x], (y, val) => { wf[y * WW + x] = val; });
      for (let y = WM; y < WM + B + 1; y++) for (let x = WM; x < WM + B + 1; x++) { const qx = x0 + x, qy = y0 + y; if (qx < qw && qy < qh) wd[qy * qw + qx] = Math.min(255, Math.round(Math.sqrt(wf[y * WW + x]) * Q)); }
    };
    const waterDist = (px: number, py: number) => { // smoothly between the map's spots
      const fx = px / Q, fy = (py - OY) / Q, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      { const b = (clampQ(iy, qh - 1) >> 5) * nbx + (clampQ(ix, qw - 1) >> 5); if (!readyW[b]) { readyW[b] = 1; fillWater(b % nbx, (b / nbx) | 0); } }
      const at = (a: number, b: number) => wd[Math.min(qh - 1, Math.max(0, b)) * qw + Math.min(qw - 1, Math.max(0, a))];
      return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
    };
    // how deep into a crossing's mud a ground pixel is: above 0 is mud, 1 at the water. It reaches about a
    // square up the bank, further where a track comes down to the water, and thins away to either side.
    const mudAt = (gx: number, gy: number) => {
      const sx = gx / CELL - 0.5, sy = gy / CELL - 0.5; let mid = 0; // 1 on the line across, 0 at the far ends of the shallows
      for (const [x, y, r] of wades) { const q = dm.hypot(sx - x, sy - y) / (r + 2), f = 1 - q * q; if (f > mid) mid = f; }
      if (mid <= 0) return -1;
      const landing = roadAt(gx, gy) < 14 && landings.some(([x, y]) => dm.hypot(sx - x, sy - y) < 2.5);
      const reach = (8 + vnoise(gx, gy, 30, 305) * 34 + vnoise(gx, gy, 12, 301) * 12) * mid - 6 + (landing ? 16 : 0); // in patches: here a wide churned bank, there grass to the water
      return reach > 0 ? 1 - waterDist(gx, gy) / reach : -1;
    };
    const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const dith = (x: number, y: number) => B4[(y & 3) * 4 + (x & 3)] / 16 - 0.47;
    const grassAt = (x: number, y: number) => { const t = typeW(x, y, true); return t === T.GRASS || t === T.ROCK; };
    // gentle lumps in the ground lit from above: >0 a rise, <0 a hollow
    const bumpLight = (x: number, y: number) => lump(x, y, 0) - 0.5 + (hash3(x >> 1, 92, y >> 1) - 0.5) * 0.12;
    // pick a shade from dark to light, dithering only right at the boundary between two shades
    const tone = (shades: number[], v: number, X: number, Y: number) => {
      const f = Math.max(0, Math.min(shades.length - 1, v * (shades.length - 1))), i = Math.floor(f), frac = f - i;
      return frac > 0.82 && dith(X, Y) + 0.5 < (frac - 0.82) * 5.5 ? shades[Math.min(shades.length - 1, i + 1)] : shades[i];
    };

    // gx, gy: where on the ground (what material). X, Y: the screen pixel (fine texture stays crisp)
    const surface = (gx: number, gy: number, e: number, X: number, Y: number): number => {
      const cell = this.idx(Math.min(N - 1, Math.max(0, this.cellOf(gx))), Math.min(N - 1, Math.max(0, this.cellOf(gy))));
      const hard = typeW(gx, gy, false);
      const h = hash3(X, 1, Y);
      if (e === 1) return Y % 3 === 0 ? SOIL_LO : h < 0.1 ? SOIL_HI : SOIL[(h * 3) | 0]; // ramp: worn earth with ridges
      const exact = this.type[cell], ccx = this.cellOf(gx), ccy = this.cellOf(gy);
      if (exact === T.BRIDGE) {
        // a straight timber deck: rails and posts along both sides, planks across
        const lx = gx - ccx * CELL;
        const wEdge = this.type[this.idx(ccx - 1, ccy)] !== T.BRIDGE && lx < 3, eEdge = this.type[this.idx(ccx + 1, ccy)] !== T.BRIDGE && lx > CELL - 4;
        if (wEdge || eEdge) {
          const r = wEdge ? lx : CELL - 1 - lx;
          if (gy % 8 === 0) return 0x2a2016; // post
          return r === 0 ? 0x1e1610 : r === 1 ? 0x6e5838 : RAIL;
        }
        return gy % 3 === 0 ? 0x3a2a1c : gy % 3 === 1 ? PLANK_HI : PLANK[(Math.floor(gy / 3) + (hash3(Math.floor(gy / 3), 3, gx >> 4) < 0.5 ? 1 : 0)) % 2];
      }
      if (isWet(hard) && ccy > 0 && this.type[this.idx(ccx, ccy - 1)] === T.BRIDGE && gy - ccy * CELL < 4 && exact !== T.BRIDGE) return DEEP; // shadow under the deck
      if (isWet(hard)) {
        let shore = 12;
        for (const r of [2, 4, 7, 11]) {
          if (!isWet(typeW(gx + r, gy, false)) || !isWet(typeW(gx - r, gy, false)) || !isWet(typeW(gx, gy + r, false)) || !isWet(typeW(gx, gy - r, false))) { shore = r; break; }
        }
        if (hard === T.FORD && roadAt(gx, gy) < 7) { const rf = roadAt(gx, gy); return Math.abs(rf - 5) < 1.1 ? (h < 0.4 ? 0x4e5a52 : 0x56625a) : h < 0.5 ? 0x6e7a6c : 0x76806e; } // the track runs on through the shallows
        if (hard === T.FORD && shore <= 2 && wadeSq[cell] && mudAt(gx, gy) > -0.6) return h < 0.5 ? 0x544c3c : 0x5e5644; // silt stirred up at the water's edge
        if (hard === T.FORD) return h < 0.1 ? 0x8a8474 : h < 0.14 ? 0x5a5650 : h < 0.22 ? RIPPLE : shore <= 2 ? SAND : SHAL;
        if (shore <= 2) return h < 0.45 ? FOAM : h < 0.75 ? SAND : SAND_LO;
        if (shore <= 4) return h < 0.12 ? RIPPLE : SHAL;
        // ripples: short bright dashes with a dark trough under them
        const rx = Math.floor((X + (Y % 7) * 3) / 5);
        if (hash3(rx, 7, Y) < 0.08) return RIPPLE;
        if (hash3(rx, 7, Y - 1) < 0.08) return DEEP;
        return shore <= 7 ? (dith(X, Y) > 0.2 ? SHAL : MID) : (field(gx, gy, 0) + dith(X, Y) * 0.3 > 0.5 ? DEEP : MID);
      }
      if (e === 0 && !isWet(hard) && hard !== T.ROCK && wadeSq[cell]) { // the banks of a crossing, trodden and rutted to wet mud
        const m = mudAt(gx, gy) + (vnoise(gx, gy, 7, 302) - 0.5) * 0.45;
        if (m > 0 && !(m < 0.3 && dith(X, Y) + 0.5 > m / 0.3)) { // its edge breaks up into the grass
          const rd = roadAt(gx, gy);
          if (rd < 9 && Math.abs(rd - 5) < 1.4) return h < 0.5 ? 0x231c14 : 0x2a2219; // the ruts, deep and dark with water
          if (rd < 3.6) return h < 0.3 ? 0x54442f : 0x5e4c34; // packed hard between them
          if (m > 0.55 && vnoise(gx, gy, 5, 303) > 0.74) return h < 0.12 ? 0x7a8680 : 0x4c5650; // puddles, catching the sky
          if (hash3(Math.floor((X + (Y % 5) * 2) / 4), 304, Y) < 0.09) return 0x332a1f; // churned: hoof and tyre marks
          return tone(MUD_RAMP, 0.2 + (1 - Math.min(1, m)) * 0.5 + bumpLight(gx, gy) * 0.8, X, Y); // darkest and wettest at the water
        }
      }
      if (e === 0 && !isWet(hard) && hard !== T.ROCK && hard !== T.ROAD && water4[Math.floor(gy / CELL) * N + Math.floor(gx / CELL)]) { // beaches along some low shores (others stay grassy)
        const beachy = vnoise(gx, gy, 150, 71), bcx = Math.floor(gx / CELL), bcy = Math.floor(gy / CELL), width = 7 + (beachy - 0.52) * 60; // wider where the shore is sandiest
        let shoreSq = false; // only squares within a beach's reach of water can be beach: checked cheaply first (far enough that the beach is never cut off along a square's edge)
        const reach = Math.ceil(width / CELL) + 1;
        for (let dy = -reach; dy <= reach && !shoreSq && beachy > 0.52; dy++) for (let dx = -reach; dx <= reach; dx++) { const q = this.type[Math.max(0, Math.min(N - 1, bcy + dy)) * N + Math.max(0, Math.min(N - 1, bcx + dx))]; if (q === T.WATER) { shoreSq = true; break; } }
        if (beachy > 0.52 && shoreSq) {
          const near = waterDist(gx, gy); // how far the water is, measured straight (so the beach's edge curves round every bend)
          if (near <= width && !(near > width * 0.6 && dith(X, Y) < (near - width * 0.6) / (width * 0.4) - 0.5)) // the inland edge breaks up into the grass
            return near <= 3 ? (h < 0.5 ? 0x8a7c5a : SAND_LO) : h < 0.06 ? SAND_LO : h < 0.1 ? 0xc4b48a : SAND; // wet sand at the waterline, a few pebbles
        }
      }
      if (hard === T.ROCK && this.peaks.length) { // a mountain: relief-shaded from a height map, snow up high, scree at the foot
        const H = (x: number, y: number) => { const mx = x - gx0, my = y - gy0; if (mx >= 0 && my >= 0 && mx < GW && my < GW) { const i = my * GW + mx; let v = memoM[i]; if (v !== v) memoM[i] = v = this.mountainH(x, y); return v; } return this.mountainH(x, y); }; // (whole ground points: surface is handed rounded ones)
        const hh = H(gx, gy);
        if (hh > -9) {
          const nx = H(gx + 2, gy) - H(gx - 2, gy), ny = H(gx, gy + 2) - H(gx, gy - 2);
          const light = 0.56 - (Math.abs(nx) + Math.abs(ny)) * 8; // lit from above: steep ground darker, no side favoured
          const snowLine = 1.0 + (vnoise(gx, gy, 9, 63) - 0.5) * 0.16; // snow only on the summits
          if (hh > snowLine) return light > 0.55 ? (h < 0.1 ? 0xd8dee6 : 0xf0f2f4) : light > 0.3 ? 0xc8d0da : 0x9aa6b4;
          if (hh > snowLine - 0.06 && h < 0.5) return light > 0.4 ? 0xd0d6dc : 0x8a929c; // ragged snow edge
          if (Math.abs(vnoise(gx, gy, 18, 61) * 2 - 1) < 0.05 && hh > 0.2) return CRACK; // gullies along the crags
          if (hh < 0.1) return h < 0.5 ? ROCK[1] : h < 0.8 ? ROCK_LO : 0x5c5a52; // scree at the foot
          return tone(PEAK_RAMP, Math.max(0, Math.min(1, light + (h - 0.5) * 0.12)), X, Y);
        }
      }
      if (hard === T.ROCK && (typeW(gx + 12, gy, false) === T.ROCK ? 1 : 0) + (typeW(gx - 12, gy, false) === T.ROCK ? 1 : 0) + (typeW(gx, gy + 12, false) === T.ROCK ? 1 : 0) + (typeW(gx, gy - 12, false) === T.ROCK ? 1 : 0) >= 2) {
        // a ridge: one craggy mass of rock, broken into lit slabs with dark cracks between them
        const sx = Math.floor((gx + warp(this.wT, gx, gy, 0) * 0.5) / 7), sy = Math.floor((gy + warp(this.wT, gx, gy, 1) * 0.5) / 7);
        const lx = gx - sx * 7, ly = gy - sy * 7, slab = hash3(sx, 31, sy);
        if ((lx < 1 || ly < 1) && hash3(sx + (lx < 1 ? 0 : 7), 32, sy) < 0.6) return CRACK; // seams between slabs
        if (h < 0.03) return MOSS;
        return tone(SLAB_RAMP, 0.5 + bumpLight(gx, gy) * 0.8 + (slab - 0.5) * 0.25 - (Math.abs(lx - 3.5) + Math.abs(ly - 3.5)) * 0.014, X, Y); // each slab domed, lit from above
      }
      if (hard === T.ROCK) {
        const cx = Math.floor(gx / CELL) * CELL + 12, cy = Math.floor(gy / CELL) * CELL + 12;
        const dx = gx - cx, dy = gy - cy, r = 8 + hash3(cx, 3, cy) * 3 + (vnoise(gx, gy, 3, 41) - 0.5) * 3;
        const d = dm.hypot(dx, dy * 1.3);
        if (d < r) {
          if (d > r - 1.2) return dx + dy < 0 ? ROCK[0] : ROCK_LO;
          if (hash3(Math.floor(X / 3), 4, Math.floor(Y / 2)) < 0.12) return CRACK;
          return dx + dy < -5 ? ROCK_HI : dx + dy > 4 ? ROCK_LO : ROCK[(h * 3) | 0];
        }
        if (d < r + 3 && dx + dy > 2) return dith(X, Y) > 0 ? BASE : LUSH[2]; // boulder shadow
      }
      // dirt road: packed earth with two darker wheel ruts and a grassy crown, ragged at the edge
      const rd = e === 0 ? roadAt(gx, gy) : 99;
      if (rd < 12 && !isWet(hard)) {
        if (rd > 10 && dith(X, Y) > (12 - rd) / 2 - 0.5) { /* fade into the verge */ } else {
          if (Math.abs(rd - 5) < 1.1) return h < 0.3 ? 0x56442e : 0x5e4c34;
          if (rd < 1.6) return h < 0.4 ? 0x6e7044 : 0x7a6a4a;
          return shadeHex(0x84704e, 0.95 + field(gx, gy, 1) * 0.1 + (h < 0.04 ? 0.15 : 0));
        }
      }
      if (this.type[cell] === T.FIELD) {
        // crop rows: green ridges with a lit top and dark furrows between, hedge at the border
        const edgeField = typeW(gx + 3, gy, true) !== T.FIELD || typeW(gx - 3, gy, true) !== T.FIELD || typeW(gx, gy + 3, true) !== T.FIELD || typeW(gx, gy - 3, true) !== T.FIELD;
        if (edgeField) return h < 0.5 ? 0x2e4424 : 0x3a5228;
        const row = ((gy % 4) + 4) % 4;
        if (row === 0) return 0x4e3e2a;
        if (row === 1) return h < 0.2 ? 0x8aa04a : 0x6e8a3a;
        return h < 0.15 ? 0x4e6a2c : 0x5c7834;
      }
      let t = typeW(gx, gy, true);
      if (t === T.ROAD || t === T.FIELD) t = T.GRASS;
      // the ground one screen pixel above and below (for overhang shadows and sunlit edges)
      const [ux, uy] = toGround(X, Y - 1 + e * LIFT), [dx2, dy2] = toGround(X, Y + 1 + e * LIFT);
      const grassUp = grassAt(ux, uy), grassDown = grassAt(dx2, dy2);
      if (t === T.ROCK || isWet(t)) t = T.GRASS;
      if (t === T.SCRAP && this.type[cell] !== T.SCRAP && hash3(X, 9, Y) < 0.5) t = T.DIRT;
      if (t === T.SCRAP && WEST) { // WILD WEST: gold diggings: churned gravel pocked with dug holes, each with its spoil heaped sunlit on the near side, a glint of gold here and there
        const px = Math.floor(X / 8), py = Math.floor(Y / 5), k = hash3(px, 11, py);
        if (k < 0.5) {
          const cx = px * 8 + 2 + ((hash3(px, 12, py) * 4) | 0), cy = py * 5 + 2, dx = (X - cx) / (2 + k * 3), dy = (Y - cy) / (1.1 + k * 1.4), d = dx * dx + dy * dy;
          if (d < 1) return dy < -0.3 ? 0x5a4632 : hash3(X, 13, Y) < 0.06 ? 0xd8b048 : 0x2a2018; // the hole: its far wall catching light, dark at the bottom (a fleck of colour in it now and then)
          if (d < 2.2 && dy > 0.2) return d < 1.5 ? 0xb89a6c : 0x9a7e56; // the spoil, heaped and sunlit
        }
        if (hash3(X, 14, Y) < 0.01) return 0xf0c850; // a nugget in the gravel
        const g = hash3(X >> 1, 15, Y);
        return g < 0.25 ? 0x7a6448 : g < 0.6 ? 0x8a7454 : g < 0.9 ? 0x968060 : 0x6a5640; // the gravel, turned over
      }
      if (t === T.SCRAP) {
        // salvage: bent plates and girders, lit on top, dark underneath, rare bright glints
        const bx = Math.floor(X / 3), by = Math.floor(Y / 2);
        if (hash3(bx, 5, by) < 0.45) {
          const c = SCRAP[(hash3(bx, 6, by) * SCRAP.length) | 0];
          if (X % 3 === 0 && Y % 2 === 0) return hash3(bx, 7, by) < 0.12 ? (WEST ? 0xf0c850 : 0xe4e6e0) : shadeHex(c, 1.35); // (a glint: bright steel, or on the frontier gold)
          return Y % 2 === 1 ? shadeHex(c, 0.62) : c;
        }
        return hash3(bx, 8, by) < 0.3 ? 0x3a3026 : SCRAPBED[(h * 2) | 0];
      }
      if (t === T.DIRT) {
        // packed earth: lumpy and lit from above, with clustered pebbles, cracks and grime
        if (grassUp) return SOIL_LO; // grass overhang casts a dark lip
        const lit = bumpLight(gx, gy), n = field(gx, gy, 1);
        const px = Math.floor(X / 3), py = Math.floor(Y / 3), ox = px * 3 + ((hash3(px, 2, py) * 2) | 0), oy = py * 3 + ((hash3(px, 3, py) * 2) | 0);
        if (hash3(px, 4, py) < 0.18 * lump(gx, gy, 4)) { // pebbles gather in patches: lit top, dark underside
          if (X === ox && Y === oy) return SOIL_HI; if (X === ox + 1 && Y === oy) return SOIL[0]; if (Y === oy + 1 && (X === ox || X === ox + 1)) return SOIL_LO;
        }
        const grime = lump(gx, gy, 3);
        if (grime > 0.72 && dith(X, Y) < (grime - 0.72) * 4) return GRIME; // dark damp grime
        if (hash3(Math.floor(X / 5) + Math.floor(Y / 2), 9, Math.floor(Y / 2)) < 0.025 && hash3(X, 10, Y) < 0.6) return SOIL_LO; // hairline cracks
        return tone(SOIL_RAMP, 0.5 + lit * 1.1 + (n - 0.5) * 0.35, X, Y);
      }
      // grass: a lush-to-dry blend in big patches, then clumps drawn as a bright tip over a dark base
      const wfx = (gx + warp(this.wT, gx, gy, 0) * 0.6) / CELL - 0.5, wfy = (gy + warp(this.wT, gx, gy, 1) * 0.6) / CELL - 0.5;
      const woods = calmAt(wfx, wfy, 2) ? this.forest[cl(Math.floor(wfy)) * N + cl(Math.floor(wfx))] >= 2 : smooth(wfx, wfy, (a, b) => (this.forest[b * N + a] >= 2 ? 1 : 0)) > 0.5; // the wood's edge curves
      if (woods) {
        if (h < 0.03) return NEEDLE;
        return tone(WOODS_RAMP, 0.45 + bumpLight(gx, gy) * 1.0, X, Y);
      }
      const dryF = Math.min(1, Math.max(0, (field(gx, gy, 0) - 0.42) * 2.2)), dry = dryF * dryF * (3 - 2 * dryF) * 0.75; // lush fading into dry, never all the way to straw
      const pal = e === 2 ? HIGH : [mixHex(LUSH[0], DRY[0], dry), mixHex(LUSH[1], DRY[1], dry), mixHex(LUSH[2], DRY[2], dry)];
      const tip = mixHex(TIP, TIP_DRY, dry);
      // tufts gather in patches with open ground between: three blades, lit tips, a shadow at the foot
      const clump = lump(gx, gy, 1), cxl = Math.floor(X / 5), cyl = Math.floor(Y / 5), k = hash3(cxl, 5, cyl);
      if (k < (clump > 0.6 ? 0.42 : clump > 0.45 ? 0.1 : 0.02)) {
        const ox = cxl * 5 + 1 + ((hash3(cxl, 6, cyl) * 3) | 0), oy = cyl * 5 + 2 + ((hash3(cxl, 7, cyl) * 2) | 0);
        if (Y === oy - 2 && X === ox) return k < 0.004 ? FLOWERS[(k * 750) % 3 | 0] : tip;
        if (Y === oy - 1 && (X === ox - 1 || X === ox + 1)) return shadeHex(tip, 0.88);
        if (Y === oy - 1 && X === ox) return shadeHex(pal[1], 1.12);
        if (Y === oy && X >= ox - 1 && X <= ox + 1) return X === ox + 1 ? pal[2] : shadeHex(pal[1], 1.04);
        if (Y === oy + 1 && (X === ox || X === ox + 1)) return BASE; // the tuft's shadow, down and to the right
      }
      if (!grassDown) return shadeHex(pal[1], 1.22); // sunlit edge where grass meets bare ground
      const lit = bumpLight(gx, gy), n = field(gx, gy, 1);
      const wear = lump(gx, gy, 2); // worn, grimy patches and the odd bare spot
      if (wear > 0.8 && dith(X, Y) < (wear - 0.8) * 5) return wear > 0.86 ? SOIL[(h * 3) | 0] : shadeHex(pal[2], 0.8);
      if (h < 0.006) return BASE; // specks of grime
      return tone([shadeHex(pal[2], 0.84), pal[2], pal[0], pal[1], shadeHex(pal[1], 1.14)], 0.5 + lit * 1.2 + (n - 0.5) * 0.4, X, Y);
    };

    // a little shade tucked in at the foot of raised ground, on every side alike (the sun's shadows move in the game)
    const elevS = (sx: number, sy: number) => {
      const x = sx - sx0, y = sy - sy0;
      if (x >= 0 && y >= 0 && x < EW && y < EH && x === Math.floor(x) && y === Math.floor(y)) { const i = y * EW + x; let v = memoE[i]; if (v < 0) { const [gx, gy] = toGround(sx, sy); memoE[i] = v = elevW(gx, gy); } return v; }
      const [gx, gy] = toGround(sx, sy); return elevW(gx, gy);
    };
    const shadeAt = (sx: number, sy: number, e: number, c: number) => {
      if (elevS(sx, sy - 2) > e || elevS(sx - 2, sy) > e || elevS(sx + 2, sy) > e) return shadeHex(c, dith(sx, sy) > -0.1 ? 0.74 : 0.86);
      if (elevS(sx, sy - 4) > e || elevS(sx - 4, sy) > e || elevS(sx + 4, sy) > e) return shadeHex(c, dith(sx, sy) > 0.15 ? 0.86 : 0.94);
      return c;
    };

    // One screen pixel. The map is turned a little (YAW), so each screen pixel looks up the ground
    // under it; raised ground is drawn LIFT pixels higher per step.
    const pixel = (px: number, py: number): number => {
      if (this.paintMode === 'patch') { const [gx, gy] = toGround(px, py), cx = Math.floor(gx / CELL), cy = Math.floor(gy / CELL); if (!this.inside(cx, cy) || !this.patchMask.has(this.idx(cx, cy))) return -1; }
      for (const e of [2, 1]) {
        const [gx, gy] = toGround(px, py + e * LIFT);
        if (gx < 0 || gy < 0 || gx >= MAP || gy >= MAP) continue;
        if (elevS(px, py + e * LIFT) === e) {
          if (e === 2 && elevS(px, py + e * LIFT + 1) < 2) return hash3(px, 5, py) < 0.3 ? MOSS : 0x9aa070; // bright cliff lip
          return surface(Math.round(gx), Math.round(gy), e, px, py);
        }
      }
      const [gx, gy] = toGround(px, py);
      if (gx < 0 || gy < 0 || gx >= MAP || gy >= MAP || this.edge(gx / CELL - 0.5, gy / CELL - 0.5) < -0.3) return 0x0d0c0b; // off the map
      const here = elevS(px, py);
      if (here > 0) {
        // cliff face (or the earth bank of a ramp)
        let k = 1;
        while (k < here * LIFT && elevS(px, py + k) >= here) k++;
        if (here === 1) return k % 2 ? SOIL_LO : SOIL[0];
        const depth = here * LIFT - k; // 0 at the top edge
        // natural rock: meandering cracks with a sunlit lip above each, weathering streaks, moss
        const crack = (x: number, y: number) => { const n = vnoise(x, y * 2.2, 7, 51) * 3 + vnoise(x, y, 3, 52) * 0.6; return Math.abs(n - Math.round(n)) < 0.09; };
        if (crack(px, py)) return CRACK;
        if (crack(px, py + 1)) return ROCK_HI;
        if (depth < 2 && hash3(px, 1, py) < 0.45) return MOSS;
        const streak = hash3(px, 2, 0) < 0.18 ? 0.86 : 1;
        const c = ROCK[(vnoise(px, py, 5, 53) * 2.99) | 0];
        return shadeHex(c, (k <= 2 ? 0.66 : k <= 4 ? 0.82 : 1) * streak * (0.94 + hash3(px, 3, py) * 0.12));
      }
      const sc = surface(Math.round(gx), Math.round(gy), 0, px, py);
      return sc < 0 ? sc : shadeAt(px, py, 0, sc);
    };

    const mesa = !!this.kind?.mesa, red = (px: number, py: number) => { const c = pixel(px, py); if (c < 0) return c; const [gx, gy] = toGround(px, py), cx2 = Math.floor(gx / CELL), cy2 = Math.floor(gy / CELL); return cx2 >= 0 && cy2 >= 0 && cx2 < N && cy2 < N && this.type[cy2 * N + cx2] === T.ROCK ? desert(c) : c; }; // badlands: the rock (a mesa's foot, and its ground) is red sandstone
    this.pixel = mesa ? red : pixel; this.ground = (px, py) => (this.edge(px / CELL - 0.5, py / CELL - 0.5) < -0.3 ? T.GRASS : typeW(px, py, true)); // (past the map's edge, as the painter draws it, is no water: a river running off the map ends there)
  }

  // The pixels of one chunk (runs in a background worker; see paint.worker.ts).
  chunkPixels(i: number) {
    const cx = i % this.cw, cy = Math.floor(i / this.cw), pixel = this.pixel!;
    this.aim!(i);
    const d = new Uint8ClampedArray(CH * CH * 4);
    for (let y = 0; y < CH; y++) {
      const py = cy * CH + y + OY;
      for (let x = 0; x < CH; x++) {
        const px = cx * CH + x;
        const raw = pixel(px, py), k = (y * CH + x) * 4;
        if (raw < 0) continue; // a layer: this pixel isn't part of it
        const col = WEST ? frontier(raw, ...toGround(px, py)) : raw;
        d[k] = col >> 16; d[k + 1] = (col >> 8) & 255; d[k + 2] = col & 255; d[k + 3] = raw === DEEP || raw === MID || raw === SHAL || raw === RIPPLE ? WATER_A : 255; // (open water is tagged, all but invisibly, in its alpha: the battlefield ripples it and shows the sky in it, see Surface.water)
      }
    }
    return { d };
  }

  // Back on the main thread: turn painted pixels into a chunk canvas.
  putChunk(i: number, d: Uint8ClampedArray) {
    this.flushMarks();
    const c = document.createElement('canvas');
    c.width = CH; c.height = CH;
    c.getContext('2d', { willReadFrequently: true })!.putImageData(new ImageData(d as Uint8ClampedArray<ArrayBuffer>, CH, CH), 0, 0); // (kept in plain memory: the battlefield copies a tile to the graphics card again each time it's marked, and reading one back off the card is slow)
    this.chunks[i] = c;
    const later = this.pending.get(i); // anything drawn here before it was painted
    if (later) { this.pending.delete(i); const ctx = c.getContext('2d')!; for (const f of later) f(ctx); }
  }
  private pending = new Map<number, ((ctx: CanvasRenderingContext2D) => void)[]>();
  private later(k: number, f: (ctx: CanvasRenderingContext2D) => void) { const q = this.pending.get(k); if (q) q.push(f); else this.pending.set(k, [f]); }

  // Fallback when workers aren't available.
  paintChunk(i: number) { this.putChunk(i, this.chunkPixels(i).d); }

  finish() { this.pixel = null; this.ground = null; this.aim = null; this.paintMinimap(); } // drop the painting tables (tens of MB)

  // The minimap: the playable rectangle, turned like the main view but not squashed, so it fills the whole
  // (square) box, painted at the size the side panel gives it (MINI).
  paintMinimap() {
    const M = MINI.s;
    this.minimap = document.createElement('canvas');
    this.minimap.width = M; this.minimap.height = M;
    const ctx = this.minimap.getContext('2d')!, img = ctx.createImageData(M, M);
    img.data.set(this.miniPixels(M));
    ctx.putImageData(img, 0, 0);
  }
  // Its picture as RGBA pixels, M across. relief: the lie of the land shaded as if lit from the top left, so hills,
  // mountains and valleys read (the map picker's preview)
  miniPixels(M: number, relief = false) {
    const d = new Uint8ClampedArray(M * M * 4), H = this.height, at = (x: number, y: number) => H[this.idx(Math.max(0, Math.min(N - 1, x)), Math.max(0, Math.min(N - 1, y)))];
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      let r = 0, g = 0, b = 0;
      for (let sI = 0; sI < 4; sI++) {
        const [gx, gy] = fromMini(x + 0.25 + (sI & 1) * 0.5, y + 0.25 + (sI >> 1) * 0.5, M);
        const cx = this.cellOf(gx), cy = this.cellOf(gy);
        let c = 0x0d0c0b;
        if (this.inside(cx, cy)) {
          const i = this.idx(cx, cy), t = this.type[i];
          c = t === T.ROAD ? 0x84704e : t === T.FIELD ? 0x6a7a3a : t === T.WATER ? 0x2e5266 : t === T.FORD ? 0x46706e : t === T.BRIDGE ? 0x7a6040 : t === T.SCRAP ? 0x7a5634 : t === T.DIRT ? 0x6e5a40 : t === T.ROCK ? 0x7c786c : this.forest[i] ? 0x2a4028 : 0x4c6a33;
          if (this.elev[i] === 2 && t === T.GRASS && !this.forest[i]) c = 0x63743e;
          if (WEST) c = frontier(c, gx, gy); else if (t === T.ROCK && this.kind?.mesa) c = desert(c); // (badlands: red rock on the radar too)
          if (relief && t !== T.WATER && t !== T.FORD) { // (the view's top left is the ground's -x: light falls from there)
            const k = Math.max(0.7, Math.min(1.35, 1 + 1.6 * (at(cx - 2, cy) - at(cx + 2, cy)) + 0.8 * (at(cx, cy - 2) - at(cx, cy + 2)) + (this.elev[i] === 2 ? 0.08 : 0)));
            c = (Math.min(255, Math.round((c >> 16) * k)) << 16) | (Math.min(255, Math.round(((c >> 8) & 255) * k)) << 8) | Math.min(255, Math.round((c & 255) * k));
          }
        }
        r += c >> 16; g += (c >> 8) & 255; b += c & 255;
      }
      const k = (y * M + x) * 4;
      d[k] = r / 4; d[k + 1] = g / 4; d[k + 2] = b / 4; d[k + 3] = 255;
    }
    return d;
  }
  // a ground point (in squares) on an M-pixel minimap
  toMini(cx: number, cy: number, M: number): [number, number] { const [sx, sy] = toScreen(cx * CELL, cy * CELL); return [((sx - VIEW.x0) / VIEW.w) * M, ((sy - VIEW.y0) / VIEW.h) * M]; }

  // Draw the ground for the view (view origin vx, vy in map pixels).
  draw(ctx: CanvasRenderingContext2D, vx: number, vy: number, w: number, h: number) {
    this.flushMarks();
    const c0 = Math.max(0, Math.floor(vx / CH)), c1 = Math.min(this.cw - 1, Math.floor((vx + w) / CH));
    const r0 = Math.max(0, Math.floor((vy - OY) / CH)), r1 = Math.min(this.chh - 1, Math.floor((vy + h - OY) / CH));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) { const k = this.chunks[r * this.cw + c]; if (k) ctx.drawImage(k, c * CH - vx, r * CH + OY - vy); }
  }

  // Paint something permanent into the ground at screen-space map pixel (sx, sy).
  // One pixel painted into the ground: it lies in exactly one chunk, so only that one is touched.
  private dotCtx: CanvasRenderingContext2D[] = [];
  dot(sx: number, sy: number, c: string) {
    this.flushMarks();
    const cx = Math.floor(sx / CH), cy = Math.floor((sy - OY) / CH);
    if (cx < 0 || cx >= this.cw || cy < 0) return;
    const k = cy * this.cw + cx, ch = this.chunks[k]; if (!ch) { const x = sx - cx * CH, y = sy - OY - cy * CH, col = c; this.later(k, (g) => { g.fillStyle = col; g.fillRect(x, y, 1, 1); }); return; }
    let ctx = this.dotCtx[k]; if (!ctx || ctx.canvas !== ch) ctx = this.dotCtx[k] = ch.getContext('2d')!; // chunks can be repainted
    ctx.fillStyle = c; ctx.fillRect(sx - cx * CH, sy - OY - cy * CH, 1, 1); touch(ch);
  }
  // reach: how far the mark spreads from (sx, sy), in pixels (only the chunks it overlaps are drawn on; most marks touch one)
  stamp(sx: number, sy: number, fn: (ctx: CanvasRenderingContext2D, x: number, y: number) => void, reach = CH) {
    this.flushMarks(); // (tread marks made before this, drawn first, as they were)
    const cx = Math.floor(sx / CH), cy = Math.floor((sy - OY) / CH);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (cx + dx < 0 || cx + dx >= this.cw || cy + dy < 0) continue;
      if (Math.floor((sx + dx * reach) / CH) !== cx + dx && dx || Math.floor((sy - OY + dy * reach) / CH) !== cy + dy && dy) continue; // (a neighbour the mark doesn't reach)
      const k = (cy + dy) * this.cw + cx + dx, c = this.chunks[k], x = sx - (cx + dx) * CH, y = sy - OY - (cy + dy) * CH;
      if (!c) { if (k < this.cw * this.chh) this.later(k, (g) => fn(g, x, y)); continue; } // not painted yet: done when it is
      fn(c.getContext('2d')!, x, y); touch(c); // (the battlefield copies it to the card again)
    }
  }

  // A mountain's height at a ground point (0 at its foot; -9 off any mountain): a cone that steepens toward the top,
  // with ridgelines running out from the summit and crags. A range is its peaks' cones together, the highest wins, so
  // saddles fall between summits. Height goes with size: a big main summit stands tall into the snow (about 1.2 and up),
  // a small or side peak stays bare rock below it. peakOf: which peak won (each is drawn as its own picture).
  peakOf = -1;
  mountainH(x: number, y: number) {
    const cx = x / CELL - 0.5, cy = y / CELL - 0.5;
    let best = -1, score = -9, ang = 0, size = 1; this.peakOf = -1;
    for (let k = 0; k < this.peaks.length; k++) {
      const [px, py, pr, tall] = this.peaks[k], R = pr * 1.26; if (Math.abs(cx - px) > R || Math.abs(cy - py) > R) continue; // (a peak beyond reach can't count: skipped before any sums)
      const d = dm.hypot(cx - px, cy - py) / (pr * 1.05); if (d >= 1.2) continue;
      const sz = WEST || this.kind?.mesa ? 1 : Math.min(1.5, (pr * (tall ?? 1)) / 11.5), up = 1 - d, sc = up > 0 ? up * sz : up - 1; // (the tallest cone here wins; off every cone, the nearest)
      if (sc > score) { score = sc; best = up; ang = dm.atan2(cy - py, cx - px); size = sz; this.peakOf = k; }
    }
    if (best < -0.5) return -9;
    const up = Math.max(0, best), ridge = dm.pow(1 - Math.abs(dm.sin(ang * 3 + vnoise(x, y, 30, 64) * 7)), 2);
    return (dm.pow(up, 1.3) * 1.15 + up * ridge * 0.28) * size + (1 - Math.abs(vnoise(x, y, 18, 61) * 2 - 1)) * 0.12 + vnoise(x, y, 6, 62) * 0.04;
  }
  clearScrap(cx: number, cy: number) {
    const was = this.type[this.idx(cx, cy)];
    if (was !== T.SCRAP && was !== T.GRASS && was !== T.DIRT) return; // salvage picked off a road or field leaves it as it was
    this.type[this.idx(cx, cy)] = T.DIRT; // (scrap to dirt: no change to where units can go, so nothing to tell route-finding)
    this.scrapGone(cx, cy);
  }
  scrapGone(cx: number, cy: number) { // the ground where scrap was, painted as bare soil (only ever drawn)
    const SOILS = ['#6e5a40', '#76624a', '#665238', '#5e4c34'];
    for (let gy = cy * CELL - 2; gy < (cy + 1) * CELL + 2; gy++) for (let gx = cx * CELL - 2; gx < (cx + 1) * CELL + 2; gx++) {
      const edge = gx < cx * CELL || gy < cy * CELL || gx >= (cx + 1) * CELL || gy >= (cy + 1) * CELL;
      if (edge && hash3(gx, 3, gy) < 0.5) continue;
      const [sx, sy] = toScreen(gx, gy), px = Math.round(sx), py = Math.round(sy - this.lift(gx, gy));
      this.stamp(px, py, (ctx, x, y) => { ctx.fillStyle = hash3(gx, 7, gy) < 0.05 ? '#8a5030' : SOILS[(hash3(gx, 5, gy) * 4) | 0]; ctx.fillRect(Math.round(x), Math.round(y), 1, 1); }, 2);
    }
  }

  // Tread marks: two dark lines pressed into soft ground. Each pass darkens them a little, until the ground there is worn in
  // (a few passes: worn counts marks per 4-pixel patch of ground) and they stop: past that, a busy route went near-black
  // and looked just like a road that went nowhere.
  worn = new Uint8Array(0);
  track(px: number, py: number, angle: number, half: number) {
    const i = this.idx(this.cellOf(px), this.cellOf(py)), t = this.type[i];
    if (t === T.WATER || t === T.BRIDGE || t === T.FORD) return;
    const side = MAP >> 2, w = Math.max(0, Math.min(side - 1, px >> 2)) + Math.max(0, Math.min(side - 1, py >> 2)) * side;
    if (!this.worn.length) this.worn = new Uint8Array(side * side);
    if (this.worn[w] >= 16) return;
    this.worn[w]++;
    const [qx, qy] = toScreen(px, py);
    const sx = Math.round(qx), sy = Math.round(qy - this.lift(px, py)), a = angle + YAW;
    const ox = -dm.sin(a) * half, oy = dm.cos(a) * half;
    // Only the chunks the two dots can land on (as stamp would: by default every neighbour was drawn on, off its edge, and sent to the
    // card again), and kept to be drawn together (flushMarks): a big battle lays hundreds a step, each drawn alone cost the screen
    const dirt = t === T.DIRT || t === T.SCRAP ? 1 : 0, reach = Math.ceil(half) + 2, cx = Math.floor(sx / CH), cy = Math.floor((sy - OY) / CH);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (cx + dx < 0 || cx + dx >= this.cw || cy + dy < 0) continue;
      if (Math.floor((sx + dx * reach) / CH) !== cx + dx && dx || Math.floor((sy - OY + dy * reach) / CH) !== cy + dy && dy) continue;
      const k = (cy + dy) * this.cw + cx + dx, x = sx - (cx + dx) * CH, y = sy - OY - (cy + dy) * CH, x1 = Math.round(x + ox), y1 = Math.round(y + oy), x2 = Math.round(x - ox), y2 = Math.round(y - oy);
      if (!this.chunks[k]) { if (k < this.cw * this.chh) this.later(k, (g) => { g.fillStyle = TREAD[dirt]; g.fillRect(x1, y1, 1, 1); g.fillRect(x2, y2, 1, 1); }); continue; } // not painted yet: done when it is
      let q = this.marks.get(k); if (!q) this.marks.set(k, (q = []));
      q.push(dirt, x1, y1, x2, y2);
    }
  }
  marks = new Map<number, number[]>(); // tread marks waiting to be drawn, by chunk, in the order they were made
  flushMarks() { // drawn just as they'd have been one by one (each chunk's dots in order: the same pixels), before any other mark and each frame
    if (!this.marks.size) return;
    for (const [k, q] of this.marks) {
      const c = this.chunks[k], g = c.getContext('2d')!; let was = -1;
      for (let j = 0; j < q.length; j += 5) { if (q[j] !== was) { was = q[j]; g.fillStyle = TREAD[was]; } g.fillRect(q[j + 1], q[j + 2], 1, 1); g.fillRect(q[j + 3], q[j + 4], 1, 1); }
      touch(c);
    }
    this.marks.clear();
  }
}

const TREAD = ['rgba(30,38,18,0.06)', 'rgba(40,28,16,0.06)']; // tread marks on grass, on dirt or scrap
export function mixHex(a: number, b: number, t: number) {
  const m = (s: number) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t);
  return (m(16) << 16) | (m(8) << 8) | m(0);
}
export function shadeHex(c: number, k: number) {
  const r = Math.min(255, ((c >> 16) & 255) * k) | 0, g = Math.min(255, ((c >> 8) & 255) * k) | 0, b = Math.min(255, (c & 255) * k) | 0;
  return (r << 16) | (g << 8) | b;
}
