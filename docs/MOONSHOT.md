# Moonshot: tiny and smooth

The goal: Ground Rules loads in a blink, fits easily in memory and never stutters, and plays exactly as before.

Hard rule: pinned simulator matches keep identical fingerprints, and every baked picture stays pixel-identical. Anything that changes how the game looks or sounds is the owner's call.

## Results (27 November 2026)

Measured on the 16 GB Mac, production build, a 4-side Wild West game (seed 777, Settlers v Nations) unless noted. The machine was heavily loaded by other simulations throughout, so times are noisy; old and new were run alternately.

| | Target | Before | After |
|---|---|---|---|
| Code to start playing (zipped) | under 500 KB | 416 KB | **271 KB** (245 KB game, 26 KB map painter) |
| Sound, fetched after the first click | (no target) | 4.0 MB, line tables for all three voice packs in the code | 1.8–2.1 MB: Opus (voice 12 kbps, effects 32 kbps; MP3 kept for browsers without Opus), only the pack in play and its 6–8 KB line table |
| Unit and building pictures | under 150 MB | 417 MB | **61 MB** |
| All pictures, painted map included | — | 619 MB | 263 MB (the map is 203 MB of it, unchanged) |
| Load to the title | under 2 s | 9.6 s | 8.1 s (map painting is now nearly all of it) |
| All pictures baked | — | 15.8 s after page start | 10.9 s |
| Baking every army unit | — | about 430 ms | about 250 ms |
| Drawing a 638-unit battle | steady 60 fps | not measured | 12 ms a frame typical, 15 ms slow end; rules 3 ms typical, 8 ms slow end (CPU only: the browser pane was hidden, so real frame rate is not measured) |

What changed:

1. **Pictures keep only the box their pixels fill.** Each was a cell sized for its model at any angle with its longest shadow, three quarters empty. Shadows, colourless, are shared by every team's copy.
2. **No three.js.** It was a quarter of the code and did one job: draw block models into pictures. `bake.ts` does it with a few dozen lines of WebGL2, the same lighting written out from the shader three.js built, with the same sums in the same order.
3. **Faster baking**: the pixel finishing runs inside each picture's box, and the drawing is read straight back.
4. **The railroad search** (Wild West) checks only the places near each candidate line: 1.8 s became 75 ms, with the same track on 24 maps.
5. **Loading overlaps**: the pictures for after the title bake while the map painters finish, and painters past the opening view always have their next chunk waiting.
6. **Lost graphics context**: if the browser drops the baker's drawing (short of GPU memory, or too many open), the picture is drawn again instead of staying blank all game. The old three.js baker had the same flaw; it was seen happening during this work.

How each was checked: every one of the 6,230 pictures of the Wild West game and 1,693 of a Standard army-v-Swarm game, plus the title cards, compared pixel by pixel against the old code at their anchors; pinned matches identical in Standard, Swarm and Wild West (both side pairings); `node tools/sim.mjs --check` passes; each mode started and played with no errors.

## Not reached, and why

- **Load under 2 s.** The title waits on the map painters. A follow-up (branch `claude/faster-painter`, merged here) made painting about twice as fast with every pixel the same (`tools/paint-hash.mjs` proves it), but a 512-pixel chunk still takes a few tenths of a second and the opening view needs 16. Load to the title after it was not re-timed on a quiet machine.
- **Steady 60 fps, proven.** Needs the browser pane shown on a quiet machine to time real frames.
- **No hitches from baking.** Fewer, but a few background bakes still take 20 to 190 ms in the first seconds after the title. The real fix is baking in a worker.

# Moonshot: huge battles

The goal: tens of thousands of units and hundreds of buildings, with ease. Hard rule as before: pinned simulator matches keep identical fingerprints (checked: the original, each branch and the merge play `sim.mjs` matches bit for bit alike; `sim.mjs --check` passes).

Tools: `node tools/horde.mjs --units 10000` (the rules alone, thousands of extra units marching at each other; `--fp` for a fingerprint) and `tools/horde-bench.js` in the page (drawing cost of a packed crowd; see its header).

## Results (27 November 2026, a loaded 16 GB Mac, CPU timings: the browser pane was hidden)

| | Before | After |
|---|---|---|
| Drawing, 30,000 units, ~16,500 on screen (furthest zoom) | 121 ms | ~40 ms |
| Drawing, 30,000 units, ~6,000 on screen (normal zoom) | ~37 ms | ~20 ms |
| Rules, one step, 10,000 units fighting | ~67 ms | ~36 ms |
| Rules steps a second at 60 fps | 60 | 20 (as the simulator always ran them) |

