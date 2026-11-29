// Runs the real game in Node with no screen: the same src/game.ts and src/ai.ts the browser runs, with a
// do-nothing stand-in for the canvas, storage and input (the shared part is tools/headless-core.js). Nothing is
// drawn, no pictures are baked and the map isn't painted; every rule (units, combat, economy, the computer) is
// the game's own code, untouched.
//   import { boot } from './headless.mjs';
//   const { game, match, close } = await boot({ seed: 777, rseed: 1, size: 362, rules: 'standard', level: 'normal' });
// rseed pins Math.random, so the same seed and rseed play the same match every time.
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { prepare, make, fingerprint, fakeBrowser } from './headless-core.js';
export { fingerprint };

// The game's modules bundled into one file, as the browser build does (a tenth of a second). Loaded one by one through
// Vite's dev loader instead, every name one file takes from another (CELL, N, T.ROAD ...) was looked up through a small
// function at every use, which made a match about a fifth slower. The code is the same, so the match is the same.
// opts.mind: another copy of the computer to bundle in. Returns the file's path; whoever asked removes it.
export async function bundle(opts = {}) {
  const { build } = await import('vite'); // (loaded only here: a match that's handed a bundle never loads the bundler)
  const root = fileURLToPath(new URL('..', import.meta.url)), entry = '\0headless-entry';
  const code = ['game', 'audio', 'art', 'terrain', 'territory'].map((m) => `export * as ${m} from '/src/${m}.ts';`).join('\n') + "\nexport * as match from '/tools/match.js';" + (opts.mind ? `\nexport * as mind from '${opts.mind}';` : ''); // (mind: another copy of the computer, for --vs) // (match: the same recorder the browser runs use)
  const out = await build({ root, configFile: false, logLevel: 'error', plugins: [{ name: 'headless-entry', resolveId: (id) => (id === entry ? id : null), load: (id) => (id === entry ? code : null) }], build: { ssr: true, write: false, minify: false, target: 'node22', rollupOptions: { input: entry, output: { format: 'es' } } } });
  const file = `${root}tools/out/headless-${process.pid}-${Date.now()}.mjs`; // (in the project, so it finds three)
  mkdirSync(`${root}tools/out`, { recursive: true }); writeFileSync(file, (Array.isArray(out) ? out[0] : out).output[0].code);
  return file;
}

// opts: seed (the map), rseed (Math.random; leave out for a fresh match each time), size (272, 362 or 452),
// rules ('standard', 'autopilot', ...), level ('easy' .. 'brutal'), players (2 to 4), money, side and foe (blue's and red's: 'army' or 'swarm'; in WILD WEST,
// 'army' (the Settlers) or 'nations'), pictures (see core), bundle (a file bundle() made: skips building), mind (a file in the project holding another computer, served as /tools/out/...: tools/sim.mjs --vs), screen: the window it pretends to have, [width, height, pixel ratio]
export async function boot(opts = {}) {
  const { seed = 777, rseed, size = 362, rules = 'standard', level = 'normal', players = 2, money = 6000, side = 'army', foe = 'army', screen = [1280, 720, 1] } = opts;
  // settings the game reads at load (the map's size is fixed when the terrain module loads)
  fakeBrowser(new Map([['conquer-size', String(size)], ['conquer-rules', rules], ['conquer-level', level], ['conquer-players', String(players)], ['conquer-money', String(money)], ['conquer-hints', 'off'], ['conquer-learned', '1'], ['conquer-side', side], ['conquer-foe', foe]]), screen);
  sessionStorage.setItem('conquer-seed', String(seed));
  // opts.bundle: a file bundle() already wrote (tools/sim.mjs builds once for a whole batch, so each match neither waits
  // for nor holds the bundler: that was half of a match's memory)
  const file = opts.bundle ?? await bundle(opts), own = !opts.bundle;
  let mods; try { mods = await import(pathToFileURL(file).href); } finally { if (own && !process.env.KEEP_BUNDLE) rmSync(file, { force: true }); } // (KEEP_BUNDLE=1: left in tools/out, to read a profile against)
  const match = mods.match;
  prepare(mods, opts);
  // Math.random is pinned last, once everything is loaded: loading draws random numbers of its own, which made the same
  // seeds play different matches
  const game = make(mods.game.Game, document.body, rseed);
  match.bind(game);
  return { game, match, mind: mods.mind?.AI, close: async () => {} };
}
