# Mind the Jam!

A colour-matching traffic jam puzzle for phones, tablets and desktops. No install, no build step,
no accounts: it is a static web page.

**Play it:** https://jolyonbrown.github.io/bus-jam/

![Four levels of Mind the Jam: a summer car park, a rainy spring day, an autumn shower and a blizzard](assets/screenshots.jpg)

## How to play

A queue of passengers is waiting at the bus stop, but every vehicle is boxed into a tangled car
park.

1. Tap a vehicle with a clear road ahead and it drives round to a free bay.
2. Passengers board strictly in queue order, and only onto a vehicle of their own colour.
3. A full vehicle drives away and frees its bay.
4. Empty the car park and the queue to clear the level.

Bays are limited. If every bay is taken and the passenger at the front of the queue has nothing to
board, you are jammed.

| Control | Touch / mouse | Keyboard |
| --- | --- | --- |
| Move a vehicle | Tap it | |
| Hint | Lightbulb | `H` |
| Undo last move | Curved arrow | `U` or `Ctrl`+`Z` |
| Restart level | Circular arrow | `R` |
| Menu (level select, how to play, sound, bigger passengers) | ☰ | `Esc` goes back |
| How to play | ☰, then **How to play** | `?` |

## What's in it

**50 levels**, every one verified solvable, from a 4×4 corner plot with three cars to a 10×13 car
park with 57 vehicles and 234 passengers.

**Four kinds of vehicle:** bubble cars (2 seats), cars (4), buses (6) and coaches (8).

**A new idea every few levels**, then all of them at once:

| From level | Element | What it does |
| --- | --- | --- |
| 3 | Buses | Three spaces long, six seats |
| 4 | Bubble cars | One space, two seats: quick to fill, but they still take a whole bay |
| 5 | Roadworks | Cones, planters and barriers that never move |
| 8 | Mystery vehicles | Colour hidden under a dust sheet until the way out is clear |
| 13 | Coaches | Four spaces long, eight seats |
| 15 | Wheel clamps | Stuck until a countdown reaches zero; it drops each time any vehicle leaves |
| 18 | Mystery passengers | Parts of the queue hide their colour until they are six from the front |
| 21 | Lock & key | A padlocked vehicle waits for the vehicle carrying the matching key |
| 24 | Closed bays | Coned off until enough passengers have boarded |
| 27 | Multi-storey garages | Roll vehicles out one at a time, in the order shown on the roof |
| 33 | Ponds and gardens | Solid blocks of scenery in the middle of the car park: frozen ponds, snowmen and Christmas trees in winter |
| 36 | Two-tone vehicles | Two colours share the ride, painted side by side with their passengers sitting next to each other; it leaves when every seat is full |
| 39 | Painted bays | Take only vehicles of their own colour, and those vehicles always park there when the bay is free |
| 42 | Ducks crossing | A duck family blocks one space of its path and waddles on a space each time a vehicle leaves |

**Help when you want it**

- **Undo** takes back one move at a time, as far as you like, including straight from the
  "Jammed!" dialog.
- **Hints** come from a real solver. It also says when a position can no longer be won.
- **Stars:** three for winning first time without a hint or an undo; each of those costs one.
- **How to play**, in the ☰ menu, brings back the explainer card for everything on the level
  you are playing: the newest twist first, then the rest to flip through, ending with the basics.

**Seasons and weather**

The scenery turns through spring, summer, autumn and winter every three levels, and each level has
its own forecast: spring showers with umbrellas and puddles, summer butterflies and sunglasses,
thunderstorms, gusty autumn days with leaves blowing about, snow and blizzards with scarves. Wet
and windy levels have a quiet bed of rain or wind under the music.

**Easy on the eyes**

- Sized for the screen: compact on a phone; on tablets and desktops the board fills the space and
  passengers get a comfortable minimum size of their own.
- A **Bigger passengers** switch in the menu enlarges the queue by a further third. It is
  remembered per device.
