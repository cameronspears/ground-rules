// Stress test for huge battles: the real game with no screen, a normal match started, then thousands of extra
// units dropped onto the map in armies that march at each other. Prints how long a battle step takes.
//   node tools/horde.mjs --units 10000 --steps 60
//   node --cpu-prof --cpu-prof-dir tools/out tools/horde.mjs --units 10000   (then open the .cpuprofile in Chrome)
// --blob: each side's army stands packed together and is ordered in groups of 200 (as a player orders a big army),
// instead of scattered over half the map in groups of 40 (the worst case for route-finding)
// Options: --units N (extra units, split between two sides)  --warm N (steps run first, untimed: past the first orders' route backlog)  --steps N  --seed 777  --size 362|452  --fp (print a fingerprint)
import { boot, fingerprint } from './headless.mjs';

const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const units = Number(opt('units', 10000)), steps = Number(opt('steps', 60)), seed = Number(opt('seed', 777)), size = Number(opt('size', 362));
const { game: g, match } = await boot({ seed, rseed: 1, size });
await match.start('armour', 'armour');
const CELL = 24, N = g.terrain.n ?? Math.round(Math.sqrt(g.terrain.type.length));
const MIX = ['rifle', 'rifle', 'rifle', 'rocket', 'grenadier', 'tank', 'tank', 'scout', 'artillery', 'quad', 'gunship'];
// each side's armies stand in blocks on open ground around its half of the map, and are sent at the far half
let r = 12345; const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
const made = [[], []], blob = args.includes('--blob');
for (let i = 0, tries = 0; i < units && tries < units * 50; tries++) {
  const team = i % 2, side = team ? 1 : -1;
  const cx = blob ? Math.floor(N / 2 + side * N * 0.18 + (rnd() - 0.5) * Math.sqrt(units) * 0.9) : Math.floor(N / 2 + side * (10 + rnd() * N * 0.3) + (rnd() - 0.5) * 20);
  const cy = blob ? Math.floor(N / 2 + (rnd() - 0.5) * Math.sqrt(units) * 0.9) : Math.floor(N / 2 + (rnd() - 0.5) * N * 0.5);
  if (!g.terrain.open(cx, cy, false)) continue;
  const u = g.addUnit(MIX[i % MIX.length], team, (cx + rnd()) * CELL, (cy + rnd()) * CELL);
  made[team].push(u); i++;
}
const G = blob ? 200 : 40;
for (const t of [0, 1]) for (let k = 0; k < made[t].length; k += G) { const grp = made[t].slice(k, k + G), x = (N / 2 + (t ? -1 : 1) * N * 0.2) * CELL, y = blob ? N / 2 * CELL : grp[0].y; g.orderUnits(grp, x, y, true); }
const times = [], pathT = []; globalThis.pathTiming = true; // (the route planner's share of each step: see timed() in src/path.ts)
const cpu = () => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; }; // (processor time this process used: other work on the machine doesn't count)
const warm = Number(opt('warm', 0)); for (let s = 0; s < warm; s++) g.step(1 / 20);
for (let s = 0; s < steps; s++) { const p0 = globalThis.pathMs ?? 0, t0 = cpu(); g.step(1 / 20); times.push(cpu() - t0); pathT.push((globalThis.pathMs ?? 0) - p0); }
const q = (p) => { const a = [...times].sort((x, y) => x - y); return Math.round(a[Math.floor(a.length * p)] * 10) / 10; };
console.log(JSON.stringify({ units: g.units.length, blds: g.blds.length, stepMs: { median: q(0.5), p90: q(0.9), max: q(0.99) }, pathMs: { mean: Math.round(pathT.reduce((a, b) => a + b, 0) / steps * 100) / 100, worstStep: Math.round(Math.max(...pathT) * 10) / 10, worstRoute: Math.round((globalThis.pathWorst ?? 0) * 10) / 10, routes: globalThis.pathCalls ?? 0 }, ...(args.includes('--fp') ? { fp: fingerprint(g, true) } : {}) }));
process.exit(0);
