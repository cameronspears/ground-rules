// Sparring partners: the game's own computer, bent to play one way, the way a person might try to beat it. Playing the
// computer only against itself shows whether it got better at beating itself; these find what it can't handle.
//   node tools/sim.mjs --style rush      (each map from both sides; the score is the plain computer's, as with --vs)
// Each starts from the real computer on that side (same plan, same rules, same money) and changes only how it plays:
//   rush    small all-in waves from the first minute, never pulling back, whatever it has seen of you
//   turtle  every tower it's allowed and then some, and one huge army that only marches late
//   boom    spends everything on spreading (new field commands, salvagers) and attacks late
//   raid    plays as usual, but a fast squad keeps hitting the edges: salvagers, builders and outlying field commands
// (Flooding one unit is --force tank, or gunship, bomber, colossus ... on blue.)
const CELL = 24, dist = (x, y) => Math.sqrt(x * x + y * y); // (sqrt is exact everywhere; Math.hypot isn't)
export const STYLES = ['rush', 'turtle', 'boom', 'raid'];

export function style(game, team, name) {
  const ai = game.ais.find((a) => a.me === team);
  if (!ai || !STYLES.includes(name)) throw new Error(`no computer on side ${team}, or no style "${name}" (${STYLES.join(', ')})`);
  const set = (o) => { ai.cfg = { ...ai.cfg, ...o }; ai.nextWave = ai.cfg.first; };
  if (name === 'rush') { // and every new fighter goes straight on to the fight (the computer holds them back for the next wave)
    set({ first: 60, wave: 6, gap: 25, grow: 1, towers: 0, retreat: 0 }); ai.behind = () => false; ai.stance = 'attack'; ai.waves = 1; // (waves 1: straight at their base, not the citadel's uplink the first wave races for)
    const think = ai.update.bind(ai);
    ai.update = (dt) => {
      think(dt);
      const w = ai.wave; if (w?.state !== 'attack') return;
      const fresh = game.units.filter((u) => u.team === team && u.def.weapon && !u.def.air && u.type !== 'scout' && u.type !== 'builder' && u.type !== 'harvester' && !u.enter && !u.goal && !u.path.length && !w.units.includes(u));
      if (fresh.length < 3) return;
      for (const u of fresh) { ai.raiders.add(u); ai.guards.delete(u); w.units.push(u); }
      game.orderUnits(fresh, w.target[0], w.target[1], true, true);
    };
  }
  if (name === 'turtle') set({ towers: 9, first: 1200, wave: 70, gap: 400, grow: 6 });
  if (name === 'boom') { set({ hubEvery: 50, salvagers: ai.cfg.salvagers + 3, crew: ai.cfg.crew + 3, first: 960, towers: 1 }); }
  if (name === 'raid') {
    let next = 120, squad = [];
    const think = ai.update.bind(ai);
    ai.update = (dt) => {
      think(dt);
      if (ai.t < next) return;
      next = ai.t + 15;
      const [hx, hy] = ai.home(), hurt = squad.filter((u) => !u.gone && u.hp <= u.def.hp * 0.35); // hurt: home to repair
      for (const u of hurt) ai.raiders.delete(u);
      if (hurt.length) game.orderUnits(hurt, hx * CELL, hy * CELL, false);
      squad = squad.filter((u) => !u.gone && !hurt.includes(u));
      if (squad.length < 6) for (const u of game.units) if (squad.length < 8 && u.team === team && ['tank', 'scout', 'quad'].includes(u.type) && !u.goal && !u.path.length && !ai.raiders.has(u) && !ai.wave?.units.includes(u) && u.hp > u.def.hp * 0.8) { squad.push(u); ai.raiders.add(u); ai.guards.delete(u); }
      if (squad.length < 4) return;
      // the softest spot it has seen: salvagers and builders out working, then field commands far from their home
      const [ex, ey] = game.terrain.bases[game.baseOf(ai.foe)], sx = squad[0].x, sy = squad[0].y, far = (x, y) => dist(x / CELL - ex, y / CELL - ey);
      const prey = [...game.units.filter((u) => u.team === ai.foe && (u.type === 'harvester' || u.type === 'builder') && game.seenBy(team, u.x, u.y)).map((u) => [u.x, u.y, 3]),
        ...[...ai.known].filter((b) => b.team === ai.foe && b.dying < 0 && (b.type === 'fieldCommand' || b.type === 'scrapyard' || b.type === 'derrick')).map((b) => [(b.cx + 1) * CELL, (b.cy + 1) * CELL, 2])];
      const best = prey.map(([x, y, w]) => ({ x, y, s: w * 40 + far(x, y) - dist(x - sx, y - sy) / CELL * 0.5 })).sort((a, b) => b.s - a.s)[0];
      if (best) game.orderUnits(squad, best.x, best.y, true, true);
    };
  }
}