What changed:

1. **Drawing on the graphics card** (`src/sprites.ts`): trees, buildings, units and shadows go in one batch, two calls a frame instead of one per picture. The light of the hour, re-aimed shadows and hit flashes are worked out there. Units, buildings, trees and the panel match the old pictures pixel for pixel (shadows within a shade and a pixel).
2. **Fixed steps**: the rules run 20 steps a second whatever the screen's rate; each frame draws units slid between their last two steps.
3. **Drawing bookkeeping**: off-screen units skipped first, depth against nearby buildings only, an exact fast depth sort, the radar's dots in one picture, the side panel asks about every unit once a frame.
4. **The rules** (helper branch, merged): quicker route search, neighbour loops without callbacks, buckets that know which sides are in them, a flat copy of where everyone stands, all-pairs order checks replaced by nearby-only ones (a 5,000-unit order: 336 ms to 9 ms), and smaller whole-army scans removed.

## Second round (same day)

5. **Steps spread over frames**: in the browser a rules step is worked through in slices over the frames before the next is due; the screen shows the last two finished steps. The simulator steps whole through the same code.
6. **The furthest zoom** (the owner's usual view; 3024x1890 on their screen): units, trees and people are plain records drawn after the sort, no per-unit throwaway functions; unit symbols are one ready-made picture each. 14,000 of 30,000 units in view: 54 ms a frame to about 28.
7. **Effects at scale**: puffs, shots, blasts and health bars through batches; a blast's fireball and scorch are ready-made pictures. A 10,000-unit clash raises 40,000-70,000 puffs and 3,500 blasts at once: drawing them went from about 220 ms to a few.
8. **Steering look-ahead** reads neighbours' size from the grid's flat copy.

Worst case measured: 10,000 units meeting head-on in one packed mass at the furthest zoom, in the browser on the loaded Mac: about 6 frames a second (a rules step about 100 ms in the browser, about 50 in Node; drawing about 44 ms of processor and 16 of graphics card). Smaller and steadier battles are far better; this is the case still to win.

## Third round: where the time goes now

9. **The dead leave the unit list once a step** (each death rebuilt all ten thousand), and **route search copies routes out directly** (Int32Array.from was a fifth of it). A packed 10,000-unit step: about 50 ms to about 30-38 (Node; the machine was loaded, so ranges).

Real frames in the browser, the owner's view (furthest zoom, 3024x1890 frame), from the game's own loop:

| | Frames a second |
|---|---|
| Empty map | 60 |
| 3,000 units fighting | 30-35 (rules about 10 ms a frame, drawing about 15) |
| 10,000 units meeting in one packed mass | 6-10 |

What a packed 10,000-unit step spends: about a third re-planning routes (units jostled in the crush plan again across the field, about 22 searches of 2,500 squares a step, which fills the step's route budget every step), about a third moving and steering, the rest keeping personal space, fighting and the step's other passes. Tried and dropped: reading neighbours' size from the flat copy in personal space, and writing the route estimate inline (no difference measured).

The flat-data unit core proposed after round two doesn't pay for itself on this profile: the hottest loops already read flat copies, and what's left is logic and the route budget. The two levers left:

- **Rules on their own thread.** Drawing and rules stop taking turns: at 3,000 units that alone is 60 fps (drawing about 15 ms). Play stays identical: the rules thread runs the simulator's code unchanged. The work is in the plumbing: the screen reads about 120 kinds of game state, and the player's orders must go to the rules thread as messages applied between steps.
- **Shared routes in a crush**: done in the fourth round.

## Fourth round: shared routes (the owner agreed to a change in how units move)

10. **Shared routes in a crowd** (`sharedPath` in `src/path.ts`): a unit far from where it's going that needs a new route, and a group order, read it off a distance map worked out once outward from the destination's area (8 by 8 squares), only as far as anyone has needed, and kept until the ground it covers gets harder to cross (felled trees don't count). An area gets a map only once 8 units have asked for it; fewer are searched as before (a map spreads every way, so for a few units it costs more than one search heading straight there).

| | Before | After |
|---|---|---|
| Route planning, packed 10,000-unit battle | about 22 ms a step | 1-2 ms |
| Whole step, same battle (alternated runs) | about 40 ms | about 31 ms |
| Route planning, a normal 25-minute match | about 10% of it | about 10% |

Matches no longer replay bit for bit against the old code (they still repeat exactly against themselves: `sim --check` passes, and checks every kept route can still be walked). The same game, by 24 matches each way (maps 777, 4242, 1234, 5555, 25 minutes): armies, fights, towns and land alike at every checkpoint; old 15 blue ahead, 1 even, 8 red; new 9 blue, 3 even, 12 red (one twelve-match set leaned each way; the other matched).

11. **Baked pictures kept in plain memory**: copying one to the batch's sheets read it back off the graphics card first (half a millisecond each), so a big army's pictures appearing at once froze the screen about a second. Now free.

Frame work in the browser after round four (furthest zoom, 3024x1890 frame; processor time a frame, the pane hidden so no real frame count): 3,000 units, the opening clash about 25 ms a frame (worst 41), 20 seconds on about 10; 10,000 units, the opening clash about 90 ms (a rules step there is about 120 ms in the browser against about 30 in Node: tens of thousands of smoke puffs and the clean-up of so many short-lived objects; worth a look next).

## Fifth round: the rules on their own thread

12. **The battle's rules run in a Web Worker** (`src/rules.worker.ts`, `src/split.ts`). The worker runs the real game exactly as the simulator does (`tools/headless-core.js`: no pictures, no painting), so play there is the simulator's play: pinned matches and the horde keep their fingerprints, `sim.mjs --check` passes. The page keeps a Game only to draw and to listen. After each step the worker sends what the screen reads: every unit's numbers in one typed array and who it points at in another, its route and waypoints when they change, each building and each other Game field when it changed, and only-drawn things as news (new smoke, blasts, shells, sounds, marks pressed into the ground, trees starting to fall, changed squares, the fog and borders when worked out again). Every player action goes across as a message applied between steps, and also runs on the page at once so the click answers straight away; the next step overwrites whatever the page's copy made of it. `?oneThread` in the address runs everything on one thread as before (so do the simulator and tools). `tools/split-probe.js` checks the page's copy against the worker's: identical after 8 minutes of AUTOPILOT, 4 of Standard against the Swarm, Wild West on both sides and BLITZ, through saving and loading, the camp's pack and pitch, and the tutorial's first nine steps.

Measured 27 November 2026 at the furthest zoom, 1512x945 view (3024x1890 frame). The Mac was busy with other sessions' simulators the whole time (load average about 12), so absolute numbers are low; the two ways were measured back to back on the same battle:

| 3,000 units fighting | One thread | Rules in the worker |
|---|---|---|
| Frames a second | 17 | 36 |
| Rules steps a second (20 is full speed) | 14.4 (slowed: the frame couldn't fit a step) | 19.6 |
| The page's share of a step | the whole step (about 20 ms) | about 4.5 ms to read it, once every three frames |
| The worker's step, and packing it up | | 14-40 ms, 5 ms |

At 10,000 units (the packed head-on crowd), the page keeps drawing at 9-19 frames a second while the worker works through steps of 750 ms falling to 100 ms (the route-finding backlog of ten thousand fresh orders, and the crush): the screen no longer waits for them, but the battle runs at 2-6 steps a second until the crowd thins (20 again by about 3,000). The page reads a 10,000-unit step in about 8-10 ms.

Not reached: **60 frames a second at 3,000 measured.** On this loaded machine drawing alone took 30-40 ms a frame in both ways, so 36 is what it gives; the page's work beyond drawing is now about 1.5 ms a frame on average (reading a step every third frame; smoke, people and animals aged the frame after). With drawing at the 15 ms measured on a quieter run in round three, that comes to about 16.5 ms: right at 60, with some frames over. Measure again on a quiet machine with the pane shown (`tools/horde-bench.js`: `setup(3000)` then `fps()`, which also reports the worker's step rate and the page's reading time).

What's left, biggest first:
- **Drawing** is now nearly all of the page's frame. The levers are the ones from round two (fewer, bigger batches; less per unit at the furthest zoom).
- **The worker's step at 10,000** was the route-finding backlog and the crush (measured before round four's shared routes were merged in, which take most of the route planning out of a packed step).
- **Packing a step** (5 ms at 3,000) could send units' numbers as 32-bit and skip unchanged ones; reading it on the page is already small.

## Sixth round: the drawing itself

Measured on `tools/draw-check.html`: one fixed battle frame (the real game, dice pinned, 2,300 units fighting at the furthest zoom, 3024x1890), drawn by the browser's own loop with nothing read back, and its every pixel hashed. Day and night frames hash the same before and after: nothing on screen changed.

13. **Trees keep their screen spots** (about 6,800 are in view at the furthest zoom, three times the units), **glints skip the sine** for sparkles that can't be lit this frame, **each unit kind's look is remembered** (asking the lazy-baking proxy for every unit, every frame, cost), the batch **writes a rectangle's record directly** (12,000 smoke puffs a frame), and **the radar's dots go to the graphics card only when one moved**.
14. **The hills' shadows are worked out in a worker of their own** (`src/hills.ts`, `src/hills.worker.ts`) when the sun moves on a step: before, that was 1.5 ms of every frame for a second at a time, about half of all frames in play. The same code still runs on the page where there are no workers.
15. **Clouds, glows and headlight beams are ImageBitmaps**, and empty shot and health-bar layers aren't laid over the screen.

| The fixed 2,300-unit frame (best of several runs, the old and new code taking turns) | Before | After |
|---|---|---|
| The page's time per frame | 10.7-11.4 ms | 8.5-10.4 ms |
| Hill shadows, the half of frames they were worked on | +1.5 ms | 0 |
| Frames a second | 60 (on a calm moment) | 60 |

In the real game (rules in the worker), a fresh 3,000-unit clash ran at 37-58 frames a second while it was 3,000 to 2,000 strong, 46-54 at 1,500-2,000, and a steady 60 below about 1,000, with the rules at full speed throughout. The Mac was shared with other sessions' simulators (load 7-12), so these swing by 10 either way.

Where a live frame's 15 ms goes now: the main batch (trees, units, buildings, smoke, the depth sort, about 7 ms in all), the side panel 2, glows and the colour grade 1.5, health bars 0.6, and a wait of a millisecond or two for the graphics card before the cloud shadows. That wait is the card: at 3024x1890 each frame lays a dozen whole-screen layers (the map, hill shadows, three sprite-batch canvases, clouds, bloom, the warm wash, the vignette, the fog, the browser's grade). **The next lever** is drawing the world in one WebGL canvas instead of a 2D canvas with three WebGL canvases laid over it: one pass chain on the card, no copies between canvases. It's a large change, and blends computed on the card rather than by the canvas could differ by a shade here and there, so it needs an eye on the pictures (and the owner's OK on any visible change).

## Seventh round: the battlefield in one WebGL surface

16. **One WebGL surface for the whole battlefield** (`src/surface.ts`): it paints like the 2D canvas it replaced, so the drawing code is unchanged; soft light, bloom, the vignette and the shadow layer are passes on the card; big or changing pictures (map tiles, borders, fog, hill shadows, flare layers) have textures of their own, copied again when `touch()` says they changed. What's drawn after the fog goes on a clear 2D canvas over it. Pixel for pixel against the old drawing (two zooms; noon, sunset, dawn, night, a hit flash): within 2 colour levels almost everywhere, at most 7 on a few hundred night pixels.

| The owner's view (furthest zoom, 3024x1890), 8,000 units, a frame (processor and card) | Before | After |
|---|---|---|
| Noon | 30 ms | 19 ms |
| Night | 39 ms | 28 ms |

Real frames, everything together (rules in the worker, shared routes, the surface), the owner's view, the pane shown, 27 November 2026:

| Battle | Frames a second | Rules steps a second (20 is full speed) |
|---|---|---|
| 2,500 units fighting (down to 1,800) | 60 | 20 |
| 10,000 units meeting head-on, at 7,500 left | 36-43 | 9-10 |
| the same, at 4,800 | 39 | 19 |
| the same, at 4,000 | 53-57 | 20 |

## Eighth round: the 10,000-unit clash at full speed

17. **Who sees a spot is looked for from the spot outward** (`seenBy`), and **a gun looks for its target nearest first** (`nearestEnemy`, the same target chosen, ties by the old order): the page benchmark's 10,000-unit clash, a rules step 156 ms to 27 in the first two seconds, 85 to 18 after (Node). The battle now keeps full speed (20 steps a second) in the browser all the way down from about 6,000 units. Fingerprints identical.
18. **Smoke, dust and sparks in flat lists** (`Puffs`), and two cuts the owner agreed: **at most 15,000 puffs** (the oldest go first) and **at most 40 FLANKED words drawn on screen**. A clash at full speed had 60,000-77,000 puffs and a thousand words at once.
19. **The map's trees sorted once** and merged in as the frame is drawn (about 8,000 in view at the furthest zoom): a 3,000-unit frame at noon, 19-20 ms to 13-14, every pixel the same.

## Ninth round: a quicker start, and the page's share of a big fight (4 December 2026)

Measured in a cloud container (headless Chromium, 4 cores, software graphics), production build. Every change is checked the same way: pinned match fingerprints identical (Standard, Swarm, Wild West), every baked picture and painter hash identical, the fixed draw-check battle frame hashes the same, the page's copy of the battle matches the rules thread (`tools/split-probe.js`), `npm run check` passes.

| | Before | After | |
|---|---|---|---|
| Load to the title, a mountainous map (seed 7919) | 7.6 s | about 4 s | 1.9x |
| Load to the title, typical maps | about 7.5 s | 4-5 s | about 1.6x |
| Making a map (40 seeds) | | | 1.5x |
| Mountains built before the title | 3.5 s | 1.2 s | 2.9x |
| The page reading one rules step, 3,000-unit fight | 9.7 ms | 3.8 ms | 2.6x |
| Tread marks drawn per step, same fight | about 4.6 ms | about 1 ms | 4.6x |
| Countryside (people, animals, cars) per step, same fight | 2.2 ms | 0.5 ms | 4.4x |
| The worker packing one step for the page, 3,000 units | about 4.0 ms | about 2.8 ms | 1.4x |

20. **Show what's on screen first.** The title waits for the 4 map chunks the still title camera shows, not 16 (a margin all round is kept for loads straight into play); only the mountains in view are built before the title, the rest one peak at a time after it; trees' falling pictures bake after the title. Borrowed from the oldest rule in streaming games: load what the player sees, then the rest ([Factorio FFF #204](https://factorio.com/blog/post/fff-204), "touch less memory", for the same idea applied to memory).
21. **Ask only what can reach.** Each map square asked every pond, scrap field and peak about itself; now an index by 8x8 block lists only those in reach, in the same order, so the sums come out bit-identical. Mountain heights are shared between a range's peaks and kept per chunk in the painter (each pixel asked five times).
22. **Battle marks only where they land.** A tread mark was stamped onto all nine chunks round it, and each draw flagged its chunk to go to the graphics card again. Marks now say how far they reach, and tread marks (about 520 a step) are queued per chunk and drawn together just before that chunk is next used. Borrowed from [PixiJS v8](https://pixijs.com/blog/pixi-v8-launches): re-upload only what changed.
23. **Work out shared facts once.** Every person in the countryside asked every blast on the map where it fell; now once a step. A wreck's darkened picture is made once per facing. The roll call of live units is a flat array, not a set rebuilt every step.
24. **Send only what the page reads.** The five whole-map danger tables (where each side was shot at lately) were copied and compared every step for the page, which never reads them. Units are looked up by id in flat arrays instead of sets and weak maps.

Passed on:

- **Bucket queues for route search** (Dial's algorithm): faster on paper, but ties break in a different order, so routes and every pinned match would change.
- **Flow fields shared by whole armies** ([Supreme Commander 2, Game AI Pro ch. 23](http://www.gameaipro.com/GameAIPro/GameAIPro_Chapter23_Crowd_Pathfinding_and_Steering_Using_Flow_Field_Tiles.pdf)): the right long-term idea for 10,000 units, but it changes how units move: the owner's call.
- **A data-oriented core** (units' hot numbers in flat arrays): still the biggest lever for the rules, and still a rewrite of most of `game.ts`. In normal play a rules step is about 3 ms, so it only matters past a few thousand units.
- **Tried and dropped, no measurable gain:** growing the baking canvas less often; unpacking fields in `move()`; filtering worn ground in the worker.

## Not reached, and why (ninth round)

- **Real frame rates.** This container draws with software graphics, so only processor time is measured. Try a big battle on the Mac to see the frame rate.
- **Load under 2 s.** About 4 s here. What's left is painting the four chunks in view and baking the army's pictures, each already split across workers.
- **The rules at 10,000 units** are unchanged by this round (median step about 40 ms in Node): see the data-oriented core above.

## Not reached, and why (eighth round)

- **With ease at 10,000.** A rules step still takes ~36 ms, and ~250 ms in the first second after ten thousand units are all given orders at once (route-finding backlog). At 20 steps a second that's most of a core: frames that carry a step stutter. Route-finding is ~40% of a step and capped on purpose; the rest is reading thousands of large unit objects.
- **Next steps, biggest first:** a data-oriented core: units' hot numbers (position, heading, health, target, team) in flat arrays instead of thousands of large objects, which the rules loop over far faster and which a second thread can read, so the rules can then move off the drawing's thread; then share routes for armies ordered together.
- **Real frame rate** not measured: needs the browser pane shown on a quiet machine.
