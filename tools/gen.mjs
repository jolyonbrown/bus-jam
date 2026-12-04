// Level generator for Mind the Jam.
//
//   node tools/gen.mjs explore [level]   print candidate statistics
//   node tools/gen.mjs debug <level>     show how densely the lot packer fills that level
//   node tools/gen.mjs write             regenerate js/levels.js (levels 33+; 1-32 are kept)
//   node tools/gen.mjs write --all       regenerate every level, including the kept ones.
//                                        Players' stars are stored per level number, so only do
//                                        that if you mean to change levels people have finished.
//
// While exploring, TRIES=0.2 scales the number of candidates tried, and
// SPEC='{"bays":6}' overrides fields of the chosen level's spec.
//
// Every level is built constructively (so the car park can always be emptied), given a queue by
// playing a hidden "intended" solution, then verified under the real rules and graded with bots.

import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Sim, solve, serves, vehicleCells, noseCell, garageLane, DIRS, validateLevel } from '../js/sim.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (arr, rand) => arr[Math.floor(rand() * arr.length)];
function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function weighted(items, weights, rand) {
  let total = 0;
  for (const w of weights) total += w;
  let r = rand() * total;
  for (let i = 0; i < items.length; i++) { r -= weights[i]; if (r <= 0) return items[i]; }
  return items[items.length - 1];
}

/** Cells between a vehicle's nose and the edge of the lot. */
function pathCells(v, w, h) {
  const [dx, dy] = DIRS[v.dir];
  let [cx, cy] = noseCell(v);
  const out = [];
  for (;;) {
    cx += dx; cy += dy;
    if (cx < 0 || cy < 0 || cx >= w || cy >= h) return out;
    out.push(cy * w + cx);
  }
}

// ---------------------------------------------------------------------------------------------
// Layout: vehicles are inserted one at a time, each with a clear run to the edge at the moment it
// is inserted. Removing them in reverse order therefore always works, however tangled it looks.
// ---------------------------------------------------------------------------------------------
function genLayout(spec, rand) {
  const { w, h } = spec;
  // -1 free, -2 solid (obstacle or garage), -3 a garage's lane: nothing may park there, but
  // other vehicles may drive across it.
  // -5, -6, ... a duck family's path: nothing may park there, and a vehicle may cross it but
  // not drive along it.
  const occ = new Int16Array(w * h).fill(-1);
  // Landmarks first: ponds and gardens, kept off the edge and apart from one another so there
  // is always a lane round them.
  const features = [];
  for (const f of spec.features || []) {
    for (let tries = 0; tries < 200; tries++) {
      const turn = f.w !== f.h && rand() < 0.5;
      const fw = turn ? f.h : f.w, fh = turn ? f.w : f.h;
      if (fw > w - 2 || fh > h - 2) continue;
      const x = 1 + Math.floor(rand() * (w - fw - 1)), y = 1 + Math.floor(rand() * (h - fh - 1));
      if (features.some((o) => x < o.x + o.w + 2 && o.x < x + fw + 2 && y < o.y + o.h + 2 && o.y < y + fh + 2)) continue;
      for (let cy = y; cy < y + fh; cy++) for (let cx = x; cx < x + fw; cx++) occ[cy * w + cx] = -2;
      features.push({ x, y, w: fw, h: fh, kind: f.kind });
      break;
    }
  }
  const garages = [];
  for (let n = 0, tries = 0; n < (spec.garages || 0) && tries < 400; tries++) {
    const dir = 'NESW'[Math.floor(rand() * 4)];
    const lane = spec.lane ?? 3;
    const horiz = dir === 'E' || dir === 'W';
    const along = dir === 'E' ? w - 1 - lane : dir === 'S' ? h - 1 - lane : lane;
    const across = 1 + Math.floor(rand() * ((horiz ? h : w) - 2));
    const g = horiz ? { x: along, y: across, dir } : { x: across, y: along, dir };
    const cells = [[g.x, g.y], ...garageLane(g, w, h)];
    if (cells.some(([cx, cy]) => occ[cy * w + cx] !== -1)) continue;
    // Keep garages well apart so their lanes read clearly.
    if (garages.some((o) => Math.abs(o.x - g.x) + Math.abs(o.y - g.y) < 4)) continue;
    occ[g.y * w + g.x] = -2;
    for (const [cx, cy] of cells.slice(1)) occ[cy * w + cx] = -3;
    garages.push({ ...g, stock: [] });
    n++;
  }
  // Duck paths: a straight run of free squares, setting out from the edge of a pond if there is
  // one (that is where ducks live).
  const ducks = [];
  for (let n = 0, tries = 0; n < (spec.ducks || 0) && tries < 600; tries++) {
    const len = (spec.duckLen ? spec.duckLen[0] : 4) + Math.floor(rand() * ((spec.duckLen ? spec.duckLen[1] - spec.duckLen[0] : 2) + 1));
    const dir = 'NESW'[Math.floor(rand() * 4)];
    const [dx, dy] = DIRS[dir];
    let x, y;
    const ponds = features.filter((f) => f.kind === 'pond');
    if (ponds.length && tries < 400) {
      const f = pick(ponds, rand);
      if (dx) { x = dx > 0 ? f.x + f.w : f.x - 1; y = f.y + Math.floor(rand() * f.h); }
      else { y = dy > 0 ? f.y + f.h : f.y - 1; x = f.x + Math.floor(rand() * f.w); }
    } else { x = Math.floor(rand() * w); y = Math.floor(rand() * h); }
    const path = [];
    for (let k = 0; k < len; k++) path.push([x + dx * k, y + dy * k]);
    if (path.some(([cx, cy]) => cx < 0 || cy < 0 || cx >= w || cy >= h || occ[cy * w + cx] !== -1)) continue;
    // Keep families off each other's toes.
    if (ducks.some((d) => d.path.some(([ox, oy]) => path.some(([cx, cy]) => Math.abs(ox - cx) + Math.abs(oy - cy) < 2)))) continue;
    for (const [cx, cy] of path) occ[cy * w + cx] = -5 - n;
    ducks.push({ path });
    n++;
  }
  const obstacles = [];
  let guard = 0;
  while (obstacles.length < (spec.obstacles || 0) && guard++ < 500) {
    const x = Math.floor(rand() * w), y = Math.floor(rand() * h);
    if (occ[y * w + x] !== -1) continue;
    // Keep obstacles apart so they read as individual objects.
    if (obstacles.some((o) => Math.abs(o.x - x) + Math.abs(o.y - y) < 2)) continue;
    occ[y * w + x] = -2;
    obstacles.push({ x, y });
  }

  // Visit the cells from the middle outwards and try to cover each one. Working outwards means
  // the edges never seal off empty space, so even big lots end up properly packed.
  const quota = { 1: spec.mix[1] || 0, 2: spec.mix[2] || 0, 3: spec.mix[3] || 0, 4: spec.mix[4] || 0 };
  const want = quota[1] + quota[2] + quota[3] + quota[4];
  const order = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const off = Math.hypot((x - (w - 1) / 2) / w, (y - (h - 1) / 2) / h);
      order.push({ x, y, key: off + rand() * (spec.jitter ?? 0.1) });
    }
  }
  order.sort((a, b2) => a.key - b2.key);

  const vehicles = [];
  const paths = [];
  for (const cell of order) {
    if (vehicles.length >= want) break;
    if (occ[cell.y * w + cell.x] !== -1) continue;
    if (rand() < (spec.gap ?? 0.16)) continue; // leave the odd space free
    const byLen = { 1: [], 2: [], 3: [], 4: [] };
    for (const len of [1, 2, 3, 4]) {
      if (!spec.mix[len]) continue;
      for (const dir of 'NESW') {
        const horiz = dir === 'E' || dir === 'W';
        for (let k = 0; k < len; k++) {
          const x = horiz ? cell.x - k : cell.x, y = horiz ? cell.y : cell.y - k;
          if (x < 0 || y < 0 || (horiz ? x + len > w : y + len > h)) continue;
          const v = { x, y, len, dir };
          const cells = vehicleCells(v).map(([cx, cy]) => cy * w + cx);
          if (cells.some((c) => occ[c] !== -1)) continue;
          const path = pathCells(v, w, h);
          if (path.some((c) => occ[c] !== -1 && occ[c] !== -3 && occ[c] > -5)) continue;
          // Crossing a duck path is fine; driving along one would mean never getting out.
          if (ducks.some((_, di) => path.filter((c) => occ[c] === -5 - di).length > 1)) continue;
          let blocks = 0;
          for (const p of paths) if (cells.some((c) => p.includes(c))) blocks++;
          // Ducks only matter if somebody has to drive across their path.
          const crosses = ducks.length > 0 && path.some((c) => occ[c] <= -5);
          // Favour boxing in vehicles that are already there; a vehicle that could simply roll
          // straight out is less interesting.
          byLen[len].push({ v, cells, path, wgt: (1 + spec.jam * blocks) * (path.length === 0 ? (spec.edgeBias ?? 0.6) : 1) * (crosses ? (spec.duckPull ?? 3) : 1) });
        }
      }
    }
    const lens = [1, 2, 3, 4].filter((len) => byLen[len].length);
    if (!lens.length) continue;
    const len = weighted(lens, lens.map((l) => Math.max(0.15, quota[l])), rand);
    const c = weighted(byLen[len], byLen[len].map((q) => q.wgt), rand);
    const id = vehicles.length;
    for (const cc of c.cells) occ[cc] = id;
    vehicles.push(c.v);
    paths.push(c.path);
    quota[len]--;
  }
  return { w, h, vehicles, obstacles, garages, features, ducks };
}

