// Drawing cost of a huge crowd. In the page on the dev server, once the title is up:
//   const H = await import('/tools/horde-bench.js?' + Date.now()); await H.setup(5000); H.bench(100)
// setup(n) starts a game and packs n units (both sides, a mix of everything) onto open ground around the camera,
// half of them on screen; bench(f) draws f frames and reports the median and slow-end ms of the update and the drawing.
// setup(n, true) also drops a town of buildings around them. bench(f, false) draws without playing (the same frame).
// With the rules on their own thread (the page's default: see src/split.ts) the crowd is made in the worker's game, and
// bench's update is the page's share only; fps(ms) is the real frame rate either way.
const g = window.game, CELL = 24;
const MIX = ['rifle', 'rifle', 'rifle', 'rocket', 'grenadier', 'tank', 'tank', 'scout', 'artillery', 'quad', 'gunship'];
const BLDS = ['barracks', 'depot', 'generator', 'scrapyard', 'guardTower', 'airfield', 'radar', 'workshop', 'reactor', 'flakTower'];

// the crowd itself, made in the game that runs the rules (this page's, or the worker's)
export function crowd(game, n = 5000, town = false, seed = 1) {
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const t = game.terrain, N = Math.round(Math.sqrt(t.type.length));
  const [mx, my] = [game.units[0].x / CELL, game.units[0].y / CELL];
  const R = Math.sqrt(n) * 0.7; // cells: a square that holds them all a couple of squares apart
  for (let i = 0, tries = 0; i < n && tries < n * 40; tries++) {
    const cx = Math.floor(mx + (rnd() - 0.5) * R * 2), cy = Math.floor(my + (rnd() - 0.5) * R * 2);
    if (cx < 2 || cy < 2 || cx >= N - 2 || cy >= N - 2 || !t.open(cx, cy, false)) continue;
    const u = game.addUnit(MIX[i % MIX.length], i % 2 ? 0 : 1, (cx + rnd()) * CELL, (cy + rnd()) * CELL);
    u.heading = u.tHead = rnd() * Math.PI * 2; i++;
  }
  if (town) for (let i = 0, tries = 0; i < 400 && tries < 20000; tries++) {
    const k = BLDS[i % BLDS.length];
    const cx = Math.floor(mx + (rnd() - 0.5) * R * 3), cy = Math.floor(my + (rnd() - 0.5) * R * 3);
    if (game.autoPlace(k, i % 2, cx, cy)) i++;
  }
  for (let i = 0; i < game.vis.length; i++) game.vis[i] = 2; // (everything in view, until the fog is next looked at)
  return { units: game.units.length, blds: game.blds.length, mx, my };
}

export async function setup(n = 5000, town = false, seed = 1) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (g.state === 'title') g.menu('deploy');
  let r;
  if (g.split) { while (!g.split.ready || !g.units.some((u) => u.id === 1)) await wait(50); r = await g.split.tool('/tools/horde-bench.js', 'crowd', [n, town, seed]); }
  else r = crowd(g, n, town, seed);
  g.centre(r.mx * CELL, r.my * CELL); g.vx = g.goalX; g.vy = g.goalY;
  g.state = 'play';
  if (g.split) { const t = g.time; while (g.time < t + 0.1) await wait(20); } // (the crowd arrives with the next steps)
  return { units: r.units, blds: r.blds };
}

// (each frame's drawing is waited for: reading back a pixel makes the browser finish the graphics card's work too)
export function bench(f = 100, play = true) {
  const up = [], dr = [];
  for (let i = 0; i < f; i++) {
    let t = performance.now(); if (play) g.update(1 / 60); up.push(performance.now() - t);
    t = performance.now(); g.render(); (g.surface ?? g.ctx).getImageData(0, 0, 1, 1); dr.push(performance.now() - t);
  }
  const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.floor(s.length * p)] * 10) / 10; };
  return { units: g.units.length, blds: g.blds.length, update: [q(up, 0.5), q(up, 0.9)], render: [q(dr, 0.5), q(dr, 0.9)] };
}

// The real frame rate: lets the browser run its own loop for ms milliseconds and counts frames. With the rules on their
// own thread, also how many steps a second they managed (20 is full speed) and the page's time reading each.
export async function fps(ms = 3000) {
  let n = 0; const t0 = performance.now(), time0 = g.time, read = [];
  await new Promise((done) => { const tick = () => { n++; if (g.split) read.push(g.split.lastMs); if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(); }; requestAnimationFrame(tick); });
  const secs = (performance.now() - t0) / 1000, out = { fps: Math.round(n / secs), steps: Math.round(((g.time - time0) / secs) * 20 * 10) / 10 };
  if (g.split) { read.sort((a, b) => a - b); out.readMs = Math.round(read[read.length >> 1] * 10) / 10; }
  return out;
}
