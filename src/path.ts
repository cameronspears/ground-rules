// Route-finding on the map's cells. Tanks may plough through forest (at a cost); infantry go around.
import * as dm from './dmath'; // maths that comes out the same on every device (never the browser's own Math.sin and the like in the rules)
import { Terrain, N, CELL, insideMask } from './terrain';

// what the search knows of each square, side by side in one record of four (one trip to memory a square, not four):
// the search that last saw it, the square it was reached from, whether it's done with, and the cost of the way there
const rec = new ArrayBuffer(N * N * 16), seen = new Uint32Array(rec), from = new Int32Array(rec), costTo = new Float32Array(rec);
let gen = 0;
let heapI = new Int32Array(1 << 14), heapF = new Float64Array(1 << 14); // the search's open list (see push and pop), kept between searches
function grow() { const i = new Int32Array(heapI.length * 2), f = new Float64Array(heapF.length * 2); i.set(heapI); f.set(heapF); heapI = i; heapF = f; }
// how much searching has been done this frame (the game spreads route planning over frames), and
// whether the last search reached its goal or stopped at the nearest reachable square
// and, when the spot asked for can't be reached at all, the nearest spot that can (where the route ends), else null
export const pathStats = { work: 0, reached: true, instead: null as [number, number] | null };
// globalThis.pathVerify: check every remembered route against a fresh search (the simulator's --check turns it on)
const verify = () => (globalThis as { pathVerify?: boolean }).pathVerify === true;

// globalThis.pathTiming: add up the time spent planning routes in globalThis.pathMs, the slowest one in pathWorst (the stuck-hunter's
// speed readout; off in play, as reading the clock costs time of its own). In Node it reads the processor time this process
// used, not the wall clock, so other work on the machine doesn't count
type Timed = { pathTiming?: boolean; pathMs?: number; pathWorst?: number; pathCalls?: number; process?: { cpuUsage(): { user: number; system: number } } };
const clock = () => { const p = (globalThis as Timed).process; if (p?.cpuUsage) { const c = p.cpuUsage(); return (c.user + c.system) / 1000; } return performance.now(); };
function timed<A extends unknown[], R>(f: (...a: A) => R): (...a: A) => R {
  return (...a: A) => { const G = globalThis as Timed; if (!G.pathTiming) return f(...a); const t0 = clock(), r = f(...a), ms = clock() - t0; G.pathMs = (G.pathMs ?? 0) + ms; G.pathCalls = (G.pathCalls ?? 0) + 1; if (ms > (G.pathWorst ?? 0)) G.pathWorst = ms; return r; };
}
export const findPath = timed(findPathRaw);
function findPathRaw(t: Terrain, sx: number, sy: number, tx: number, ty: number, crush: boolean, maxNodes = 50000): [number, number][] {
  const scx = Math.max(0, Math.min(N - 1, Math.floor(sx / CELL))), scy = Math.max(0, Math.min(N - 1, Math.floor(sy / CELL))), s = scy * N + scx, cr = crush ? 1 : 0;
  let tcx = Math.max(0, Math.min(N - 1, Math.floor(tx / CELL))), tcy = Math.max(0, Math.min(N - 1, Math.floor(ty / CELL)));
  regions(t);
  const rs = startRegion(s, cr);
  if (rs < 0) { pathStats.reached = false; pathStats.instead = null; return []; } // (walled in on every side: nowhere to go)
  // A spot it can't get to (water, rock, a building, a cliff top, the far side of a river with no crossing): it heads for the
  // nearest square it can get to instead. The patches of ground know what joins what, so this costs no search at all (a
  // search for the impossible used to look at fifty thousand squares, then send it toward whichever it got nearest)
  const gr = reg[cr * NN + tcy * N + tcx], within = gr >= 0 && comp[cr * RID + gr] === comp[cr * RID + rs];
  pathStats.instead = null;
  if (!within) { const g = nearestIn(tcx, tcy, cr, comp[cr * RID + rs]); tcx = g % N; tcy = (g / N) | 0; tx = (tcx + 0.5) * CELL; ty = (tcy + 0.5) * CELL; pathStats.instead = [tx, ty]; }
  // a short hop with nothing in the way (closing on a target, stepping to a rally point): just go straight,
  // no search (in a big battle hundreds of units do this every second)
  if (Math.abs(tcx - scx) + Math.abs(tcy - scy) <= 12 && !t.forest[tcy * N + tcx] && clear(t, sx, sy, tx, ty, crush)) { pathStats.work += 12; pathStats.reached = within; return [[tx, ty]]; }
  const goal = tcy * N + tcx;
  // The same search again (a unit that can't get there asks every few frames from the square it's stuck on; a crowd
  // sent to one spot asks from the same squares): the answer is kept while the ground it searched hasn't changed (ground
  // changed elsewhere may open a shorter way, but the kept one can still be driven)
  if (cacheOf !== t || cache.size > 50000) { cache.clear(); cacheOf = t; } // (a new map: a new game in the same page)
  const key = ((s * N * N + goal) * 2 + cr) * 65536 + maxNodes; // (maxNodes: below 65536)
  let r = cache.get(key);
  if (r && r.ver !== t.ver) { // the ground has changed since: still good if none of it was inside the box this search read
    const ch = t.changes;
    for (let k = r.ver * 4; k < ch.length; k += 4) if (ch[k] <= r.x1 && ch[k + 2] >= r.x0 && ch[k + 1] <= r.y1 && ch[k + 3] >= r.y0) { r = undefined; break; }
    if (r) r.ver = t.ver;
  }
  if (!r) { r = search(t, s, goal, tcx, tcy, crush, maxNodes, rs); cache.set(key, r); }
  else if (verify()) { codes(t); for (let k = 0, a = s; k < r.cells.length; a = r.cells[k++]) { const b = r.cells[k], d = DX.findIndex((dx, j) => a + DY[j] * N + dx === b); if (d < 0 || !((ways[2 * a + cr] >> d) & 1)) throw new Error(`stale route cache: ${s} -> ${goal}`); } } // (every step of every answer kept can still be taken,
  if (verify() && ++checks % 20 === 0) checkAll(t); // and every square's bytes, and every patch, are what the map says)
  pathStats.work += r.n; pathStats.reached = r.reached && within;
  return points(t, sx, sy, r.cells, r.reached, tx, ty, crush);
}
// Can a unit standing at (sx, sy) get to (tx, ty) at all? One look, no search (see PATCHES)
export function reachable(t: Terrain, sx: number, sy: number, tx: number, ty: number, crush: boolean) {
  regions(t);
  const cr = crush ? 1 : 0, cx = Math.floor(tx / CELL), cy = Math.floor(ty / CELL), rs = startRegion(Math.floor(sy / CELL) * N + Math.floor(sx / CELL), cr);
  if (rs < 0 || cx < 0 || cy < 0 || cx >= N || cy >= N) return false;
  const gr = reg[cr * NN + cy * N + cx];
  return gr >= 0 && comp[cr * RID + gr] === comp[cr * RID + rs];
}
// a route's squares as points to drive to (the last one the exact spot, if it got there), with the corners it can cut cut
function points(t: Terrain, sx: number, sy: number, cells: Int32Array, reached: boolean, tx: number, ty: number, crush: boolean) {
  const pts: [number, number][] = Array.from(cells, (c) => [((c % N) + 0.5) * CELL, (((c / N) | 0) + 0.5) * CELL]);
  if (reached && pts.length) pts[pts.length - 1] = [tx, ty];
  return smooth(t, sx, sy, pts, crush);
}

