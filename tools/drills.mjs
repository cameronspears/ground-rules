// Drills: staged battles of a minute or three, each played in seconds, to see what a change to the computer (src/ai.ts)
// does in a fight. The real game with no screen (tools/headless.mjs), on a small map, as a match starts: both bases
// stand, the map's marauders are cleared away, and armies of the same worth and mix are set down for the drill.
//
//   node tools/drills.mjs                   every drill on 12 maps, this computer: how it did in each, and how quickly it answered
//   node tools/drills.mjs --vs HEAD         this computer against the last commit's, drill by drill, until the answer is safe
//   node tools/drills.mjs --check           the self-test: the same drill twice plays the same, bit for bit
//
// The drills (the computer being tested is "it"):
//   clash       two armies in front of their bases, both computers told to ATTACK (the AUTOPILOT button): 3 minutes
//   raid        a raiding party drives on its headquarters while its own army stands at home: does it answer, how well: 90 s
//   outmatched  told to ATTACK, with twice its army waiting halfway: does it cut its losses: 2.5 minutes
// A drill's score: its share of all that both sides have standing at the end (units and buildings, by price), as
// sim.mjs scores a match. Not what each side lost: that scored a retreat that saved the army as a lost trade.
// With --vs each drill is played twice on the same map with the same armies: in clash the two computers swap sides; in
// raid and outmatched each computer takes the same seat in turn. The pairs feed the same safe verdict as sim.mjs --vs
// (BETTER, WORSE, LEVEL or NO CLEAR ANSWER; see verdict in tools/batch.mjs), and a line for each drill shows which
// behaviour moved. --vs HEAD with nothing changed must say LEVEL at exactly 50%.
// Drills see the fighting, not the economy, building or the late game: judge those with sim.mjs --vs.
//
// Options: --drills clash,raid,outmatched  --maps 777,4242 (else new maps from tools/batch.mjs)  --pairs 60 (the most
//   pairs --vs plays)  --close 2  --all (play every pair even once the answer is clear)  --budget 6000 (each army's worth)
//   --jobs N  --out path (all the numbers as JSON; tools/out/ unless it says)
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { args, opt, secs, MAPS, mindOf, bundled, child, pool, defaultJobs, verdict, sayIt } from './batch.mjs';

const here = fileURLToPath(import.meta.url), CELL = 24;
const DRILLS = { clash: 180, raid: 90, outmatched: 150 }; // how long each plays, in seconds
const MIXES = [['rifle', 'rifle', 'rocket', 'grenadier'], ['tank', 'tank', 'rocket', 'quad'], ['rifle', 'rocket', 'tank', 'grenadier', 'artillery', 'quad'], ['tank', 'artillery', 'rifle', 'rocket']];

