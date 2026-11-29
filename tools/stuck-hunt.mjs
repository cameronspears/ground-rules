// Stuck-hunter: the real game with no screen and no computer players, every kind of unit sent to random spots on many
// maps (alone, in groups, and scouts left to explore on their own), watched until each gets there. Reports every unit
// that got stuck, gave up, ended up somewhere it can't stand, or arrived far later than the best route allows.
//   node tools/stuck-hunt.mjs                    24 maps (two of every map type), the full roster
//   node tools/stuck-hunt.mjs --maps 40 --kind caldera --only scout
//   node tools/stuck-hunt.mjs --seed 12345       one map, every problem listed in full
// Scouts are also left to explore on their own (the SCOUT button): stuck if one stands still for 10 seconds or gives up on
// more than two spots it chose.
//   node tools/stuck-hunt.mjs --quick            13 maps, one of every type, one round (groups too): a few minutes
//   node tools/stuck-hunt.mjs --check            the regression check (npm run check): the quick maps, units sent alone and
//                                                scouts exploring; it must find none stuck (about a minute)
// Options: --maps N  --first N (first seed to try)  --kind <type>  --only scout,tank  --side army|swarm|nations
//   --solo N (units sent alone, per type per round)  --groups N (groups of 12 per type)  --rounds N  --min N (game-minutes a round)
//   --jobs N  --all (list every problem, not just the first few of each kind)
// Stuck: alive, sent somewhere, not there yet, and either moved less than a square in 10 seconds or got no closer by the best
// route in 30 (going round and round). Gave up: dropped its order
// while still more than 2 squares (by the best route) from where it could get. Late: took more than twice the best route's
// time plus 15 seconds. Bad ground: stood on a square it can't stand on (water, rock, a building) for more than 2 seconds
// (a building put up where it stands, say a derrick on oil a scout found, is something it walks off). A spot it can't reach
// (water, a cliff top, across a river with no crossing) counts as reached at the nearest square it can reach.
// Exits 1 if any unit got stuck, gave up or stood on bad ground.
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { seat, workerCount } from './load.mjs';

const here = fileURLToPath(import.meta.url);
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const CELL = 24, STUCK_S = 10, LOOP_S = 30;

