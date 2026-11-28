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
  check(count === 32, `${count} levels present`);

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
