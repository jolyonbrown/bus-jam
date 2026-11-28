// Level generator for Mind the Jam.
//
//   node tools/gen.mjs explore [level]   print candidate statistics
//   node tools/gen.mjs debug <level>     show how densely the lot packer fills that level
//   node tools/gen.mjs write             regenerate js/levels.js
//
// While exploring, TRIES=0.2 scales the number of candidates tried, and
// SPEC='{"bays":6}' overrides fields of the chosen level's spec.
//
// Every level is built constructively (so the car park can always be emptied), given a queue by
// playing a hidden "intended" solution, then verified with the real solver and graded with bots.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Sim, solve, vehicleCells, noseCell, DIRS, validateLevel } from '../js/sim.js';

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
  const occ = new Int16Array(w * h).fill(-1);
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
  const quota = { 1: spec.mix[1] || 0, 2: spec.mix[2] || 0, 3: spec.mix[3] || 0 };
  const want = quota[1] + quota[2] + quota[3];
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
    const byLen = { 1: [], 2: [], 3: [] };
    for (const len of [1, 2, 3]) {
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
          if (path.some((c) => occ[c] !== -1)) continue;
          let blocks = 0;
          for (const p of paths) if (cells.some((c) => p.includes(c))) blocks++;
          // Favour boxing in vehicles that are already there; a vehicle that could simply roll
          // straight out is less interesting.
          byLen[len].push({ v, cells, path, wgt: (1 + spec.jam * blocks) * (path.length === 0 ? (spec.edgeBias ?? 0.6) : 1) });
        }
      }
    }
    const lens = [1, 2, 3].filter((len) => byLen[len].length);
    if (!lens.length) continue;
    const len = weighted(lens, lens.map((l) => Math.max(0.15, quota[l])), rand);
    const c = weighted(byLen[len], byLen[len].map((q) => q.wgt), rand);
    const id = vehicles.length;
    for (const cc of c.cells) occ[cc] = id;
    vehicles.push(c.v);
    paths.push(c.path);
    quota[len]--;
  }
  return { w, h, vehicles, obstacles };
}

function assignColours(layout, spec, rand) {
  const order = shuffle(layout.vehicles.map((_, i) => i), rand);
  const colours = shuffle(spec.colours.split(''), rand);
  order.forEach((vi, k) => { layout.vehicles[vi].color = colours[k % colours.length]; });
}