function assignColours(layout, spec, rand) {
  const order = shuffle(layout.vehicles.map((_, i) => i), rand);
  const colours = shuffle(spec.colours.split(''), rand);
  order.forEach((vi, k) => { layout.vehicles[vi].color = colours[k % colours.length]; });
  // Two-tone vehicles: the longer ones, each with a second colour that takes some of the seats.
  let pool = layout.vehicles.map((_, i) => i).filter((i) => layout.vehicles[i].len >= 2);
  for (let n = 0; n < (spec.duo || 0) && pool.length; n++) {
    const vi = weighted(pool, pool.map((i) => layout.vehicles[i].len - 1), rand);
    pool = pool.filter((i) => i !== vi);
    const v = layout.vehicles[vi];
    v.color2 = pick(colours.filter((c) => c !== v.color), rand);
  }
  // Garage stock: a short run of smaller vehicles, colours continuing the same rotation.
  let k = order.length;
  for (const g of layout.garages) {
    for (let i = 0; i < (spec.stock ?? 4); i++) {
      g.stock.push({ len: [1, 2, 2, 3][Math.floor(rand() * 4)], color: colours[k++ % colours.length] });
    }
  }
}

/** Which bays are painted, and in which colours: the left-hand ones, in the busiest colours. */
function bayPaint(layout, spec, rand) {
  if (!spec.paint) return null;
  const seats = {};
  for (const v of layout.vehicles) seats[v.color] = (seats[v.color] || 0) + v.len;
  let colours = Object.keys(seats);
  const out = new Array(spec.bays).fill('');
  for (let b = 0; b < spec.paint && colours.length; b++) {
    const c = weighted(colours, colours.map((k) => seats[k]), rand);
    colours = colours.filter((k) => k !== c);
    out[b] = c;
  }
  return out;
}

/** Passenger counts at which the closed bays open (0 for bays that start open). */
function bayOpening(layout, spec) {
  if (!spec.repairs) return null;
  let seats = 0;
  for (const v of layout.vehicles) seats += v.len * 2;
  for (const g of layout.garages) for (const st of g.stock) seats += st.len * 2;
  const open = new Array(spec.bays).fill(0);
  spec.repairs.forEach((f, i) => { open[spec.bays - spec.repairs.length + i] = Math.round(f * seats); });
  return open;
}

/**
 * Clamps and padlocks are added after the queue is written, and only in ways the intended
 * solution already respects: a clamp never outlasts its vehicle's turn, and a key always leaves
 * before the vehicle it unlocks.
 */
function addHolds(level, order, spec, rand) {
  const n = level.vehicles.length;
  const pos = new Array(n).fill(-1);
  order.forEach((id, k) => { if (id < n) pos[id] = k; });
  const sim0 = new Sim(level);
  const free = (id) => sim0.canExit(sim0.vehicles[id]);
  const used = new Set();
  const ids = [...Array(n).keys()];

  let cands = ids.filter((id) => pos[id] >= 4 && pos[id] <= (spec.clampMax ?? 18));
  for (let i = 0; i < (spec.clamps || 0) && cands.length; i++) {
    // Clamping something that could otherwise leave at once is what makes a clamp bite.
    const id = weighted(cands, cands.map((c) => (free(c) ? 5 : 1)), rand);
    used.add(id);
    cands = cands.filter((c) => c !== id);
    level.vehicles[id].clamp = Math.max(2, pos[id] - Math.floor(rand() * 3));
  }

  let pairs = 0;
  for (let i = 0; i < (spec.locks || 0); i++) {
    const locked = ids.filter((id) => !used.has(id) && pos[id] >= 3);
    if (!locked.length) break;
    const b = weighted(locked, locked.map((c) => (free(c) ? 5 : 1)), rand);
    const holders = ids.filter((id) => !used.has(id) && id !== b && pos[id] < pos[b] && pos[id] >= pos[b] - 10);
    if (!holders.length) continue;
    const a = weighted(holders, holders.map((c) => 1 + 3 / (pos[b] - pos[c])), rand);
    used.add(a); used.add(b);
    level.vehicles[b].lock = pairs;
    level.vehicles[a].key = pairs;
    pairs++;
  }
}