// ---- one drill, in its own process ----
async function one(job) {
  const { boot, fingerprint } = await import('./headless.mjs');
  const { game: g, match, mind } = await boot({ bundle: job.bundle, seed: job.map, rseed: 1, size: 272 });
  const T = job.seat, F = 1 - T, clash = job.drill === 'clash';
  // which computer plays where: in clash the other one plays side job.old; else the tested seat is this one's or the other's.
  // (A mind is always given, so red's computer is made again either way and the dice fall the same.)
  await match.start('armour', 'armour', clash ? (job.mind ? { [job.old]: mind } : {}) : job.who === 'old' ? { [T]: mind } : {});
  if (!clash) g.ais = g.ais.filter((a) => a.me === T); // (the other side is scripted: it does only what the drill says)
  g.checkEnd = () => {}; // (a headquarters can fall and the drill plays on)
  for (const u of g.units) if (u.team === 5) g.drop(u);
  g.blds = g.blds.filter((b) => b.team !== 5); for (const c of g.camps ?? []) c.done = true; // the marauders and their guns, away
  const t = g.terrain, base = (s) => t.bases[g.baseOf(s)], [tx, ty] = base(T), [fx, fy] = base(F), d = Math.hypot(fx - tx, fy - ty), ux = (fx - tx) / d, uy = (fy - ty) / d;
  const mix = MIXES[job.mix], budget = Number(job.budget);
  // an army of that worth in the mix, on open ground in a block round the spot (cells)
  const army = (team, x0, y0, worth) => {
    const out = []; let spent = 0, k = 0;
    for (let r = 0; r < 30 && spent < worth; r++) for (let dy = -r; dy <= r && spent < worth; dy++) for (let dx = -r; dx <= r && spent < worth; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const x = Math.round(x0) + dx, y = Math.round(y0) + dy; if (!t.open(x, y, false)) continue;
      const kind = mix[k++ % mix.length]; out.push(g.addUnit(kind, team, (x + 0.5) * CELL, (y + 0.5) * CELL)); spent += g.costOf(kind, team);
    }
    return out;
  };
  let mine;
  if (clash) { mine = army(T, tx + ux * 12, ty + uy * 12, budget); army(F, fx - ux * 12, fy - uy * 12, budget); for (const a of g.ais) a.setStance('attack'); }
  else if (job.drill === 'raid') { mine = army(T, tx - uy * 6, ty + ux * 6, budget); const raid = army(F, tx + ux * 22, ty + uy * 22, budget); const hq = g.blds.find((b) => b.team === T && b.type === 'fieldCommand'); g.orderUnits(raid, ...g.posOf(hq), true, true); }
  else { mine = army(T, tx + ux * 12, ty + uy * 12, budget); army(F, (tx + fx) / 2, (ty + fy) / 2, budget * 2); g.ais[0].setStance('attack'); }
  const start = mine.reduce((s, u) => s + g.costOf(u.type, T), 0);
  let react = null; // seconds until half its staged army is on the move or fighting
  for (let k = 1; k <= DRILLS[job.drill] * 20; k++) {
    g.update(1 / 20);
    if (react === null && k % 10 === 0 && mine.filter((u) => u.goal || u.path.length || u.target).length >= mine.length / 2) react = Math.round(k / 20);
    if (k % 200 === 0) process.stdout.write(`@${k / 20}\n`);
  }
  // what each side has standing at the end, by price: its units and its buildings
  const worth = [0, 1].map((s) => g.units.reduce((n, u) => n + (u.team === s && u.hp > 0 ? g.costOf(u.type, s) : 0), 0) + g.blds.reduce((n, b) => n + (b.team === s && b.max > 0 && b.dying < 0 ? g.costOf(b.type, s) : 0), 0));
  const share = [0, 1].map((s) => worth[s] / Math.max(1, worth[0] + worth[1]));
  const kept = mine.filter((u) => !u.gone && u.hp > 0).reduce((s, u) => s + g.costOf(u.type, T), 0) / Math.max(1, start);
  process.stdout.write(JSON.stringify({ ...job, bundle: undefined, share, worth, react, kept: Math.round(kept * 100), fp: fingerprint(g, true) }) + '\n');
  process.exit(0);
}

// The tested computer's score in one game: in clash, its side's share (this one's side, with --vs); else the seat's
const score = (r) => r.share[r.drill === 'clash' ? (r.old === undefined ? r.seat : 1 - r.old) : r.seat];
// One number a pair, 50% level: in clash this one's share from both sides, averaged; else half the difference, from 50%
const pairValue = ([a, b]) => (a.drill === 'clash' ? (score(a) + score(b)) / 2 : 0.5 + (score(a) - score(b)) / 2);
const pct = (x) => `${Math.round(x * 100)}%`, mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;

async function check() {
  const bundle = await bundled(), job = { drill: 'clash', map: 777, mix: 2, seat: 0, budget: 4000, bundle };
  console.log('Self-test: the clash drill twice on map 777 …');
  const [a, b] = await Promise.all([child(here, job), child(here, job)]);
  if (a.error || b.error) { console.log('FAILED to run:\n' + (a.error ?? b.error)); process.exit(1); }
  const same = a.fp === b.fp;
  console.log(`  same drill twice: ${same ? 'PASS' : 'FAIL'}  (${a.fp} / ${b.fp}; blue ends worth ${a.worth[0]}, red ${a.worth[1]})`);
  process.exit(same ? 0 : 1);
}

