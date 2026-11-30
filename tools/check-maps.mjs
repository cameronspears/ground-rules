// The "does this map make sense?" checker. Builds many random maps and tests each against rules
// that a real landscape obeys; prints every breach with where it is. Run after any map change:
//   node tools/check-maps.mjs [maps=50] [firstSeed=1] [players=2] [kind=roof] [big]
// A clean run prints "0 problems". Rules live in RULES below: add one whenever we find a new kind of
// mistake, so it can never quietly come back.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { bundle, pool, workerCount } from './load.mjs';

const T = { GRASS: 0, DIRT: 1, SCRAP: 2, WATER: 3, BRIDGE: 4, FORD: 5, ROCK: 6, ROAD: 7, FIELD: 8, PAVED: 9 }; // mirrors terrain.ts

const RULES = {
  // no hairline strips of land between two waters (from two drawings of one shore not lining up). Read off the
  // painted ground: land with open water on both sides within 15 pixels, in a run of eight squares or more
  // (natural points, islands and the little curled pockets we like are short or wide; a drawing fault runs along the bank).
  // The citadel's moat is built, not natural: its gates cut the bank on purpose (and an inland sea's causeways are built too)
  'thin strip of land'(t, out) {
    const N = t.N, C = 24; t.prepare(); const G = t.ground, wet = (x, y) => G(x, y) === T.WATER;
    const near = new Uint8Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (t.type[t.idx(x, y)] === T.WATER) for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) if (t.inside(x + k, y + j)) near[t.idx(x + k, y + j)] = 1;
    const hot = new Set();
    for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
      const i = t.idx(cx, cy); if (!near[i] || t.occupied[i] || Math.hypot(cx - (N / 2 - 0.5), cy - (N / 2 - 0.5)) < (t.causeways?.length ? t.N / Math.SQRT2 * 0.2 + 4 : t.island + 6)) continue; let hits = 0;
      for (let sy = 2; sy < C && hits < 3; sy += 4) for (let sx = 2; sx < C; sx += 4) {
        const px = cx * C + sx, py = cy * C + sy, q = G(px, py); if (q === T.WATER || q === T.FORD || q === T.BRIDGE) continue;
        for (const [dx, dy] of [[1, 0], [0, 1], [0.707, 0.707], [0.707, -0.707]]) { let a = 0, b = 0; for (let r = 3; r <= 15; r += 3) { if (!a && wet(px + dx * r, py + dy * r)) a = r; if (!b && wet(px - dx * r, py - dy * r)) b = r; } if (a && b && a + b <= 15) { hits++; break; } }
      }
      if (hits >= 3) hot.add(i);
    }
    t.ground = null;
    const seen = new Set();
    for (const i of hot) { if (seen.has(i)) continue; const comp = [i]; seen.add(i); for (let k = 0; k < comp.length; k++) { const c = comp[k], x = c % N, y = Math.floor(c / N); for (let j = -1; j <= 1; j++) for (let m = -1; m <= 1; m++) { const n = t.idx(x + m, y + j); if (hot.has(n) && !seen.has(n)) { seen.add(n); comp.push(n); } } } if (comp.length >= 8) out.push([i % N, Math.floor(i / N), `a thin strip of land between waters, ${comp.length} squares long`]); }
  },
  // water bends gently: no sharp turns in a river
  'sharp bend in water'(t, out) {
    const bends = (pts, span) => { for (let k = span; k < pts.length - span; k++) { const ax = pts[k][0] - pts[k - span][0], ay = pts[k][1] - pts[k - span][1], bx = pts[k + span][0] - pts[k][0], by = pts[k + span][1] - pts[k][1], c = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1); if (c < Math.cos(Math.PI / 3)) return pts[k]; } return null; };
    for (const rv of t.rivers ?? []) { for (let k = 1; k < rv.length - 1; k++) { const ax = rv[k][0] - rv[k - 1][0], ay = rv[k][1] - rv[k - 1][1], bx = rv[k + 1][0] - rv[k][0], by = rv[k + 1][1] - rv[k][1], c = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1); if (c < Math.cos(Math.PI / 6)) { out.push([Math.round(rv[k][0]), Math.round(rv[k][1]), 'a river corner']); break; } } }
  },
  // fair woods: where woods grow, and how thick, is the same on every side (woods are cover, and a tank must crush every tree)
  'woods not mirrored'(t, out) { const N = t.N, M = t.players > 2 ? (x, y) => [N - 1 - y, x] : (x, y) => [N - 1 - x, N - 1 - y]; let bad = 0, first = null; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const [a, b] = M(x, y), i = t.idx(x, y); if (t.forest[i] !== t.forest[t.idx(a, b)]) { bad++; first ??= [x, y]; } } if (bad) out.push([...first, `${bad} squares of woods differ from their twin`]); },
  // every capturable site can be reached on foot: open ground (no water, trees, rock or building) beside it
  'site no one can reach'(t, out) {
    const CAP = new Set(['townHall', 'fuelDepot', 'motorPool', 'recruitOffice', 'bunker', 'powerPlant', 'commTower', 'repairYard', 'uplink']);
    const sites = t.sites.filter((s) => CAP.has(s.kind));
    for (const s of sites) { let open = 0; for (let y = s.cy - 1; y <= s.cy + s.h; y++) for (let x = s.cx - 1; x <= s.cx + s.w; x++) { if ((x >= s.cx && x < s.cx + s.w && y >= s.cy && y < s.cy + s.h) || !t.inside(x, y)) continue; const i = t.idx(x, y), q = t.type[i]; if (!t.occupied[i] && !t.forest[i] && q !== T.WATER && q !== T.ROCK) open++; } if (open < 2) out.push([s.cx, s.cy, `${s.kind} has ${open} open squares beside it`]); }
  },
  // an army can get from the first base to every other base and to every prize (no map type may wall a side
  // in: not mountains, not sea). Driven as a tank drives (woods can be flattened): no water, rock or buildings, one level a step
  'walled in'(t, out) {
    const N = t.N, seen = new Uint8Array(N * N), near = (x, y) => { for (let r = 0; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (t.open(x + dx, y + dy, true)) return [x + dx, y + dy]; return null; };
    const [sx, sy] = near(...t.bases[0]) ?? [-1, -1]; if (sx < 0) { out.push([...t.bases[0], 'the first base stands on nothing walkable']); return; }
    const q = [t.idx(sx, sy)]; seen[q[0]] = 1;
    while (q.length) { const c = q.pop(), x = c % N, y = (c / N) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, j = ny * N + nx; if (!seen[j] && t.step(x, y, nx, ny, true)) { seen[j] = 1; q.push(j); } } }
    const ok = (cx, cy, w, h) => { for (let y = cy - 2; y <= cy + h + 1; y++) for (let x = cx - 2; x <= cx + w + 1; x++) if (t.inside(x, y) && seen[t.idx(x, y)]) return true; return false; };
    for (const [x, y] of t.bases.slice(1)) if (!ok(x - 2, y - 2, 4, 4)) out.push([x, y, 'a base the first base cannot walk to']);
    const CAP = new Set(['townHall', 'fuelDepot', 'motorPool', 'recruitOffice', 'bunker', 'powerPlant', 'commTower', 'repairYard', 'uplink']); // (every site that can be taken, as the generator's PRIZES)
    for (const s of t.sites) if (CAP.has(s.kind) && !ok(s.cx, s.cy, s.w, s.h)) out.push([s.cx, s.cy, `a ${s.kind} the first base cannot walk to`]);
  },
  // water lies low: no lake, river, shallows or bridge stands on high ground (raised shallows draw as cliffs in the water)
  'raised water'(t, out) { for (let i = 0; i < t.N * t.N; i++) { const q = t.type[i]; if ((q === T.WATER || q === T.FORD || q === T.BRIDGE) && t.elev[i]) { out.push([i % t.N, Math.floor(i / t.N), 'water on raised ground']); return; } } },
  // lakes lie in low ground: most of the land round a lake is at its level, not cliffs
  'lake walled in'(t, out) {
    for (const lk of t.lakes) { let hi = 0, all = 0; for (let a = 0; a < 64; a++) { const an = (a / 64) * Math.PI * 2, x = Math.round(lk[0] + Math.cos(an) * (lk[2] * 1.3)), y = Math.round(lk[1] + Math.sin(an) * (lk[2] * 1.3)); if (!t.inside(x, y)) continue; all++; if (t.elev[t.idx(x, y)] > 0) hi++; } if (hi > all * 0.25) out.push([Math.round(lk[0]), Math.round(lk[1]), `${Math.round((hi / all) * 100)}% of its shore is raised ground`]); }
  },
  // nothing built stands on water, a ford, a bridge or a road
  'building on water or road'(t, out) {
    for (const s of t.sites) for (let y = s.cy; y < s.cy + s.h; y++) for (let x = s.cx; x < s.cx + s.w; x++) {
      const q = t.type[t.idx(x, y)];
      if (q === T.WATER || q === T.FORD || q === T.BRIDGE || q === T.ROAD || q === T.ROCK) out.push([x, y, `${s.kind} on ${Object.keys(T)[q]}`]);
    }
  },
  // nothing stands on the citadel's shore, where the moat is drawn (its true edge wobbles a square either way)
  'building in the moat'(t, out) {
    if (t.moat === false) return; // (a dry map's citadel has no moat)
    const C = t.N / 2 - 0.5;
    for (const s of t.sites) for (const [x, y] of [[s.cx, s.cy], [s.cx + s.w - 1, s.cy], [s.cx, s.cy + s.h - 1], [s.cx + s.w - 1, s.cy + s.h - 1]]) { const d = Math.hypot(x - C, y - C); if (d > t.island - 1.5 && d < t.island + 4.5) { out.push([s.cx, s.cy, `${s.kind} on the moat's edge`]); break; } }
  },
  // buildings don't overlap each other
  'buildings overlap'(t, out) {
    const own = new Map();
    for (const s of t.sites) for (let y = s.cy; y < s.cy + s.h; y++) for (let x = s.cx; x < s.cx + s.w; x++) { const i = t.idx(x, y), o = own.get(i); if (o) out.push([x, y, `${s.kind} over ${o}`]); else own.set(i, s.kind); }
  },
  // a building sits on one level (not half up a cliff)
  'building across a cliff'(t, out) {
    for (const s of t.sites) { const e = new Set(); for (let y = s.cy; y < s.cy + s.h; y++) for (let x = s.cx; x < s.cx + s.w; x++) e.add(t.elev[t.idx(x, y)]); if (e.size > 1) out.push([s.cx, s.cy, s.kind]); }
  },
  // roads belong to the towns: none comes near a base, and every town hall has a street at its door
  'road by a base'(t, out) {
    for (const [bx, by] of t.bases) { let hit = null; for (let y = by - 18; y <= by + 18 && !hit; y++) for (let x = bx - 18; x <= bx + 18; x++) if (t.inside(x, y) && Math.hypot(x - bx, y - by) < 18 && t.type[t.idx(x, y)] === T.ROAD) { hit = [x, y]; break; } if (hit) out.push([...hit, 'a road inside a base']); }
  },
  // roads bend in curves: no corner sharper than 50 degrees along a road
  'sharp turn in road'(t, out) {
    for (const l of t.roadLines) for (let k = 1; k < l.length - 1; k++) { const ax = l[k][0] - l[k - 1][0], ay = l[k][1] - l[k - 1][1], bx = l[k + 1][0] - l[k][0], by = l[k + 1][1] - l[k][1], la = Math.hypot(ax, ay), lb = Math.hypot(bx, by); if (la < 0.05 || lb < 0.05) continue; if ((ax * bx + ay * by) / (la * lb) < Math.cos((50 * Math.PI) / 180)) out.push([Math.round(l[k][0]), Math.round(l[k][1]), 'a sharp corner in a road']); }
  },
  'town without a street'(t, out) {
    for (const s of t.sites) { if (s.kind !== 'townHall') continue; let ok = false; for (let y = s.cy - 4; y <= s.cy + 5 && !ok; y++) for (let x = s.cx - 4; x <= s.cx + 5; x++) if (t.inside(x, y) && t.type[t.idx(x, y)] === T.ROAD) { ok = true; break; } if (!ok) out.push([s.cx, s.cy, 'a town hall with no street by it']); }
  },
  // roads never run through water (only over a bridge or through a ford or gate)
  'road through water'(t, out) {
    for (const l of t.roadLines) for (let k = 1; k < l.length; k++) { const [ax, ay] = l[k - 1], [bx, by] = l[k], n = Math.ceil(Math.hypot(bx - ax, by - ay) * 2); for (let j = 0; j <= n; j++) { const x = Math.round(ax + ((bx - ax) * j) / n), y = Math.round(ay + ((by - ay) * j) / n); if (t.inside(x, y) && t.type[t.idx(x, y)] === T.WATER) { out.push([x, y, 'track in water']); break; } } }
  },
  // no stray specks of water: every pool is a lake, a pond, the river, or part of one
  'stray water'(t, out) {
    const seen = new Uint8Array(t.type.length);
    for (let i = 0; i < t.type.length; i++) {
      if (seen[i] || t.type[i] !== T.WATER) continue;
      const q = [i], comp = []; seen[i] = 1;
      while (q.length) { const c = q.pop(); comp.push(c); const x = c % t.N, y = Math.floor(c / t.N); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (!t.inside(nx, ny)) continue; const j = t.idx(nx, ny); if (!seen[j] && (t.type[j] === T.WATER)) { seen[j] = 1; q.push(j); } } }
      if (comp.length < 9) out.push([comp[0] % t.N, Math.floor(comp[0] / t.N), `a speck of ${comp.length} water squares`]);
    }
  },
  // each lake is one body of water (no second little lake beside it)
  'lake in pieces'(t, out) {
    for (const lk of t.lakes) {
      const start = t.idx(Math.round(lk[0]), Math.round(lk[1])); if (t.type[start] !== T.WATER) continue;
      const seen = new Set([start]), q = [start];
      while (q.length) { const c = q.pop(), x = c % t.N, y = Math.floor(c / t.N); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (!t.inside(nx, ny) || Math.hypot(nx - lk[0], ny - lk[1]) > lk[2] * 2) continue; const j = t.idx(nx, ny); if (!seen.has(j) && t.type[j] === T.WATER) { seen.add(j); q.push(j); } } }
      for (let y = Math.floor(lk[1] - lk[2] * 1.8); y <= lk[1] + lk[2] * 1.8; y++) for (let x = Math.floor(lk[0] - lk[2] * 1.8); x <= lk[0] + lk[2] * 1.8; x++) if (t.inside(x, y) && t.type[t.idx(x, y)] === T.WATER && !seen.has(t.idx(x, y)) && t.riverD?.(x, y) > 6) { out.push([x, y, 'water beside a lake but not part of it']); y = 1e9; break; }
    }
  },
  // three fronts: halfway between each pair of neighbouring bases sits a flank compound (a fuel depot, a repair yard
  // and a power plant on dry land, off the roads), as far from both bases, and the citadel has a wide gate facing it
  'flank compound wrong'(t, out) {
    const C = t.N / 2 - 0.5, adiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b)), ang = (x, y) => Math.atan2(y - C, x - C);
    if (t.flanks?.length !== t.bases.length) { out.push([0, 0, `${t.flanks?.length ?? 0} flank compounds for ${t.bases.length} bases`]); return; }
    for (const [fx, fy] of t.flanks) {
      const x = Math.round(fx), y = Math.round(fy), mine = t.sites.filter((s) => Math.hypot(s.cx + s.w / 2 - 0.5 - fx, s.cy + s.h / 2 - 0.5 - fy) < 10);
      for (const kind of ['fuelDepot', 'repairYard', 'powerPlant']) if (!mine.some((s) => s.kind === kind)) out.push([x, y, `no ${kind} in the flank compound`]);
      for (const s of mine) for (let yy = s.cy - 1; yy <= s.cy + s.h; yy++) for (let xx = s.cx - 1; xx <= s.cx + s.w; xx++) if (t.inside(xx, yy) && t.type[t.idx(xx, yy)] === T.ROAD) { out.push([xx, yy, `a road through the flank compound (by its ${s.kind})`]); yy = 1e9; break; }
      const d = t.bases.map(([bx, by]) => Math.hypot(bx - fx, by - fy)).sort((p, q) => p - q);
      if (d[1] - d[0] > 2) out.push([x, y, `the flank compound is ${(d[1] - d[0]).toFixed(1)} squares nearer one base than the other`]);
      const fa = ang(fx, fy), g = t.gates.filter((g) => Math.abs(adiff(g, fa)) < 0.7).sort((p, q) => Math.abs(adiff(p, fa)) - Math.abs(adiff(q, fa)))[0];
      if (t.causeways?.length || t.moat === false) continue; // (an inland sea's citadel is reached by its causeways alone; a dry map's has no moat to cross)
      if (g === undefined) { out.push([x, y, 'no citadel gate faces this flank']); continue; }
      const r = t.island + 1.5, ford = (a) => t.type[t.idx(Math.round(C + Math.cos(a) * r), Math.round(C + Math.sin(a) * r))] === T.FORD; let lo = 0, hi = 0; // the shallows' width across the moat, along its middle
      if (ford(g)) { while (lo < 3 && ford(g - lo - 0.01)) lo += 0.01; while (hi < 3 && ford(g + hi + 0.01)) hi += 0.01; }
      if ((lo + hi) * r < 5) out.push([x, y, `the citadel's gate facing this flank is ${((lo + hi) * r).toFixed(1)} squares wide`]);
    }
  },
  // everything is on the playable ground (the diamond that shows as the screen's rectangle): nothing built, grown,
  // or dug off it, and bases, sites, villages and flank compounds well in from its edge
  'off the map'(t, out) {
    const N = t.N;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { if (t.inside(x, y)) continue; const i = t.idx(x, y); if (t.occupied[i] || t.forest[i] || t.scrap[i] || t.elev[i] || t.type[i] !== T.GRASS) { out.push([x, y, 'something off the map']); return; } }
    for (const [x, y] of t.bases) if (t.edge(x, y) < 14) out.push([x, y, `a base ${t.edge(x, y).toFixed(1)} squares from the edge`]);
    for (const s of t.sites) if (t.edge(s.cx + s.w / 2, s.cy + s.h / 2) < 4) out.push([s.cx, s.cy, `a ${s.kind} at the very edge`]);
    for (const [x, y] of t.villages) if (t.edge(x, y) < 6) out.push([Math.round(x), Math.round(y), 'a village at the very edge']);
    for (const [x, y] of t.flanks ?? []) if (t.edge(x, y) < 10) out.push([Math.round(x), Math.round(y), 'a flank compound at the very edge']);
  },
  // each bridge's two ends meet a road
  'bridge without road'(t, out) {
    for (const bx of t.bridgeCols ?? []) {
      let y0 = 1e9, y1 = -1; for (let y = 0; y < t.N; y++) if (t.type[t.idx(bx, y)] === T.BRIDGE) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      if (y1 < 0) continue;
      for (const [y, dir] of [[y0, -1], [y1, 1]]) { let ok = false; for (let k = 1; k <= 3 && !ok; k++) for (const x of [bx - 1, bx, bx + 1, bx + 2]) if (t.inside(x, y + dir * k) && t.type[t.idx(x, y + dir * k)] === T.ROAD) ok = true; if (!ok) out.push([bx, y, 'a bridge end with no road']); }
    }
  },
};

