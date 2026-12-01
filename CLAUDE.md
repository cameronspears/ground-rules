# Ground Rules

An original browser real-time strategy game: Vite + TypeScript, Canvas2D pixel art baked from voxel models.

## Before any design or balance change

Read [TENETS.md](TENETS.md). It's what the game is for, the lane of every unit and building, the checks to run, and the current baseline numbers. Judge every idea against it, and say plainly when an idea breaks a tenet or duplicates a lane.

When a change adds, removes or retunes a unit or building, update the lanes table in TENETS.md and the in-game strong/weak text (`VS` and `ROLE` in `src/game.ts`, and `SWARM_VS` and `SWARM_ROLE` in `src/swarm.ts` for Swarm's own pieces) in the same change. When a change moves the baseline on purpose, update the baseline table.

## Where things live

- `src/game.ts`: the game itself (units, buildings, combat, drawing, input, HUD).
- `src/hud.ts`: the war room: the fronts strip across the top of the battlefield (one card per fight) and the badges for what's waiting on you. Page-only; it reads the game and never changes play.
- `src/ai.ts`: the computer opponent.
- `src/build.ts`: costs, build times, production, economy constants.
- `src/combat.ts`: weapons, damage and building health.
- `src/terrain.ts`: map generation and painting; `src/territory.ts`: road networks and borders.
- `src/art.ts`: voxel models for every unit and building.
- `src/split.ts` and `src/rules.worker.ts`: in the browser the battle's rules run in a Web Worker and the page only draws and listens (see the top of `split.ts`). A new Game field crosses on its own; one only the page uses goes in its `PAGE` list. `?oneThread` runs it all on the page; `tools/split-probe.js` checks the page's copy against the worker's.

## Checking a change

`npm run check` runs the type check, the maths check, the two map checks below and the stuck-hunter's quick check in one go, and fails if any of them finds a problem.

For anything that touches routes, movement or steering (`src/path.ts`, `move` in `game.ts`), `node tools/stuck-hunt.mjs` sends every unit type to random spots on two maps of every type and reports every unit that got stuck, gave up or stood where it can't, each with the command that repeats it (`--seed`, `--trace x,y` to follow one unit second by second, `--timing` for how long route planning takes). `--check` (in `npm run check`) must find none stuck.

The rules and the map use `src/dmath.ts` (`dm.sin`, `dm.hypot` and so on), never the browser's own `Math.sin`, `cos`, `atan2`, `hypot`, `exp`, `pow` or `**`: every browser rounds those its own way, so one stray call makes the same match play differently on two devices. `node tools/check-maths.mjs` catches strays; files that only make pictures or sound are listed in it and may use anything. (`Math.sqrt`, `floor`, `round`, `min`, `max` and `abs` are exact everywhere and fine.)

For anything that touches map generation (terrain, water, roads, villages, bridges, the citadel):

- `node tools/check-maps.mjs 50` builds 50 random maps and tests the "does this make sense?" rules (nothing on water or roads, roads never through water, no stray water, lakes in low ground, bridges meeting roads, and so on). It must print `0 problems`. When you find a new kind of mistake, add a rule for it there so it can't come back.
- `node tools/check-maps.mjs sweep` is the big test: 10 maps of every map type, each as two- and four-player, from fresh seeds every run, spread over all 64 bits as the game picks them (`big` does the same for a plain run; `sweep 30` for more, `kind=coast` for one type). Problems come grouped by rule with how they spread over map types, players and places, so a pattern shows. Every report ends with the one command that repeats a failing map in full (`seed=<seed> players=4`), and a sweep prints the line that runs the same maps again. Add `rule=<part of a name>` to run only some rules, `all` to list every problem and `times` to see what each rule costs. Maps run side by side on all cores but two (`WORKERS=n` to change it), so add rules freely to `RULES`: the runner needs nothing else.
- `node tools/check-roads.mjs` walks every road on four maps and checks it's painted the whole way. It must print `0 gaps` for each. Run it after any change to map painting or roads.
- `node tools/paint-hash.mjs std --save before.json` (and `west`) before a change to the painter, then `--check before.json` after: it hashes every pixel of a spread of chunks (the bridge layer too) and times them. A change meant only to speed painting up must print `all N identical`.
- `node tools/feature-sheet.mjs 6` paints close-ups of every lake, bridge, ford, citadel gate and village into `tools/out/*.png`. Look at them for what rules can't catch.
- Mirrored features are built once and copied exactly to their twins (computing each twin separately drifts by a square through rounding).
- When a change alters what the generator makes from a seed, raise `SAVE_VERSION` in `src/save.ts`: saves keep only the seed and what play changed, so an old save over a new map lays its roads and changes in the wrong places.

For anything that touches drawing speed, `/tools/draw-check.html?units=3000&steps=80` (at 1512x945) draws one fixed battle frame: `await drawCheck.loop(4000)` times it in the browser's own loop, `drawCheck.hash()` hashes every pixel (take it before and after: a speed-up must not change it; hash only after timing, since reading pixels back makes Chrome draw that canvas in software).

For anything that touches phones or tablets: every touch screen plays only Autopilot, as the commander (no mode picker, no lesson, no building or picking units). It gets its own layout (`drawPhone` in `game.ts`: stance and plan under the left thumb, call-ins and strikes under the right, FOLLOW under the radar) and finger controls (the `tch` field: drag and flick to slide, pinch to zoom, a tap only lands what's being aimed). Held upright it asks to be turned (`style.css`). In the browser, a window narrower than 768 pretends to be a phone (height 560 or more: a tablet); synthetic `PointerEvent`s with `pointerType: 'touch'` drive the fingers. The preview pane's screenshots count as leaving the page, which pauses a phone's battle: `Object.defineProperty(document, 'hidden', { get: () => false })` stops that while testing, and `?oneThread` lets you set `game.points[0]` directly.

For anything that touches the models (`src/art.ts`, `src/bake.ts`), open `/tools/models.html` on the dev server: every unit (both teams, four angles) and building drawn large. `?part=units|base|civic|life|swarm|west`, `?night=1`, `?scale=N`, `?only=tank,rifle`, and with `part=west`, `&side=nations` for the Plains Nations and `?frames=1` for each moving model's animation frames side by side. Check team colour still reads at `?part=zoom` (game size).


For anything that touches balance, the economy or the computer, play it out with `node tools/sim.mjs`: computer-vs-computer matches of the real game with no screen, several at once (two maps, three runs each, 25 minutes by default; `--mode`, `--level`, `--plans`, `--maps`, `--runs`, `--min`, and `--force tank` to have blue flood one unit). To judge a change to the computer (`src/ai.ts`), `node tools/sim.mjs --vs HEAD` plays it against the last commit's from both sides of new maps until the answer is safe, and says BETTER, WORSE or LEVEL (a few minutes; it scores the share of army worth over the first 12 minutes, as later minutes are mostly chance; `--min 25` to judge the late game). For how it fights, `node tools/drills.mjs --vs HEAD` plays staged battles of a minute or three (a clash, a raid on its base, an attack into a bigger army), each in seconds, and shows which behaviour moved. To hunt a strategy that always wins, play every plan against every other as both colours on at least four maps: two maps once made a plan look unbeatable that wasn't. Each match is pinned (the same map and run always play the same match), so compare before and after on the same runs. `node tools/sim.mjs --check` is its self-test. `--level brutal --rival normal` plays one level against another (the difficulty ladder in TENETS.md). `node tools/cloud.mjs` plays such paired matches on Vercel Sandboxes instead of this Mac, many experiments side by side (it costs a little money: see the top of the file; `setup` once, `clean` after a stopped run). `--style rush|turtle|boom|raid` plays the computer against a sparring partner that plays one way a person might (`tools/styles.js`), scored like `--vs`: WORSE there is a weak spot to fix (baselines: TENETS.md, "Computer strength"). Anything only for looks (smoke, sparks, rubble, flares, the people and animals of the countryside, sound) draws its random numbers from `fx()` in `game.ts` (or audio's own), never `Math.random`: the rules' dice must not depend on what's on screen, or the same match stops playing the same and the simulator can't skip the decoration. It runs the game's own code; only screen-only pictures are skipped (`tools/headless-core.js` lists them). The same match plays out identically, to the last bit, in Node and in any browser: `/tools/headless.html?seed=777&rseed=1&min=30` (add `&rules=west`, `&side=nations` or `&foe=swarm` for the other sides) must print the same fingerprint as the same match in Node. That's what online play and replays will stand on, so keep it true (see below).

Run the dev server (`npx vite --port 5199`) and use the browser. `window.game` is the Game object. `/tools/headless.html?seed=777&rseed=1&min=3` plays the simulator's match in the browser.
