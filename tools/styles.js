// Sparring partners: the game's own computer, bent to play one way, the way a person might try to beat it. Playing the
// computer only against itself shows whether it got better at beating itself; these find what it can't handle.
//   node tools/sim.mjs --style rush      (each map from both sides; the score is the plain computer's, as with --vs)
// Each starts from the real computer on that side (same plan, same rules, same money) and changes only how it plays:
//   rush    small all-in waves from the first minute, never pulling back, whatever it has seen of you
//   turtle  every tower it's allowed and then some, and one huge army that only marches late
//   boom    spends everything on spreading (new field commands, salvagers) and attacks late
//   raid    plays as usual, but a fast squad keeps hitting the edges: salvagers, builders and outlying field commands
//   towers  every building it starts (once it has power and a barracks) is a tower, crept out toward the enemy, with extra builders
//   hubs    a new field command the moment it can pay for one, as many as the map allows, with extra builders
//   towerhubs  both: spreads with field commands and walls every one in with towers
//   spam-tank, spam-rifle, spam-gunship ... every factory turn spent on that one unit (as --force, but either side)
// (Flooding one unit is --force tank, or gunship, bomber, colossus ... on blue.)
const CELL = 24, dist = (x, y) => Math.sqrt(x * x + y * y); // (sqrt is exact everywhere; Math.hypot isn't)
const FIGHTERS = ['rifle', 'rocket', 'grenadier', 'scout', 'tank', 'artillery', 'quad', 'gunship', 'bomber', 'colossus'];
export const STYLES = ['rush', 'turtle', 'boom', 'raid', 'towers', 'hubs', 'towerhubs', ...FIGHTERS.filter((k) => k !== 'scout').map((k) => 'spam-' + k), 'x-early', 'x-stream', 'x-stubborn', 'x-notowers', 'x-lessinf', 'x-moreinf', 'x-inf3', 'x-inf4', 'x-salv'];

export function style(game, team, name) {
  const ai = game.ais.find((a) => a.me === team);
  if (!ai || !STYLES.includes(name)) throw new Error(`no computer on side ${team}, or no style "${name}" (${STYLES.join(', ')})`);
  const set = (o) => { ai.cfg = { ...ai.cfg, ...o }; ai.nextWave = ai.cfg.first; };
  // rush is four parts, each also a style of its own (x-early, x-stream, x-stubborn, x-notowers), to find which one carries it
  const parts = name === 'rush' ? ['x-early', 'x-stream', 'x-stubborn', 'x-notowers'] : [name];
  if (parts.includes('x-early')) { set({ first: 60, wave: 6, gap: 25, grow: 1 }); ai.stance = 'attack'; ai.waves = 1; } // (waves 1: straight at their base, not the citadel's uplink the first wave races for)
  if (parts.includes('x-stubborn')) { set({ retreat: 0 }); ai.behind = () => false; }
  if (parts.includes('x-notowers')) set({ towers: 0 });
  // (an idea for the computer itself can be tried here first as an x- style: one that beats the plain computer is worth building in)
  if (name === 'x-lessinf') set({ infantry: ai.cfg.infantry / 2 }); // half the foot soldiers (the money goes to armour)
  if (name === 'x-moreinf') set({ infantry: ai.cfg.infantry * 2 });
  if (name === 'x-inf3') set({ infantry: ai.cfg.infantry * 3 });
  if (name === 'x-inf4') set({ infantry: ai.cfg.infantry * 4 });
  if (name === 'x-salv') set({ salvagers: ai.cfg.salvagers + 2 }); // two more salvagers
  if (parts.includes('x-stream')) { // every new fighter goes straight on to the fight under way (the computer holds them back for the next wave)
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
  const towers = name === 'towers' || name === 'towerhubs', hubs = name === 'hubs' || name === 'towerhubs';
  if (towers || hubs) set({ crew: ai.cfg.crew + 3, ...(hubs ? { hubEvery: 10 } : {}), ...(towers ? { towers: 99 } : {}) });
  if (towers) {
    const plain = ai.nextStructure.bind(ai); let k = 0;
    ai.nextStructure = () => {
      const pw = game.powers[team];
      if (pw.made - pw.used < 40 || !ai.count('barracks') || !ai.count('fieldCommand')) return plain(); // power, a barracks and a heart first
      const d = ai.D[['guardTower', 'emplacement', 'guardTower', 'flakTower'][k++ % 4]];
      return ai.needs(d.key).every((x) => game.owns(x, team)) ? d : ai.D.guardTower;
    };
  }
  if (hubs) { // and doesn't wait for one to finish before starting the next
    const think = ai.update.bind(ai); let next = 30;
    ai.update = (dt) => {
      think(dt);
      if (ai.t < next || !ai.count('fieldCommand')) return;
      next = ai.t + 4;
      if (game.prods[team].credits < ai.D.fieldCommand.cost + 200) return;
      const spot = ai.frontier();
      if (spot && game.autoPlace('fieldCommand', team, spot[0], spot[1], true)) game.startSite(game.blds[game.blds.length - 1]);
    };
  }
  if (name.startsWith('spam-')) { // as tools/sim.mjs --force: until that unit's factory stands it plays as usual
    const key = name.slice(5), real = game.catalog(team), on = () => game.owns(real[key].from, team), fake = new Proxy(real, { get: (o, k) => (FIGHTERS.includes(k) && on() ? o[key] : o[k]) });
    Object.defineProperty(ai, 'D', { get: () => fake });
    const q = game.prods[team].queues;
    for (const [from, line] of Object.entries(q)) line.push = function (...jobs) { for (const j of jobs) { const to = j.def.from && j.def.from !== from ? q[j.def.from] : this; if (to.length < 6) Array.prototype.push.call(to, j); } return this.length; };
  }
}
