// Battle simulator: plays computer-vs-computer matches of the real game with no screen, several at once, and
// sums them up. Same rules as the browser (it runs src/game.ts and src/ai.ts; see tools/headless.mjs), a few
// times quicker per match, and each match is pinned: the same map and run number always play the same match.
//
//   node tools/sim.mjs                          two maps, three runs each, 25 minutes, normal, armour vs armour
//   node tools/sim.mjs --mode autopilot --runs 4 --min 27
//   node tools/sim.mjs --maps 777 --runs 6 --plans air,siege --level hard
//   node tools/sim.mjs --vs HEAD                the scoreboard: is this computer (src/ai.ts as it is now) stronger than the last commit's?
//   node tools/sim.mjs --check                  the self-test: repeatable, and the shortcuts change nothing (pictures skipped, routes remembered)
//
// Options: --maps 777,4242 (map seeds)  --runs 3 (matches per map, run n pins its randomness to n)
//   --min 25  --mode standard|autopilot|blitz|west|...  --level easy|normal|hard|brutal  --size 272|362|452
//   --plans red,blue (armour, air, siege, colossus or random; in autopilot, red's plan and your general's)
//   --sides red,blue (army or swarm; in --mode west, army (the Settlers) or nations)
//   --force tank (blue spends every factory on that one unit: the spam test)
//   --jobs N (matches at once; the default fits in memory)  --out path (the full numbers as JSON)
// Prints a line per match as it finishes, then a table of the middle run at every third minute (and the range
// across runs), who was ahead or won, and how long it all took. The JSON goes to tools/out/ unless --out says.
//
// The scoreboard, --vs REF: this copy's computer against the one in that git commit or branch, each map played twice
// with the two swapping sides. It plays new maps (one run each, 12 minutes) until the answer is safe, and says BETTER,
// WORSE, LEVEL (no difference as big as --close points, default 2) or, after --pairs maps (default 40), NO CLEAR ANSWER.
// A small real difference takes 10 to 20 maps, a few minutes. How it scores, and why 12 minutes: see scoreboard() below.
//   --min 8: a quicker look at the opening; --min 25: to judge the late game too (noisier: it needs more maps)
//   --all: play every map even once the answer is clear; --maps/--runs: a fixed set instead
//   --vs HEAD with nothing changed must say LEVEL at exactly 50%: that's its self-test.
//   --style rush|turtle|boom|raid: the same scoreboard, the plain computer against a sparring partner (tools/styles.js).
//     WORSE there means that way of playing beats it: a weak spot to fix.
import { spawn, execSync } from 'node:child_process';
import { cpus, totalmem } from 'node:os';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { seat } from './load.mjs';

const here = fileURLToPath(import.meta.url);
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };

// ---- one match, in its own process (so several run at once, and each gets the map size it asks for) ----
async function one(job) {
  const { boot, fingerprint } = await import('./headless.mjs');
  if (job.verify) globalThis.pathVerify = true; // (route-finding checks every route it remembers against a fresh search, and stops if one differs)
  const { game, match, mind } = await boot({ bundle: job.bundle, seed: job.map, rseed: job.run, size: job.size, rules: job.mode, level: job.level, pictures: job.pictures, foe: job.sides?.[0], side: job.sides?.[1] });
  const [p1, p0] = job.plans;
  if (game.R.auto) { game.plan = p1; game.menu('deploy'); if (p0 !== 'random' && game.general) game.general.plan = p0; } // (AUTOPILOT: the deploy makes your general)
  else await match.start(p1, p0, job.mind ? { [job.old]: mind } : undefined); // (--vs: the other computer plays side job.old)
  if (job.force) force(game, job.force);
  if (job.style) (await import('./styles.js')).style(game, job.old, job.style); // (--style: side job.old plays that way)
  const t0 = performance.now();
  const clock = []; // milliseconds taken to reach each game-minute
  for (let m = 1; m <= job.min && game.state !== 'won' && game.state !== 'lost'; m++) { await match.run(m, Infinity); clock.push(Math.round(performance.now() - t0)); process.stdout.write(`@${m}\n`); } // (a line a game-minute: the progress readout)
  const ms = Math.round(performance.now() - t0), rec = match.data(), last = rec.min[rec.min.length - 1] ?? {};
  const out = { ...job, bundle: undefined, ms, clock, end: game.state, at: Math.round(game.time), rows: rec.min, last, mix: [0, 1].map((t) => { const m = {}; for (const u of game.units) if (u.team === t && u.def.weapon && !u.mother) m[u.type] = (m[u.type] ?? 0) + 1; return m; }), fp: fingerprint(game), exact: fingerprint(game, true), units: game.units.length };
  process.stdout.write(JSON.stringify(out) + '\n');
  process.exit(0);
}

