// End-to-end check: plays every level in a real browser using the stored solutions and makes sure
// the win dialog appears, then deliberately jams one level to check the fail dialog.
//
//   node tools/e2e.cjs [--shots dir]
//
// Needs Playwright with Chromium available (`npm i -D playwright` if it is not installed globally).

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const TYPES = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
const shotsArg = process.argv.indexOf('--shots');
const shots = shotsArg > 0 ? process.argv[shotsArg + 1] : null;

function serve() {
  const server = http.createServer((req, res) => {
    const p = path.normalize(decodeURIComponent(req.url.split('?')[0]));
    const file = path.join(root, p === path.sep ? 'index.html' : p);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const problems = [];
  let failed = false;
  const check = (ok, msg) => { console.log(`${ok ? '  ok  ' : ' FAIL '} ${msg}`); if (!ok) failed = true; };

  const open = async (query, viewport = { width: 390, height: 844 }) => {
    const page = await browser.newPage({ viewport });
    page.on('pageerror', (e) => problems.push(`${query}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`${query}: console: ${m.text()}`); });
    await page.goto(base + query);
    await page.waitForFunction(() => window.__mtj && window.__mtj.game.level);
    return page;
  };
  const dismissIntro = async (page) => {
    await page.waitForTimeout(150);
    const ok = await page.$('#m-ok');
    if (ok) await ok.click();
  };

  const count = await (async () => { const p = await open('?level=1&speed=8'); const n = await p.evaluate(() => window.__mtj.LEVELS.length); await p.close(); return n; })();
  check(count === 50, `${count} levels present`);

  for (let lv = 1; lv <= count; lv++) {
    const page = await open(`?level=${lv}&unlock&speed=8`);
    await dismissIntro(page);
    const sol = await page.evaluate((i) => window.__mtj.LEVELS[i].solution, lv - 1);
    for (const id of sol) {
      const ok = await page.evaluate((v) => window.__mtj.game.tapCar(v), id);
      if (!ok) { check(false, `level ${lv}: move ${id} rejected`); break; }
      await page.waitForTimeout(120);
    }
    let won = false;
    try {
      await page.waitForSelector('#m-next, #m-levels2', { timeout: 45000 });
      won = true;
    } catch { /* reported below */ }
    const state = await page.evaluate(() => ({ status: window.__mtj.game.sim.status, ended: window.__mtj.game.ended, left: document.getElementById('hud-left').textContent, stars: document.querySelectorAll('.big-stars svg.on').length }));
    check(won && state.ended === 'won' && state.left === '0' && state.stars === 3, `level ${lv}: solved (${sol.length} moves, ${state.stars} stars)`);
    if (shots) await page.screenshot({ path: path.join(shots, `win-${lv}.png`) });
    await page.close();
  }

  // Jam level 2 on purpose: keep pulling out whichever movable vehicle the queue does not want.
  {
    const page = await open('?level=2&unlock&speed=8');
    await dismissIntro(page);
    for (let i = 0; i < 12; i++) {
      const done = await page.evaluate(() => {
        const g = window.__mtj.game, sim = g.sim;
        if (sim.status !== 'playing') return true;
        const need = sim.queue[sim.qi];
        const m = sim.movable();
        const bad = m.find((id) => sim.vehicles[id].color !== need);
        g.tapCar(bad ?? m[0]);
        return false;
      });
      if (done) break;
      await page.waitForTimeout(150);
    }
    let jammed = false;
    try { await page.waitForSelector('#m-retry', { timeout: 15000 }); jammed = true; } catch { /* reported below */ }
    check(jammed, 'level 2: jamming on purpose shows the fail dialog');
    if (jammed) {
      await page.click('#m-retry');
      await page.waitForTimeout(300);
      const fresh = await page.evaluate(() => window.__mtj.game.sim.status === 'playing' && window.__mtj.game.sim.qi === 0);
      check(fresh, 'level 2: retry restarts the level');
    }
    await page.close();
  }

  // Blocked taps must not change anything; hints must point at a movable vehicle.
  {
    const page = await open('?level=6&unlock&speed=4');
    await dismissIntro(page);
    const r = await page.evaluate(() => {
      const g = window.__mtj.game, sim = g.sim;
      const blocked = sim.vehicles.find((v) => !sim.canExit(v));
      const before = sim.key();
      const res = g.tapCar(blocked.id);
      const hint = g.hint();
      return { res, same: before === sim.key(), hintOk: hint >= 0 && sim.canExit(sim.vehicles[hint]) };
    });
    check(r.res === false && r.same, 'blocked vehicle refuses to move');
    check(r.hintOk, 'hint points at a movable vehicle');
    await page.close();
  }

  // Undo: takes back exactly one move, as often as asked, and costs a star.
  {
    const page = await open('?level=27&unlock&speed=8');
    await dismissIntro(page);
    const sol = await page.evaluate(() => window.__mtj.LEVELS[26].solution);
    const disabledAtStart = await page.$eval('#btn-undo', (b) => b.disabled);
    const keys = [await page.evaluate(() => window.__mtj.game.sim.key())];
    for (let i = 0; i < 9; i++) {
      await page.evaluate((v) => window.__mtj.game.tapCar(v), sol[i]);
      keys.push(await page.evaluate(() => window.__mtj.game.sim.key()));
      await page.waitForTimeout(60);
    }
    let exact = true;
    for (let i = 8; i >= 5; i--) {
      await page.click('#btn-undo');
      const st = await page.evaluate(() => {
        const g = window.__mtj.game, sim = g.sim;
        // What is on screen must agree with the rules, vehicle by vehicle.
        const agree = g.cars.every((c) => {
          const v = sim.vehicles[c.id];
          const want = v.inLot ? 'lot' : v.parked ? 'parked' : v.gone ? 'gone' : 'docked';
          return c.state === want && (want !== 'docked' || (c.landed === v.fill && c.seats.filter(Boolean).length === v.fill));
        });
        return { key: sim.key(), agree, head: g.queueHead === sim.qi, idle: g.isIdle() };
      });
      if (st.key !== keys[i] || !st.agree || !st.head || !st.idle) exact = false;
    }
    check(disabledAtStart, 'undo is disabled before the first move');
    check(exact, 'four undos in a row each restore the exact earlier position, on screen and in the rules');
    for (let i = 5; i < sol.length; i++) {
      await page.evaluate((v) => window.__mtj.game.tapCar(v), sol[i]);
      await page.waitForTimeout(120);
    }
    await page.waitForSelector('#m-next', { timeout: 45000 });
    const stars = await page.$$eval('.big-stars svg.on', (n) => n.length);
    check(stars === 2, `level finished after undoing is worth ${stars} stars`);
    await page.close();
  }
  {
    const page = await open('?level=2&unlock&speed=8');
    await dismissIntro(page);
    for (let i = 0; i < 12; i++) {
      const done = await page.evaluate(() => {
        const g = window.__mtj.game, sim = g.sim;
        if (sim.status !== 'playing') return true;
        const need = sim.queue[sim.qi];
        const m = sim.movable();
        g.tapCar(m.find((id) => sim.vehicles[id].color !== need) ?? m[0]);
        return false;
      });
      if (done) break;
      await page.waitForTimeout(150);
    }
    await page.waitForSelector('#m-undo', { timeout: 15000 });
    await page.click('#m-undo');
    await page.waitForTimeout(200);
    const st = await page.evaluate(() => ({ status: window.__mtj.game.sim.status, ended: window.__mtj.game.ended, modal: !document.getElementById('modal').hidden }));
    check(st.status === 'playing' && !st.ended && !st.modal, 'undo from the Jammed! dialog puts the level back in play');
    await page.click('#btn-back');
    await page.click('#btn-to-levels');
    await page.waitForSelector('.tile');
    check(true, 'menu button leads to level select');
    await page.close();
  }

  // "How to play" in the menu brings the explainer cards back for whatever is on the level.
  {
    const page = await open('?level=42&unlock&speed=8');
    await dismissIntro(page);
    const guide = () => page.evaluate(() => {
      const shown = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getAttribute('aria-hidden') !== 'true').map((e) => e.textContent);
      const r = document.getElementById('m-more').getBoundingClientRect();
      return { open: !document.getElementById('modal').hidden, tag: document.getElementById('guide-tag').textContent, titles: shown('#card h2'), texts: shown('#card p.sub'), next: [Math.round(r.left), Math.round(r.top)] };
    });
    await page.click('#btn-back');
    await page.click('#btn-guide');
    await page.waitForTimeout(600); // let the card finish popping in before measuring it
    const first = await guide();
    check(first.open && first.titles.join() === 'Ducks crossing' && /waddle/.test(first.texts.join()), 'How to play opens on the newest thing on the level (ducks on level 42)');
    const total = Number((first.tag.match(/of (\d+)/) || [])[1]);
    const titles = [first.titles[0]];
    let still = true;
    for (let i = 1; i < total; i++) {
      await page.click('#m-more');
      const g = await guide();
      titles.push(g.titles.join());
      if (g.next.join() !== first.next.join()) still = false;
    }
    check(total === 7 && titles.join('|') === 'Ducks crossing|Ponds & gardens|Coaches|Roadworks|Bubble cars|Buses|The basics', `it lists what is on the level, newest first: ${titles.join(', ')}`);
    check(still, 'the buttons stay in the same place on every page');
    await page.click('#m-more');
    const round = (await guide()).titles.join();
    await page.click('#m-prev');
    check(round === 'Ducks crossing' && (await guide()).titles.join() === 'The basics', 'Next and Previous go round in a loop');
    await page.click('#m-ok');
    const after = await page.evaluate(() => ({ modal: !document.getElementById('modal').hidden, moves: window.__mtj.game.sim.moves, status: window.__mtj.game.sim.status, seen: Object.keys(window.__mtj.save.seen).length }));
    check(!after.modal && after.moves === 0 && after.status === 'playing', 'closing it returns to the level untouched');
    await page.close();
    // The first level has nothing special: just the basics, and no page buttons.
    const p1 = await open('?level=1&speed=8');
    await p1.click('#btn-back');
    await p1.click('#btn-guide');
    const basics = await p1.evaluate(() => ({ title: [...document.querySelectorAll('#card h2')].map((e) => e.textContent).join(), pager: !!document.getElementById('m-more'), tag: document.getElementById('guide-tag').textContent }));
    check(basics.title === 'The basics' && !basics.pager && basics.tag === 'How to play', 'level 1: How to play shows the basics on their own');
    await p1.close();
  }

  // Later-level twists: clamped and padlocked vehicles refuse to move, hints still work.
  {
    const page = await open('?level=22&unlock&speed=4');
    await dismissIntro(page);
    const r = await page.evaluate(() => {
      const g = window.__mtj.game, sim = g.sim;
      const out = {};
      for (const kind of ['clamp', 'lock']) {
        const v = sim.vehicles.find((x) => x.inLot && sim.held(x) === kind);
        const before = sim.key();
        out[kind] = !!v && g.tapCar(v.id) === false && before === sim.key();
      }
      const hint = g.hint();
      out.hint = hint >= 0 && sim.canExit(sim.vehicles[hint]);
      return out;
    });
    check(r.clamp, 'clamped vehicle refuses to move');
    check(r.lock, 'padlocked vehicle refuses to move');
    check(r.hint, 'hint works on a level with clamps and locks');
    await page.close();
  }
  {
    const page = await open('?level=32&unlock&speed=4');
    await dismissIntro(page);
    const r = await page.evaluate(() => {
      const g = window.__mtj.game;
      const t0 = performance.now();
      const hint = g.hint();
      return { hint, ms: performance.now() - t0, closed: g.bayOpenVis.filter((o) => !o).length, garages: g.garages.length };
    });
    check(r.hint >= 0 && r.ms < 1500, `final level: hint answers in ${Math.round(r.ms)}ms`);
    check(r.closed === 2 && r.garages === 3, 'final level starts with 2 closed bays and 3 garages');
    await page.close();
  }

  // Levels 33-50: two-tone vehicles, painted bays, ducks.
  {
    const page = await open('?level=36&unlock&speed=4');
    await dismissIntro(page);
    const r = await page.evaluate(() => {
      const g = window.__mtj.game, sim = g.sim;
      const duo = sim.vehicles.filter((v) => v.color2);
      const drawn = duo.every((v) => g.cars[v.id].pal2 && g.cars[v.id].pal2 !== g.cars[v.id].pal);
      const v = duo[0];
      const first = v.cap1, second = v.cap - v.cap1;
      return { n: duo.length, drawn, first, second, len: v.len, cap: v.cap, sameColour: duo.some((x) => x.color === x.color2) };
    });
    check(r.n === 4 && r.drawn && !r.sameColour, `level 36: ${r.n} two-tone vehicles, each drawn in its two colours`);
    check(r.first + r.second === r.cap && r.first >= 2 && r.second >= 2, `two-tone seats split ${r.first} and ${r.second} on a ${r.len}-space vehicle`);
    // The two colours sit side by side: the second colour has one seat per row down one side,
    // starting at the front, never a block at the back.
    const seating = await page.evaluate(async () => {
      const D = await import('./js/draw.js');
      const out = [];
      for (const len of [2, 3, 4]) {
        const n = 2 * len, n1 = D.firstSeatCount(len);
        const second = [];
        for (let i = 0; i < n; i++) if (D.secondSeat(len, i)) second.push(i);
        const rows = second.map((i) => i >> 1);
        const used = new Set();
        for (let slot = 0; slot < n; slot++) {
          const seat = D.seatFor(len, slot, true);
          if (D.secondSeat(len, seat) !== (slot >= n1)) out.push(`len ${len}: place ${slot} lands on the wrong colour's seat`);
          used.add(seat);
        }
        if (used.size !== n) out.push(`len ${len}: two places share a seat`);
        if (second.length !== n - n1) out.push(`len ${len}: ${second.length} second-colour seats, expected ${n - n1}`);
        if (new Set(rows).size !== rows.length) out.push(`len ${len}: two second-colour seats in one row`);
        if (!rows.includes(0)) out.push(`len ${len}: no second-colour seat in the front row`);
        if (second.some((i) => D.secondSeat(len, i ^ 1))) out.push(`len ${len}: a second-colour seat without a first-colour neighbour`);
      }
      return out;
    });
    check(seating.length === 0, `two-tone passengers sit side by side, not front and back${seating.length ? ': ' + seating.join('; ') : ''}`);
    // And in play: fill a two-tone vehicle and see where its passengers were put.
    const sat = await page.evaluate(async () => {
      const D = await import('./js/draw.js');
      const g = window.__mtj.game, lv = g.level;
      const sim = new (g.sim.constructor)(lv);
      const seats = {};
      for (const id of lv.solution) {
        for (const e of sim.move(id) || []) {
          if (e.t !== 'board' || !sim.vehicles[e.id].color2) continue;
          const v = sim.vehicles[e.id];
          const seat = D.seatFor(v.len, e.seat, true);
          (seats[e.id] = seats[e.id] || []).push({ seat, second: lv.queue[e.qi] === v.color2 && D.secondSeat(v.len, seat), wanted: lv.queue[e.qi] === (D.secondSeat(v.len, seat) ? v.color2 : v.color) });
        }
      }
      const all = Object.values(seats).flat();
      return { vehicles: Object.keys(seats).length, boarded: all.length, right: all.every((s) => s.wanted) };
    });
    check(sat.vehicles === 4 && sat.boarded > 0 && sat.right, `every passenger on a two-tone vehicle takes a seat painted their colour (${sat.boarded} boardings on ${sat.vehicles} vehicles)`);
    await page.close();
  }
  {
    const page = await open('?level=39&unlock&speed=8');
    await dismissIntro(page);
    const r = await page.evaluate(() => {
      const g = window.__mtj.game, sim = g.sim;
      const out = { painted: sim.bayColor.filter(Boolean).length, wrongBay: false };
      // Use up the plain bays with vehicles no painted bay will take.
      for (let guard = 0; guard < 12; guard++) {
        const v = sim.movable().map((id) => sim.vehicles[id]).find((x) => !sim.bayColor.includes(x.color));
        if (!v) break;
        g.tapCar(v.id);
        if (sim.bayColor[sim.vehicles[v.id].bay]) out.wrongBay = true;
      }
      const stranded = sim.vehicles.find((v) => v.inLot && sim.canExit(v) && sim.bayFor(v) < 0);
      const before = sim.key();
      out.refused = !!stranded && g.tapCar(stranded.id) === false && before === sim.key() && sim.status === 'playing';
      const match = sim.vehicles.find((v) => v.inLot && sim.canExit(v) && sim.bayColor.includes(v.color));
      out.matched = !!match && g.tapCar(match.id) === true && sim.bayColor[sim.vehicles[match.id].bay] === match.color;
      return out;
    });
    await page.waitForTimeout(200);
    const said = await page.evaluate(() => document.getElementById('toast').textContent);
    check(r.painted === 2 && !r.wrongBay, 'level 39: other colours never park in a painted bay');
    check(r.refused && /No bay/.test(said), 'a vehicle with only the wrong painted bays free stays put and says why');
    check(r.matched, 'a vehicle in a painted bay\'s colour goes to that bay');
    await page.close();
  }
  {
    // A position a player sent in. One plain bay and the blue bay are free, the queue wants blue,
    // and both blue vehicles are boxed in. Filling the plain bay with anything but the red bus in
    // front of the blue car is a dead end, and the card must say why the blue bay did not help.
    const page = await open('?level=39&unlock&speed=8');
    await dismissIntro(page);
    const setup = await page.evaluate(() => {
      const g = window.__mtj.game;
      const moved = [22, 29, 13, 21, 27, 26, 6, 16].every((id) => g.tapCar(id) === true);
      const sim = g.sim;
      return { moved, next: sim.queue[sim.qi], blueBayFree: sim.bays[0] === -1 && sim.bayColor[0] === 'b', free: sim.freeBayCount(), bluesOut: sim.vehicles.filter((v) => v.inLot && v.color === 'b' && sim.canExit(v)).length };
    });
    check(setup.moved && setup.next === 'b' && setup.blueBayFree && setup.free === 2 && setup.bluesOut === 0, 'level 39: rebuilt the position (blue next in the queue, blue bay free, no blue vehicle able to leave)');
    await page.evaluate(() => window.__mtj.game.tapCar(30)); // a yellow car takes the last plain bay
    await page.waitForSelector('#m-undo', { timeout: 15000 });
    const card = await page.evaluate(() => ({ text: document.querySelector('#card .sub').textContent, tip: document.querySelector('#card .tip').textContent }));
    check(/Every plain bay is taken\. The blue bay is still free, but only a blue vehicle may park there, and none of them can get out\./.test(card.text), `the Jammed card explains the empty painted bay: "${card.text}"`);
    check(/last plain bay/.test(card.tip) && /blue vehicle out/.test(card.tip), 'and its tip is about painted bays');
    await page.click('#m-undo');
    await page.waitForTimeout(300);
    const saved = await page.evaluate(() => {
      const g = window.__mtj.game;
      const bus = g.tapCar(14); // the red bus that was boxing the blue car in
      const playing = g.sim.status === 'playing';
      // Now the blue bay is the only one free, so that is where the blue car has to go.
      const onlyBlueBay = g.sim.freeBayCount() === 1 && g.sim.bays[0] === -1;
      const before = g.sim.qi;
      const blue = g.tapCar(4);
      // Four blue passengers were waiting: the car fills and drives straight off again.
      return { bus, playing, onlyBlueBay, blue, boarded: g.sim.qi - before, gone: g.sim.vehicles[4].gone, status: g.sim.status };
    });
    check(saved.bus && saved.playing && saved.onlyBlueBay && saved.blue && saved.boarded >= 4 && saved.gone && saved.status === 'playing', 'moving the red bus instead lets the blue car out, and it takes the blue bay');
    await page.close();
  }
  {
    // Find a level where the ducks are in somebody's way at some point of the stored solution.
    let done = false;
    for (const lv of [42, 43, 44, 45, 47, 48, 49, 50]) {
      const page = await open(`?level=${lv}&unlock&speed=8`);
      await dismissIntro(page);
      const r = await page.evaluate(async () => {
        const g = window.__mtj.game, sol = g.level.solution;
        const where = () => g.ducks.map((d) => { const n = d.path.length, k = g.sim.moves % (2 * (n - 1)); return d.path[k < n ? k : 2 * (n - 1) - k].join(','); }).join(' ');
        const out = { families: g.ducks.length, start: where(), blocked: false };
        for (let i = 0; i < sol.length - 1; i++) {
          const sim = g.sim;
          const v = sim.vehicles.find((x) => x.inLot && sim.held(x) === null && sim.blocker(x) && sim.blocker(x).duck);
          if (v) {
            const before = sim.key();
            out.blocked = g.tapCar(v.id) === false && before === sim.key();
            out.at = i;
            break;
          }
          g.tapCar(sol[i]);
        }
        out.moved = where() !== out.start || out.at === 0;
        // Let the animation catch up, then the ducks on screen must be where the rules say.
        g.settle();
        const L = g.L;
        out.agree = g.ducks.every((d) => {
          const n = d.path.length, k = g.sim.moves % (2 * (n - 1)), c = d.path[k < n ? k : 2 * (n - 1) - k];
          return d.vis === g.sim.moves && Math.abs(d.px - (L.lotX + (c[0] + 0.5) * L.u)) < 1 && Math.abs(d.py - (L.lotY + (c[1] + 0.5) * L.u)) < 1;
        });
        const moves = g.sim.moves;
        if (moves > 1) { g.undo(); g.undo(); }
        out.undo = g.ducks.every((d) => d.vis === g.sim.moves) && (moves < 2 || g.sim.moves === moves - 2);
        return out;
      });
      if (r.blocked) {
        await page.waitForTimeout(150);
        check(r.families > 0 && r.moved, `level ${lv}: the ducks walk on as vehicles leave`);
        check(r.blocked, `level ${lv}: a vehicle with ducks in its road refuses to move (after ${r.at} moves)`);
        check(r.agree, 'ducks on screen stand where the rules say');
        check(r.undo, 'undo walks the ducks back too');
        done = true;
      }
      await page.close();
      if (done) break;
    }
    check(done, 'found a position where ducks block a vehicle');
  }
  {
    const page = await open('?level=50&unlock&speed=4');
    await dismissIntro(page);
    const r = await page.evaluate(() => {
      const g = window.__mtj.game;
      const t0 = performance.now();
      const hint = g.hint();
      return { hint, ms: performance.now() - t0, ok: hint >= 0 && g.sim.movable().includes(hint) };
    });
    check(r.ok && r.ms < 1500, `level 50: hint answers in ${Math.round(r.ms)}ms with a vehicle that can go`);
    await page.close();
  }
  // Somebody who finished all 32 original levels: stars kept, level 33 open, and they are told.
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', (e) => problems.push(`returning: ${e.message}`));
    await page.addInitScript(() => {
      if (localStorage.getItem('mind-the-jam-v1')) return;
      localStorage.setItem('mind-the-jam-v1', JSON.stringify({ unlocked: 32, stars: new Array(32).fill(3), sfx: false, music: false, big: false, seen: {}, set: 2 }));
    });
    await page.goto(base);
    await page.waitForFunction(() => window.__mtj && window.__mtj.game.level);
    await page.waitForTimeout(1000);
    const r = await page.evaluate(() => ({
      unlocked: window.__mtj.save.unlocked, stars: window.__mtj.save.stars.slice(0, 32).every((n) => n === 3),
      label: document.getElementById('play-label').textContent, toast: document.getElementById('toast').textContent,
    }));
    check(r.unlocked === 33 && r.stars && r.label === 'Continue', 'a finished 32-level save keeps its stars and opens level 33');
    check(/18 new levels/.test(r.toast), 'returning players are told about the new levels');
    await page.click('#btn-play');
    await page.waitForSelector('#hud:not([hidden])');
    const num = await page.evaluate(() => document.getElementById('hud-num').textContent);
    check(num === 'Level 33', 'Continue starts level 33');
    await page.reload();
    await page.waitForFunction(() => window.__mtj && window.__mtj.game.level);
    await page.waitForTimeout(900);
    const again = await page.evaluate(() => document.getElementById('toast').classList.contains('show'));
    check(!again, 'the new-levels message is shown once');
    await page.close();
  }

  // The first level played the way a newcomer would: real clicks on whatever the tutorial points at.
  {
    const page = await open('');
    await page.click('#btn-play');
    await page.waitForSelector('#hud:not([hidden])');
    await page.waitForTimeout(1200);
    for (let i = 0; i < 6; i++) {
      const target = await page.evaluate(() => {
        const g = window.__mtj.game;
        if (g.ended || g.sim.status !== 'playing') return null;
        const c = g.cars[g.pointerId];
        return c && c.state === 'lot' ? { x: c.x, y: c.y - c.h * 0.4 } : undefined;
      });
      if (target === null) break;
      if (target) await page.mouse.click(target.x, target.y);
      await page.waitForTimeout(1500);
    }
    let won = false;
    try { await page.waitForSelector('#m-next', { timeout: 15000 }); won = true; } catch { /* reported below */ }
    check(won, 'level 1: following the tutorial pointer with real clicks wins');
    await page.waitForTimeout(400);
    await page.click('#m-next');
    await page.waitForTimeout(600);
    const onTwo = await page.evaluate(() => document.getElementById('hud-num').textContent);
    check(onTwo === 'Level 2', 'next level button moves on to level 2');
    await page.reload();
    await page.waitForFunction(() => window.__mtj && window.__mtj.game.level);
    const saved = await page.evaluate(() => ({ unlocked: window.__mtj.save.unlocked, stars: window.__mtj.save.stars[0], label: document.getElementById('play-label').textContent }));
    check(saved.unlocked === 2 && saved.stars === 3 && saved.label === 'Continue', 'progress survives a reload');
    await page.close();
  }

  // Using a hint costs a star.
  {
    const page = await open('?level=2&unlock&speed=8');
    await dismissIntro(page);
    await page.click('#btn-hint');
    const pointed = await page.evaluate(() => window.__mtj.game.pointerId);
    const sol = await page.evaluate(() => window.__mtj.LEVELS[1].solution);
    for (const id of sol) { await page.evaluate((v) => window.__mtj.game.tapCar(v), id); await page.waitForTimeout(120); }
    await page.waitForSelector('#m-next', { timeout: 20000 });
    const stars = await page.$$eval('.big-stars svg.on', (n) => n.length);
    check(pointed >= 0 && stars === 2, `hint shown, and the win is then worth ${stars} stars`);
    await page.close();
  }

  // Menus render and navigate.
  {
    const page = await open('', { width: 1280, height: 800 });
    // About, on the title screen: who made it, with links that open in a new tab.
    await page.click('#chip-about');
    const about = await page.evaluate(() => ({
      open: !document.getElementById('modal').hidden,
      links: [...document.querySelectorAll('#card .links a')].map((a) => `${a.href} ${a.target} ${a.rel}`),
    }));
    const wanted = ['https://jolyonbrown.com/', 'https://github.com/jolyonbrown', 'https://x.com/eddie_catflap', 'https://ko-fi.com/eddie_catflap'].map((u) => `${u} _blank noopener`);
    check(about.open && about.links.join('|') === wanted.join('|'), `About lists the four links, each opening in a new tab (${about.links.length} found)`);
    await page.click('#m-ok');
    const closed = await page.evaluate(() => document.getElementById('modal').hidden && !document.getElementById('title').hidden);
    check(closed, 'closing About returns to the title screen');
    await page.click('#btn-levels');
    await page.waitForSelector('.tile');
    const tiles = await page.$$eval('.tile', (t) => t.length);
    check(tiles === count, `level select shows ${tiles} tiles`);
    await page.click('.tile:not(.locked)');
    await page.waitForSelector('#hud:not([hidden])');
    check(true, 'starting a level from the menu works');
    await page.close();
  }

  await browser.close();
  server.close();
  for (const p of problems) console.log(' PAGE ERROR', p);
  if (failed || problems.length) { console.log('\nFAILED'); process.exit(1); }
  console.log('\nAll good.');
})();