// SHARED ROUTES. In a crush thousands of units are jostled off their routes, and each used to search the whole way to its
// destination again (a big battle filled its route budget every step with them). Instead a distance map is worked out
// outward from the destination, once, only as far as anyone has needed so far, and kept: a unit anywhere it covers reads
// its way there off the map. A unit's own spot in its group differs from its neighbours', so the map is for the area round
// it (a block of AREA by AREA squares: a group shares a map or two); the last stretch is the unit's own. Same costs and steps as the search above, so the same
// kinds of routes: by road where it's quicker, round trees unless it crushes them, off the walls.
const AREA = 8, FIELDS = 24, CROWD = 8; // CROWD: asks for an area before it gets a map (fewer are searched the old way)
const demand = new Map<number, number>(); // asks so far for each area without a map
type Field = { goal: number; cr: number; ver: number; dist: Float32Array; next: Int32Array; closed: Uint8Array; hI: Int32Array; hF: Float64Array; len: number; x0: number; y0: number; x1: number; y1: number; used: number; done: boolean };
const fields = new Map<number, Field>(), spare: Field[] = [];
let fieldsOf: Terrain | null = null, fieldUse = 0;
// The area a destination belongs to: the middle square of its block, if anything can stand there, else the spot's own square
export function areaOf(t: Terrain, gx: number, gy: number, crush: boolean) {
  const cx = Math.floor(gx / CELL), cy = Math.floor(gy / CELL), ax = Math.min(N - 1, cx - (cx % AREA) + (AREA >> 1)), ay = Math.min(N - 1, cy - (cy % AREA) + (AREA >> 1));
  return t.open(ax, ay, crush) ? ay * N + ax : cy * N + cx;
}
// The way from (sx, sy) to the area round (gx, gy), as points ending at (gx, gy); 'wait' if the map hasn't reached it within
// the work allowed (it carries on from there next time); null if the area has no map yet or the map can't reach it (search the old way)
export const sharedPath = timed(sharedPathRaw);
function sharedPathRaw(t: Terrain, sx: number, sy: number, gx: number, gy: number, crush: boolean, work: number): [number, number][] | 'wait' | null {
  const c = codes(t), s = Math.floor(sy / CELL) * N + Math.floor(sx / CELL), goal = areaOf(t, gx, gy, crush), cr = crush ? 1 : 0;
  pathStats.instead = null;
  if (fieldsOf !== t) { fields.clear(); demand.clear(); fieldsOf = t; }
  let f = fields.get(goal * 2 + cr);
  if (f && f.ver !== t.ver) { // the ground has changed since: the map stands unless ground it has read got harder to cross (trees
    // knocked flat, which battles do all the time, only open new ways: its routes are still good, if not always the shortest)
    for (let k = hard.length - 5; k >= 0 && hard[k + 4] >= f.ver; k -= 5) if (hard[k] <= f.x1 && hard[k + 2] >= f.x0 && hard[k + 1] <= f.y1 && hard[k + 3] >= f.y0) { fields.delete(goal * 2 + cr); spare.push(f); f = undefined; break; }
    if (f) f.ver = t.ver;
  }
  if (!f) { // a map only pays where many are headed: spreading out every way costs more than one search heading straight there
    const k = goal * 2 + cr, n = (demand.get(k) ?? 0) + 1;
    if (demand.size > 1000) demand.clear();
    demand.set(k, n);
    if (n < CROWD) return null;
    f = newField(t, goal, cr);
  }
  f.used = ++fieldUse;
  if (!f.closed[s]) pathStats.work += settle(f, c, s, work);
  if (!f.closed[s]) { if (f.done) return null; return 'wait'; }
  if (verify()) for (let k = s; k !== goal; k = f.next[k]) { const n = f.next[k], d = DX.findIndex((dx, j) => k + DY[j] * N + dx === n); if (d < 0 || !((ways[2 * k + cr] >> d) & 1)) throw new Error(`shared route through blocked ground: ${s} -> ${goal}`); } // (every step of a kept map's route can still be taken)
  let steps = 0;
  for (let k = s; k !== goal; k = f.next[k]) steps++;
  const cells = new Int32Array(steps);
  for (let k = f.next[s], i = 0; i < steps; k = f.next[k], i++) cells[i] = k;
  pathStats.reached = true;
  const pts = points(t, sx, sy, cells, false, gx, gy, crush);
  pts.push([gx, gy]); // (then on to its own spot)
  return pts;
}
function newField(t: Terrain, goal: number, cr: number, keep = true): Field {
  if (keep && fields.size >= FIELDS) { let old: Field | null = null; for (const f of fields.values()) if (!old || f.used < old.used) old = f; fields.delete(old!.goal * 2 + old!.cr); spare.push(old!); } // (the one used longest ago makes way)
  const NN = N * N, f = (keep && spare.pop()) || { goal, cr, ver: 0, dist: new Float32Array(NN), next: new Int32Array(NN), closed: new Uint8Array(NN), hI: new Int32Array(1 << 12), hF: new Float64Array(1 << 12), len: 0, x0: 0, y0: 0, x1: 0, y1: 0, used: 0, done: false };
  f.goal = goal; f.cr = cr; f.ver = t.ver; f.dist.fill(Infinity); f.closed.fill(0); f.done = false;
  f.dist[goal] = 0; f.next[goal] = -1; f.hI[0] = goal; f.hF[0] = 0; f.len = 1;
  const gx = goal % N, gy = (goal / N) | 0; f.x0 = gx - 2; f.x1 = gx + 2; f.y0 = gy - 2; f.y1 = gy + 2;
  if (keep) fields.set(goal * 2 + cr, f);
  return f;
}
// Works the map outward (cheapest first) until square s is settled, the work runs out, or there's nowhere left to go;
// returns the squares settled. A square's way onward is the neighbour it was reached from (the step a unit takes from it).
function settle(f: Field, c: Uint8Array, s: number, work: number) {
  const { dist, next, closed } = f; let hI = f.hI, hF = f.hF, len = f.len, n = 0;
  while (len && !closed[s] && n < work) {
    const cur = hI[0];
    if (--len) { const li = hI[len], lf = hF[len]; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k, mf = lf; if (l < len && hF[l] < mf) { m = l; mf = hF[l]; } if (r < len && hF[r] < mf) m = r; if (m === k) break; hI[k] = hI[m]; hF[k] = hF[m]; k = m; } hI[k] = li; hF[k] = lf; }
    if (closed[cur]) continue;
    closed[cur] = 1; n++;
    const cx = cur % N, cy = (cur / N) | 0;
    if (cx - 2 < f.x0) f.x0 = cx - 2; if (cx + 2 > f.x1) f.x1 = cx + 2; if (cy - 2 < f.y0) f.y0 = cy - 2; if (cy + 2 > f.y1) f.y1 = cy + 2; // (what it has read: its neighbours, and theirs)
    const dc = dist[cur], land = c[cur] & 15;
    for (let d = 0; d < 8; d++) { // each square that could step here: the step from a to cur goes way d
      const ax = cx - DX[d], ay = cy - DY[d]; if (ax < 0 || ay < 0 || ax >= N || ay >= N) continue;
      const a = ay * N + ax; if (closed[a] || !((ways[2 * a + f.cr] >> d) & 1)) continue;
      const nd = dc + STEP_COST[(d << 4) | land];
      if (nd < dist[a]) {
        dist[a] = nd; next[a] = cur;
        if (len === hI.length) { const i2 = new Int32Array(len * 2), f2 = new Float64Array(len * 2); i2.set(hI); f2.set(hF); hI = f.hI = i2; hF = f.hF = f2; }
        let k = len++; while (k > 0) { const p = (k - 1) >> 1; if (hF[p] <= nd) break; hI[k] = hI[p]; hF[k] = hF[p]; k = p; } hI[k] = a; hF[k] = nd;
      }
    }
  }
  f.len = len; if (!len) f.done = true;
  return n;
}