async function main() {
  const vs = opt('vs', undefined), drills = opt('drills', Object.keys(DRILLS).join(',')).split(','), close = Number(opt('close', 2)), budget = opt('budget', '6000');
  const bad = drills.find((d) => !DRILLS[d]); if (bad) { console.log(`No drill called ${bad}: ${Object.keys(DRILLS).join(', ')}`); process.exit(1); }
  const maps = opt('maps', undefined)?.split(',').map(Number) ?? MAPS.slice(0, vs ? Math.ceil(Number(opt('pairs', 60)) / drills.length) : 12);
  const other = vs ? mindOf(vs) : {}, jobsN = Number(opt('jobs', defaultJobs()));
  // map k: the k-th mix, and the tested seat alternating, so every drill is played from both sides of the maps
  let jobs = maps.flatMap((map, k) => drills.map((drill) => ({ drill, map, mix: k % MIXES.length, seat: k % 2, budget })));
  if (vs) jobs = jobs.flatMap((j) => (j.drill === 'clash' ? [0, 1].map((old) => ({ ...j, ...other, old })) : ['new', 'old'].map((who) => ({ ...j, ...other, who }))));
  const bundle = await bundled(other.mind); for (const j of jobs) j.bundle = bundle;
  console.log(`${jobs.length} drills (${drills.join(', ')} on ${maps.length} maps${vs ? `, each played twice: this computer against ${other.vs}` : ''}), armies of ${budget}, ${jobsN} at once`);
  const t0 = Date.now(), byJob = new Map();
  const inOrder = () => { const ps = []; for (let i = 0; i + 1 < jobs.length && byJob.has(jobs[i]) && byJob.has(jobs[i + 1]); i += 2) { const p = [byJob.get(jobs[i]), byJob.get(jobs[i + 1])]; if (!p[0].error && !p[1].error) ps.push(p); } return ps; }; // (in the order they started: see sim.mjs)
  let shown = 0;
  const res = await pool(here, jobs, jobsN, (r) => {
    if (r.error) console.log(`  ${r.drill} on map ${r.map}: FAILED\n${r.error}`);
    if (!vs) { if (!r.error) console.log(`  ${r.drill.padEnd(10)} map ${String(r.map).padEnd(5)} ${['blue', 'red'][r.seat]}: held ${pct(score(r))}, kept ${r.kept}% of its army, moving by ${r.react ?? '-'}s`); return false; }
    byJob.set(jobs.find((j) => j.drill === r.drill && j.map === r.map && j.old === r.old && j.who === r.who), r);
    const ps = inOrder(); if (ps.length <= shown) return false;
    shown = ps.length; const v = verdict(ps.map(pairValue), close);
    console.log(`    after ${v.n} pairs (${secs(Date.now() - t0)}): ${(v.m * 100).toFixed(1)}% give or take ${(v.err * 100).toFixed(1)}${v.say ? `: ${v.say}` : ''}`);
    return !args.includes('--all') && !!v.say;
  });
  const ok = res.filter((r) => !r.error);
  if (!ok.length) process.exit(1);
  // drill by drill: how this computer did, and with --vs how the pairs went
  console.log('\ndrill      |  held  | kept | moving by | ' + (vs ? 'against the other computer' : ''));
  for (const d of drills) {
    const rs = ok.filter((r) => r.drill === d && (r.who ?? 'new') === 'new'); if (!rs.length) continue;
    const ps = vs ? inOrder().filter((p) => p[0].drill === d) : [], react = rs.map((r) => r.react).filter((x) => x !== null).sort((a, b) => a - b);
    const v = ps.length >= 2 ? verdict(ps.map(pairValue), close) : null;
    console.log(`${d.padEnd(10)} | ${pct(mean(rs.map(score))).padStart(6)} | ${`${Math.round(mean(rs.map((r) => r.kept)))}%`.padStart(4)} | ${`${react[react.length >> 1] ?? '-'}s`.padStart(9)} | ${v ? `${(v.m * 100).toFixed(1)}% give or take ${(v.err * 100).toFixed(1)} over ${v.n} pairs` : ''}`);
  }
  if (vs && inOrder().length) { const v = verdict(inOrder().map(pairValue), close); console.log(`\nDRILLS: this computer against ${other.vs}: ${(v.m * 100).toFixed(1)}% (give or take ${(v.err * 100).toFixed(1)}) over ${v.n} pairs\n  ${sayIt(v.say, close)}`); }
  console.log(`(held: its share of what both sides have standing at the end, by worth; kept: its staged army still standing at the end; moving by: seconds until half of it was on the move or fighting, the middle drill's)`);
  console.log(`Took ${secs(Date.now() - t0)} for ${ok.length} drills.`);
  const outFile = opt('out', `tools/out/drills-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`);
  mkdirSync(outFile.replace(/\/[^/]*$/, ''), { recursive: true }); writeFileSync(outFile, JSON.stringify(res, null, 1));
  console.log(`All the numbers: ${outFile}`);
}

if (args[0] === '--one') await one(JSON.parse(args[1]));
else if (args.includes('--check')) await check();
else await main();
