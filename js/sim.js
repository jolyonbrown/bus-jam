// Pure game rules for Mind the Jam.
// Shared by the browser game and the Node level tools, so it must stay free of DOM access.
//
// Beyond the basics (drive out if the road ahead is clear, board by colour in queue order) the
// rules cover the later-level twists:
//   clamp      a vehicle cannot move until that many vehicles have left the car park
//   lock/key   a padlocked vehicle cannot move until the vehicle carrying its key has left
//   bayOpen    a bay stays closed until that many passengers have boarded
//   garages    a building that rolls out its stock of vehicles one at a time, in order
//   features   ponds and gardens: solid ground nothing can drive across
//   color2     a two-tone vehicle: so many of its seats take one colour of passenger, the rest another
//   bayColor   a painted bay only takes vehicles of its own colour
//   ducks      a family of ducks that waddles one square along its path each time a vehicle leaves
//              the car park; nothing can drive through the square they are on

export const DIRS = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
export const SEATS_PER_CELL = 2;

/** How many of a two-tone vehicle's seats belong to its first colour. */
export function firstSeats(len) { return 2 * Math.ceil(len / 2); }

/** Does this vehicle carry passengers of this colour? */
export function serves(v, colour) { return v.color === colour || v.color2 === colour; }

/** Which square of its path a duck family stands on after `moves` departures: there and back. */
export function duckStep(n, moves) {
  if (n < 2) return 0;
  const k = moves % (2 * (n - 1));
  return k < n ? k : 2 * (n - 1) - k;
}

/** Cells covered by a vehicle. (x, y) is always the top-left cell of its footprint. */
export function vehicleCells(v) {
  const horiz = v.dir === 'E' || v.dir === 'W';
  const cells = [];
  for (let i = 0; i < v.len; i++) cells.push(horiz ? [v.x + i, v.y] : [v.x, v.y + i]);
  return cells;
}

/** The cell holding the front bumper. */
export function noseCell(v) {
  if (v.dir === 'E') return [v.x + v.len - 1, v.y];
  if (v.dir === 'S') return [v.x, v.y + v.len - 1];
  return [v.x, v.y];
}

/** Cells a garage keeps clear: from its door to the edge of the lot. */
export function garageLane(g, w, h) {
  const [dx, dy] = DIRS[g.dir];
  const out = [];
  for (let cx = g.x + dx, cy = g.y + dy; cx >= 0 && cy >= 0 && cx < w && cy < h; cx += dx, cy += dy) out.push([cx, cy]);
  return out;
}