// --force tank: blue's computer spends every factory's turn on that one unit (the spam test: does flooding with one piece
// beat a computer that adapts to it?). Whatever line picked it, the unit is queued at its own kind of factory (at most 6
// waiting), so the spammer trains no faster than its factories allow. Until that unit's factory stands it plays as usual;
// give it the plan that builds that factory early (--plans armour,air for aircraft, colossus for the Colossus).
const FIGHTERS = ['rifle', 'rocket', 'grenadier', 'scout', 'tank', 'artillery', 'quad', 'gunship', 'bomber', 'colossus'];
function force(game, key) {
  const ai = (game.general && game.general.me === 0 ? game.general : null) ?? game.ais.find((a) => a.me === 0);
  const real = game.catalog(0), on = () => game.owns(real[key].from, 0), fake = new Proxy(real, { get: (o, k) => (FIGHTERS.includes(k) && on() ? o[key] : o[k]) }); // (until its factory stands, it plays as usual)
  Object.defineProperty(ai, 'D', { get: () => fake });
  const q = game.prods[0].queues;
  for (const [from, line] of Object.entries(q)) line.push = function (...jobs) { for (const j of jobs) { const to = j.def.from && j.def.from !== from ? q[j.def.from] : this; if (to.length < 6) Array.prototype.push.call(to, j); } return this.length; };
}

// The maps --vs plays, in order: the four it has always used, then more
const MAPS = [777, 4242, 1234, 5555, ...Array.from({ length: 196 }, (_, k) => 1000 + k * 37)];

// The game bundled once for the whole batch (and the other computer with it, for --vs); every match loads that file
async function bundled(mind) {
  const { bundle } = await import('./headless.mjs'), file = await bundle({ mind });
  process.on('exit', () => rmSync(file, { force: true })); process.on('SIGINT', () => process.exit(130));
  return file;
}

const progress = new Map(), running = new Set(); // game-minutes each running match has played; their processes
async function child(job) {
  const up = await seat();
  return new Promise((done) => {
    const p = spawn(process.execPath, [here, '--one', JSON.stringify(job)], { stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(p); p.on('exit', () => running.delete(p));
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; const m = String(d).match(/@(\d+)\n(?![\s\S]*@\d)/); if (m) progress.set(job, Number(m[1])); }); p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => { up(); progress.delete(job); try { done(JSON.parse(out.trim().split('\n').pop())); } catch { done({ ...job, error: (err || out || `exit ${code}`).trim().split('\n').slice(-6).join('\n') }); } });
  });
}

// each(result) after every match; once it returns true, nothing new starts and the matches still playing are stopped
async function pool(jobs, n, each) {
  const results = []; let next = 0, stop = false;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (next < jobs.length && !stop) { const j = jobs[next++]; const r = await child(j); if (stop) break; results.push(r); if (each(r)) { stop = true; for (const p of running) p.kill(); } } }));
  return results;
}

// How many at once: a core each, leaving one, and no more than a match per 2.5 GB of memory (a 25-minute match peaks
// near 0.4 GB now the bundler stays out of it, and the rest of the machine needs room: squeezed for memory, every match
// crawls). On Apple chips the slower cores still add matches, at about half speed.
function defaultJobs() {
  return Math.max(1, Math.min(cpus().length - 1, Math.floor(totalmem() / 2 ** 30 / 2.5)));
}

