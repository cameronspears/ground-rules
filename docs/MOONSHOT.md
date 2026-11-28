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

## Not reached, and why

- **With ease at 10,000.** A rules step still takes ~36 ms, and ~250 ms in the first second after ten thousand units are all given orders at once (route-finding backlog). At 20 steps a second that's most of a core: frames that carry a step stutter. Route-finding is ~40% of a step and capped on purpose; the rest is reading thousands of large unit objects.
- **Next steps, biggest first:** a data-oriented core: units' hot numbers (position, heading, health, target, team) in flat arrays instead of thousands of large objects, which the rules loop over far faster and which a second thread can read, so the rules can then move off the drawing's thread; then share routes for armies ordered together.
- **Real frame rate** not measured: needs the browser pane shown on a quiet machine.