// The runner. Each map is built and checked on a worker thread (every core but two), so a sweep of hundreds of maps
// takes a minute or two, not most of an hour. Rules above need know nothing about it.
//   node tools/check-maps.mjs [maps=50] [firstSeed=1] [players=2] [big]   maps firstSeed.. (each seed is 7919 times its
//                                                            number; with big, spread over the whole 64-bit range)
//   node tools/check-maps.mjs sweep [maps=10] [firstSeed]   that many maps of every map type, two- and four-player,
//                                                            from a fresh seed each run unless firstSeed is given
//   node tools/check-maps.mjs seed=123456 [players=4]       one map, every problem on it (each report names this line)
// Add kind=<id> for maps of one type only, players=4, rule=<part of a rule's name> to run only matching rules,
// all to list every problem, times for how long each rule takes. Exits 1 when it finds problems.

// The thin-strip rule asks the painter about the same pixels many times over (each answer is a full blend of the
// squares round it, and nothing keeps it). The answer at a pixel never changes, so each map remembers them here:
// the same answers, several times sooner.
function keepGround(t) {
  const prep = t.prepare;
  t.prepare = function () {
    prep.call(this); const g = this.ground; if (!g) return;
    const tiles = new Map();
    this.ground = (px, py) => {
      px = Math.round(px); py = Math.round(py); if (px < 0 || py < -64 || px >= 65536) return g(px, py);
      const key = ((py + 64) >> 6) * 1024 + (px >> 6); let tile = tiles.get(key); if (!tile) tiles.set(key, (tile = new Int8Array(4096).fill(-1)));
      const k = ((py + 64) & 63) * 64 + (px & 63); let v = tile[k]; if (v < 0) tile[k] = v = g(px, py); return v;
    };
  };
}
// Roughly where a problem is, so a pattern shows (most land by the citadel? at the map's edge?)
const place = (t, x, y) => { const C = t.N / 2 - 0.5; if (!x && !y) return 'whole map'; if (Math.hypot(x - C, y - C) < t.island + 8) return 'by the citadel'; if (t.bases.some(([bx, by]) => Math.hypot(x - bx, y - by) < 20)) return 'by a base'; if (t.edge(x, y) < 8) return 'at the edge'; return 'out in the field'; };