// ---- one map, in its own process ----
async function one(job) {
  const { boot } = await import('./headless.mjs');
  if (job.timing) globalThis.pathTiming = true;
  const { game: g, match } = await boot({ bundle: job.bundle, seed: job.seed, rseed: 1, size: job.size, side: job.side });
  await match.start('armour', 'armour');
  // a quiet world: no computers, no fighting, no raiders; the bases stay standing (their walls are what's in the way)
  g.ais = []; g.hostile = () => false; g.updateMarauders = () => {}; g.checkEnd = () => {}; g.damage = () => {};
  g.units.length = 0;
  const T = g.terrain, N = Math.round(Math.sqrt(T.type.length)), NN = N * N;
  let rs = job.seed * 7919 + 1; const rand = () => { rs |= 0; rs = (rs + 0x6d2b79f5) | 0; let x = Math.imul(rs ^ (rs >>> 15), 1 | rs); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  // the ground as the rules see it: which squares join which (a step a unit may take, corners only with both sides open)
  const DX = [-1, 0, 1, -1, 1, -1, 0, 1], DY = [-1, -1, -1, 0, 0, 1, 1, 1];
  const canStep = (x, y, d, crush) => { const nx = x + DX[d], ny = y + DY[d]; if (T.pass) return T.pass(x, y, nx, ny, crush); if (!T.step(x, y, nx, ny, crush)) return false; return !(DX[d] && DY[d]) || (T.step(x, y, nx, y, crush) && T.step(x, y, x, ny, crush)); }; // (T.pass: the game's own rule, where it has one)
  const comps = [false, true].map((crush) => { const c = new Int32Array(NN).fill(-1); let k = 0; const q = new Int32Array(NN);
    for (let s = 0; s < NN; s++) { if (c[s] >= 0 || !T.open(s % N, (s / N) | 0, crush)) continue; c[s] = k; let h = 0, e = 0; q[e++] = s; while (h < e) { const i = q[h++], x = i % N, y = (i / N) | 0; for (let d = 0; d < 8; d++) if (canStep(x, y, d, crush)) { const j = i + DY[d] * N + DX[d]; if (c[j] < 0) { c[j] = k; q[e++] = j; } } } k++; }
    const size = new Int32Array(k); for (let i = 0; i < NN; i++) if (c[i] >= 0) size[c[i]]++; return { c, size }; });
  // what a step costs the game's own route-finder (src/path.ts STEP_COST), by the square it lands on: a route it takes always gets closer by this measure
  const occ = T.occupied, cost = (j, d) => (DX[d] && DY[d] ? 1.414 : 1) * (T.type[j] === 7 || T.type[j] === 4 ? 0.75 : 1) + (T.forest[j] ? 3 : 0) + (occ[j + 1] || occ[j - 1] || occ[j + N] || occ[j - N] ? 0.6 : 0);
  // the best route's length (in squares) from every square to one square: a plain Dijkstra over the same steps
  const fieldCache = new Map();
  const field = (goal, crush, fresh = false) => { const key = goal * 2 + (crush ? 1 : 0); let d = fieldCache.get(key); if (d && !(fresh && d.ver !== T.ver)) return d; if (fieldCache.size > 400) fieldCache.clear();
    d = new Float32Array(NN).fill(Infinity); const hi = new Int32Array(NN * 8), hv = new Float32Array(NN * 8); let n = 0;
    const push = (i, f) => { let k = n++; while (k > 0) { const p = (k - 1) >> 1; if (hv[p] <= f) break; hi[k] = hi[p]; hv[k] = hv[p]; k = p; } hi[k] = i; hv[k] = f; };
    d[goal] = 0; push(goal, 0);
    while (n) { const cur = hi[0], cd = hv[0], li = hi[--n], lf = hv[n]; let k = 0; for (;;) { const l = 2 * k + 1; if (l >= n) break; const m = l + 1 < n && hv[l + 1] < hv[l] ? l + 1 : l; if (hv[m] >= lf) break; hi[k] = hi[m]; hv[k] = hv[m]; k = m; } hi[k] = li; hv[k] = lf;
      if (cd > d[cur]) continue; const x = cur % N, y = (cur / N) | 0;
      for (let dd = 0; dd < 8; dd++) { const jx = x - DX[dd], jy = y - DY[dd]; if (jx < 0 || jy < 0 || jx >= N || jy >= N || !T.open(jx, jy, crush) || !canStep(jx, jy, dd, crush)) continue; const j = jy * N + jx, nd = cd + cost(cur, dd); if (nd < d[j]) { d[j] = nd; push(j, nd); } } }
    d.ver = T.ver; fieldCache.set(key, d); return d; };
  // where a unit standing on square s can get nearest to square g (g itself if it can reach it)
  const nearestReach = (s, g, crush) => { const { c } = comps[+crush]; if (c[g] === c[s]) return g; const gx = g % N, gy = (g / N) | 0; let best = s, bd = Infinity;
    for (let i = 0; i < NN; i++) if (c[i] === c[s]) { const dx = i % N - gx, dy = ((i / N) | 0) - gy, dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; best = i; } } return best; };
  const bigComp = (crush) => { const { size } = comps[+crush]; let b = 0; for (let k = 1; k < size.length; k++) if (size[k] > size[b]) b = k; return b; };
  const randCell = (pred) => { for (let k = 0; k < 20000; k++) { const x = 3 + Math.floor(rand() * (N - 6)), y = 3 + Math.floor(rand() * (N - 6)), i = y * N + x; if (pred(i, x, y)) return i; } return -1; };
  const at = (i) => [(i % N + 0.2 + rand() * 0.6) * CELL, (((i / N) | 0) + 0.2 + rand() * 0.6) * CELL];
  const cellOf = (u) => Math.floor(u.y / CELL) * N + Math.floor(u.x / CELL);

  if (job.trace) { const fr = g.followRoute.bind(g), c = (p) => `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`; g.followRoute = (u, route, cx, cy, goal) => { const out = fr(u, route, cx, cy, goal); if (`${Math.floor(u.x / CELL)},${Math.floor(u.y / CELL)}` === job.trace) process.stderr.write(`followRoute: centre ${(cx / CELL).toFixed(1)},${(cy / CELL).toFixed(1)} route ${route.slice(0, 6).map(c).join(' ')} -> ${out.slice(0, 6).map(c).join(' ')}\n`); return out; }; }
  const roster = (job.only ?? ['scout', 'rifle', 'rocket', 'grenadier', 'tank', 'artillery', 'quad', 'harvester', 'builder', 'colossus', 'gunship']).filter((k) => g.unitDef(k, 0));
  const problems = [], arrivals = [], counts = { sent: 0, arrived: 0, stuck: 0, gaveUp: 0, late: 0, badGround: 0, slow: 0 };
  const pathMs0 = { ms: 0, calls: 0, worst: 0, frames: [] };
  // what a stuck unit's surroundings say about why: can it drive straight to its next point, is it hemmed in, is it on high ground
  const lineOk = (ax, ay, bx, by, crush) => { const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 3)); let px = Math.floor(ax / CELL), py = Math.floor(ay / CELL); for (let k = 1; k <= steps; k++) { const cx = Math.floor((ax + ((bx - ax) * k) / steps) / CELL), cy = Math.floor((ay + ((by - ay) * k) / steps) / CELL); if (cx === px && cy === py) continue; if (!canStep(px, py, DX.findIndex((dx, j) => dx === cx - px && DY[j] === cy - py), crush)) return false; px = cx; py = cy; } return true; };
  const why2 = (u) => { const i = cellOf(u), crowd = g.units.filter((o) => o !== u && Math.hypot(o.x - u.x, o.y - u.y) < 2 * CELL).length, p = u.path[0]; return ` [${p ? (lineOk(u.x, u.y, p[0], p[1], u.def.crush) ? 'line to next point open' : 'LINE TO NEXT POINT BLOCKED') : 'no route'}, ${crowd} units within 2 squares, height ${T.elev[i]}${(u.squeeze ?? 0) > g.time ? ', squeezing' : ''}]`; };
  const say = (kind, w, why) => { if (kind === 'stuck') why += why2(w.u); const u = w.u; problems.push({ kind, seed: job.seed, map: T.kind.id, unit: u.type, crush: u.def.crush, mode: w.mode, at: [Math.round(u.x), Math.round(u.y)], cell: [Math.floor(u.x / CELL), Math.floor(u.y / CELL)], from: w.from, to: w.to, best: Math.round(w.best * 10) / 10, left: Math.round(w.left * 10) / 10, t: Math.round(g.time - w.t0), why }); };

  for (let round = 0; round < job.rounds; round++) {
    g.units.length = 0; // (a fresh field each round)
    const watch = [];
    const order = (us, mode) => { // send these somewhere: a spot they can reach mostly, sometimes anywhere at all (water, rock, a cliff top)
      const u0 = us[0], crush = u0.def.crush, s = cellOf(u0);
      const anywhere = rand() < 0.25, gi = anywhere ? randCell((i, x, y) => T.inside(x, y)) : randCell((i) => comps[+crush].c[i] === comps[+crush].c[s] && Math.abs(i % N - s % N) + Math.abs(((i / N) | 0) - ((s / N) | 0)) > 12);
      if (gi < 0) return;
      const [x, y] = [(gi % N + 0.5) * CELL, (((gi / N) | 0) + 0.5) * CELL];
      g.orderUnits(us, x, y, false);
      for (const u of us) { if (!u.goal) continue; const gc = Math.floor(u.goal[1] / CELL) * N + Math.floor(u.goal[0] / CELL), tgt = u.def.air ? gc : nearestReach(cellOf(u), Math.min(NN - 1, Math.max(0, gc)), u.def.crush), f = u.def.air ? null : field(tgt, u.def.crush), best = u.def.air ? Math.hypot(u.x - u.goal[0], u.y - u.goal[1]) / CELL : f[cellOf(u)];
        watch.push({ u, mode: anywhere ? mode + '-anywhere' : mode, f, tgt, goal: [...u.goal], best, left: best, low: best, lowT: g.time, t0: g.time, trail: [[g.time, u.x, u.y]], from: [Math.floor(u.x / CELL), Math.floor(u.y / CELL)], to: [gc % N, (gc / N) | 0], done: false, bad: 0 }); counts.sent++; }
    };
    for (const type of roster) {
      const def = g.unitDef(type, 0), crush = def.crush, home = bigComp(crush), okStart = (i, x, y) => comps[+crush].c[i] === home && T.edge(x, y) > 2;
      for (let k = 0; k < job.solo; k++) { const i = randCell(okStart); if (i < 0) continue; const [x, y] = at(i), u = g.addUnit(type, 0, x, y); u.heading = rand() * 6.28; order([u], 'solo'); }
      for (let k = 0; k < job.groups; k++) { const i = randCell(okStart); if (i < 0) continue; const us = []; const R = Math.max(5, Math.ceil((def.radius * 2 * 4) / CELL) + 2); // (standing as a group would: big units spread wider, none on top of another)
          for (let m = 0; m < 12; m++) { const j = randCell((jj, x, y) => okStart(jj, x, y) && Math.abs(x - i % N) < R && Math.abs(y - ((i / N) | 0)) < R && us.every((o) => Math.hypot(o.x - (x + 0.5) * CELL, o.y - (y + 0.5) * CELL) > def.radius * 2)); if (j >= 0) { const [x, y] = at(j); us.push(g.addUnit(type, 0, x, y)); } } if (us.length) order(us, 'group'); }
    }
    // scouts left to explore on their own (the SCOUT button): watched for standing still with somewhere to go
    const scouts = []; if (roster.includes('scout')) for (let k = 0; k < job.solo; k++) { const i = randCell((i, x, y) => comps[0].c[i] === bigComp(false) && T.edge(x, y) > 2); if (i < 0) continue; const [x, y] = at(i), u = g.addUnit('scout', 0, x, y); u.scouting = true; scouts.push({ u, lastX: u.x, lastY: u.y, stillT: 0, moved: 0, from: `${i % N},${(i / N) | 0}` }); }
    const scoutEnd = g.time + job.min * 60, end = g.time + 15 * 60; // (each trip has its own time limit: twice the best route's, and a bit)
    while (g.time < end && (watch.some((w) => !w.done) || (scouts.length && g.time < scoutEnd))) {
      const t1 = globalThis.pathTiming ? performance.now() : 0, p0 = globalThis.pathMs ?? 0;
      g.update(1 / 20);
      if (globalThis.pathTiming) { const f = (globalThis.pathMs ?? 0) - p0; pathMs0.frames.push([performance.now() - t1, f]); }
      if (job.trace) for (const w of watch) if (w.from.join() === job.trace && Math.round(g.time * 20) % 10 === 0) { const u = w.u, c = (p) => `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`; let near = ''; for (const o of g.units) if (o !== u && Math.hypot(o.x - u.x, o.y - u.y) < u.def.radius + o.def.radius + 6) near += ` ${o.type}@${(o.x / CELL).toFixed(1)},${(o.y / CELL).toFixed(1)}${o.goal ? '' : '(idle)'}`; process.stderr.write(`${g.time.toFixed(1)} ${u.type} ${(u.x / CELL).toFixed(2)},${(u.y / CELL).toFixed(2)} h${u.heading.toFixed(2)} mv${u.moving ? 1 : 0} pace${(u.pace ?? 0).toFixed(0)} sq${(u.squeeze ?? 0) > g.time ? 1 : 0} prog${(u.progT ?? 0).toFixed(1)} left ${w.f ? w.f[cellOf(u)].toFixed(1) : '-'} stuck${u.stuck} goal ${u.goal ? c(u.goal) : '-'} path ${u.path.slice(0, 3).map(c).join(' ')} near:${near}\n`); }
      for (const w of watch) {
        if (w.done) continue;
        const u = w.u, i = cellOf(u);
        if (u.def.air || T.open(i % N, (i / N) | 0, u.def.crush)) w.badT = 0; else if ((w.badT = (w.badT ?? 0) + 1 / 20) > 2) { if (!w.bad++) { counts.badGround++; say('bad ground', w, `on ${['grass', 'dirt', 'scrap', 'water', 'bridge', 'ford', 'rock', 'road', 'field'][T.type[i]] ?? T.type[i]}${T.occupied[i] ? ' (a building)' : ''}`); } }
        const left = u.def.air ? Math.hypot(u.x - w.goal[0], u.y - w.goal[1]) / CELL : w.f[i];
        w.left = left;
        const near = Math.hypot(u.x - ((w.tgt % N) + 0.5) * CELL, u.y - (((w.tgt / N) | 0) + 0.5) * CELL) < 2.5 * CELL;
        if (left <= 2 || near || (u.def.air && left < 1)) { w.done = true; counts.arrived++; const took = g.time - w.t0, ideal = (w.best * CELL) / u.def.speed; arrivals.push(took / Math.max(1, ideal)); if (took > ideal * 1.5 + 10) counts.slow++; if (took > ideal * 2 + 15) { counts.late++; say('late', w, `took ${Math.round(took)}s, best route ${Math.round(ideal)}s`); } continue; }
        if (left < w.low - 1) { w.low = left; w.lowT = g.time; }
        if (g.time - w.t0 > (w.best * CELL) / u.def.speed * 2 + 15) { w.done = true; counts.late++; say('late', w, `still ${Math.round(left)} of ${Math.round(w.best)} squares to go after twice the best route's time`); continue; }
        if (!u.goal && !u.path.length) { w.done = true; counts.gaveUp++; say('gave up', w, `dropped its order ${Math.round(left)} squares short`); continue; }
        const tx = ((w.tgt % N) + 0.5) * CELL, ty = (((w.tgt / N) | 0) + 0.5) * CELL;
        if (u.goal && Math.hypot(u.goal[0] - w.goal[0], u.goal[1] - w.goal[1]) > 3 * CELL && Math.hypot(u.goal[0] - tx, u.goal[1] - ty) > 3 * CELL) { w.done = true; counts.sent--; counts.redirected = (counts.redirected ?? 0) + 1; continue; } // (the game sent it elsewhere on its own, a salvager off to its scrap; but not to the nearest spot it can reach, which is where it should go)
        if (Math.round(g.time * 20) % 10 === 0) { w.trail.push([g.time, u.x, u.y]); while (w.trail.length > 2 && g.time - w.trail[1][0] >= STUCK_S) w.trail.shift(); }
        const [t0, x0, y0] = w.trail[0], still = g.time - t0 >= STUCK_S && Math.hypot(u.x - x0, u.y - y0) < CELL;
        if (Math.round(g.time * 20) % 20 === 0) { (w.long ??= []).push(i); if (w.long.length > LOOP_S + 1) w.long.shift(); }
        if (!still && g.time - w.lowT > LOOP_S && w.f && w.f.ver !== T.ver) { const f = field(w.tgt, u.def.crush, true), then = f[w.long[0]]; w.f = f; if (f[i] < then - 1 || then === Infinity) { w.low = f[i]; w.lowT = g.time; } } // (the ground has changed since its best route was worked out, trees knocked flat opening new ways: judged by today's map, from where it was then to where it is now)
        if (still || g.time - w.lowT > LOOP_S) { w.done = true; counts.stuck++; say('stuck', w, `${still ? `moved less than a square in ${STUCK_S}s` : `no closer by the best route for ${LOOP_S}s`}, ${Math.round(left)} squares to go, path ${u.path.length} points${u.path.length ? ` next (${Math.floor(u.path[0][0] / CELL)},${Math.floor(u.path[0][1] / CELL)})` : ''}, stuck count ${u.stuck}`); }
      }
      if (job.trace) for (const s of scouts) if (s.from === job.trace && Math.round(g.time * 20) % 10 === 0) { const u = s.u, c = (p) => `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`; process.stderr.write(`${g.time.toFixed(1)} scouting ${(u.x / CELL).toFixed(2)},${(u.y / CELL).toFixed(2)} goal ${u.goal ? c(u.goal) : '-'} path ${u.path.slice(0, 3).map(c).join(' ')} avoid ${u.avoid ?? 0} scouting ${u.scouting}\n`); }
      for (const s of scouts) { const u = s.u, d = Math.hypot(u.x - s.lastX, u.y - s.lastY); s.lastX = u.x; s.lastY = u.y; s.moved += d; if (d < 0.05) s.stillT += 1 / 20; else s.stillT = 0;
        const gaveUp = (u.avoid ?? 0) > 2; // (exploring: it should be off somewhere new, not giving up on spot after spot)
        if ((s.stillT > STUCK_S || gaveUp) && !s.told) { s.told = true; counts.stuck++; problems.push({ kind: 'stuck', seed: job.seed, map: T.kind.id, unit: 'scout', mode: 'scouting', from: s.from.split(',').map(Number), cell: [Math.floor(u.x / CELL), Math.floor(u.y / CELL)], at: [Math.round(u.x), Math.round(u.y)], goal: u.goal && [Math.floor(u.goal[0] / CELL), Math.floor(u.goal[1] / CELL)], t: Math.round(g.time), why: `exploring, but ${s.stillT > STUCK_S ? `standing still for ${STUCK_S}s` : `gave up on ${u.avoid} spots it couldn't reach`} (path ${u.path.length}, stuck count ${u.stuck}, height ${T.elev[cellOf(u)]})` }); } }
    }
  }
  counts.scoutsSent = roster.includes('scout') ? job.solo * job.rounds : 0;
  const fr = pathMs0.frames, sortBy = (k) => fr.map((f) => f[k]).sort((a, b) => a - b);
  const timing = fr.length ? { frames: fr.length, stepMs: { mean: fr.reduce((s, f) => s + f[0], 0) / fr.length, max: sortBy(0).at(-1) }, pathMs: { mean: fr.reduce((s, f) => s + f[1], 0) / fr.length, max: sortBy(1).at(-1) }, worstCall: globalThis.pathWorst ?? 0 } : null;
  process.stdout.write(JSON.stringify({ seed: job.seed, map: T.kind.id, counts, arrivals, problems, timing }) + '\n', () => process.exit(0)); // (exiting straight away cut a long line short in the pipe)
}

async function child(job) {
  const up = await seat();
  return new Promise((done) => {
    const p = spawn(process.execPath, [here, '--one', JSON.stringify(job)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on("data", (d) => { err += d; if (process.env.SHOWERR) process.stderr.write(d); });
    p.on('close', (code) => { up(); try { done(JSON.parse(out.trim().split('\n').pop())); } catch { done({ seed: job.seed, error: (err || out || `exit ${code}`).trim().split('\n').slice(-8).join('\n') }); } });
  });
}

async function main() {
  const check = args.includes('--check'), quick = check || args.includes('--quick');
  const { bundle } = await import('./headless.mjs'), file = await bundle();
  process.on('exit', () => rmSync(file, { force: true })); process.on('SIGINT', () => process.exit(130));
  // the maps: seeds whose type matches, spread over every type unless --kind says one (the same seeds every run unless --first)
  const { fakeBrowser } = await import('./headless-core.js'); fakeBrowser(new Map([['conquer-size', opt('size', '362')]]), [1280, 720, 1]);
  const TER = (await import(pathToFileURL(file).href)).terrain, kindOf = (s) => TER.kindOf(String(s)).id;
  const kinds = opt('kind', undefined) ? [opt('kind')] : TER?.KINDS?.map((k) => k.id) ?? [''];
  const want = Number(opt('maps', quick ? kinds.length : kinds.length * 2)), first = Number(opt('first', 1));
  const seeds = opt('seed', undefined) ? opt('seed').split(',').map(Number) : (() => { const per = Math.ceil(want / kinds.length), got = Object.fromEntries(kinds.map((k) => [k, 0])), out = []; for (let s = first; out.length < want && s < first + 500000; s++) { const k = kindOf(s); if (k in got && got[k] < per) { got[k]++; out.push(s); } } return out; })();
  const job = { bundle: file, size: Number(opt('size', 362)), side: opt('side', 'army'), only: opt('only', undefined)?.split(','), solo: Number(opt('solo', quick ? 6 : 12)), groups: Number(opt('groups', check ? 0 : quick ? 1 : 2)), rounds: Number(opt('rounds', quick ? 1 : 2)), min: Number(opt('min', quick ? 3 : 4)), timing: args.includes('--timing'), trace: opt('trace', undefined) };
  const jobsN = Number(opt('jobs', workerCount(seeds.length)));
  console.log(`Stuck-hunt: ${seeds.length} maps (${[...new Set(seeds.map(kindOf))].join(', ')}), ${job.side}, ${job.rounds} round(s) of ${job.solo} alone and ${job.groups} group(s) of 12 per unit type, ${jobsN} at once`);
  const t0 = Date.now(), res = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobsN, seeds.length) }, async () => { while (next < seeds.length) { const s = seeds[next++]; const r = await child({ ...job, seed: s }); res.push(r); console.log(r.error ? `  map ${s}: FAILED\n${r.error}` : `  map ${s} (${r.map}): ${r.counts.sent} sent, ${r.counts.arrived} arrived, ${r.counts.stuck} stuck, ${r.counts.gaveUp} gave up, ${r.counts.late} late, ${r.counts.badGround} on bad ground`); } }));
  const ok = res.filter((r) => !r.error), sum = (k) => ok.reduce((s, r) => s + r.counts[k], 0), all = ok.flatMap((r) => r.problems), arr = ok.flatMap((r) => r.arrivals).sort((a, b) => a - b);
  const q = (p) => arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * p))].toFixed(2) : '-';
  console.log(`\n${sum('sent')} trips: ${sum('arrived')} arrived, ${sum('stuck')} STUCK, ${sum('gaveUp')} gave up, ${sum('late')} late or never, ${sum('badGround')} on bad ground, ${sum('slow')} slow (half as long again as the best route) (plus ${ok.reduce((s, r) => s + r.counts.scoutsSent, 0)} scouts exploring; ${ok.reduce((s, r) => s + (r.counts.redirected ?? 0), 0)} sent elsewhere by the game itself, not counted)`);
  console.log(`time taken against the best route: median ${q(0.5)}x, 90% ${q(0.9)}x, 99% ${q(0.99)}x`);
  const byKind = {}; for (const p of all) (byKind[p.kind + ': ' + p.unit + ' on ' + p.map] ??= []).push(p);
  for (const [k, ps] of Object.entries(byKind).sort((a, b) => b[1].length - a[1].length)) { console.log(`\n${k} (${ps.length})`); for (const p of ps.slice(0, args.includes('--all') ? 1e9 : 4)) console.log(`  seed=${p.seed} ${p.unit} ${p.mode} at square ${p.cell} ${p.from ? `from ${p.from} to ${p.to}` : ''} (${p.t}s): ${p.why}`); }
  if (job.timing) { const tm = ok.map((r) => r.timing).filter(Boolean); console.log(`\npathing: ${(tm.reduce((s, t) => s + t.pathMs.mean, 0) / tm.length).toFixed(3)} ms a step on average, worst step ${Math.max(...tm.map((t) => t.pathMs.max)).toFixed(1)} ms, worst single request ${Math.max(...tm.map((t) => t.worstCall)).toFixed(1)} ms; whole step ${(tm.reduce((s, t) => s + t.stepMs.mean, 0) / tm.length).toFixed(2)} ms mean`); }
  console.log(`\nTook ${Math.round((Date.now() - t0) / 1000)}s. Repeat one map: node tools/stuck-hunt.mjs --seed <seed>`);
  const failed = sum('stuck') + sum('gaveUp') + sum('badGround') + res.filter((r) => r.error).length;
  process.exit(failed ? 1 : 0);
}

if (args[0] === '--one') await one(JSON.parse(args[1]));
else await main();