const median = (xs) => { const s = xs.filter((x) => x !== undefined).sort((a, b) => a - b); return s.length ? s[(s.length - 1) >> 1] : undefined; };
const span = (xs) => { const s = xs.filter((x) => x !== undefined); return s.length ? (Math.min(...s) === Math.max(...s) ? `${s[0]}` : `${Math.min(...s)}–${Math.max(...s)}`) : '-'; };
const secs = (ms) => (ms < 60000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60000)}m${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}s`);
const who = (r) => { const k = r.sides?.[0] !== r.sides?.[1] || r.force ? 'val' : 'army'; return r.end === 'won' ? 'blue won' : r.end === 'lost' ? 'red won' : (r.last[k + '0'] ?? 0) > (r.last[k + '1'] ?? 0) * 1.3 ? 'blue ahead' : (r.last[k + '1'] ?? 0) > (r.last[k + '0'] ?? 0) * 1.3 ? 'red ahead' : 'even'; }; // (sides that differ: by what the armies are worth, as a Swarm army is half again as many for the money)

// --vs: this computer's score against the other one. A match's score is this computer's share of all the fighters' worth on
// the field, averaged over every minute played (a win counts as all of it from then on). Each map and run is played from
// both sides and the two averaged, so the edge of the side you start on cancels. Why the average, and not who was ahead at
// the end: a late battle swings on chance, so the end of a match is mostly noise (against a computer with one harvester
// fewer, 32 matches of 25 minutes couldn't tell; the average over 12 minutes could, from a quarter of the play). The
// early minutes are near-certain and the late ones noisy, and the average weighs them as such.
const share = (r) => { const me = r.old ? 0 : 1, won = r.old ? 'won' : 'lost', end = Math.ceil(r.at / 60); let s = 0;
  for (let m = 1; m <= r.min; m++) { const q = r.rows.find((x) => x.m === m); s += r.end !== 'play' && m >= end ? (r.end === won ? 1 : 0) : (q?.['val' + me] ?? 0) / Math.max(1, (q?.['val' + me] ?? 0) + (q?.['val' + (1 - me)] ?? 0)); }
  return s / r.min; };
// pairs: [[a, b] ...] in the order they were started (both sides played). The score, its give-or-take (95%), and a verdict
// once one is safe: clear of 50% by 2.6 standard errors (stricter than the usual 2, as it's looked at after every pair),
// or narrower than --close points either side of 50%
function verdict(pairs, close) {
  const xs = pairs.map(([a, b]) => (share(a) + share(b)) / 2), n = xs.length, m = xs.reduce((s, x) => s + x, 0) / n;
  const se = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, n - 1) / n);
  const say = n < 6 ? null : Math.abs(m - 0.5) > 2.6 * se ? (m > 0.5 ? 'BETTER' : 'WORSE') : 2.6 * se < close / 100 ? 'LEVEL' : null;
  return { n, m, err: 1.96 * se, say };
}
function scoreboard(pairs, close, vs) {
  const { n, m, err, say } = verdict(pairs, close), rs = pairs.flat(), pts = (r) => { const w = who(r), me = r.old ? 'blue' : 'red'; return w === 'even' ? 0.5 : w.startsWith(me) ? 1 : 0; };
  const count = (v) => rs.filter((r) => pts(r) === v).length;
  return `\nSCOREBOARD: this computer against ${vs}: ${(m * 100).toFixed(1)}% (give or take ${(err * 100).toFixed(1)}) over ${n} maps from both sides, ${rs[0].min} minutes each` +
    `\n  ${say === 'BETTER' ? 'BETTER: this computer is stronger' : say === 'WORSE' ? 'WORSE: this computer is weaker' : say === 'LEVEL' ? `LEVEL: no difference as big as ${close} points` : 'NO CLEAR ANSWER yet: play more maps (--pairs), or the difference is small'}` +
    `\n  (its share of the fighters' worth on the field, minute by minute; 50% is level. At the end: ${count(1)} won or ahead, ${count(0.5)} even, ${count(0)} behind, of ${rs.length})`;
}

