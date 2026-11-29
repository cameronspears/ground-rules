# Moonshot: no strategy that always wins, and a first five minutes that needs no instructions

Two goals, worked on 28 November 2026:

1. Find the strategy that always wins, fix it, find the next one, and keep going until none is left.
2. Make the first five minutes so clear a new player never needs instructions.

The balance work used the simulator (`node tools/sim.mjs`: the real game, computer against computer, no screen) and the equal-money duel grid (`tools/duel.js`). The onboarding work was a first-timer's play-through in the browser, on a fresh profile with hints on.

## In short

- **No strategy always wins, before or after.** The closest was the computer's *air* plan, which never lost on the first two test maps (9 ahead, 3 even). On two more maps it was ordinary, so it wasn't a real "always wins". The real outlier was the other way: the **siege** plan was a dud (4 wins in 24 matches).
- **Every unit holds its lane** in equal-money duels, and **no one-unit flood beats the computer**. Gunships came closest (ahead or even; after the changes, behind or even), then the Colossus (even).
- **Four changes applied on this branch** (all pass `npm run check` and the simulator):
  1. A computer playing *your* side (Autopilot's general, and blue in every test match) was held back by three rules that asked "is this side 0?" instead of "is a person playing it?".
  2. The computer notices enemy aircraft the moment it sees them, not in a snapshot every 20 seconds.
  3. Its quad-gun answer to aircraft is about their price (two per aircraft seen), not a third of it.
  4. Its siege plan brings one field gun for every two tanks, not one for every tank.
- **After the changes the four plans form a cycle**: air beats siege, siege beats armour, armour beats air, and the Colossus is about even with armour and siege and beats air. Wins out of 24 matches each: air 11, armour 9, Colossus 11, siege 10 (before: 11, 9, 12, 4).
- **One cost:** Autopilot's left-alone general is less predictable now: the same middle result, but 1 of 12 test matches was lost at minute 20, where TENETS promised none. Your call whether that's acceptable.
- **First five minutes: nine moments of confusion**, all nine fixed (three small bugs first, then the six proposals once the owner said yes, 29 Nov). Found on the way: the radar's view box was drawn at the side panel's size, so zoomed out it was a quarter of the real view and stopped halfway down the map; fixed.

## Goal 1: hunting for a strategy that always wins

### How it was hunted

- **Plan against plan.** The computer has four plans: armour, air, siege and Colossus. Every plan played every other, as red and as blue, on four maps (777, 4242, 1234, 5555): 48 matches of 25 minutes on Normal, before and after.
- **One-unit floods** (new: `node tools/sim.mjs --force tank`). Blue's computer runs its whole economy as usual, but once that unit's factory stands, every factory turn goes on that one unit. Ten units, two maps each.
- **Mirror matches**: armour against armour, 12 matches, to check the two sides are fair before trusting anything else.
- **The equal-money duel grid** (`tools/duel.js`): every unit against every unit and defence at $2,400 a side.
- **Probes** of single matches, minute by minute (scratch scripts kept out of the repo): what each side built, lost, and what each orbital strike destroyed.

"Ahead" below is the simulator's own verdict: 30% more fighters at minute 25.

### Finding 1: a computer on your side played by worse rules (fixed)

**What:** in mirror matches (same plan both sides), red was ahead in 7 of 12, blue in 3, even 2. Red and blue should come out mixed.

**Why:** three rules asked "is this side 0?" to mean "is a person playing?". Side 0 is your side, and Autopilot's general and every test match put a computer there. An earlier fix (25 Nov) set the rule that these checks must ask `computerLeads`, but three were missed:

- `waits`: a computer's wave gathers before it strikes; on side 0 it went in one by one.
- `YOU HAVEN'T EXPLORED THERE`: side 0 couldn't build on ground it hadn't seen, while the enemy computer could.
- New scouts on side 0 were taken off the computer to explore on their own.

**Fix:** each now also checks `computerLeads`, as the 25 Nov change intended. A person's play is unchanged.

**Evidence:** mirror matches went from 7 red, 2 even, 3 blue to 6 red, 1 even, 5 blue (same 12 pinned matches). Autopilot still does what TENETS says: level to minute 6, then the general left alone falls behind (about 40% of the enemy's army at minute 27), with no match lost.

### Finding 2: the air plan looked unbeatable on two maps (fixed at the root)

**What:** on maps 777 and 4242, the air plan won or led 9 of its 12 matches and lost none, as red and as blue. An all-gunship flood was the only one-unit flood that didn't lose (ahead 80k to 50k on one map, even on the other).

**Why:** not the aircraft themselves. By minute 25 the air side's army was mostly tanks. A probe showed the turning point: the side facing air built **no quad guns until minute 8**, though the air side had 9 to 13 gunships from minute 3. The decisive fight (minutes 8 to 10) went to the side with twice the aircraft before any anti-air arrived. Two reasons:

1. The computer takes stock of what it has seen every 20 seconds, counting only what's in sight at that instant. Gunships raid and leave, so they slipped between snapshots.
2. When it did react, it built one quad gun for every 1.5 aircraft seen: about a third of what the aircraft cost. Tenet 4 asks for an answer that costs about the same.

**Fix:** it counts enemy aircraft in sight every time it thinks (`airWatch` in `src/ai.ts`), and wants two quad guns for each one seen (up to 32, was 16). Same fog, same rules: it only reacts to what it sees (tenet 9). The player's SMART spender uses the same code, so it answers aircraft better too.

**Evidence:** on maps 777 and 4242, the air plan went from 9 ahead, 3 even, 0 behind to 8, 1, 3. Head to head with armour across all four maps it went from 4 wins to 2 (2 even) to 3 wins to 5.

**What this didn't show:** on maps 1234 and 5555 the air plan was already ordinary before the change (2 ahead, 5 even, 5 behind), so "air always wins" was those two maps, not the game. Each change was also tried alone on the first two maps: the snapshot fix alone (7, 4, 1) and the quad fix alone (9, 2, 1) each did less than both together.

### Finding 3: the siege plan was a dud (fixed)

**What:** across all four maps the siege plan won 4 of 24 matches and lost 15. One game in four, a Normal-or-harder computer picks it, and so plays far below its level.

**Why:** the siege plan built one field gun for every tank. Field guns break defences but are weak in an open fight, and computer-against-computer matches are decided by open fights.

**Fix:** one field gun for every two tanks (the armour plan has one for every three).

**Evidence:** siege went from 4 ahead, 5 even, 15 behind to 10, 3, 11.

### Finding 4: one-unit floods don't work (no change needed)

| Flood (everything into one unit once its factory stands) | Result, maps 777 and 4242 |
|---|---|
| Riflemen, rocket soldiers, grenadiers, quad guns | Beaten by minute 11 to 17 |
| Tanks | Beaten by minute 16 to 21 |
| Scout buggies | Beaten, and 0 to 1,401 at minute 25 |
| Field guns | Beaten by minute 17 to 21 |
| Bombers | Beaten by minute 10 to 14 (they can't hit units) |
| Colossus | Even on both maps (30 Colossi); rockets are its answer |
| Gunships | Ahead on one map, even on the other: see finding 2 |

The first runs (riflemen to field guns, bombers) flooded from the very first second; aircraft and the Colossus were re-run once the tool waited for their factory, since flooding before an airfield or proving ground stands just means fielding nothing. The spam test favours the spammer slightly (its factories never idle, and every line's turn goes to the one unit), so a flood that loses here is a sound result. Re-runs of the gunship and Colossus floods with all changes are in the final check below.

### Finding 5: the uplink holder wins, but the uplink isn't why (no change)

In all 11 decided mirror matches, the side that held the citadel's Orbital Uplink longer finished ahead, several from dead level at minute 12. But orbital strikes destroyed only about 5% of what the losing side lost ($9k of $186k in one match). The citadel is where the big fights happen; the side that wins them both holds the uplink and wins the game. No change.

### Finding 6: every lane holds in equal-money duels (no change)

Grid at $2,400 a side (a $3,000 Colossus against $4,500): every "beats" wins and every "loses to" loses. The one doubtful cell, a single Colossus beating $4,500 of emplacements, was the duel's two-minute time limit: with no limit, 8 emplacements ($2,800) beat it, 6 don't, matching TENETS ("12 emplacements" comfortably).

| vs | rocket | gren | scout | tank | fgun | quad | gship | bomber | colos | rifle | guardT | emplac | flakT | wins |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **rifle** | W82 | L64 | L93 | L90 | L71 | L83 | L69 | W100 | L64 | · | L86 | W59 | W100 | 4/12 |
| **rocket** | · | L85 | W40 | W40 | W35 | W83 | W88 | W100 | W54 | L81 | L86 | W16 | W100 | 9/12 |
| **gren** | W87 | · | L60 | L65 | L24 | L30 | L100 | D | L56 | W64 | L73 | W69 | W100 | 4/12 |
| **scout** | L44 | W56 | · | L88 | W53 | W70 | L56 | W100 | L87 | W93 | D | L96 | W100? | 6/12 |
| **tank** | L42 | W65 | W82 | · | W77 | W92 | L100 | D | L46 | W91 | W87 | L61 | W100 | 7/12 |
| **fgun** | L39 | W13 | L49 | L83 | · | L34 | L100 | D | L89 | W67 | W100? | W100 | W100 | 5/12 |
| **quad** | L84 | W22 | L72 | L94 | W31 | · | W81 | W100 | L94 | W81 | L78? | L98 | W100? | 6/12 |
| **gship** | L87 | W100 | W52 | W100 | W100 | L82 | · | D | L23 | W65 | L90? | W100? | L100 | 6/12 |
| **bomber** | L100 | D | L100 | D | D | L100 | D | · | L100 | L100 | W71 | W100 | L73 | 2/12 |
| **colos** | L52 | W49 | W88 | W31 | W89 | W93 | W18 | W100 | · | W66 | W99? | W24? | W100? | 11/12 |

(Row against column: W = the row wins, keeping that % of its value; L = it loses, the winner keeping that %; D = draw; ? = time ran out.)

### The plan matrix, before and after

Each cell: matches won by each plan across four maps, both colours (8 matches a pair).

| Pair | Before | After |
|---|---|---|
| Air v armour | air 4, armour 2, even 2 | air 3, armour 5 |
| Air v Colossus | air 2, Colossus 2, even 4 | air 2, Colossus 5, even 1 |
| Air v siege | air 5, siege 1, even 2 | air 6, siege 2 |
| Armour v Colossus | armour 2, Colossus 5, even 1 | armour 2, Colossus 3, even 3 |
| Armour v siege | armour 5, siege 2, even 1 | armour 2, siege 6 |
| Colossus v siege | Colossus 5, siege 1, even 2 | Colossus 3, siege 2, even 3 |
| **Wins out of 24** | air 11, armour 9, Colossus 12, siege 4 | air 11, armour 9, Colossus 11, siege 10 |

### Final check, everything together (this branch)

| Check | Result |
|---|---|
| `npm run check` (types, 50 maps, roads) | 0 problems, 0 gaps |
| `node tools/sim.mjs --check` | both PASS |
| Mirror matches, armour v armour, maps 777 and 4242, 6 runs each | 2 blue ahead, 6 even, 4 red ahead (before any change: 3, 2, 7) |
| All-gunship flood | behind on one map, even on the other (was ahead and even) |
| All-Colossus flood | ahead on one map, behind on the other |
| Swarm against the army, both ways round (4 matches) | army ahead in 4 (before the changes: 3 of 4) |
| Wild West, Nations against Settlers, both ways round (4 matches) | Settlers ahead in 3, Nations 1 (before: Settlers 4 of 4) |
| Autopilot, 12 matches (maps 777, 4242, 1234) | before: all 12 behind, none lost, about 40% of the enemy's army at minute 27. After: 8 behind, 2 even, 1 ahead, **1 lost at minute 20**, about 38% at minute 27 |

**One thing got worse: Autopilot is less predictable.** The middle result is unchanged, but results spread wider, and one match in 12 was lost, where TENETS promised none. Four matches of Swarm or Wild West say little: they leaned the same way before the changes, and TENETS' larger Wild West set (36 matches) found the sides even. Worth a proper Swarm run (`--sides`, more maps) before trusting either way.

Not re-measured after the changes: the first five minutes in the browser, and the computer's levels other than Normal. The changes touch only what the computer builds, not any unit, so the duel grid can't move.

### Proposals (the owner's call)

- **Gunships are the strongest single unit to flood with.** With the computer now answering them, a person who floods gunships faces quad guns early. If gunship floods still feel too strong in real play, the smallest lever is the gunship's price ($350): but that changes how air feels, so play it first.
- **The Colossus plan is now the steadiest** (11 ahead, 7 even, 6 behind). Not a problem yet; watch it.
- **Early money piles up for the computer too**: $8,000 to $11,000 unspent at minutes 4 to 5 in most matches (the 2.5 times opening land pay). It isn't an exploit, but it is the same thing the newcomer sees (see goal 2), and both would be helped if the opening paid a little less or factories came cheaper early.

### How much to trust this

Twelve-match sets swing a lot (TENETS says so too): the air plan's "never loses" came from two maps and disappeared on two more. Each verdict above rests on 24 to 48 matches. Run `node tools/sim.mjs` on more maps before tuning further. The machine was shared with other sessions' jobs throughout; that changes speed, not results (matches are pinned).

## Goal 2: the first five minutes

How it was checked: a fresh browser profile (no saves, hints on, no tutorial done), the path a newcomer most likely takes (the big red START, not LEARN TO PLAY), clicking what the screen suggests. Then the same opening fast-forwarded with a slow beginner's build (one Barracks, five riflemen, the starting squad left to itself) to see what minutes 3 to 10 bring.

What worked without explanation: the title screen reads well; the build cards say what each thing does when you point at them, with STRONG VS and WEAK VS in colour; a building's ghost says why a spot is good ("IN TOWN: WORKS 25% FASTER") or why it won't fit; the NEXT STEPS list points at the first capturable site; the scout goes exploring on its own and says when it's hurt; the supply-drop banner and countdown are hard to miss.

### Moments of confusion, and a fix for each

Ranked by how much they hurt a first game.

| # | Moment | What the newcomer sees | Proposed fix | Status |
|---|---|---|---|---|
| 1 | **The first game is against Normal.** | START on a fresh profile plays the Normal computer. A beginner who builds a Barracks and a few soldiers had 9 fighters to its 177 at 5:30 and 348 at 10:00; it lost its Scrapyard and Barracks by 10:00. Tenet 2 promises a beginner can win against **easy**. | Until the player has finished a game or Learn to Play, the ENEMY choice starts on EASY (it still says "suggested for a first game" when pointed at). | **Done** (29 Nov): ENEMY starts on EASY until you pick one |
| 2 | **Money piles up faster than anyone can click.** | $6,000 at the start, $8,000 at 0:26, $11,800 at 1:25, $16,200 at 2:25, $27,000 at 5:30, $40,000 at 10:00. Units cost $30 to $400 and a factory queue holds 6, so clicking can't spend it. MONEY PILING UP: TRAIN AN ARMY appears at about 1:00 but doesn't say how, and queuing a single rifleman switches the warning off while $16,000 sits there. | Say the answer and light it: when money has piled up for 15 seconds, the step reads "MONEY PILING UP: CLICK SMART (TOP RIGHT) AND A GENERAL SPENDS IT", with the SMART button glowing gold. Count money as piling up whenever it's over $2,500 for a while, not only when every queue is empty. | **Done** (29 Nov) |
| 3 | **No goal in a Standard game.** | Modes open on a title card with their goal; Standard drops straight in at 0:00. Nothing says how you win or lose. | A one-line card for Standard too: "TAKE THE LAND. KNOCK DOWN THEIR FIELD COMMANDS. KEEP YOURS." The NEXT STEPS list could end with "KNOCK DOWN THEIR FIELD COMMAND" pointing at the enemy's heart once it's been seen. | **Done** (29 Nov): the card (Standard and Wild West); the extra NEXT STEPS line was left out |
| 4 | **The base warning comes after the base is hit.** | "Our units are under attack!" at 9:25, the Scrapyard lost at 9:45, and only then, at 9:51, "Our base is under attack!". Units and buildings shared one 25-second warning clock, so a skirmish's warning held back the base's. | Buildings get their own clock. | **Fixed on this branch** |
| 5 | **"Enemy guard tower destroyed" for things you didn't do.** | Six "Field report: Enemy Guard Tower destroyed" lines in the first five minutes, none by the player: every building falling anywhere on the map was reported, even in the fog (the enemy clearing marauder towers). It's noise, and it leaks what happens in the fog. | Report only what your own side destroyed. | **Fixed on this branch** |
| 6 | **Alerts say to press a key.** | Every alert ends "(SPACE TO VIEW)". Tenet 2: nothing needs a key. There is an ALERT button at the bottom of the side panel that does the same, but nothing points to it. | Alerts end "(CLICK ALERT TO VIEW)"; the oil strike says "(Click ALERT to go there)". Space still works. | **Fixed on this branch** |
| 7 | **The gold SITE arrow at the screen's edge can't be clicked.** | It points the way, but clicking it does nothing to the view (here it picked an off-screen building and dropped the selected soldiers), and right-clicking it with soldiers walks them to that spot at the screen's edge, not to the site. | Clicking the arrow moves the view to what it points at; right-clicking it with soldiers selected captures the site, as right-clicking the site itself does. | **Done** (29 Nov) |
| 8 | **The starting squad's job isn't said.** | Four riflemen and a scout stand at the door. The scout leaves on its own; the riflemen just stand there until the third NEXT STEPS line. | Put "CAPTURE A SITE WITH INFANTRY" first while the squad stands idle at the start, since it's the one thing that pays off in the first minute. | **Done** (29 Nov) |
| 9 | **START still outshines LEARN TO PLAY.** | On a fresh profile LEARN TO PLAY is lit, as tenet 2 says, but START beside it is bigger and red, and LEARN TO PLAY's "suggested" note is small text under the buttons. | On a fresh profile, make LEARN TO PLAY the big red button and START the plain one; swap back once the lesson is done. | **Done** (29 Nov) |

Not checked: sound, the full Learn to Play lesson played through, a touch screen, and anything past minute 10. The browser pane was hidden for part of the play-through, so minutes 3 to 10 were fast-forwarded in one thread (`?oneThread`) instead of played at speed.