/** Stretches of the queue whose colours stay hidden until they near the front. */
function hiddenRuns(queue, rate, rand) {
  const runs = [];
  const q = 1 / Math.max(1, 5.5 / rate - 9.5);
  for (let i = 10; i < queue.length - 3;) {
    if (rand() < q) {
      const len = 3 + Math.floor(rand() * 6);
      runs.push([i, Math.min(queue.length, i + len)]);
      i += len + 4;
    } else i++;
  }
  return runs;
}

// ---------------------------------------------------------------------------------------------
// Queue: play a hidden solution, emitting a passenger each time one of the docked vehicles is
// allowed to take somebody. The real solver has the final word afterwards.
// ---------------------------------------------------------------------------------------------
function genQueue(layout, spec, rand, bayOpen, bayColor) {
  const sim = new Sim({ ...layout, bays: spec.bays, bayOpen, bayColor, queue: '' });
  const order = [];
  let last = null;
  let guard = 0;
  while (guard++ < 20000) {
    const docked = sim.bays.filter((b) => b >= 0).map((b) => sim.vehicles[b]);
    const movable = sim.movable(); // road clear and a bay to go to
    if (!docked.length && !movable.length) break;
    let doDock;
    if (!docked.length) doDock = true;
    else if (!movable.length) doDock = false;
    else doDock = rand() < spec.pDock;

    if (doDock) {
      // Prefer pulling out vehicles that are in somebody's way.
      const weights = movable.map((id) => {
        const cells = vehicleCells(sim.vehicles[id]).map(([cx, cy]) => cy * sim.w + cx);
        let blocks = 0;
        for (const u of sim.vehicles) {
          if (!u.inLot || u.id === id) continue;
          if (pathCells(u, sim.w, sim.h).some((c) => cells.includes(c))) blocks++;
        }
        return 1 + (spec.dig ?? 1.5) * blocks;
      });
      const id = weighted(movable, weights, rand);
      order.push(id);
      sim.dock(id, sim.bayFor(sim.vehicles[id]));
    } else {
      // The colours somebody docked still has a seat for (a two-tone vehicle may have two).
      const wants = (v) => [v.fill - v.f2 < v.cap1 ? v.color : '', v.color2 && v.f2 < v.cap - v.cap1 ? v.color2 : ''].filter(Boolean);
      const colours = [...new Set(docked.flatMap(wants))];
      let c;
      if (last && colours.includes(last) && rand() < spec.pStick) c = last;
      else if (rand() < spec.pLifo) c = pick(wants(docked.reduce((a, b) => (a.seq > b.seq ? a : b))), rand);
      else c = pick(colours, rand);
      sim.queue += c;
      sim.boardOne(null);
      last = c;
    }
  }
  return { queue: sim.queue, order };
}

/** Does this order of moves win the level under the real rules? */
function replayWins(level, order) {
  const sim = new Sim(level);
  for (const id of order) if (!sim.move(id)) return false;
  return sim.status === 'won';
}

// ---------------------------------------------------------------------------------------------
// Grading
// ---------------------------------------------------------------------------------------------
const deps = (sim, v) => sim.prereqs(v);
const digSet = (sim, v) => sim.digSet(v);

/** Can this vehicle be freed just by moving others? (A clamp only comes off with time.) */
function reachable(sim, v, set) {
  if (v.clamp > sim.moves) return false;
  for (const id of set) if (sim.vehicles[id].clamp > sim.moves) return false;
  return true;
}

/** How long until somebody in the queue wants this colour. */
function soonest(sim, colour) {
  const i = sim.queue.indexOf(colour, sim.qi);
  return i < 0 ? 999 : i - sim.qi;
}

/** How long until somebody in the queue wants this vehicle (either colour of a two-tone one). */
function soonestFor(sim, v) {
  return v.color2 ? Math.min(soonest(sim, v.color), soonest(sim, v.color2)) : soonest(sim, v.color);
}

/** A casual player: serve the front passenger if possible, otherwise dig toward their colour. */
function greedyMove(sim, rand, careful) {
  let movable = sim.movable();
  if (careful && sim.freeBayCount() === 1) {
    // Never walk into an immediate jam when an alternative exists.
    const safe = movable.filter((id) => { const s = sim.clone(); s.move(id); return s.status !== 'stuck'; });
    if (safe.length) movable = safe;
  }
  const need = sim.queue[sim.qi];
  const direct = movable.filter((id) => serves(sim.vehicles[id], need));
  if (direct.length) return pick(direct, rand);
  let best = null;
  for (const v of sim.vehicles) {
    if ((!v.inLot && !v.parked) || !serves(v, need)) continue;
    const set = digSet(sim, v);
    if (!reachable(sim, v, set)) continue;
    if (!best || set.size < best.size) best = set;
  }
  if (best) {
    const c = movable.filter((id) => best.has(id));
    if (c.length) return pick(c, rand);
  }
  // Nothing useful can be freed yet (everything wanted is clamped): mark time with whatever
  // will be wanted soonest.
  if (!best && sim.vehicles.some((v) => v.inLot && v.clamp > sim.moves)) {
    return movable.reduce((a, b) => (soonestFor(sim, sim.vehicles[b]) < soonestFor(sim, sim.vehicles[a]) ? b : a));
  }
  return pick(movable, rand);
}

/**
 * A thoughtful player: reads the queue, counts bays before digging, and prefers digging through
 * vehicles whose own passengers are coming up soon.
 */
function plannerMove(sim, rand) {
  let movable = sim.movable();
  if (sim.freeBayCount() === 1) {
    // A move can only jam immediately if it takes the last free bay.
    const safe = movable.filter((id) => { const s = sim.clone(); s.move(id); return s.status !== 'stuck'; });
    if (safe.length) movable = safe;
  }
  const need = sim.queue[sim.qi];
  const soon = (id) => soonestFor(sim, sim.vehicles[id]);
  const free = sim.freeBayCount();
  let best = null;
  for (const v of sim.vehicles) {
    if ((!v.inLot && !v.parked) || !serves(v, need)) continue;
    const set = digSet(sim, v);
    if (!reachable(sim, v, set)) continue;
    let wait = 0;
    for (const id of set) wait += soon(id);
    const cost = (set.size + 1 > free ? 1000 : 0) + set.size * 12 + wait + rand() * 4;
    if (!best || cost < best.cost) best = { v, set, cost };
  }
  if (best) {
    if (best.set.size === 0 && movable.includes(best.v.id)) return best.v.id;
    const c = movable.filter((id) => best.set.has(id));
    if (c.length) {
      // Pull the blocker whose passengers arrive soonest.
      c.sort((a, b) => soon(a) - soon(b));
      return c[0];
    }
  }
  if (!best) return movable.reduce((a, b) => (soon(b) < soon(a) ? b : a));
  return pick(movable, rand);
}