// What a search needs to know about each square, in one byte (read eight times a square visited; the five tables it
// comes from cost five reads): 1 no way in (off the playable ground, rock, water or a building), 2 trees, 4 road or bridge,
// 8 beside a building, and its height times 16. Made once for a map, then kept up to date from t.changes.
let code = new Uint8Array(0), codeOf: Terrain | null = null, codeVer = 0, checks = 0;
// And the ways out of each square, a bit for each of the eight (DX/DY's order), for walkers then for tree-crushers: a step
// is open onto a way in (off the grid reads undefined) with no trees unless it crushes them, and no more than one step up or
// down; a diagonal needs both of its sides open too. Kept with the codes, as each depends on its neighbours' codes.
let ways = new Uint8Array(0);
let hard: number[] = []; // changes that made ground harder to cross: x0, y0, x1, y1 and the change's number, five each (see sharedPath)
function waysAt(c: Uint8Array, i: number, crush: boolean) {
  const e = c[i] >> 4, step = (j: number) => { const cj = c[j]; return cj !== undefined && !(cj & 1) && (crush || !(cj & 2)) && Math.abs(e - (cj >> 4)) <= 1; };
  const up = step(i - N), down = step(i + N), left = step(i - 1), right = step(i + 1);
  // (a corner's two sides must be within a step of the far corner too, so a step one way can always be taken back: the
  // patches below join both ways or not at all)
  const near = (j: number, a: number, b: number) => { const ej = c[j] >> 4; return Math.abs(ej - (c[a] >> 4)) <= 1 && Math.abs(ej - (c[b] >> 4)) <= 1; };
  return (up && left && step(i - N - 1) && near(i - N - 1, i - N, i - 1) ? 1 : 0) | (up ? 2 : 0) | (up && right && step(i - N + 1) && near(i - N + 1, i - N, i + 1) ? 4 : 0) | (left ? 8 : 0) | (right ? 16 : 0)
    | (down && left && step(i + N - 1) && near(i + N - 1, i + N, i - 1) ? 32 : 0) | (down ? 64 : 0) | (down && right && step(i + N + 1) && near(i + N + 1, i + N, i + 1) ? 128 : 0);
}
function codeAt(t: Terrain, inside: Uint8Array, i: number) {
  const ty = t.type[i], occ = t.occupied;
  return (!inside[i] || ty === 6 || ty === 3 || occ[i] ? 1 : 0) | (t.forest[i] ? 2 : 0) | (ty === 7 || ty === 4 ? 4 : 0) | (occ[i + 1] || occ[i - 1] || occ[i + N] || occ[i - N] ? 8 : 0) | (t.elev[i] << 4); // (6 rock, 3 water, 7 road, 4 bridge)
}
function codes(t: Terrain) {
  const inside = insideMask(), NN = N * N;
  if (codeOf !== t) {
    code = new Uint8Array(NN); for (let i = 0; i < NN; i++) code[i] = codeAt(t, inside, i);
    ways = new Uint8Array(2 * NN); for (let i = 0; i < NN; i++) { ways[2 * i] = waysAt(code, i, false); ways[2 * i + 1] = waysAt(code, i, true); }
    codeOf = t; codeVer = t.ver; hard = []; regOf = null;
  }
  const ch = t.changes;
  for (let k = codeVer * 4; k < ch.length; k += 4) { // each changed square, and its four neighbours (beside a building or not)
    const x0 = Math.max(0, ch[k]), y0 = Math.max(0, ch[k + 1]), x1 = Math.min(N - 1, ch[k + 2]), y1 = Math.min(N - 1, ch[k + 3]);
    let harder = false; // (for the shared maps: only ground that got harder to cross spoils one)
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (const i of [y * N + x, y * N + x - 1, y * N + x + 1, (y - 1) * N + x, (y + 1) * N + x]) if (i >= 0 && i < NN) {
      const was = code[i], now = codeAt(t, inside, i); code[i] = now;
      if (now !== was && ((now & 1 && !(was & 1)) || (now & 2 && !(was & 2)) || (was & 4 && !(now & 4)) || (now & 8 && !(was & 8)) || now >> 4 !== was >> 4)) harder = true; // walled off, trees grown, road lost, a building beside, a height changed
    }
    if (harder) hard.push(x0, y0, x1, y1, k / 4);
    for (let y = y0 - 2; y <= y1 + 2; y++) for (let i = Math.max(0, y * N + x0 - 2); i <= Math.min(NN - 1, y * N + x1 + 2); i++) { ways[2 * i] = waysAt(code, i, false); ways[2 * i + 1] = waysAt(code, i, true); } // and the ways out of every square two around (along the rows, so a square at a row's end, whose neighbour across the edge is the next row's first, is caught too)
    for (let by = Math.max(0, ((y0 - 3) / S) | 0); by <= Math.min(SW - 1, ((y1 + 3) / S) | 0); by++) for (let bx = 0; bx < SW; bx++) if (bx * S <= x1 + 3 && bx * S + S > x0 - 3) dirty.add(by * SW + bx); // (and the blocks those squares lie in: see regions; every column for a box that wraps a row's end)
  }
  codeVer = t.ver;
  return code;
}