// ---- the self-test ----
async function check() {
  const base = { map: 777, run: 1, size: 362, mode: 'standard', level: 'normal', plans: ['armour', 'armour'], min: 3, bundle: await bundled() };
  console.log('Self-test: three 3-minute matches on map 777, run 1 …');
  const [a, b, c] = await Promise.all([child(base), child({ ...base, verify: true }), child({ ...base, pictures: true })]);
  const bad = [a, b, c].find((r) => r.error);
  if (bad) { console.log('FAILED to run:\n' + bad.error); process.exit(1); }
  const same = a.exact === b.exact, pics = a.exact === c.exact;
  console.log(`  same match twice:              ${same ? 'PASS' : 'FAIL'}  (${a.exact} / ${b.exact}; the second checks every remembered route)`);
  console.log(`  pictures skipped vs drawn:     ${pics ? 'PASS' : 'FAIL'}  (${a.exact} / ${c.exact})`);
  console.log(`  speed: ${secs(a.ms)} skipping the pictures, ${secs(c.ms)} drawing them`);
  process.exit(same && pics ? 0 : 1);
}

// ---- a batch ----
async function main() {
  const vs = opt('vs', undefined), sty = opt('style', undefined), paired = vs || sty; // (--style: the plain computer against a sparring partner, scored as --vs is)
  // --vs plays one run on each of many maps, 12 minutes, until the answer is clear (see scoreboard); else two maps, three runs, 25 minutes
  const maps = (opt('maps', undefined)?.split(',') ?? (paired ? MAPS.slice(0, Number(opt('pairs', 40))) : [777, 4242])).map(Number), runs = Number(opt('runs', paired ? 1 : 3)), min = Number(opt('min', paired ? 12 : 25));
  const mode = opt('mode', 'standard'), level = opt('level', 'normal'), size = Number(opt('size', 362)), plans = opt('plans', 'armour,armour').split(','), sides = opt('sides', 'army,army').split(',');
  const jobsN = Number(opt('jobs', defaultJobs()));
  let jobs = maps.flatMap((map) => Array.from({ length: runs }, (_, k) => ({ map, run: k + 1, size, mode, level, plans: [plans[0], plans[1] ?? plans[0]], sides: [sides[0], sides[1] ?? sides[0]], min, force: opt('force', undefined) })));
  if (vs) { // the scoreboard: the computer in that commit, written next to the game so the bundler finds it, its imports pointed at today's game
    if (mode === 'autopilot') { console.log('--vs plays computer against computer: not in AUTOPILOT'); process.exit(1); }
    const sha = execSync(`git rev-parse --short ${vs}`).toString().trim(), mind = `/tools/out/ai-${sha}.ts`;
    mkdirSync(fileURLToPath(new URL('out', import.meta.url)), { recursive: true });
    writeFileSync(fileURLToPath(new URL('..' + mind, import.meta.url)), execSync(`git show ${sha}:src/ai.ts`).toString().replace(/from '\.\/(\w+)'/g, "from '/src/$1'"));
    jobs = jobs.flatMap((j) => [0, 1].map((old) => ({ ...j, mind, old, vs: `${vs} (${sha})` })));
  } else if (sty) jobs = jobs.flatMap((j) => [0, 1].map((old) => ({ ...j, old, style: sty, vs: `a ${sty.toUpperCase()} player` })));
  const file = await bundled(jobs[0].mind); for (const j of jobs) j.bundle = file;
  console.log(`${jobs.length} matches (${maps.join(', ')} × ${runs} runs${paired ? ', each played twice' : ''}), ${min} min, ${mode}, ${level}, red ${jobs[0].sides[0]} ${jobs[0].plans[0]} vs blue ${jobs[0].sides[1]} ${jobs[0].plans[1]}, ${jobsN} at once`);
  const t0 = Date.now(); let done = 0;
  const tick = setInterval(() => { const played = done * min + [...progress.values()].reduce((a, b) => a + b, 0), all = jobs.length * min, el = Date.now() - t0; if (played) console.log(`  … ${played} of ${all} game-minutes, ${secs(el)} so far, about ${secs((el / played) * (all - played))} to go`); }, 30000);
  // --vs: after each match, the pairs finished so far in the order they started (not the order they finished: decisive
  // matches end sooner, and counting them first would lean the score), and stop once the verdict is safe (unless --all)
  const close = Number(opt('close', 2)), byJob = new Map(), inOrder = () => { const ps = []; for (let i = 0; i + 1 < jobs.length && byJob.has(jobs[i]) && byJob.has(jobs[i + 1]); i += 2) { const p = [byJob.get(jobs[i]), byJob.get(jobs[i + 1])]; if (!p[0].error && !p[1].error) ps.push(p); } return ps; }; // (a pair with a failed match is left out)
  const settled = (r) => { if (!paired) return false; byJob.set(jobs.find((j) => j.map === r.map && j.run === r.run && j.old === r.old), r); const ps = inOrder(), v = ps.length && verdict(ps, close); if (v && v.n > (settled.n ?? 0)) { settled.n = v.n; console.log(`    after ${v.n} maps: ${(v.m * 100).toFixed(1)}% give or take ${(v.err * 100).toFixed(1)}${v.say ? `: ${v.say}` : ''}`); } return !args.includes('--all') && !!v?.say; };
  const res = await pool(jobs, jobsN, (r) => (done++, console.log(r.error ? `  map ${r.map} run ${r.run}: FAILED\n${r.error}` : `  map ${r.map} run ${r.run}${r.old !== undefined ? `, this computer ${r.old ? 'blue' : 'red'}` : ''}: ${who(r)} at minute ${Math.round(r.at / 60)}, armies ${r.last.army0}/${r.last.army1} worth ${r.last.val0}k/${r.last.val1}k, biggest fight ${Math.max(0, ...r.rows.map((q) => q.clash))}  (${secs(r.ms)})`), settled(r)));
  clearInterval(tick);
  const ok = res.filter((r) => !r.error).sort((a, b) => a.map - b.map || a.run - b.run);
  if (!ok.length) process.exit(1);
  // a row every third minute: the middle run, and the range across runs
  const at = (r, m, k) => r.rows.find((q) => q.m === m)?.[k];
  const fightTo = (r, m) => Math.max(0, ...r.rows.filter((q) => q.m > m - 3 && q.m <= m).map((q) => q.clash)); // the biggest in the three minutes up to m
  const lines = ['', 'minute | army blue / red        | biggest fight | towns blue / red | land % blue / red', '-------|----------------------|---------------|------------------|-------------------'];
  for (let m = 3; m <= min; m += 3) {
    const has = ok.filter((r) => r.rows.some((q) => q.m === m)); if (!has.length) break;
    const col = (k) => has.map((r) => at(r, m, k));
    lines.push(`${String(m).padStart(6)} | ${`${median(col('army0'))} / ${median(col('army1'))}`.padEnd(9)} (${span(col('army0'))} / ${span(col('army1'))})`.padEnd(30) + ` | ${String(median(has.map((r) => fightTo(r, m)))).padStart(4)} (${span(has.map((r) => fightTo(r, m)))})`.padEnd(16) + ` | ${median(col('hubs0'))} / ${median(col('hubs1'))}`.padEnd(19) + ` | ${median(col('land0'))} / ${median(col('land1'))}`);
  }
  console.log(lines.join('\n'));
  const tally = {}; for (const r of ok) tally[who(r)] = (tally[who(r)] ?? 0) + 1;
  const total = Date.now() - t0, played = ok.reduce((s, r) => s + Math.min(r.at, r.min * 60), 0);
  console.log(`\nOutcome: ${Object.entries(tally).map(([k, n]) => `${n} ${k}`).join(', ')}   (ahead: 30% more fighters at the end)`);
  if (paired && inOrder().length) console.log(scoreboard(inOrder(), close, jobs[0].vs));
  console.log(`Took ${secs(total)} for ${Math.round(played / 60)} game-minutes: ${(played / (total / 1000)).toFixed(1)}× real time overall.`);
  const outFile = opt('out', `tools/out/sim-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
  mkdirSync(outFile.replace(/\/[^/]*$/, ''), { recursive: true }); writeFileSync(outFile, JSON.stringify(res, null, 1));
  console.log(`All the numbers: ${outFile}`);
}

if (args[0] === '--one') await one(JSON.parse(args[1]));
else if (args.includes('--check')) await check();
else await main();