export class Sim {
  constructor(level) {
    if (!level) return;
    this.w = level.w;
    this.h = level.h;
    this.queue = level.queue;
    // Vehicle records are shared between a position and its clones until one of them needs to
    // change a record (see own()); the token says whose copy a record is.
    this.tok = {};
    const make = (v, id, extra) => ({
      tok: this.tok,
      id, x: v.x, y: v.y, len: v.len, dir: v.dir, color: v.color, color2: v.color2 || '',
      cap: v.len * SEATS_PER_CELL, cap1: v.color2 ? firstSeats(v.len) : v.len * SEATS_PER_CELL,
      fill: 0, f2: 0, inLot: true, parked: false, gone: false, bay: -1, seq: -1,
      clamp: v.clamp || 0, lock: v.lock ?? -1, key: v.key ?? -1, garage: -1, ...extra,
    });
    this.vehicles = level.vehicles.map((v, id) => make(v, id));
    this.occ = new Int16Array(this.w * this.h).fill(-1);
    for (const o of level.obstacles || []) this.occ[o.y * this.w + o.x] = -2;
    for (const f of level.features || []) {
      for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) this.occ[y * this.w + x] = -2;
    }
    this.garages = (level.garages || []).map((g, gi) => {
      this.occ[g.y * this.w + g.x] = -2;
      const ids = g.stock.map((s) => {
        const id = this.vehicles.length;
        this.vehicles.push(make({ x: -1, y: -1, len: s.len, dir: g.dir, color: s.color }, id, { inLot: false, parked: true, garage: gi }));
        return id;
      });
      return { x: g.x, y: g.y, dir: g.dir, ids, next: 0 };
    });
    for (const v of this.vehicles) {
      if (v.inLot) for (const [cx, cy] of vehicleCells(v)) this.occ[cy * this.w + cx] = v.id;
    }
    this.keyHolder = [];
    for (const v of this.vehicles) if (v.key >= 0) this.keyHolder[v.key] = v.id;
    this.keyOut = this.keyHolder.map(() => false);
    this.bays = new Array(level.bays).fill(-1);
    this.bayOpen = level.bayOpen || null;
    this.bayColor = level.bayColor || null;
    this.qi = 0;
    this.seq = 0;
    this.moves = 0;
    // Ducks are marked on the grid (-4) wherever they currently stand.
    this.ducks = (level.ducks || []).map((d) => d.path.map(([x, y]) => y * this.w + x));
    for (const path of this.ducks) this.occ[path[0]] = -4;
    this.lotCount = this.vehicles.length; // everything still to leave, garage stock included
    this.status = 'playing';
    this.spawn(null);
  }

  clone() {
    const s = new Sim();
    s.w = this.w; s.h = this.h; s.queue = this.queue;
    // Copy-on-write: cloning is the hot path of the solver, and a move only touches a few
    // vehicles. Both sides get a fresh token so neither can change a record the other can see.
    s.vehicles = this.vehicles.slice();
    s.tok = {};
    this.tok = {};
    s.occ = this.occ.slice();
    s.garages = this.garages.length ? this.garages.map((g) => ({ ...g })) : this.garages;
    s.keyHolder = this.keyHolder;
    s.keyOut = this.keyOut.length ? this.keyOut.slice() : this.keyOut;
    s.bays = this.bays.slice();
    s.bayOpen = this.bayOpen;
    s.bayColor = this.bayColor;
    s.ducks = this.ducks;
    s.qi = this.qi; s.seq = this.seq; s.moves = this.moves;
    s.lotCount = this.lotCount; s.status = this.status;
    return s;
  }

  /** This position's own, writable copy of a vehicle record. */
  own(id) {
    let v = this.vehicles[id];
    if (v.tok !== this.tok) {
      v = { ...v, tok: this.tok };
      this.vehicles[id] = v;
    }
    return v;
  }

  /** First thing in front of the vehicle, or null when the way out is clear. */
  blocker(v) {
    const [dx, dy] = DIRS[v.dir];
    let [cx, cy] = noseCell(v);
    let dist = 0;
    for (;;) {
      cx += dx; cy += dy;
      if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return null;
      const o = this.occ[cy * this.w + cx];
      if (o !== -1) return { id: o, dist, obstacle: o === -2, duck: o === -4, x: cx, y: cy };
      dist++;
    }
  }

  /**
   * Vehicles that have to leave before this one can: whatever is parked in its way, whoever
   * carries its key, or the vehicle ahead of it in the same garage. `out.never` is set when
   * something immovable is in the way. (Ducks are ignored: they move on by themselves.)
   */
  prereqs(v) {
    const out = [];
    if (v.parked) {
      const g = this.garages[v.garage];
      const prev = g.ids[g.ids.indexOf(v.id) - 1];
      if (prev !== undefined && (this.vehicles[prev].inLot || this.vehicles[prev].parked)) out.push(prev);
      return out;
    }
    const [dx, dy] = DIRS[v.dir];
    let [cx, cy] = noseCell(v);
    for (;;) {
      cx += dx; cy += dy;
      if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) break;
      const o = this.occ[cy * this.w + cx];
      if (o >= 0) { if (out[out.length - 1] !== o) out.push(o); } else if (o === -2) out.never = true;
    }
    if (v.lock >= 0 && !this.keyOut[v.lock]) out.push(this.keyHolder[v.lock]);
    return out;
  }

  /** Everything that must be cleared, directly or indirectly, before this vehicle can go. */
  digSet(v, out = new Set()) {
    const pre = this.prereqs(v);
    if (pre.never) out.never = true;
    for (const id of pre) {
      if (!out.has(id)) { out.add(id); this.digSet(this.vehicles[id], out); }
    }
    return out;
  }

  /**
   * The cheapest way to give the passenger at the front something to board, as the set of
   * vehicles to dig out first, or null if it cannot be done with the bays that are free.
   * (Nobody boards, so no bay empties, until that passenger is served: every vehicle sent out
   * in the meantime costs a bay. This is what lets the solver give up on lost positions early.)
   */
  frontPlan() {
    if (this.qi >= this.queue.length) return new Set();
    const need = this.queue[this.qi];
    const free = this.freeBayCount();
    let best = null, bestCost = Infinity;
    for (const v of this.vehicles) {
      if (!serves(v, need) || !(v.inLot || v.parked)) continue;
      const set = this.digSet(v);
      if (set.never) continue;
      // A clamp needs a number of departures, whichever vehicles they are.
      let wait = v.clamp - this.moves;
      for (const id of set) wait = Math.max(wait, this.vehicles[id].clamp - this.moves);
      const cost = Math.max(set.size, wait) + 1;
      if (cost <= free && cost < bestCost) { best = set; bestCost = cost; }
    }
    return best;
  }

  /** 'clamp' or 'lock' while the vehicle is being held regardless of the road ahead. */
  held(v) {
    if (v.clamp > this.moves) return 'clamp';
    if (v.lock >= 0 && !this.keyOut[v.lock]) return 'lock';
    return null;
  }

  /** Is the road out clear? (Whether there is a bay to go to is a separate question.) */
  canExit(v) {
    return v.inLot && this.held(v) === null && this.blocker(v) === null;
  }

  /** Every vehicle that can be sent out right now: road clear and a bay it may use. */
  movable() {
    const out = [];
    // Without painted bays, any free bay suits any vehicle.
    const anyBay = this.bayColor ? -1 : this.firstFreeBay();
    if (!this.bayColor && anyBay < 0) return out;
    for (const v of this.vehicles) {
      if (v.inLot && this.held(v) === null && this.blocker(v) === null && (anyBay >= 0 || this.bayFor(v) >= 0)) out.push(v.id);
    }
    return out;
  }

  bayIsOpen(b) {
    return !this.bayOpen || this.qi >= this.bayOpen[b];
  }

  /** May this vehicle use this bay? A painted bay only takes its own colour. */
  bayFits(b, v) {
    const c = this.bayColor && this.bayColor[b];
    return !c || c === v.color || c === v.color2;
  }

  /**
   * The bay a vehicle would take: a free bay painted in its colour if there is one (that keeps
   * the plain bays for everybody else), otherwise the first free plain bay. -1 when none.
   */
  bayFor(v) {
    let plain = -1;
    for (let b = 0; b < this.bays.length; b++) {
      if (this.bays[b] >= 0 || !this.bayIsOpen(b)) continue;
      const c = this.bayColor && this.bayColor[b];
      if (!c) { if (plain < 0) plain = b; } else if (c === v.color || c === v.color2) return b;
    }
    return plain;
  }

  freeBayCount() {
    let n = 0;
    for (let b = 0; b < this.bays.length; b++) if (this.bays[b] < 0 && this.bayIsOpen(b)) n++;
    return n;
  }

  firstFreeBay() {
    for (let b = 0; b < this.bays.length; b++) if (this.bays[b] < 0 && this.bayIsOpen(b)) return b;
    return -1;
  }

  /** Roll the next vehicle out of every garage whose doorway is clear. */
  spawn(events) {
    for (let again = this.garages.length > 0; again;) {
      again = false;
      for (let gi = 0; gi < this.garages.length; gi++) {
        const g = this.garages[gi];
        if (g.next >= g.ids.length) continue;
        const len = this.vehicles[g.ids[g.next]].len;
        const [dx, dy] = DIRS[g.dir];
        let clear = true;
        for (let k = 1; k <= len && clear; k++) {
          const cx = g.x + dx * k, cy = g.y + dy * k;
          clear = cx >= 0 && cy >= 0 && cx < this.w && cy < this.h && this.occ[cy * this.w + cx] === -1;
        }
        if (!clear) continue;
        const v = this.own(g.ids[g.next]);
        v.x = dx < 0 ? g.x - v.len : g.x + (dx > 0 ? 1 : 0);
        v.y = dy < 0 ? g.y - v.len : g.y + (dy > 0 ? 1 : 0);
        v.parked = false;
        v.inLot = true;
        for (const [cx, cy] of vehicleCells(v)) this.occ[cy * this.w + cx] = v.id;
        g.next++;
        if (events) events.push({ t: 'spawn', id: v.id, garage: gi });
        again = true;
      }
    }
  }

  /** Take a vehicle out of the lot and park it in a bay (no rule checks). */
  dock(id, bay, events) {
    const v = this.own(id);
    for (const [cx, cy] of vehicleCells(v)) this.occ[cy * this.w + cx] = -1;
    v.inLot = false;
    v.bay = bay;
    v.seq = this.seq++;
    this.bays[bay] = id;
    this.lotCount--;
    this.moves++;
    for (const path of this.ducks) {
      this.occ[path[duckStep(path.length, this.moves - 1)]] = -1;
      this.occ[path[duckStep(path.length, this.moves)]] = -4;
    }
    if (v.key >= 0) this.keyOut[v.key] = true;
    this.spawn(events);
  }

  /** Which docked vehicle the passenger at the front of the queue would board, if any. */
  boardingTarget() {
    if (this.qi >= this.queue.length) return null;
    const c = this.queue[this.qi];
    let best = null;
    for (const b of this.bays) {
      if (b < 0) continue;
      const u = this.vehicles[b];
      // A two-tone vehicle has so many seats for each of its colours.
      if (!((u.color === c && u.fill - u.f2 < u.cap1) || (u.color2 === c && u.f2 < u.cap - u.cap1))) continue;
      // Fill the fullest matching vehicle first; ties go to whoever docked earlier.
      if (!best || u.cap - u.fill < best.cap - best.fill ||
          (u.cap - u.fill === best.cap - best.fill && u.seq < best.seq)) best = u;
    }
    return best;
  }

  /** Board the front passenger if possible, appending the resulting events. */
  boardOne(events) {
    const target = this.boardingTarget();
    if (!target) return false;
    const u = this.own(target.id);
    // Places are numbered with the first colour's before the second colour's. Where each one is
    // on the vehicle is up to whoever draws it.
    const first = u.color === this.queue[this.qi] && u.fill - u.f2 < u.cap1;
    if (events) events.push({ t: 'board', qi: this.qi, id: u.id, seat: first ? u.fill - u.f2 : u.cap1 + u.f2 });
    if (!first) u.f2++;
    u.fill++;
    this.qi++;
    if (u.fill === u.cap) {
      if (events) events.push({ t: 'depart', id: u.id, bay: u.bay });
      this.bays[u.bay] = -1;
      u.bay = -1;
      u.gone = true;
    }
    return true;
  }

  /**
   * Drive a vehicle out of the lot and into a bay, then let the queue board for as long as it can.
   * Returns the list of events that happened, or null when the move is not allowed.
   */
  move(id, preferBay) {
    const v = this.vehicles[id];
    if (this.status !== 'playing' || !v || !this.canExit(v)) return null;
    // A bay painted in the vehicle's colour always wins; among plain bays the caller may choose.
    let bay = this.bayFor(v);
    if (bay < 0) return null;
    const painted = (b) => !!(this.bayColor && this.bayColor[b]);
    if (!painted(bay) && preferBay !== undefined && this.bays[preferBay] === -1 && this.bayIsOpen(preferBay) && !painted(preferBay)) bay = preferBay;

    const events = [{ t: 'exit', id, bay }];
    this.dock(id, bay, events);
    while (this.boardOne(events));

    if (this.lotCount === 0 && this.qi === this.queue.length && this.bays.every((b) => b < 0)) {
      this.status = 'won';
    } else if (this.movable().length === 0) {
      this.status = 'stuck';
    }
    return events;
  }

  /**
   * Compact identity of the position. Everything else (queue index, clamps, keys, open bays,
   * what each garage rolls out next, where the ducks have got to) follows from which vehicles
   * are where and how full the docked ones are.
   */
  key() {
    let k = '';
    for (const v of this.vehicles) k += v.inLot ? 'L' : v.parked ? 'P' : v.gone ? 'G' : String.fromCharCode(48 + v.fill + 16 * v.f2);
    return k;
  }
}