// PATCHES. The map in blocks of S by S squares, and in each block the patches of ground that join up inside it (by the steps
// above: from anywhere on a patch a unit can reach all of it without leaving the block). Patches in neighbouring blocks join
// where a step crosses between them, and every patch knows the group of patches it joins up with across the whole map. So:
// whether a spot can be reached at all is one look (no search for the impossible), and a search first finds its way from
// patch to patch, a few hundred steps, then searches only the squares of the patches on that way and their neighbours
// (in a maze of cliffs and rivers the old search filled every dead end on its way). Kept up to date block by block from t.changes.
const S = 16, SW = Math.ceil(N / S), LOC = 256, RID = SW * SW * LOC, NN = N * N; // a patch's number: its block * LOC + its number in the block
const reg = new Int32Array(2 * NN).fill(-1); // each square's patch, walkers then tree-crushers (-1: no way in)
const nLoc = new Int32Array(2 * SW * SW); // patches in each block
const rx = new Float64Array(2 * RID), ry = new Float64Array(2 * RID), rk = new Float64Array(2 * RID); // each patch's middle, in squares, and what a step on it costs on average (trees cost, roads save: see STEP_COST)
const comp = new Int32Array(2 * RID); // the group each patch joins up with
const links: Int32Array[] = []; // for each block (walkers' then crushers'), the steps out of its patches: from-patch, to-patch pairs, each once
let regOf: Terrain | null = null;
const dirty = new Set<number>();
const bq = new Int32Array(S * S);
function label(b: number, cr: number) { // a block's patches, afresh
  const x0 = (b % SW) * S, y0 = ((b / SW) | 0) * S, x1 = Math.min(N, x0 + S), y1 = Math.min(N, y0 + S), o = cr * NN, base = b * LOC;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) reg[o + y * N + x] = -1;
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * N + x; if (reg[o + i] >= 0 || code[i] & 1 || (!cr && code[i] & 2)) continue;
    const id = base + Math.min(n, LOC - 1); n++; // (a block can't hold more than half its squares as patches: LOC is room enough)
    let h = 0, e = 0, sx = 0, sy = 0, sk = 0; bq[e++] = i; reg[o + i] = id;
    while (h < e) {
      const c = bq[h++], cx = c % N, cy = (c / N) | 0, w = ways[2 * c + cr]; sx += cx; sy += cy; sk += STEP_COST[16 | (code[c] & 15)]; // (a straight step onto it)
      for (let d = 0; d < 8; d++) { if (!((w >> d) & 1)) continue; const nx = cx + DX[d], ny = cy + DY[d]; if (nx < x0 || ny < y0 || nx >= x1 || ny >= y1) continue; const j = ny * N + nx; if (reg[o + j] < 0) { reg[o + j] = id; bq[e++] = j; } }
    }
    rx[cr * RID + id] = sx / e + 0.5; ry[cr * RID + id] = sy / e + 0.5; rk[cr * RID + id] = sk / e;
  }
  nLoc[cr * SW * SW + b] = Math.min(n, LOC);
}
function link(b: number, cr: number) { // the steps out of a block's patches into its neighbours'
  const x0 = (b % SW) * S, y0 = ((b / SW) | 0) * S, x1 = Math.min(N, x0 + S), y1 = Math.min(N, y0 + S), o = cr * NN, pairs: number[] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (x !== x0 && y !== y0 && x !== x1 - 1 && y !== y1 - 1) continue; // (only the edge squares can step out)
    const i = y * N + x, a = reg[o + i], w = ways[2 * i + cr]; if (a < 0) continue;
    for (let d = 0; d < 8; d++) { if (!((w >> d) & 1)) continue; const nx = x + DX[d], ny = y + DY[d]; if (nx >= x0 && ny >= y0 && nx < x1 && ny < y1) continue; const z = reg[o + ny * N + nx]; if (z >= 0) pairs.push(a * RID + z); }
  }
  pairs.sort((p, q) => p - q);
  const out: number[] = []; for (let k = 0; k < pairs.length; k++) if (!k || pairs[k] !== pairs[k - 1]) out.push(Math.floor(pairs[k] / RID), pairs[k] % RID);
  links[cr * SW * SW + b] = Int32Array.from(out);
}
const uf = new Int32Array(RID);
function groups(cr: number) { // which patches join up across the map (joining every linked pair)
  const B = SW * SW, find = (a: number) => { while (uf[a] !== a) { uf[a] = uf[uf[a]]; a = uf[a]; } return a; };
  for (let b = 0; b < B; b++) for (let l = 0; l < nLoc[cr * B + b]; l++) uf[b * LOC + l] = b * LOC + l;
  for (let b = 0; b < B; b++) { const L = links[cr * B + b]; for (let k = 0; k < L.length; k += 2) { const p = find(L[k]), q = find(L[k + 1]); if (p !== q) uf[Math.max(p, q)] = Math.min(p, q); } }
  for (let b = 0; b < B; b++) for (let l = 0; l < nLoc[cr * B + b]; l++) comp[cr * RID + b * LOC + l] = find(b * LOC + l);
}
function regions(t: Terrain) {
  codes(t);
  const B = SW * SW;
  if (regOf !== t) { for (const cr of [0, 1]) { for (let b = 0; b < B; b++) label(b, cr); for (let b = 0; b < B; b++) link(b, cr); groups(cr); } regOf = t; dirty.clear(); return; }
  if (!dirty.size) return;
  const re = new Set<number>(); // blocks whose steps out need working out again: the changed ones and their neighbours (whose steps lead into them)
  for (const b of dirty) { const bx = b % SW, by = (b / SW) | 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (bx + dx >= 0 && by + dy >= 0 && bx + dx < SW && by + dy < SW) re.add((by + dy) * SW + bx + dx); }
  const order = [...dirty].sort((p, q) => p - q), around = [...re].sort((p, q) => p - q); // (in a fixed order: the same patches come out on every device)
  for (const cr of [0, 1]) { for (const b of order) label(b, cr); for (const b of around) link(b, cr); groups(cr); }
  dirty.clear();
}
// the patch a unit on square s starts from: its own, or (pushed onto a square with no way in) the first it can step onto
function startRegion(s: number, cr: number) {
  const r = reg[cr * NN + s]; if (r >= 0) return r;
  const w = ways[2 * s + cr], x = s % N, y = (s / N) | 0;
  for (let d = 0; d < 8; d++) if ((w >> d) & 1) { const z = reg[cr * NN + (y + DY[d]) * N + x + DX[d]]; if (z >= 0) return z; }
  return -1;
}
// the square nearest (cx, cy) on a patch of group g: ring by ring outward, and once one has turned up, on to the ring where
// none nearer could be (a square straight across is nearer than one on a ring's corner)
function nearestIn(cx: number, cy: number, cr: number, g: number) {
  let best = -1, bd = Infinity;
  for (let r = 1; r < N && r * r < bd; r++) {
    for (let dy = -r; dy <= r; dy++) { const y = cy + dy; if (y < 0 || y >= N) continue; const step = Math.abs(dy) === r ? 1 : 2 * r;
      for (let dx = -r; dx <= r; dx += step) { const x = cx + dx; if (x < 0 || x >= N) continue; const z = reg[cr * NN + y * N + x]; if (z < 0 || comp[cr * RID + z] !== g) continue; const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = y * N + x; } } }
  }
  return best >= 0 ? best : cy * N + cx;
}
// The patches a search from patch a to patch z may enter: every patch on some way from a to z no more than a third longer
// than the best (counted patch to patch, each step the distance between their middles at what a step costs there). Worked
// out from both ends, outward from z until a is reached and on to that bound, then outward from a: a patch is in when the
// two add up to no more than the bound. False if a can't reach z.
const onWay = new Uint32Array(2 * RID), dA = new Float64Array(2 * RID), dZ = new Float64Array(2 * RID), sA = new Uint32Array(2 * RID), sZ = new Uint32Array(2 * RID), fA = new Uint32Array(2 * RID), fZ = new Uint32Array(2 * RID);
let okGen = 0, rGen = 0, rhI = new Int32Array(1 << 10), rhF = new Float64Array(1 << 10);
const SLACK = 1.33;
// Dijkstra over patches from src, settling every patch that costs no more than bound (or, with stop, until stop is
// settled and then on to stop's cost times SLACK); returns stop's cost, or Infinity
function spread(src: number, cr: number, d: Float64Array, seen: Uint32Array, done: Uint32Array, gn: number, bound: number, stop: number) {
  const o = cr * RID, B = SW * SW;
  let len = 1; rhI[0] = src; rhF[0] = 0; seen[o + src] = gn; d[o + src] = 0;
  let got = Infinity, n = 0;
  while (len) {
    const cur = rhI[0], cd = rhF[0];
    if (--len) { const li = rhI[len], lf = rhF[len]; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k, mf = lf; if (l < len && rhF[l] < mf) { m = l; mf = rhF[l]; } if (r < len && rhF[r] < mf) m = r; if (m === k) break; rhI[k] = rhI[m]; rhF[k] = rhF[m]; k = m; } rhI[k] = li; rhF[k] = lf; }
    if (done[o + cur] === gn) continue;
    if (cd > bound) break;
    done[o + cur] = gn; n++;
    if (cur === stop) { got = cd; bound = cd * SLACK + 4; }
    const L = links[cr * B + ((cur / LOC) | 0)], cx = rx[o + cur], cy = ry[o + cur], kc = rk[o + cur];
    for (let k = 0; k < L.length; k += 2) {
      if (L[k] !== cur) continue;
      const nb = L[k + 1]; if (done[o + nb] === gn) continue;
      const dx = Math.abs(rx[o + nb] - cx), dy = Math.abs(ry[o + nb] - cy), nc = cd + (Math.max(dx, dy) + 0.414 * Math.min(dx, dy)) * (kc + rk[o + nb]) * 0.5; // (half the way over each)
      if (seen[o + nb] !== gn || nc < d[o + nb]) {
        seen[o + nb] = gn; d[o + nb] = nc;
        if (len === rhI.length) { const i2 = new Int32Array(len * 2), f2 = new Float64Array(len * 2); i2.set(rhI); f2.set(rhF); rhI = i2; rhF = f2; }
        let k2 = len++; while (k2 > 0) { const p = (k2 - 1) >> 1; if (rhF[p] <= nc) break; rhI[k2] = rhI[p]; rhF[k2] = rhF[p]; k2 = p; } rhI[k2] = nb; rhF[k2] = nc;
      }
    }
  }
  pathStats.work += n;
  return got;
}
function corridor(a: number, z: number, cr: number) {
  const gn = ++rGen, o = cr * RID, B = SW * SW;
  const best = spread(z, cr, dZ, sZ, fZ, gn, Infinity, a);
  if (best === Infinity) return false;
  const bound = best * SLACK + 4;
  spread(a, cr, dA, sA, fA, gn, bound, -1);
  okGen++;
  for (let b = 0; b < B; b++) for (let l = 0, n = nLoc[cr * B + b]; l < n; l++) { const r = b * LOC + l; if (fA[o + r] === gn && fZ[o + r] === gn && dA[o + r] + dZ[o + r] <= bound) onWay[o + r] = okGen; }
  return true;
}
// every patch as a fresh look at the map would make it (the simulator's --check, with the square codes)
function checkAll(t: Terrain) {
  const c = codes(t), inside = insideMask();
  for (let i = 0; i < NN; i++) if (c[i] !== codeAt(t, inside, i) || ways[2 * i] !== waysAt(c, i, false) || ways[2 * i + 1] !== waysAt(c, i, true)) throw new Error(`stale square code: ${i}`);
  regions(t);
  const keep = Int32Array.from(reg), keepC = Int32Array.from(comp), keepL = links.map((l) => l.join());
  for (const cr of [0, 1]) { for (let b = 0; b < SW * SW; b++) label(b, cr); for (let b = 0; b < SW * SW; b++) link(b, cr); groups(cr); }
  for (let i = 0; i < 2 * NN; i++) if (keep[i] !== reg[i] || (reg[i] >= 0 && keepC[(i >= NN ? RID : 0) + keep[i]] !== comp[(i >= NN ? RID : 0) + reg[i]])) throw new Error(`stale patch: ${i % NN}`);
  if (links.some((l, k) => l.join() !== keepL[k])) throw new Error('stale patch links');
}

