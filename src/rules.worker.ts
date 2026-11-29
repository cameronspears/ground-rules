// The battle's rules, on their own thread (see split.ts): the real game, run as the simulator runs it (no pictures, no
// map painting: tools/headless-core.js), driven by the page one step at a time, with the player's actions applied between.
import { fakeBrowser, prepare, seeded } from '../tools/headless-core.js';
import type { WorkerSide } from './split';

type Any = any;
const post = (m: Any, moved: Transferable[] = []) => (self as unknown as Worker).postMessage(m, moved);
let g: Any = null, side: WorkerSide | null = null;

async function init(m: Any) {
  // the page's settings before the game's modules load (the map's size and the Wild West are fixed when they do)
  fakeBrowser(new Map(m.store), m.screen);
  sessionStorage.setItem('conquer-seed', String(m.seed));
  const [game, audio, art, terrain, territory, split, save] = await Promise.all([import('./game'), import('./audio'), import('./art'), import('./terrain'), import('./territory'), import('./split'), import('./save')]);
  const mods = { game, audio, art, terrain, territory };
  prepare(mods, {});
  if (m.rseed !== undefined) Math.random = seeded(m.rseed); // (a pinned match, as the simulator plays it)
  const { Game, internals } = game as Any, base = Game.prototype.load, saved = m.saved;
  Game.prototype.load = function (this: Any) { if (saved) this.applyGround(saved); base.call(this); if (saved) this.restore(saved); }; // (as the page loads a save)
  g = new Game(document.body);
  side = new split.WorkerSide(g, internals(), audio.audio);
  // saving: the worker knows the whole battle, so it writes the save out and the page stores it
  g.saveGame = async function (slot: string) {
    if (this.state !== 'play' && this.state !== 'paused') return;
    try { const json = JSON.stringify(this.snapshot()); post({ op: 'saved', slot, json, meta: { v: save.SAVE_VERSION, seed: this.seed, players: this.players, size: terrain.N, rules: this.rules, west: terrain.WEST, time: this.stats.time, at: Date.now() } }); }
    catch (e) { post({ op: 'error', message: 'save: ' + String(e) }); }
  };
  const keep = g.store.bind(g); g.store = (k: string, v: string) => { keep(k, v); post({ op: 'store', k, v }); }; // a setting the rules keep (your best Nightmare time, Learn to Play finished) is the page's to store: this thread's own storage is gone when it is
  side.forget(); // (the page drew its own load; the first step sends the whole battle)
  post({ op: 'ready' });
}

async function handle(m: Any) {
  try {
    if (m.op === 'init') return await init(m);
    if (!g || !side) return;
    if (m.op === 'step') {
      side.context(m.ctx);
      const t0 = g.time, w0 = performance.now();
      if (g.state === 'play') { const tick = g.tick(); while (!tick.next().done); }
      const w1 = performance.now(), { msg, moved } = side.step(g.time - t0);
      post({ ...msg, ms: [w1 - w0, performance.now() - w1] }, moved); // (the step's own time, and packing it up)
    } else if (m.op === 'call') side.call(m.name, m.args, m.ctx);
    else if (m.op === 'tool') { const mod = await import(/* @vite-ignore */ m.url); post({ op: 'tool', result: await mod[m.fn](g, ...m.args) }); }
  } catch (e) {
    post({ op: 'error', message: `${m.op}${m.name ? ' ' + m.name : ''}: ${e instanceof Error ? e.stack ?? e.message : String(e)}` });
    if (m.op === 'step') post({ op: 'step', failed: true }); // (the page carries on asking)
  }
}
// one message at a time, in order (starting up waits for the game's modules to load)
let chain = Promise.resolve();
self.onmessage = (e: MessageEvent) => { chain = chain.then(() => handle(e.data)); };