/**
 * Depth-first search for a winning order of moves.
 * Returns { solvable, moves, nodes, aborted }. The search gives up (aborted) after maxNodes
 * positions or, if given, budgetMs milliseconds, so a hint can never freeze the game.
 */
export function solve(start, maxNodes = 300000, budgetMs = 0) {
  const dead = new Set();
  const path = [];
  let nodes = 0;
  let aborted = false;
  const t0 = budgetMs ? performance.now() : 0;

  function rec(sim) {
    if (sim.status === 'won') return true;
    if (sim.status === 'stuck') return false;
    const key = sim.key();
    if (dead.has(key)) return false;
    if (++nodes > maxNodes || (budgetMs && (nodes & 63) === 0 && performance.now() - t0 > budgetMs)) { aborted = true; return false; }
    // No way to serve the front passenger with the bays left: lost, however it is played.
    const plan = sim.frontPlan();
    if (!plan) { dead.add(key); return false; }
    const need = sim.queue[sim.qi];
    const rank = (id) => (serves(sim.vehicles[id], need) ? 2 : plan.has(id) ? 1 : 0);
    const moves = sim.movable();
    // Try what the front passenger can use first, then whatever digs towards it.
    moves.sort((a, b) => rank(b) - rank(a));
    for (const id of moves) {
      const next = sim.clone();
      next.move(id);
      path.push(id);
      if (rec(next)) return true;
      path.pop();
      if (aborted) return false;
    }
    dead.add(key);
    return false;
  }

  const solvable = rec(start.clone());
  return { solvable, moves: solvable ? path.slice() : null, nodes, aborted };
}