// the squares from the start (not included) to the goal or the nearest it got, how many squares it looked at, and the box of
// ground it read (the squares it looked at, and two more all round: their neighbours, and theirs for keeping off walls) as of t.ver
type Found = { cells: Int32Array; n: number; reached: boolean; ver: number; x0: number; y0: number; x1: number; y1: number };
const cache = new Map<number, Found>();
let cacheOf: Terrain | null = null;

// A* from square s toward goal, looking at no more than maxNodes squares. Written out in one loop over typed arrays
// (it visits millions of squares in a match): the open list is a binary heap, entries moved along a hole; a square's
// neighbours are taken row above, own row, row below, each left to right (the order breaks ties between equal routes)
const DX = [-1, 0, 1, -1, 1, -1, 0, 1], DY = [-1, -1, -1, 0, 0, 1, 1, 1];
// the cost of a step, by its way (DX/DY) and the code of the square it lands on (a table, worked out once: the sums in branches were a fifth of the search):
// roads are quicker, so routes prefer them; trees cost; and a square beside a building costs a little: routes keep some room from walls, down the middle of a gap
const STEP_COST = new Float64Array(8 * 16).map((_, k) => { const d = k >> 4, cn = k & 15; return (DX[d] && DY[d] ? 1.414 : 1) * (cn & 4 ? 0.75 : 1) + (cn & 2 ? 3 : 0) + (cn & 8 ? 0.6 : 0); });
function search(t: Terrain, s: number, goal: number, tcx: number, tcy: number, crush: boolean, maxNodes: number, rs: number): Found {
  const gn = ++gen;
  const c = codes(t);
  const cr0 = crush ? 1 : 0, oR = cr0 * RID, oN = cr0 * NN, only = corridor(rs, reg[oN + goal], cr0); // (only: keep to the patches on the way)
  // close to the true distance, so the search heads for the goal without wandering
  const H = (x: number, y: number) => { const dx = Math.abs(x - tcx), dy = Math.abs(y - tcy); return (Math.max(dx, dy) + 0.414 * Math.min(dx, dy)) * 0.95; };
  const cr = crush ? 1 : 0;
  let hI = heapI, hF = heapF, len = 0;
  const scx = s % N, scy = (s / N) | 0;
  seen[4 * s] = gn; from[4 * s + 1] = -1; seen[4 * s + 2] = 0; costTo[4 * s + 3] = 0;
  hI[0] = s; hF[0] = H(scx, scy); len = 1;
  let best = s, bestH = Infinity, n = 0, x0 = scx, y0 = scy, x1 = scx, y1 = scy;
  while (len && n < maxNodes) { // a fresh order searches far enough to find the way off a plateau or round a long wall; a quick re-plan on the move searches less
    const cur = hI[0];
    if (--len) { // pop
      const li = hI[len], lf = hF[len];
      let k = 0;
      for (;;) { const l = 2 * k + 1, r = l + 1; let m = k, mf = lf; if (l < len && hF[l] < mf) { m = l; mf = hF[l]; } if (r < len && hF[r] < mf) m = r; if (m === k) break; hI[k] = hI[m]; hF[k] = hF[m]; k = m; }
      hI[k] = li; hF[k] = lf;
    }
    if (seen[4 * cur + 2]) continue;
    seen[4 * cur + 2] = 1; n++;
    const cx = cur % N, cy = (cur / N) | 0;
    if (cx < x0) x0 = cx; else if (cx > x1) x1 = cx;
    if (cy < y0) y0 = cy; else if (cy > y1) y1 = cy;
    const rc = reg[oN + cur], h = only && rc >= 0 ? dZ[oR + rc] * 1024 + H(cx, cy) : H(cx, cy) + 1e7; // (cut short, it gets as far along the way as the patches count it, then as near: the square nearest as the crow flies was often up a dead end)
    if (h < bestH) { bestH = h; best = cur; }
    if (cur === goal) break;
    const ok = ways[2 * cur + cr];
    const gc = costTo[4 * cur + 3];
    for (let d = 0; d < 8; d++) {
      if (!((ok >> d) & 1)) continue;
      const dx = DX[d], dy = DY[d], ni = cur + dy * N + dx, r = 4 * ni;
      if (only && onWay[oR + reg[oN + ni]] !== okGen) continue;
      if (seen[r] !== gn) { seen[r] = gn; costTo[r + 3] = 1e9; from[r + 1] = -1; seen[r + 2] = 0; }
      else if (seen[r + 2]) continue;
      const cost = STEP_COST[(d << 4) | (c[ni] & 15)];
      if (gc + cost < costTo[r + 3]) { // push
        costTo[r + 3] = gc + cost; from[r + 1] = cur;
        const f = costTo[r + 3] + H(cx + dx, cy + dy);
        if (len === hI.length) { grow(); hI = heapI; hF = heapF; }
        let k = len++;
        while (k > 0) { const p = (k - 1) >> 1; if (hF[p] <= f) break; hI[k] = hI[p]; hF[k] = hF[p]; k = p; }
        hI[k] = ni; hF[k] = f;
      }
    }
  }
  let steps = 0; // the way back from where it got to, counted, then written in order (Int32Array.from on a list was a fifth of the search)
  for (let c = best; c !== s && c !== -1; c = from[4 * c + 1]) steps++;
  const cells = new Int32Array(steps);
  for (let c = best, k = steps; c !== s && c !== -1; c = from[4 * c + 1]) cells[--k] = c;
  return { cells, n, reached: best === goal, ver: t.ver, x0: x0 - 2, y0: y0 - 2, x1: x1 + 2, y1: y1 + 2 };
}