// ---------------------------------------------------------------------------------------------
// Queue: play a hidden solution, emitting a passenger each time one of the docked vehicles is
// allowed to take somebody. The real solver has the final word afterwards.
// ---------------------------------------------------------------------------------------------
function genQueue(layout, spec, rand) {
  const sim = new Sim({ ...layout, bays: spec.bays, queue: '' });
  const order = [];
  let last = null;
  let guard = 0;
  while (guard++ < 20000) {
    const docked = sim.bays.filter((b) => b >= 0).map((b) => sim.vehicles[b]);
    const movable = sim.movable();
    const free = sim.freeBayCount();
    if (!docked.length && !movable.length) break;
    let doDock;
    if (!docked.length) doDock = true;
    else if (!free || !movable.length) doDock = false;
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
      sim.dock(id, sim.bays.indexOf(-1));
    } else {
      const colours = [...new Set(docked.map((v) => v.color))];
      let c;
      if (last && colours.includes(last) && rand() < spec.pStick) c = last;
      else if (rand() < spec.pLifo) c = docked.reduce((a, b) => (a.seq > b.seq ? a : b)).color;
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
function digSet(sim, v, out = new Set()) {
  for (const c of pathCells(v, sim.w, sim.h)) {
    const o = sim.occ[c];
    if (o >= 0 && !out.has(o)) { out.add(o); digSet(sim, sim.vehicles[o], out); }
  }
  return out;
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
  const direct = movable.filter((id) => sim.vehicles[id].color === need);
  if (direct.length) return pick(direct, rand);
  let best = null;
  for (const v of sim.vehicles) {
    if (!v.inLot || v.color !== need) continue;
    const set = digSet(sim, v);
    if (!best || set.size < best.size) best = set;
  }
  if (best) {
    const c = movable.filter((id) => best.has(id));
    if (c.length) return pick(c, rand);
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
  const soon = (colour) => {
    const i = sim.queue.indexOf(colour, sim.qi);
    return i < 0 ? 999 : i - sim.qi;
  };
  const free = sim.freeBayCount();
  let best = null;
  for (const v of sim.vehicles) {
    if (!v.inLot || v.color !== need) continue;
    const set = digSet(sim, v);
    let wait = 0;
    for (const id of set) wait += soon(sim.vehicles[id].color);
    const cost = (set.size + 1 > free ? 1000 : 0) + set.size * 12 + wait + rand() * 4;
    if (!best || cost < best.cost) best = { v, set, cost };
  }
  if (best) {
    if (best.set.size === 0 && movable.includes(best.v.id)) return best.v.id;
    const c = movable.filter((id) => best.set.has(id));
    if (c.length) {
      // Pull the blocker whose passengers arrive soonest.
      c.sort((a, b) => soon(sim.vehicles[a].color) - soon(sim.vehicles[b].color));
      return c[0];
    }
  }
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
    let m = 0;
    for (const c of pathCells(v, sim.w, sim.h)) {
      const o = sim.occ[c];
      if (o >= 0) m = Math.max(m, d(sim.vehicles[o]));
    }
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
    const want = (spec.mix[1] || 0) + (spec.mix[2] || 0) + (spec.mix[3] || 0);
    if (layout.vehicles.length < want - (spec.slack ?? 1)) return null;
    assignColours(layout, spec, rand);
    const q = genQueue(layout, spec, rand);
    level = { w: spec.w, h: spec.h, bays: spec.bays, vehicles: layout.vehicles, obstacles: layout.obstacles, queue: q.queue };
    // The order the queue was written for nearly always wins as-is; that is the cheapest proof.
    if (replayWins(level, q.order)) solution = q.order;
  }
  if (validateLevel(level).length) return null;
  if (!solution) {
    const res = solve(new Sim(level), 150000);
    if (!res.solvable) return null;
    solution = res.moves;
  }
  const sim = new Sim(level);
  const n = level.vehicles.length;
  const plays = n > 30 ? 80 : n > 18 ? 120 : 200;
  const m = {
    seed,
    n,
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
  const arrow = { N: '^', E: '>', S: 'v', W: '<' };
  level.vehicles.forEach((v) => {
    const [nx, ny] = noseCell(v);
    for (const [cx, cy] of vehicleCells(v)) {
      const nose = cx === nx && cy === ny;
      g[cy][cx] = ` ${nose ? v.color.toUpperCase() : v.color}${nose ? arrow[v.dir] : (v.dir === 'N' || v.dir === 'S' ? '|' : '-')}`;
    }
  });
  return g.map((r) => r.join('')).join('\n');
}

// ---------------------------------------------------------------------------------------------
// The twelve levels. `target` is the win rate of the casual bot we are aiming for.
// ---------------------------------------------------------------------------------------------
const TRIES_SCALE = Number(process.env.TRIES || 1);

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
];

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
    + (c.m.run > 9 ? 0.3 : 0) - 0.02 * c.m.depth - 0.01 * c.m.n;
  cands.sort((a, b) => score(a) - score(b));
  if (verbose) {
    const avg = (f) => (cands.reduce((s, c) => s + f(c), 0) / cands.length).toFixed(2);
    console.log(`\n== L${index + 1} ${spec.name}: ${cands.length}/${tries} valid; avg greedy ${avg((c) => c.m.greedy)} planner ${avg((c) => c.m.planner)} random ${avg((c) => c.m.random)} n ${avg((c) => c.m.n)}`);
    for (const c of cands.slice(0, 3)) console.log(JSON.stringify(c.m));
    console.log(ascii(cands[0].level));
    console.log(cands[0].level.queue, `(${cands[0].level.queue.length})`);
  }
  const best = cands[0];
  const level = best.level;
  // Mystery vehicles: the most buried ones, never something movable at the start.
  if (spec.mystery) {
    const sim = new Sim(level);
    const buried = sim.vehicles.filter((v) => !sim.canExit(v))
      .map((v) => ({ id: v.id, d: digSet(sim, v).size }))
      .sort((a, b) => b.d - a.d);
    for (const b of buried.slice(0, spec.mystery)) level.vehicles[b.id].mystery = true;
  }
  return { name: spec.name, ...level, solution: best.solution, stats: best.m };
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'debug') {
  // How well does the layout step fill the lot for one spec?
  const spec = SPECS[Number(arg) - 1];
  const want = (spec.mix[1] || 0) + (spec.mix[2] || 0) + (spec.mix[3] || 0);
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
} else if (cmd === 'write') {
  const levels = SPECS.map((_, i) => build(i, true));
  const body = levels.map((l) => {
    const veh = l.vehicles.map((v) => `      { x: ${v.x}, y: ${v.y}, len: ${v.len}, dir: '${v.dir}', color: '${v.color}'${v.mystery ? ', mystery: true' : ''} },`).join('\n');
    const obs = l.obstacles.map((o) => `{ x: ${o.x}, y: ${o.y} }`).join(', ');
    return `  {\n    name: ${JSON.stringify(l.name)},\n    w: ${l.w}, h: ${l.h}, bays: ${l.bays},\n    vehicles: [\n${veh}\n    ],\n    obstacles: [${obs}],\n    queue: '${l.queue}',\n    solution: [${l.solution.join(', ')}],\n  },`;
  }).join('\n');
  const out = `// Generated by tools/gen.mjs — edit the specs there and re-run \`node tools/gen.mjs write\`.\n// Every level here has been verified solvable; \`solution\` is one winning order of vehicle indices.\n\nexport const LEVELS = [\n${body}\n];\n`;
  const file = fileURLToPath(new URL('../js/levels.js', import.meta.url));
  fs.writeFileSync(file, out);
  console.log(`\nwrote ${file}`);
} else {
  console.log('usage: node tools/gen.mjs explore [level] | debug <level> | write');
}
