# Mind the Jam!

A colour-matching traffic jam puzzle for phones and desktops.

**Play it:** https://jolyonbrown.github.io/bus-jam/

A queue of passengers is waiting at the bus stop, but every car, bus and bubble car is boxed into
a tangled car park. Tap a vehicle with a clear road ahead and it drives round to a bay. Passengers
only board vehicles of their own colour, strictly in queue order. Full vehicles drive away and free
their bay. Empty the car park and the queue to clear the level.

Careful: bays are limited. If every bay is taken and the passenger at the front of the queue has
nothing to board, you are jammed.

## What's in it

- 32 levels of rising difficulty, every one verified solvable: from a 4×4 corner plot with three
  cars to a 10×13 car park with 57 vehicles and 234 passengers
- Cars (4 seats), buses (6), bubble cars (2) and coaches (8)
- A new idea every few levels, then all of them at once:
  - roadworks that never move
  - mystery vehicles that hide their colour until their way out is clear
  - wheel clamps that only come off after a number of vehicles have left
  - mystery passengers who hide their colour until they near the front of the queue
  - padlocked vehicles that wait for the vehicle carrying their key
  - closed bays that open once enough passengers have boarded
  - multi-storey garages that roll their vehicles out one at a time, in a fixed order
- Three-star ratings: win first time, without a hint or an undo, for all three
- Undo: take back one move at a time, as far as you like, including straight from the "Jammed!"
  dialog
- A hint button backed by a real solver. It will also tell you when a position can no longer be won
- Four seasons of scenery and a different forecast on every level: spring showers with umbrellas
  and puddles, summer butterflies and sunglasses, thunderstorms, gusty autumn days with leaves
  blowing about, snow and blizzards with scarves
- Sound effects and music synthesised in the browser, with separate toggles
- Sized for the screen: compact on a phone, larger pieces and passengers on tablets and desktops,
  with a "Bigger passengers" switch in the menu for anyone who wants more
- Progress saved in the browser

Handy URL switches: `?unlock` opens every level, `?level=7` jumps straight to a level.

## Running it locally

There is no build step. Serve the folder with any static file server:

```sh
python3 -m http.server 8080   # then open http://localhost:8080
```

## How it is put together

| Path | What it does |
| --- | --- |
| `js/sim.js` | The rules: who can move, who boards what, clamps, locks, garages, win/lose, plus the solver |
| `js/game.js` | Animation, input and rendering of the board |
| `js/scene.js` | Layout maths, seasons, the per-level weather forecast and the static scenery |
| `js/draw.js` | Vector art for vehicles, passengers and props |
| `js/audio.js` | Web Audio sound effects and music |
| `js/main.js` | Menus, HUD, tutorial tips, saved progress |
| `js/levels.js` | The 32 levels (generated) |
| `tools/gen.mjs` | Level generator: builds layouts, writes queues, grades difficulty with bots |
| `tools/e2e.cjs` | Browser test that plays every level to the win screen |
| `tools/palette.py` | Measures how far apart the colours are under simulated colour-deficient vision |

Regenerate the levels with `node tools/gen.mjs write` (this rebuilds levels 13 onwards and leaves
the first twelve as they are; add `--all` to rebuild those too), and check everything still plays
through with `node tools/e2e.cjs` (needs Playwright).

## Publishing

The site is served by GitHub Pages from the `gh-pages` branch, which holds the same files as the
source branch.

## Credits

Typeface: [Fredoka](https://github.com/hafontia/Fredoka-One), SIL Open Font License 1.1
(see `assets/fonts/OFL.txt`).