// Skip waypoints we can drive straight past.
function smooth(t: Terrain, sx: number, sy: number, p: [number, number][], crush: boolean) {
  if (p.length < 3) return p;
  const out: [number, number][] = [];
  let ax = sx, ay = sy, i = 0;
  while (i < p.length) {
    let j = Math.min(p.length - 1, i + 10);
    while (j > i && !clear(t, ax, ay, p[j][0], p[j][1], crush, 7)) j--; // as wide as a vehicle: a short cut that clips a corner isn't one
    out.push(p[j]); [ax, ay] = p[j]; i = j + 1;
  }
  return out;
}

export function clear(t: Terrain, ax: number, ay: number, bx: number, by: number, crush: boolean, r = 0): boolean {
  if (r) { const d = dm.hypot(bx - ax, by - ay) || 1, ox = (-(by - ay) / d) * r, oy = ((bx - ax) / d) * r; if (!clear(t, ax + ox, ay + oy, bx + ox, by + oy, crush) || !clear(t, ax - ox, ay - oy, bx - ox, by - oy, crush)) return false; } // (the way is checked down both sides as well as the middle)
  const steps = Math.ceil(dm.hypot(bx - ax, by - ay) / (CELL / 3));
  let pcx = Math.floor(ax / CELL), pcy = Math.floor(ay / CELL);
  for (let k = 1; k <= steps; k++) {
    const cx = Math.floor((ax + ((bx - ax) * k) / steps) / CELL), cy = Math.floor((ay + ((by - ay) * k) / steps) / CELL);
    if (cx === pcx && cy === pcy) continue;
    if (!t.pass(pcx, pcy, cx, cy, crush)) return false;
    pcx = cx; pcy = cy;
  }
  return true;
}