function playout(level, policy, rand) {
  const sim = new Sim(level);
  while (sim.status === 'playing') {
    let id;
    if (policy === 'random') id = pick(sim.movable(), rand);
    else if (policy === 'planner') id = plannerMove(sim, rand);
    else id = greedyMove(sim, rand, policy === 'careful');
    sim.move(id);
  }
  return sim.status === 'won';
}

function winRate(level, policy, n, rand) {
  let wins = 0;
  for (let i = 0; i < n; i++) if (playout(level, policy, rand)) wins++;
  return wins / n;
}

function depthOf(level) {
  const sim = new Sim(level);
  const memo = new Map();
  const d = (v) => {
    if (memo.has(v.id)) return memo.get(v.id);
    memo.set(v.id, 1);
    let m = 0;
    for (const o of deps(sim, v)) m = Math.max(m, d(sim.vehicles[o]));
    memo.set(v.id, m + 1);
    return m + 1;
  };
  return Math.max(...sim.vehicles.map(d));
}

function maxRun(q) {
  let best = 0, run = 0;
  for (let i = 0; i < q.length; i++) { run = q[i] === q[i - 1] ? run + 1 : 1; best = Math.max(best, run); }
  return best;
}

function candidate(spec, seed) {
  const rand = mulberry32(seed);
  let level, solution;
  if (spec.fixed) {
    level = { w: spec.w, h: spec.h, bays: spec.bays, obstacles: [], ...spec.fixed };
  } else {
    const layout = genLayout(spec, rand);
    const want = (spec.mix[1] || 0) + (spec.mix[2] || 0) + (spec.mix[3] || 0) + (spec.mix[4] || 0);
    if (layout.vehicles.length < want - (spec.slack ?? 1)) return null;
    if (layout.garages.length < (spec.garages || 0)) return null;
    if (layout.features.length < (spec.features || []).length || layout.ducks.length < (spec.ducks || 0)) return null;
    assignColours(layout, spec, rand);
    const bayOpen = bayOpening(layout, spec);
    const bayColor = bayPaint(layout, spec, rand);
    const q = genQueue(layout, spec, rand, bayOpen, bayColor);
    level = { w: spec.w, h: spec.h, bays: spec.bays, vehicles: layout.vehicles, obstacles: layout.obstacles, queue: q.queue };
    if (layout.garages.length) level.garages = layout.garages;
    if (layout.features.length) level.features = layout.features;
    if (layout.ducks.length) level.ducks = layout.ducks;
    if (bayOpen) level.bayOpen = bayOpen;
    if (bayColor) level.bayColor = bayColor;
    if (spec.clamps || spec.locks) addHolds(level, q.order, spec, rand);
    // The order the queue was written for nearly always wins as-is; that is the cheapest proof.
    if (replayWins(level, q.order)) solution = q.order;
  }
  if (validateLevel(level).length) return null;
  if (!solution) {
    const res = solve(new Sim(level), 150000);
    if (!res.solvable) return null;
    solution = res.moves;
  }
  // How much the ducks get in the way: the share of the solution's moves made while some
  // vehicle is waiting for them, and how many different vehicles ever have to.
  let duck = 0;
  const duckWaiters = new Set();
  if (level.ducks) {
    const s = new Sim(level);
    for (const id of solution) {
      let any = false;
      for (const v of s.vehicles) {
        if (!v.inLot || s.held(v) !== null) continue;
        const b = s.blocker(v);
        if (b && b.duck) { any = true; duckWaiters.add(v.id); }
      }
      if (any) duck++;
      s.move(id);
    }
    duck /= solution.length;
    if (duck < (spec.duckMin ?? 0.2) || duckWaiters.size < (spec.duckWaiters ?? 3)) return null;
  }
  const sim = new Sim(level);
  const n = sim.vehicles.length;
  const plays = n > 30 ? 80 : n > 18 ? 120 : 200;
  const m = {
    seed,
    n,
    duck: Math.round(duck * 100) / 100,
    waiters: duckWaiters.size,
    movable: sim.movable().length,
    depth: depthOf(level),
    run: maxRun(level.queue),
    random: winRate(level, 'random', plays, rand),
    greedy: winRate(level, 'greedy', plays, rand),
    planner: winRate(level, 'planner', plays, rand),
  };
  return { level, solution, m };
}

function ascii(level) {
  const g = Array.from({ length: level.h }, () => Array.from({ length: level.w }, () => ' . '));
  for (const o of level.obstacles) g[o.y][o.x] = ' # ';
  for (const f of level.features || []) {
    for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) g[y][x] = f.kind === 'pond' ? ' ~ ' : ' " ';
  }
  for (const d of level.ducks || []) d.path.forEach(([x, y], k) => { g[y][x] = k ? ' , ' : ' d '; });
  for (const gar of level.garages || []) {
    for (const [cx, cy] of garageLane(gar, level.w, level.h)) g[cy][cx] = ' : ';
    g[gar.y][gar.x] = ` @${{ N: '^', E: '>', S: 'v', W: '<' }[gar.dir]}`;
  }
  const arrow = { N: '^', E: '>', S: 'v', W: '<' };
  level.vehicles.forEach((v) => {
    const [nx, ny] = noseCell(v);
    for (const [cx, cy] of vehicleCells(v)) {
      const nose = cx === nx && cy === ny;
      // this sketch has one letter per square, so a two-tone vehicle's second colour goes on its back squares
      const k = vehicleCells(v).findIndex(([ax, ay]) => ax === cx && ay === cy);
      const front = v.dir === 'E' || v.dir === 'S' ? k >= v.len - Math.ceil(v.len / 2) : k < Math.ceil(v.len / 2);
      const col = v.color2 && !front ? v.color2 : v.color;
      g[cy][cx] = ` ${nose ? col.toUpperCase() : col}${nose ? arrow[v.dir] : (v.dir === 'N' || v.dir === 'S' ? '|' : '-')}`;
    }
  });
  return g.map((r) => r.join('')).join('\n');
}

// ---------------------------------------------------------------------------------------------
// The twelve levels. `target` is the win rate of the casual bot we are aiming for.
// ---------------------------------------------------------------------------------------------
const TRIES_SCALE = Number(process.env.TRIES || 1);
// Shared tuning for the later levels.
const LATE = { jam: 4, pDock: 0.65, pStick: 0.6, pLifo: 0.7, clampMax: 20 };
const POND = (w, h) => ({ kind: 'pond', w, h });
const GARDEN = (w, h) => ({ kind: 'garden', w, h });

