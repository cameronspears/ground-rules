// Checks the page's copy of the battle against the rules' worker (see src/split.ts). In the page on the dev server:
//   const P = await import('/tools/split-probe.js?' + Date.now()); await P.compare()
// It pauses, waits for the step in flight, and lists every difference in units, buildings, money and the fog (none: the
// page draws exactly what the rules hold), then carries on.
const r = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
export function summary(g) {
  return {
    time: r(g.time),
    units: g.units.map((u) => [u.id, u.type, u.team, r(u.x), r(u.y), r(u.hp), r(u.heading), r(u.tHead), u.goal ? u.goal.map(r).join(',') : '', u.path.length, u.target?.id ?? (u.target ? 'b' : ''), u.ride?.id ?? '', u.riders.length].join(' ')),
    blds: g.blds.map((b) => [b.type, b.team, b.cx, b.cy, r(b.hp), r(b.rise), r(b.dying), b.garrison, b.rally ? b.rally.map(r).join(',') : ''].join(' ')),
    credits: g.prods.map((p) => r(p.credits)), queues: g.prods.map((p) => Object.values(p.queues).map((q) => q.length).join('')),
    divisions: g.divisions.map((d) => (d ? d.units.length : -1)), vis: g.vis.reduce((a, v, i) => (a + v * (i % 97)) % 1000003, 0),
    land: g.territory.owner.reduce((a, v, i) => (a + (v + 2) * (i % 89)) % 1000003, 0), stats: JSON.stringify(g.stats),
  };
}
export async function compare() {
  const g = window.game, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  if (!g.split) return 'not split';
  const was = g.state; if (was === 'play') g.state = 'paused';
  while (g.split.busy) await wait(20);
  const page = summary(g), rules = await g.split.tool('/tools/split-probe.js', 'summary', []);
  g.state = was;
  const out = [];
  for (const k of Object.keys(page)) {
    const a = page[k], b = rules[k];
    if (Array.isArray(a)) { const sb = new Set(b), sa = new Set(a); const miss = b.filter((x) => !sa.has(x)), extra = a.filter((x) => !sb.has(x)); if (miss.length || extra.length) out.push({ k, rules: miss.slice(0, 5), page: extra.slice(0, 5), n: [b.length, a.length] }); }
    else if (a !== b && k !== 'time') out.push({ k, rules: b, page: a }); // (the page's clock runs on while it waits, paused)
  }
  return out.length ? out : 'same';
}
// A mode played for secs of game time as fast as the worker goes, checked against the page every minute: the differences,
// and anything the console said in the meantime (errors and warnings)
export async function mode(secs, check = 60) {
  const g = window.game, said = [], err = console.error, warn = console.warn;
  console.error = (...a) => { said.push('E ' + a.join(' ').slice(0, 300)); err(...a); }; console.warn = (...a) => { said.push('W ' + a.join(' ').slice(0, 300)); warn(...a); };
  const log = [];
  try { while (!g.split.ready) await new Promise((ok) => setTimeout(ok, 50)); if (g.state === 'title') g.menu('deploy'); for (let t = 0; t < secs && g.state === 'play'; t += check) { await run(check); log.push([Math.round(g.time), g.units.length, g.blds.length, await compare()]); } }
  finally { console.error = err; console.warn = warn; }
  return { rules: g.rules, state: g.state, log, said };
}
// Plays on as fast as the worker can (no drawing: works with the page hidden) for so many seconds of game time
export async function run(secs) {
  const g = window.game, end = g.time + secs, tick = () => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = ok; c.port2.postMessage(0); });
  while (g.time < end && g.state === 'play') { g.split.pump(0.1); await tick(); }
  return g.time;
}