// A route that keeps to the road: a breadth-first walk over the squares road(x, y) allows (a town's streets), corner to
// corner only where both sides are road too, returned as the squares where it turns. Empty if the road doesn't join.
export function roadRoute(t: Terrain, sx: number, sy: number, tx: number, ty: number, road: (x: number, y: number) => boolean): [number, number][] {
  const s = t.idx(Math.floor(sx / CELL), Math.floor(sy / CELL)), g = t.idx(Math.floor(tx / CELL), Math.floor(ty / CELL));
  const from = new Map<number, number>([[s, -1]]), q = [s];
  for (let k = 0; k < q.length && !from.has(g); k++) {
    const i = q[k], x = i % N, y = (i / N) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = x + dx, ny = y + dy, j = t.idx(nx, ny);
      if (from.has(j) || !road(nx, ny) || (dx && dy && !(road(x + dx, y) && road(x, y + dy)))) continue;
      from.set(j, i); q.push(j);
    }
  }
  if (!from.has(g) || s === g) return [];
  const cells: number[] = []; for (let i = g; i !== s; i = from.get(i)!) cells.push(i);
  cells.reverse();
  const pt = (i: number): [number, number] => [(i % N + 0.5) * CELL, (((i / N) | 0) + 0.5) * CELL];
  return cells.filter((c, k) => k === cells.length - 1 || cells[k + 1] - c !== c - (k ? cells[k - 1] : s)).map(pt); // keep only the turns (and the end)
}
(globalThis as { __path?: unknown }).__path = { stats: pathStats, findPath, corridor, regions, reg, comp, nLoc, links, startRegion, search: (...a: unknown[]) => (search as (...b: unknown[]) => unknown)(...a), RID, SW };
