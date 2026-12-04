# Putting Mind the Jam! on itch.io

Everything needed for the itch.io page lives here: the artwork, the words, and the settings that
suit the game. The upload itself is built by `python3 tools/package.py`, which writes
`dist/mind-the-jam-html5.zip`.

## First time: create the page

1. On itch.io choose **Dashboard → Create new project**.
2. Fill in the form:

   | Field | Value |
   | --- | --- |
   | Title | Mind the Jam! |
   | Project URL | `mind-the-jam`, which makes the page https://jolyonbrown.itch.io/mind-the-jam |
   | Short description | Untangle the car park and fill every seat. A cosy colour-matching traffic jam puzzle. |
   | Classification | Games |
   | Kind of project | **HTML** |
   | Release status | Released |
   | Pricing | No payments (or "$0 or donate" if you would like a tip jar) |

3. **Uploads:** add `dist/mind-the-jam-html5.zip` and tick **This file will be played in the
   browser**.
4. **Embed options:** choose **Click to launch in fullscreen**. The board is tall and wants all the
   height it can get, so this plays far better than a small frame in the page. If you prefer it
   embedded, use a viewport of 480 × 854 and turn on the fullscreen button.
5. **Frame options:** tick **Mobile friendly** and set the orientation to **Portrait**.
6. **Details:** paste the description below, set the genre to **Puzzle**, and add the tags.
7. **Cover image:** `cover.png`. **Screenshots:** `screenshot-1.jpg` to `screenshot-5.jpg`.
8. If the form asks whether the project contains generative AI, the honest answer is yes: the
   code, artwork, sound and text were all generated with an AI assistant.
9. Leave visibility on **Draft**, save, and use **View page** to try it. Switch to **Public** when
   you are happy.

## Keeping it up to date

The repository pushes every new version to itch.io by itself (see `.github/workflows/itch.yml`).
It is set up for `jolyonbrown/mind-the-jam` and needs one thing to switch it on: in GitHub go to
**Settings → Secrets and variables → Actions → New repository secret** and add

- `BUTLER_API_KEY` = an API key from itch.io (**Settings → API keys**)

From then on every change to `main` appears on itch.io a minute or two later, as a file on a
channel called `html5`. The first time that file appears, open **Edit game** on itch.io, tick
**This file will be played in the browser** on it, and delete the zip you uploaded by hand so
there is only one copy.

Create the itch.io page before adding the secret: the uploader can add files to a page but cannot
create one. If you gave the page a different URL, add a repository **variable** called
`ITCH_TARGET` with `jolyonbrown/that-name` and the workflow will use it.

## Description

> **Every car, bus and bubble car is boxed into one glorious jam, and the queue at the bus stop
> is getting restless.**
>
> Tap a vehicle with a clear road ahead and it drives round to a bay. Passengers board strictly
> in turn, and only onto a ride of their own colour. Fill it up and it pulls away, freeing the
> bay for the next one.
>
> Bays are limited, though. Bring out the wrong vehicle at the wrong moment and the whole stop
> seizes up.
>
> **50 hand-tuned levels**, from three cars on a corner plot to a 57-vehicle multi-storey
> nightmare, every one checked to be solvable.
>
> **Something new every few levels:** buses and coaches, roadworks, vehicles under dust sheets,
> wheel clamps, padlocks and keys, mystery passengers, coned-off bays, garages that roll
> their cars out one at a time, village ponds, two-tone vehicles, painted bays, and a family
> of ducks who cross when they please.
>
> **Weather for every level:** spring showers with a queue under umbrellas, summer butterflies,
> thunderstorms, gusty autumn leaves, snow and blizzards.
>
> **Kind when you want it to be:** undo as many moves as you like, and a hint button that
> actually solves the position.
>
> Plays in the browser on phones, tablets and desktops. Progress is saved on your device.
> No ads, no accounts, no downloads.
>
> **Controls:** tap or click a vehicle to move it. On a keyboard: `H` hint, `U` undo, `R`
> restart.

## Tags

`puzzle`, `casual`, `traffic`, `cozy`, `colorful`, `touch-friendly`, `mobile`, `relaxing`,
`singleplayer`, `2d`

## Good to know

- itch.io shows the game inside a frame served from a different address. Some browsers (Safari
  in particular) do not let a framed game keep saved data, so progress may not survive a reload
  there. Launching in fullscreen avoids the problem on most devices.
- The zip contains only what the game needs to run: 16 files, about 125 KB.
