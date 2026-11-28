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

- 12 levels of rising difficulty, every one verified solvable: from a 4×4 corner plot with three
  cars to a 10×12 car park with 46 vehicles and 176 passengers
- Cars (4 seats), buses (6 seats) and bubble cars (2 seats), roadworks, and mystery vehicles that
  hide their colour until their way out is clear
- Three-star ratings: win first time, without a hint, for all three
- A hint button backed by a real solver. It will also tell you when a position can no longer be won
- Four seasons of scenery, with petals, butterflies, falling leaves and snow
- Sound effects and music synthesised in the browser, with separate toggles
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
| `js/sim.js` | The rules: who can move, who boards what, win/lose, plus the solver |
| `js/game.js` | Animation, input and rendering of the board |
| `js/scene.js` | Layout maths, seasonal themes and the static scenery |
| `js/draw.js` | Vector art for vehicles, passengers and props |
| `js/audio.js` | Web Audio sound effects and music |
| `js/main.js` | Menus, HUD, tutorial tips, saved progress |
| `js/levels.js` | The 12 levels (generated) |
| `tools/gen.mjs` | Level generator: builds layouts, writes queues, grades difficulty with bots |
| `tools/e2e.cjs` | Browser test that plays every level to the win screen |

Regenerate the levels with `node tools/gen.mjs write`, and check everything still plays through
with `node tools/e2e.cjs` (needs Playwright).

## Publishing

The site is served by GitHub Pages from the `gh-pages` branch, which holds the same files as the
source branch.

## Credits

Typeface: [Fredoka](https://github.com/hafontia/Fredoka-One), SIL Open Font License 1.1
(see `assets/fonts/OFL.txt`).