if (!isMainThread) { // a worker: builds and checks one map per message
  const TER = await import(workerData.mod);
  parentPort.on('message', ({ seed, players }) => {
    const r = { seed, players, kind: '', probs: {}, ms: {} }; let t, s0 = performance.now();
    try { t = new TER.Terrain(seed, players); t.N = TER.N; } catch (e) { r.probs['map builds'] = [[0, 0, `the map failed to build: ${e.message}`, 'whole map']]; parentPort.postMessage(r); return; }
    r.ms.build = performance.now() - s0; r.kind = t.kind?.id ?? ""; keepGround(t);
    for (const name of workerData.rules) {
      const out = []; s0 = performance.now();
      try { RULES[name](t, out); } catch (e) { out.push([0, 0, `the rule crashed: ${e.message}`]); }
      r.ms[name] = performance.now() - s0;
      if (out.length) r.probs[name] = out.map(([x, y, m]) => [x, y, m, place(t, x, y)]);
    }
    parentPort.postMessage(r);
  });
} else {
  const argv = process.argv.slice(2), opt = Object.fromEntries(argv.filter((a) => a.includes('=')).map((a) => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]));
  const pos = argv.filter((a) => /^\d+$/.test(a)).map(Number), word = (w) => argv.includes(w), start = performance.now();
  const { file, rm } = await bundle('src/terrain.ts');
  try {
    const mod = pathToFileURL(file).href, TER = await import(mod), kindOf = (seed) => TER.kindOf?.(seed).id ?? '';
    const rules = Object.keys(RULES).filter((n) => !opt.rule || n.includes(opt.rule));
    // seed number s -> the map's seed: 7919 s, or with big (and in a sweep, wherever the game has 64-bit seeds) spread over
    // all 64 bits, since the game picks seeds from the whole range and bugs can hide in the high bits
    const big = word('big') || (word('sweep') && !!TER.seedKey), seedOf = (s) => (big ? BigInt.asIntN(64, BigInt(s) * 0x9e3779b97f4a7c15n).toString() : s * 7919);
    let jobs = [], note = '';
    if (opt.seed) jobs = [{ seed: Number.isSafeInteger(+opt.seed) ? +opt.seed : opt.seed, players: +(opt.players ?? 2) }];
    else if (word('sweep')) { // the first `per` seeds of each wanted type from the first number on, each as two- and four-player
      const per = pos[0] ?? 10, first = pos[1] ?? 1 + Math.floor(Math.random() * 200000), want = opt.kind ? [opt.kind] : (TER.KINDS?.map((k) => k.id) ?? ['']), got = Object.fromEntries(want.map((k) => [k, 0]));
      let s = first; for (; s < first + 200000 && want.some((k) => got[k] < per); s++) { const k = kindOf(seedOf(s)); if (got[k] < per) { got[k]++; for (const p of opt.players ? [+opt.players] : [2, 4]) jobs.push({ seed: seedOf(s), players: p }); } }
      const short = want.filter((k) => got[k] < per); if (short.length) note += `\n(only found ${short.map((k) => `${got[k]} ${k}`).join(', ')} in 200000 seeds)`;
      note += `\nthe same maps again: node tools/check-maps.mjs sweep ${per} ${first}${opt.kind ? ` kind=${opt.kind}` : ''}${opt.players ? ` players=${opt.players}` : ''}`;
    } else {
      const n = pos[0] ?? 50, first = pos[1] ?? 1, players = pos[2] ?? +(opt.players ?? 2);
      for (let s = first; jobs.length < n && s < first + n * 1000; s++) if (!opt.kind || kindOf(seedOf(s)) === opt.kind) jobs.push({ seed: seedOf(s), players });
    }
    const tty = process.stderr.isTTY, workers = workerCount(jobs.length);
    const res = await pool(new URL(import.meta.url), { mod, rules }, jobs, (r, done, all) => { if (tty) process.stderr.write(`\r  ${done}/${all} maps`); });
    if (tty) process.stderr.write('\r\x1b[K');

    // the summary: problems grouped by rule, how they spread over map types, players and places, then examples
    const pl = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`, ps = new Set(jobs.map((j) => j.players)), who = (p) => (p > 2 ? 'four-player' : 'two-player'), kinds = {}, by = {};
    let all = 0; const badMaps = res.filter((r) => Object.keys(r.probs).length);
    for (const r of res) { if (r.kind) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1; for (const [name, out] of Object.entries(r.probs)) { (by[name] ??= []).push([r, out]); all += out.length; } }
    const kindTxt = Object.keys(kinds).length ? ` (${Object.entries(kinds).map(([k, v]) => `${v} ${k}`).join(', ')})` : '';
    console.log(`${jobs.length} ${ps.size > 1 ? 'two- and four-player ' : ps.has(2) ? '' : 'four-player '}map${jobs.length === 1 ? '' : 's'}${kindTxt}: ${pl(all, 'problem')}${all ? ` on ${pl(badMaps.length, 'map')}` : ''}`);
    const tally = (list, f) => { const c = {}; for (const [r, out] of list) for (const p of out) { const k = f(r, p); c[k] = (c[k] ?? 0) + 1; } return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', '); };
    const show = opt.seed || word('all') ? 1e9 : 5, each = opt.seed || word('all') ? 1e9 : 3;
    for (const name of ['map builds', ...Object.keys(RULES)]) {
      const list = by[name]; if (!list) continue;
      const k = list.reduce((a, [, o]) => a + o.length, 0), spread = [Object.keys(kinds).length > 1 && tally(list, (r) => r.kind), ps.size > 1 && tally(list, (r) => who(r.players)), tally(list, (r, p) => p[3])].filter(Boolean);
      console.log(`\n${name}: ${k}${opt.seed ? '' : ` on ${list.length} of ${jobs.length} maps`}${opt.seed ? '' : `  [${spread.join(' | ')}]`}`);
      for (const [r, out] of list.slice(0, show)) console.log(`  map ${r.seed}${ps.size > 1 || r.players > 2 ? ` ${who(r.players)}` : ''}${r.kind ? ` ${r.kind}` : ''}: ` + out.slice(0, each).map(([x, y, m]) => `(${x},${y}) ${m}`).join('; ') + (out.length > each ? ` (+${out.length - each} more)` : ''));
      if (list.length > show) console.log(`  ... and ${list.length - show} more maps (add "all" to list them)`);
    }
    const ex = badMaps[0]; if (ex && !opt.seed) note += `\none map in full: node tools/check-maps.mjs seed=${ex.seed}${ex.players > 2 ? ' players=4' : ''}`;
    if (word('times')) { // where the time goes, so a slow rule shows
      const tot = {}; for (const r of res) for (const [k, v] of Object.entries(r.ms)) tot[k] = (tot[k] ?? 0) + v;
      console.log(`\ntime a map: ${Object.entries(tot).sort((a, b) => b[1] - a[1]).filter(([, v]) => v / res.length >= 1).map(([k, v]) => `${k} ${(v / res.length).toFixed(0)} ms`).join(', ')}`);
    }
    const work = res.reduce((a, r) => a + Object.values(r.ms).reduce((x, y) => x + y, 0), 0) / 1000;
    console.log(`${note.trim() ? note + '\n' : '\n'}took ${((performance.now() - start) / 1000).toFixed(1)} s on ${workers} worker${workers > 1 ? 's' : ''} (${(work / res.length).toFixed(2)} s of work a map)`);
    process.exitCode = all ? 1 : 0;
  } finally { rm(); }
}
