// Pure game rules for Mind the Jam.
// Shared by the browser game and the Node level tools, so it must stay free of DOM access.

export const DIRS = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
export const SEATS_PER_CELL = 2;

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

export class Sim {
  constructor(level) {
    if (!level) return;
    this.w = level.w;
    this.h = level.h;
    this.queue = level.queue;
    this.vehicles = level.vehicles.map((v, id) => ({
      id, x: v.x, y: v.y, len: v.len, dir: v.dir, color: v.color,
      cap: v.len * SEATS_PER_CELL, fill: 0, inLot: true, gone: false, bay: -1, seq: -1,
    }));
    this.occ = new Int16Array(this.w * this.h).fill(-1);
    for (const o of level.obstacles || []) this.occ[o.y * this.w + o.x] = -2;
    for (const v of this.vehicles) {
      for (const [cx, cy] of vehicleCells(v)) this.occ[cy * this.w + cx] = v.id;
    }
    this.bays = new Array(level.bays).fill(-1);
    this.qi = 0;
    this.seq = 0;
    this.lotCount = this.vehicles.length;
    this.status = 'playing';
  }

  clone() {
    const s = new Sim();
    s.w = this.w; s.h = this.h; s.queue = this.queue;
    s.vehicles = this.vehicles.map((v) => ({ ...v }));
    s.occ = this.occ.slice();
    s.bays = this.bays.slice();
    s.qi = this.qi; s.seq = this.seq; s.lotCount = this.lotCount; s.status = this.status;
    return s;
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
      if (o !== -1) return { id: o, dist, obstacle: o === -2, x: cx, y: cy };
      dist++;
    }
  }

  canExit(v) {
    return v.inLot && this.blocker(v) === null;
  }

  movable() {
    const out = [];
    for (const v of this.vehicles) if (v.inLot && this.blocker(v) === null) out.push(v.id);
    return out;
  }

  freeBayCount() {
    let n = 0;
    for (const b of this.bays) if (b < 0) n++;
    return n;
  }

  /** Take a vehicle out of the lot and park it in a bay (no rule checks). */
  dock(id, bay) {
    const v = this.vehicles[id];
    for (const [cx, cy] of vehicleCells(v)) this.occ[cy * this.w + cx] = -1;
    v.inLot = false;
    v.bay = bay;
    v.seq = this.seq++;
    this.bays[bay] = id;
    this.lotCount--;
  }

  /** Which docked vehicle the passenger at the front of the queue would board, if any. */
  boardingTarget() {
    if (this.qi >= this.queue.length) return null;
    const c = this.queue[this.qi];
    let best = null;
    for (const b of this.bays) {
      if (b < 0) continue;
      const u = this.vehicles[b];
      if (u.color !== c) continue;
      // Fill the fullest matching vehicle first; ties go to whoever docked earlier.
      if (!best || u.cap - u.fill < best.cap - best.fill ||
          (u.cap - u.fill === best.cap - best.fill && u.seq < best.seq)) best = u;
    }
    return best;
  }

  /** Board the front passenger if possible, appending the resulting events. */
  boardOne(events) {
    const u = this.boardingTarget();
    if (!u) return false;
    if (events) events.push({ t: 'board', qi: this.qi, id: u.id, seat: u.fill });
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
    if (this.status !== 'playing' || !v || !v.inLot || this.blocker(v) !== null) return null;
    let bay = -1;
    if (preferBay !== undefined && this.bays[preferBay] === -1) bay = preferBay;
    else bay = this.bays.indexOf(-1);
    if (bay < 0) return null;

    this.dock(id, bay);
    const events = [{ t: 'exit', id, bay }];
    while (this.boardOne(events));

    if (this.lotCount === 0 && this.qi === this.queue.length && this.bays.every((b) => b < 0)) {
      this.status = 'won';
    } else if (!this.bays.includes(-1) || this.movable().length === 0) {
      this.status = 'stuck';
    }
    return events;
  }

  /** Compact identity of the position (queue index follows from the fills). */
  key() {
    let k = '';
    for (const v of this.vehicles) k += v.inLot ? 'L' : v.gone ? 'G' : String.fromCharCode(48 + v.fill);
    return k;
  }
}

/**
 * Depth-first search for a winning order of moves.
 * Returns { solvable, moves, nodes, aborted }.
 */
export function solve(start, maxNodes = 300000) {
  const dead = new Set();
  const path = [];
  let nodes = 0;
  let aborted = false;

  function rec(sim) {
    if (sim.status === 'won') return true;
    if (sim.status === 'stuck') return false;
    const key = sim.key();
    if (dead.has(key)) return false;
    if (++nodes > maxNodes) { aborted = true; return false; }
    const need = sim.queue[sim.qi];
    const moves = sim.movable();
    // Try vehicles the front passenger can actually use first.
    moves.sort((a, b) => (sim.vehicles[b].color === need) - (sim.vehicles[a].color === need));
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
  const seats = {};
  level.vehicles.forEach((v, i) => {
    for (const [cx, cy] of vehicleCells(v)) mark(cx, cy, `vehicle ${i}`);
    seats[v.color] = (seats[v.color] || 0) + v.len * SEATS_PER_CELL;
  });
  const riders = {};
  for (const c of level.queue) riders[c] = (riders[c] || 0) + 1;
  for (const c of new Set([...Object.keys(seats), ...Object.keys(riders)])) {
    if (seats[c] !== riders[c]) errs.push(`colour ${c}: ${seats[c] || 0} seats but ${riders[c] || 0} passengers`);
  }
  return errs;
}