const SPECS = [
  {
    name: 'First Stop', w: 4, h: 4, bays: 3, tries: 1, target: 1,
    // Hand-made opener: the blue car is boxed in by the red one beside it.
    fixed: {
      vehicles: [
        { x: 2, y: 0, len: 2, dir: 'N', color: 'r' },
        { x: 0, y: 1, len: 2, dir: 'E', color: 'b' },
        { x: 1, y: 3, len: 2, dir: 'W', color: 'r' },
      ],
      queue: 'rrrrbbbbrrrr',
    },
  },
  { name: 'Double Parked', w: 5, h: 5, bays: 3, mix: { 2: 7 }, colours: 'rby', jam: 3, pDock: 0.4, pStick: 0.85, pLifo: 0.6, target: 1.0, randTarget: 0.45, tries: 300 },
  { name: 'Bus Lane', w: 6, h: 6, bays: 4, mix: { 2: 8, 3: 3 }, colours: 'gyb', jam: 3, pDock: 0.45, pStick: 0.8, pLifo: 0.6, target: 1.0, randTarget: 0.3, tries: 300 },
  { name: 'Bubble Trouble', w: 6, h: 7, bays: 4, mix: { 1: 4, 2: 8, 3: 3 }, colours: 'rgpo', jam: 3, pDock: 0.5, pStick: 0.75, pLifo: 0.6, target: 0.92, tries: 300 },
  { name: 'Cone Zone', w: 7, h: 8, bays: 4, mix: { 1: 4, 2: 10, 3: 4 }, colours: 'rbyg', obstacles: 3, jam: 3, pDock: 0.55, pStick: 0.7, pLifo: 0.65, target: 0.82, tries: 240 },
  { name: 'School Run', w: 7, h: 9, bays: 4, mix: { 1: 5, 2: 12, 3: 5 }, colours: 'rbygp', obstacles: 3, jam: 3, pDock: 0.6, pStick: 0.7, pLifo: 0.65, target: 0.72, tries: 200, slack: 2 },
  { name: 'Market Day', w: 8, h: 9, bays: 5, mix: { 1: 6, 2: 14, 3: 6 }, colours: 'rbyop', obstacles: 4, jam: 3.5, pDock: 0.65, pStick: 0.65, pLifo: 0.7, target: 0.62, tries: 160, slack: 2 },
  { name: 'Under Wraps', w: 8, h: 10, bays: 5, mix: { 1: 6, 2: 16, 3: 7 }, colours: 'rbygo', obstacles: 4, mystery: 4, jam: 3.5, pDock: 0.65, pStick: 0.65, pLifo: 0.7, target: 0.55, tries: 140, slack: 2 },
  { name: 'Park & Ride', w: 9, h: 10, bays: 5, mix: { 1: 7, 2: 18, 3: 8 }, colours: 'rbygpo', obstacles: 5, mystery: 5, jam: 4, pDock: 0.7, pStick: 0.6, pLifo: 0.7, target: 0.47, tries: 120, slack: 3 },
  { name: 'Bank Holiday', w: 9, h: 11, bays: 5, mix: { 1: 8, 2: 20, 3: 9 }, colours: 'rbygpo', obstacles: 5, mystery: 6, jam: 4, pDock: 0.75, pStick: 0.6, pLifo: 0.75, target: 0.4, tries: 110, slack: 3 },
  { name: 'Diversion', w: 10, h: 11, bays: 6, mix: { 1: 9, 2: 22, 3: 10 }, colours: 'rbygpoc', obstacles: 6, mystery: 7, jam: 4, pDock: 0.8, pStick: 0.55, pLifo: 0.75, target: 0.32, tries: 100, slack: 3 },
  { name: 'The Big Jam', w: 10, h: 12, bays: 6, mix: { 1: 10, 2: 24, 3: 12 }, colours: 'rbygpoc', obstacles: 6, mystery: 8, jam: 4.5, pDock: 0.8, pStick: 0.55, pLifo: 0.75, target: 0.25, tries: 100, slack: 4 },

  // ---- Levels 13-32: one new idea every few levels, then everything together. ----
  // Coaches (four cells, eight seats)
  { name: 'Coach Party', w: 8, h: 9, bays: 5, mix: { 1: 4, 2: 10, 3: 5, 4: 3 }, colours: 'rbygp', obstacles: 3, ...LATE, pDock: 0.75, target: 0.6, tries: 120 },
  { name: 'Long Haul', w: 9, h: 10, bays: 5, mix: { 1: 5, 2: 14, 3: 6, 4: 4 }, colours: 'rbygpo', obstacles: 4, mystery: 4, ...LATE, pDock: 0.6, target: 0.48, tries: 100 },
  // Wheel clamps
  { name: 'Clamped!', w: 8, h: 10, bays: 5, mix: { 1: 5, 2: 13, 3: 6, 4: 2 }, colours: 'rbyop', obstacles: 4, clamps: 4, ...LATE, pDock: 0.6, target: 0.55, tries: 120 },
  { name: 'Double Yellow', w: 9, h: 11, bays: 6, mix: { 1: 6, 2: 16, 3: 7, 4: 4 }, colours: 'rbygpo', obstacles: 5, clamps: 5, mystery: 4, ...LATE, pDock: 0.75, target: 0.42, tries: 100 },
  { name: 'Sunday Drivers', w: 10, h: 11, bays: 6, mix: { 1: 8, 2: 19, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 6, clamps: 6, mystery: 6, ...LATE, pDock: 0.6, target: 0.34, tries: 90 },
  // Mystery passengers
  { name: 'Mystery Tour', w: 9, h: 10, bays: 5, mix: { 1: 6, 2: 15, 3: 6, 4: 3 }, colours: 'rbygpo', obstacles: 4, hidden: 0.3, ...LATE, pDock: 0.45, target: 0.52, tries: 100 },
  { name: 'Blind Corner', w: 9, h: 11, bays: 5, mix: { 1: 6, 2: 17, 3: 7, 4: 4 }, colours: 'rbygpo', obstacles: 5, hidden: 0.3, clamps: 4, mystery: 4, ...LATE, pDock: 0.45, target: 0.4, tries: 100 },
  { name: 'Ring Road', w: 10, h: 12, bays: 6, mix: { 1: 9, 2: 21, 3: 9, 4: 4 }, colours: 'rbygpoc', obstacles: 6, hidden: 0.3, clamps: 5, mystery: 6, ...LATE, pDock: 0.6, target: 0.3, tries: 90 },
  // Lock and key
  { name: 'Lock & Key', w: 9, h: 10, bays: 6, mix: { 1: 6, 2: 15, 3: 6, 4: 3 }, colours: 'rbygpo', obstacles: 4, locks: 2, ...LATE, pDock: 0.6, target: 0.5, tries: 100 },
  { name: 'Chain Reaction', w: 9, h: 11, bays: 6, mix: { 1: 6, 2: 17, 3: 7, 4: 4 }, colours: 'rbygpo', obstacles: 5, locks: 3, clamps: 4, hidden: 0.25, ...LATE, pDock: 0.75, target: 0.38, tries: 100 },
  { name: 'Black Ice', w: 10, h: 12, bays: 6, mix: { 1: 9, 2: 21, 3: 9, 4: 4 }, colours: 'rbygpoc', obstacles: 6, locks: 3, clamps: 5, hidden: 0.3, mystery: 6, ...LATE, pDock: 0.75, target: 0.28, tries: 90 },
  // Closed bays
  { name: 'Bay Closed', w: 9, h: 11, bays: 6, repairs: [0.2, 0.45], mix: { 1: 6, 2: 17, 3: 7, 4: 4 }, colours: 'rbygpo', obstacles: 5, ...LATE, pDock: 0.7, target: 0.45, tries: 100 },
  { name: 'Contraflow', w: 10, h: 11, bays: 7, repairs: [0.25, 0.5], mix: { 1: 8, 2: 19, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 6, locks: 2, clamps: 4, hidden: 0.25, ...LATE, pDock: 0.6, target: 0.35, tries: 90 },
  { name: 'Tailback', w: 10, h: 12, bays: 7, repairs: [0.3, 0.6], mix: { 1: 9, 2: 21, 3: 9, 4: 4 }, colours: 'rbygpoc', obstacles: 6, locks: 3, clamps: 5, hidden: 0.3, mystery: 6, ...LATE, pDock: 0.45, target: 0.27, tries: 90 },
  // Multi-storey garages
  { name: 'Multi-Storey', w: 9, h: 11, bays: 6, garages: 2, stock: 4, mix: { 1: 5, 2: 14, 3: 6, 4: 3 }, colours: 'rbygpo', obstacles: 4, ...LATE, pDock: 0.75, target: 0.45, tries: 100, slack: 3 },
  { name: 'Pay & Display', w: 10, h: 12, bays: 6, garages: 2, stock: 5, mix: { 1: 8, 2: 18, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 5, clamps: 4, hidden: 0.25, ...LATE, pDock: 0.6, target: 0.33, tries: 90, slack: 4 },
  // Everything at once
  { name: 'Cup Final', w: 10, h: 12, bays: 7, repairs: [0.3], garages: 2, stock: 5, mix: { 1: 8, 2: 18, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 5, locks: 3, clamps: 5, hidden: 0.3, mystery: 6, ...LATE, pDock: 0.45, target: 0.26, tries: 90, slack: 4 },
  { name: 'Gridlock', w: 10, h: 12, bays: 7, repairs: [0.25, 0.55], garages: 2, stock: 5, mix: { 1: 8, 2: 19, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 5, locks: 3, clamps: 6, hidden: 0.3, mystery: 7, ...LATE, pDock: 0.75, target: 0.22, tries: 90, slack: 4 },
  { name: 'Standstill', w: 10, h: 13, bays: 7, repairs: [0.3, 0.6], garages: 3, stock: 4, mix: { 1: 9, 2: 19, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 6, locks: 3, clamps: 6, hidden: 0.35, mystery: 8, ...LATE, pDock: 0.5, target: 0.18, tries: 90, slack: 4 },
  { name: 'Grand Finale', w: 10, h: 13, bays: 7, repairs: [0.3, 0.6], garages: 3, stock: 5, mix: { 1: 9, 2: 20, 3: 8, 4: 5 }, colours: 'rbygpoc', obstacles: 6, locks: 3, clamps: 7, hidden: 0.35, mystery: 8, ...LATE, pDock: 0.6, target: 0.15, tries: 90, slack: 5 },

  // ---- Levels 33-50: four more ideas, three levels each, then everything together. ----
  // Landmarks: ponds and gardens to find a way round
  { name: 'Village Pond', w: 9, h: 11, bays: 6, features: [POND(3, 2)], mix: { 1: 6, 2: 16, 3: 7, 4: 3 }, colours: 'rbygpo', obstacles: 3, clamps: 3, ...LATE, pDock: 0.6, target: 0.45, tries: 100, slack: 3 },
  { name: 'Winter Garden', w: 10, h: 11, bays: 6, features: [GARDEN(2, 3), GARDEN(2, 2)], mix: { 1: 7, 2: 17, 3: 7, 4: 4 }, colours: 'rbygpoc', obstacles: 3, locks: 2, hidden: 0.25, ...LATE, pDock: 0.6, target: 0.38, tries: 90, slack: 4 },
  { name: 'Snow Day', w: 10, h: 12, bays: 6, features: [POND(3, 3), GARDEN(2, 2), GARDEN(2, 2)], garages: 2, stock: 4, mix: { 1: 7, 2: 16, 3: 6, 4: 3 }, colours: 'rbygpoc', obstacles: 3, clamps: 4, mystery: 5, ...LATE, pDock: 0.6, target: 0.3, tries: 90, slack: 5 },
  // Two-tone vehicles
  { name: 'Two-Tone', w: 9, h: 10, bays: 5, duo: 4, mix: { 1: 5, 2: 15, 3: 6, 4: 3 }, colours: 'rbygp', obstacles: 4, ...LATE, pDock: 0.45, target: 0.5, tries: 100, slack: 3 },
  { name: 'Car Share', w: 9, h: 11, bays: 6, duo: 7, features: [GARDEN(2, 2)], mix: { 1: 6, 2: 16, 3: 7, 4: 3 }, colours: 'rbygpo', obstacles: 4, clamps: 4, ...LATE, pDock: 0.45, target: 0.4, tries: 90, slack: 4 },
  { name: 'Mix & Match', w: 10, h: 12, bays: 7, duo: 9, features: [POND(2, 3)], mix: { 1: 8, 2: 19, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 4, locks: 3, hidden: 0.3, mystery: 5, ...LATE, pDock: 0.6, target: 0.3, tries: 90, slack: 5 },
  // Painted bays
  { name: 'Reserved', w: 9, h: 11, bays: 6, paint: 2, mix: { 1: 6, 2: 17, 3: 7, 4: 4 }, colours: 'rbygpo', obstacles: 5, ...LATE, pDock: 0.6, target: 0.45, tries: 100, slack: 3 },
  { name: 'Permit Holders', w: 10, h: 11, bays: 7, paint: 2, duo: 5, features: [GARDEN(2, 2)], mix: { 1: 8, 2: 18, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 4, clamps: 4, ...LATE, pDock: 0.6, target: 0.36, tries: 90, slack: 4 },
  { name: 'Colour Coded', w: 10, h: 12, bays: 7, paint: 3, duo: 4, mix: { 1: 8, 2: 18, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 4, hidden: 0.3, ...LATE, pDock: 0.75, target: 0.28, tries: 90, slack: 5 },
  // Ducks crossing
  { name: 'Ducks Crossing', w: 9, h: 11, bays: 6, features: [POND(3, 2)], ducks: 1, mix: { 1: 6, 2: 15, 3: 6, 4: 3 }, colours: 'rbygpo', obstacles: 3, ...LATE, pDock: 0.6, target: 0.45, tries: 170, slack: 4 },
  { name: 'Mind the Ducks', w: 10, h: 11, bays: 6, features: [POND(2, 2), POND(2, 2)], ducks: 2, duo: 4, mix: { 1: 7, 2: 16, 3: 6, 4: 3 }, colours: 'rbygpoc', obstacles: 3, clamps: 4, ...LATE, pDock: 0.6, target: 0.35, tries: 170, slack: 5 },
  { name: 'Country Lane', w: 10, h: 12, bays: 7, features: [POND(3, 2), GARDEN(2, 2)], ducks: 2, paint: 2, mix: { 1: 8, 2: 17, 3: 7, 4: 3 }, colours: 'rbygpoc', obstacles: 3, locks: 3, mystery: 6, ...LATE, pDock: 0.6, target: 0.28, tries: 170, slack: 5 },
  // Everything at once
  { name: 'Rush Hour', w: 10, h: 12, bays: 7, features: [POND(2, 2), GARDEN(2, 2)], ducks: 1, duo: 6, paint: 1, mix: { 1: 8, 2: 18, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 3, clamps: 5, hidden: 0.3, ...LATE, pDock: 0.6, target: 0.25, tries: 170, slack: 5 },
  { name: 'Christmas Eve', w: 10, h: 12, bays: 7, repairs: [0.3], features: [GARDEN(2, 2), GARDEN(2, 2)], duo: 4, paint: 1, garages: 2, stock: 4, mix: { 1: 8, 2: 17, 3: 7, 4: 4 }, colours: 'rbygpoc', obstacles: 3, locks: 2, clamps: 5, mystery: 6, ...LATE, pDock: 0.45, target: 0.22, tries: 90, slack: 6 },
  { name: 'Snowed In', w: 10, h: 13, bays: 7, features: [POND(3, 3)], ducks: 2, duo: 5, paint: 2, mix: { 1: 9, 2: 19, 3: 8, 4: 4 }, colours: 'rbygpoc', obstacles: 4, locks: 3, clamps: 6, hidden: 0.3, mystery: 7, ...LATE, pDock: 0.6, target: 0.2, tries: 170, slack: 6 },
  { name: "New Year's Eve", w: 10, h: 13, bays: 7, repairs: [0.3], features: [GARDEN(2, 3), POND(2, 2)], ducks: 1, duo: 6, paint: 1, garages: 2, stock: 4, mix: { 1: 9, 2: 18, 3: 7, 4: 4 }, colours: 'rbygpoc', obstacles: 3, locks: 3, clamps: 6, hidden: 0.35, mystery: 8, ...LATE, pDock: 0.6, target: 0.17, tries: 170, slack: 7 },
  { name: 'Spring Clean', w: 10, h: 13, bays: 7, features: [POND(3, 2), GARDEN(2, 2)], ducks: 2, duo: 6, paint: 2, garages: 2, stock: 5, mix: { 1: 9, 2: 17, 3: 7, 4: 3 }, colours: 'rbygpoc', obstacles: 3, locks: 3, clamps: 7, hidden: 0.35, mystery: 8, ...LATE, pDock: 0.6, target: 0.15, tries: 170, slack: 7 },
  { name: 'The Last Stop', w: 10, h: 13, bays: 7, repairs: [0.3], features: [POND(3, 2), GARDEN(2, 2)], ducks: 2, duo: 6, paint: 2, garages: 2, stock: 4, mix: { 1: 9, 2: 17, 3: 6, 4: 3 }, colours: 'rbygpoc', obstacles: 3, locks: 4, clamps: 7, hidden: 0.4, mystery: 9, ...LATE, pDock: 0.75, target: 0.08, tries: 170, slack: 8 },
];

// Levels 1-32 are finished and played, and players' stars are stored against them: `write`
// leaves them exactly as they are.
const FROZEN = 32;

function build(index, verbose) {
  // SPEC='{"bays":6}' overrides fields of the chosen level while exploring.
  const spec = { ...SPECS[index], ...(process.env.SPEC ? JSON.parse(process.env.SPEC) : {}) };
  const cands = [];
  const tries = Math.max(1, Math.round(spec.tries * TRIES_SCALE));
  for (let i = 0; i < tries; i++) {
    const c = candidate(spec, (index + 1) * 100003 + i * 7919);
    if (c) cands.push(c);
  }
  if (!cands.length) throw new Error(`no candidates for level ${index + 1}`);
  const score = (c) => Math.abs(c.m.greedy - spec.target)
    + (spec.randTarget !== undefined ? Math.abs(c.m.random - spec.randTarget) : 0)
    + (c.m.planner < c.m.greedy ? 0.5 * (c.m.greedy - c.m.planner) : 0) // reading ahead should pay off
    + (Math.max(c.m.greedy, c.m.planner) < 0.05 ? 1 : 0) // hard is fine; hopeless is not
    + (c.m.run > 9 ? 0.3 : 0) - 0.02 * c.m.depth - 0.01 * c.m.n;
  cands.sort((a, b) => score(a) - score(b));
  if (verbose) {
    const avg = (f) => (cands.reduce((s, c) => s + f(c), 0) / cands.length).toFixed(2);
    console.log(`\n== L${index + 1} ${spec.name}: ${cands.length}/${tries} valid; avg greedy ${avg((c) => c.m.greedy)} planner ${avg((c) => c.m.planner)} random ${avg((c) => c.m.random)} n ${avg((c) => c.m.n)}`);
    for (const c of cands.slice(0, 3)) console.log(JSON.stringify(c.m));
    console.log(ascii(cands[0].level));
    console.log(cands[0].level.queue, `(${cands[0].level.queue.length})`, cands[0].level.bayColor ? `painted bays: ${cands[0].level.bayColor.map((c) => c || '-').join('')}` : '');
  }
  const best = cands[0];
  const level = best.level;
  // Mystery vehicles: the most buried ones, never something movable at the start, and never one
  // that already carries a clamp, padlock or key.
  if (spec.mystery) {
    const sim = new Sim(level);
    const plain = (v) => v.id < level.vehicles.length && !v.clamp && v.lock < 0 && v.key < 0 && !v.color2;
    const buried = sim.vehicles.filter((v) => plain(v) && !sim.canExit(v))
      .map((v) => ({ id: v.id, d: digSet(sim, v).size }))
      .sort((a, b) => b.d - a.d);
    for (const b of buried.slice(0, spec.mystery)) level.vehicles[b.id].mystery = true;
  }
  if (spec.hidden) level.hidden = hiddenRuns(level.queue, spec.hidden, mulberry32(index * 977 + 3));
  return { name: spec.name, ...level, solution: best.solution, stats: best.m };
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'debug') {
  // How well does the layout step fill the lot for one spec?
  const spec = SPECS[Number(arg) - 1];
  const want = (spec.mix[1] || 0) + (spec.mix[2] || 0) + (spec.mix[3] || 0) + (spec.mix[4] || 0);
  const counts = [];
  for (let i = 0; i < 40; i++) counts.push(genLayout(spec, mulberry32(i * 31 + 5)).vehicles.length);
  counts.sort((a, b) => a - b);
  console.log(`want ${want}; placed min ${counts[0]} median ${counts[20]} max ${counts[39]}`);
  const lay = genLayout(spec, mulberry32(7));
  lay.vehicles.forEach((v) => { v.color = 'x'; });
  console.log(ascii(lay));
} else if (cmd === 'explore') {
  const list = arg ? [Number(arg) - 1] : SPECS.map((_, i) => i);
  for (const i of list) build(i, true);
} else if (cmd === 'tune') {
  // Average bot win rates over a small grid of bay counts and queue tightness.
  const i = Number(arg) - 1;
  const base = SPECS[i];
  console.log(`L${i + 1} ${base.name} target ${base.target}`);
  for (const bays of [base.bays, base.bays + 1]) {
    for (const pDock of [0.45, 0.6, 0.75]) {
      const spec = { ...base, bays, pDock };
      let g = 0, pl = 0, n = 0;
      for (let k = 0; k < 14; k++) {
        const c = candidate(spec, (i + 1) * 100003 + k * 7919);
        if (c) { g += c.m.greedy; pl += c.m.planner; n++; }
      }
      console.log(`  bays ${bays} pDock ${pDock}: greedy ${(g / n).toFixed(2)} planner ${(pl / n).toFixed(2)} (${n})`);
    }
  }
} else if (cmd === 'one') {
  // Used by `write`: build one level and print it as JSON.
  const l = build(Number(arg) - 1, false);
  process.stdout.write(JSON.stringify(l));
} else if (cmd === 'write') {
  const all = process.argv.includes('--all');
  const file = fileURLToPath(new URL('../js/levels.js', import.meta.url));
  const self = fileURLToPath(import.meta.url);
  const kept = all ? [] : (await import('../js/levels.js')).LEVELS.slice(0, FROZEN);
  const levels = new Array(SPECS.length);
  kept.forEach((l, i) => { levels[i] = l; });
  // Build the rest a few at a time, each in its own process.
  const todo = SPECS.map((_, i) => i).filter((i) => !levels[i]);
  const run = (i) => new Promise((resolve, reject) => {
    execFile(process.execPath, [self, 'one', String(i + 1)], { maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      if (err) { reject(err); return; }
      levels[i] = JSON.parse(stdout);
      const m = levels[i].stats;
      console.log(`L${i + 1} ${levels[i].name}: ${m.n} vehicles, ${levels[i].queue.length} passengers; greedy ${m.greedy.toFixed(2)} planner ${m.planner.toFixed(2)}`);
      resolve();
    });
  });
  const workers = Array.from({ length: Math.min(os.cpus().length, 4) }, async () => {
    while (todo.length) await run(todo.shift());
  });
  await Promise.all(workers);

  const veh = (v) => {
    let t = `{ x: ${v.x}, y: ${v.y}, len: ${v.len}, dir: '${v.dir}', color: '${v.color}'`;
    if (v.color2) t += `, color2: '${v.color2}'`;
    if (v.mystery) t += ', mystery: true';
    if (v.clamp) t += `, clamp: ${v.clamp}`;
    if (v.lock !== undefined) t += `, lock: ${v.lock}`;
    if (v.key !== undefined) t += `, key: ${v.key}`;
    return `${t} }`;
  };
  const body = levels.map((l) => {
    let t = `  {\n    name: ${JSON.stringify(l.name)},\n    w: ${l.w}, h: ${l.h}, bays: ${l.bays},\n`;
    if (l.bayOpen) t += `    bayOpen: [${l.bayOpen.join(', ')}],\n`;
    if (l.bayColor) t += `    bayColor: [${l.bayColor.map((c) => `'${c}'`).join(', ')}],\n`;
    t += `    vehicles: [\n${l.vehicles.map((v) => `      ${veh(v)},`).join('\n')}\n    ],\n`;
    t += `    obstacles: [${l.obstacles.map((o) => `{ x: ${o.x}, y: ${o.y} }`).join(', ')}],\n`;
    if (l.garages) {
      t += `    garages: [\n${l.garages.map((g) => `      { x: ${g.x}, y: ${g.y}, dir: '${g.dir}', stock: [${g.stock.map((st) => `{ len: ${st.len}, color: '${st.color}' }`).join(', ')}] },`).join('\n')}\n    ],\n`;
    }
    if (l.features) t += `    features: [${l.features.map((f) => `{ x: ${f.x}, y: ${f.y}, w: ${f.w}, h: ${f.h}, kind: '${f.kind}' }`).join(', ')}],\n`;
    if (l.ducks) t += `    ducks: [${l.ducks.map((d) => `{ path: [${d.path.map((c) => `[${c[0]}, ${c[1]}]`).join(', ')}] }`).join(', ')}],\n`;
    t += `    queue: '${l.queue}',\n`;
    if (l.hidden) t += `    hidden: [${l.hidden.map((r) => `[${r[0]}, ${r[1]}]`).join(', ')}],\n`;
    t += `    solution: [${l.solution.join(', ')}],\n  },`;
    return t;
  }).join('\n');
  const out = `// Generated by tools/gen.mjs — edit the specs there and re-run \`node tools/gen.mjs write\`.\n// Every level here has been verified solvable; \`solution\` is one winning order of vehicle indices\n// (garage stock is numbered after the vehicles that start in the car park).\n\nexport const LEVELS = [\n${body}\n];\n`;
  fs.writeFileSync(file, out);
  console.log(`\nwrote ${file}`);
} else {
  console.log('usage: node tools/gen.mjs explore [level] | debug <level> | write [--all]');
}