/** Sanity-check a level definition. Returns a list of problems (empty when fine). */
export function validateLevel(level) {
  const errs = [];
  const seen = new Map();
  const mark = (x, y, what) => {
    if (x < 0 || y < 0 || x >= level.w || y >= level.h) { errs.push(`${what} out of bounds at ${x},${y}`); return; }
    const k = y * level.w + x;
    if (seen.has(k)) errs.push(`${what} overlaps ${seen.get(k)} at ${x},${y}`);
    seen.set(k, what);
  };
  (level.obstacles || []).forEach((o, i) => mark(o.x, o.y, `obstacle ${i}`));
  (level.features || []).forEach((f, i) => {
    for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) mark(x, y, `feature ${i}`);
  });
  (level.ducks || []).forEach((d, i) => {
    d.path.forEach(([x, y], k) => {
      mark(x, y, `duck path ${i}`);
      if (k && Math.abs(x - d.path[k - 1][0]) + Math.abs(y - d.path[k - 1][1]) !== 1) errs.push(`duck path ${i} has a gap`);
    });
  });
  const seats = {};
  (level.garages || []).forEach((g, i) => {
    mark(g.x, g.y, `garage ${i}`);
    const lane = garageLane(g, level.w, level.h);
    for (const [cx, cy] of lane) mark(cx, cy, `garage ${i} lane`);
    for (const s of g.stock) {
      if (s.len > lane.length) errs.push(`garage ${i}: stock longer than its lane`);
      seats[s.color] = (seats[s.color] || 0) + s.len * SEATS_PER_CELL;
    }
  });
  const keys = new Set(), locks = new Set();
  level.vehicles.forEach((v, i) => {
    for (const [cx, cy] of vehicleCells(v)) mark(cx, cy, `vehicle ${i}`);
    if (v.color2) {
      if (v.len < 2 || v.color2 === v.color) errs.push(`vehicle ${i}: bad second colour`);
      seats[v.color] = (seats[v.color] || 0) + firstSeats(v.len);
      seats[v.color2] = (seats[v.color2] || 0) + v.len * SEATS_PER_CELL - firstSeats(v.len);
    } else seats[v.color] = (seats[v.color] || 0) + v.len * SEATS_PER_CELL;
    if (v.key !== undefined) keys.add(v.key);
    if (v.lock !== undefined) locks.add(v.lock);
  });
  for (const k of locks) if (!keys.has(k)) errs.push(`padlock ${k} has no key`);
  const riders = {};
  for (const c of level.queue) riders[c] = (riders[c] || 0) + 1;
  for (const c of new Set([...Object.keys(seats), ...Object.keys(riders)])) {
    if (seats[c] !== riders[c]) errs.push(`colour ${c}: ${seats[c] || 0} seats but ${riders[c] || 0} passengers`);
  }
  if (level.bayOpen && level.bayOpen.length !== level.bays) errs.push('bayOpen must list every bay');
  if (level.bayColor && level.bayColor.length !== level.bays) errs.push('bayColor must list every bay');
  return errs;
}