- The seven colours are chosen so that every pair stays apart for colour-deficient eyes as well:
  colours that share a hue family also differ in lightness (dark blue against light purple, deep
  red against pale yellow). `tools/palette.py` measures this.
- Weather darkens the scenery only; vehicles and passengers keep their full colour.
- Lightning flashes are skipped on devices set to reduce motion.

**Also**

- Sound effects and music are synthesised in the browser, with separate switches.
- Progress and settings are saved in the browser, per device.
- Add it to a phone or tablet Home Screen and it opens full-screen like an app.
- **About**, on the title screen, says who made it and links to the blog, GitHub, X and Ko-fi.

Handy URL switches: `?unlock` opens every level, `?level=7` jumps straight to a level.

## Running it locally

There is nothing to build. Serve the folder with any static file server:

```sh
python3 -m http.server 8080   # then open http://localhost:8080
```

## How it is put together

| Path | What it does |
| --- | --- |
| `index.html`, `css/style.css` | The page, menus and HUD |
| `js/sim.js` | The rules: who can move, who boards what, clamps, locks, garages, painted bays, ducks, win/lose, plus the solver |
| `js/game.js` | Animation, input, undo and rendering of the board |
| `js/scene.js` | Layout maths, seasons, the per-level weather forecast and the static scenery |
| `js/draw.js` | Vector art for vehicles, passengers and props, and the colour palette |
| `js/audio.js` | Web Audio sound effects, weather ambience and music |
| `js/main.js` | Menus, tutorial tips, settings and saved progress |
| `js/levels.js` | The 50 levels (generated) |
| `tools/gen.mjs` | Level generator: builds layouts, writes queues, grades difficulty with bots |
| `tools/e2e.cjs` | Browser test that plays every level to the win screen and exercises undo, hints, menus and each twist |
| `tools/palette.py` | Measures how far apart the colours are under simulated colour-deficient vision |
| `tools/package.py` | Builds the zip for itch.io |

The rules resolve instantly when a vehicle is tapped, so the outcome never depends on how fast you
tap; the animation then catches up. Undo works by replaying the rules without the last move.

### Levels

Each level is built so that the car park can always be emptied, given a queue by playing a hidden
"intended" solution, checked under the real rules, and then graded by bots that play the way a
casual and a careful player would. The generator keeps the candidate closest to that level's
target difficulty, and throws out any that the bots never beat. On levels with ducks it only keeps
layouts where the ducks really do hold somebody up: at least three vehicles have to wait for them
along the intended solution.

Stars are saved against a level's number, so finished levels are frozen: `write` reads levels 1-32
back from `js/levels.js` and only builds the ones after them (`FROZEN` in `tools/gen.mjs`). Raise
that number whenever a new batch has been published.

```sh
node tools/gen.mjs write          # rebuild levels 33 onwards; 1-32 are kept exactly as they are
node tools/gen.mjs write --all    # rebuild every level (moves everybody's stars onto new puzzles)
node tools/gen.mjs explore 40     # print candidate statistics for one level
node tools/gen.mjs tune 40        # how bay count and queue tightness change that level's difficulty
```

### Checks

```sh
node tools/e2e.cjs        # needs Playwright with Chromium
python3 tools/palette.py  # fails if any two colours get too close
```

## Publishing

GitHub Pages serves the site straight from `main`, so anything pushed or merged there goes live a
minute or so later. There is no separate publishing branch and nothing to build.

## itch.io

`python3 tools/package.py` builds `dist/mind-the-jam-html5.zip`, an upload-ready copy holding only
the files the game needs. `itch/` has the cover image, screenshots, page text and the settings
that suit the game; see [`itch/README.md`](itch/README.md).

Once the repository has been given an itch.io API key (also described there), the workflow in
`.github/workflows/itch.yml` pushes every change on `main` to
https://jolyonbrown.itch.io/mind-the-jam as well.

## Credits

Typeface: [Fredoka](https://github.com/hafontia/Fredoka-One), SIL Open Font License 1.1
(see `assets/fonts/OFL.txt`).
