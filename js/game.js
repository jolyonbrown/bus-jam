// The playable scene: owns the canvas, turns rule events from sim.js into animation, handles taps.
//
// The rules resolve instantly when a vehicle is tapped (so results never depend on how fast you
// tap); everything on screen then catches up: vehicles drive round to their bay, passengers hop
// aboard one by one, full vehicles pull away.

import { Sim, solve, vehicleCells, serves, duckStep } from './sim.js';
import * as D from './draw.js';
import { computeLayout, paintScenery, makeProps, makePuddles, queuePos, cellCenter, themeFor, M } from './scene.js';

const DIR_ANG = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 };
const DIR_VEC = { E: [1, 0], S: [0, 1], W: [-1, 0], N: [0, -1] };
const SPEED = 11.5;   // cells per second
const ACCEL = 36;
const BRAKE = 30;
const HOP_GAP = 0.085; // seconds between passengers
const HOP_DUR = 0.36;
const REVEAL_AT = 6;   // hidden passengers show their colour this close to the front

const easeOutBack = (t) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------------------------------------------------------------------------------------------
// Paths: polylines with rounded corners, addressed by distance travelled.
// ---------------------------------------------------------------------------------------------
function buildPath(points, radius) {
  const pts = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const p0 = points[i - 1], p1 = points[i], p2 = points[i + 1];
    const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y), d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const r = Math.min(radius, d1 / 2, d2 / 2);
    if (r < 1 || d1 < 1 || d2 < 1) { pts.push(p1); continue; }
    const a = { x: p1.x + ((p0.x - p1.x) * r) / d1, y: p1.y + ((p0.y - p1.y) * r) / d1 };
    const b = { x: p1.x + ((p2.x - p1.x) * r) / d2, y: p1.y + ((p2.y - p1.y) * r) / d2 };
    for (let k = 0; k <= 10; k++) {
      const t = k / 10, mt = 1 - t;
      pts.push({ x: mt * mt * a.x + 2 * mt * t * p1.x + t * t * b.x, y: mt * mt * a.y + 2 * mt * t * p1.y + t * t * b.y });
    }
  }
  pts.push(points[points.length - 1]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return { pts, cum, total: cum[cum.length - 1] };
}

function pathAt(path, s) {
  const { pts, cum, total } = path;
  const n = pts.length;
  if (s <= 0) {
    const d = cum[1] || 1;
    return { x: pts[0].x + ((pts[1].x - pts[0].x) / d) * s, y: pts[0].y + ((pts[1].y - pts[0].y) / d) * s };
  }
  if (s >= total) {
    const d = total - cum[n - 2] || 1, e = s - total;
    return { x: pts[n - 1].x + ((pts[n - 1].x - pts[n - 2].x) / d) * e, y: pts[n - 1].y + ((pts[n - 1].y - pts[n - 2].y) / d) * e };
  }
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
  const t = (s - cum[lo]) / (cum[hi] - cum[lo] || 1);
  return { x: pts[lo].x + (pts[hi].x - pts[lo].x) * t, y: pts[lo].y + (pts[hi].y - pts[lo].y) * t };
}

export class Game {
  constructor(canvas, backdrop, hooks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.hooks = hooks;
    // Static scenery lives on its own canvas underneath, so it is painted once per level
    // rather than once per frame.
    this.bg = backdrop;
    this.stage = canvas.parentElement;
    this._shook = false;
    this.level = null;
    this.time = 0;
    this.timeScale = 1;
    this.topPad = 64;
    this.bottomPad = 10;
    this.running = false;
    this.quiet = false;
    this.bigPeople = false;
    this._frame = this._frame.bind(this);
    // People who ask their device for less motion get thunder without the lightning flash.
    this.calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this._last = 0;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.level || this.attract || e.button > 0) return;
      const r = canvas.getBoundingClientRect();
      // Fingers are less precise than a mouse pointer, so touches get more leeway.
      this.tapAt(e.clientX - r.left, e.clientY - r.top, e.pointerType === 'mouse' ? 0.1 : 0.34);
    });
  }

  // -------------------------------------------------------------------------------------------
  // Setup
  // -------------------------------------------------------------------------------------------
  load(level, opts = {}) {
    this.level = level;
    this.levelIndex = opts.index ?? 0;
    this.attract = !!opts.attract;
    this.sim = new Sim(level);
    this.theme = themeFor(this.levelIndex);
    this.wear = this.theme.wear;
    if (this.hooks.onWeather && !this.attract) this.hooks.onWeather(this.theme.sound || null);
    // Bigger lots mean longer drives, so traffic moves faster to keep trips about as long.
    this.pace = Math.max(1, (level.w + level.h) / 15);
    this.fifo = [];
    this.flights = [];
    this.parts = [];
    this.hopClock = 0;
    this.hopStreak = 0;
    this.queueHead = 0;
    this.landedTotal = 0;
    this.shake = 0;
    this.bayFlash = 0;
    this.ended = null;
    this.endT = 0;
    this.endNotified = false;
    this.failHold = 0;
    this.streakT = 0;
    this.pointerId = -1;
    this.seq = 0;
    this.stats = { bumps: 0, hints: 0, time: 0, moves: 0 };
    this.history = []; // every move made, so any number of them can be taken back
    this.auto = opts.attract ? { moves: level.solution.slice(), i: 0, t: 1.4 } : null;
    this.introT = 0;

    // Garage stock that has not rolled out yet is 'parked': it exists but is not on the board.
    this.cars = this.sim.vehicles.map((v) => ({
      id: v.id, len: v.len, dir: v.dir, color: v.color, pal: D.PALETTE[v.color], cap: v.cap,
      pal2: v.color2 ? D.PALETTE[v.color2] : null,
      cells: v.inLot ? vehicleCells(v) : [], state: v.inLot ? 'lot' : 'parked', x: 0, y: 0, ang: DIR_ANG[v.dir],
      path: null, s: 0, speed: 0, holdS: 0, bay: -1, seq: -1, wait: 0, ghost: 0, age: 0,
      seats: [], landed: 0, cover: !!(level.vehicles[v.id] && level.vehicles[v.id].mystery), flash: 0, squash: 0, elev: 0, vz: 0,
      bump: null, wobble: 0, leaveT: 0, arrow: 1, intro: 0, puffT: 0, revealT: -1,
      clamp: v.clamp, clampVis: v.clamp > 0, lock: v.lock, lockVis: v.lock >= 0, key: v.key,
      releaseT: 0, badgePop: 0, spawnT: 1, garage: v.garage,
    }));
    const hidden = new Uint8Array(level.queue.length);
    for (const [a, b] of level.hidden || []) hidden.fill(1, a, b);
    this.people = [];
    for (let i = 0; i < level.queue.length; i++) {
      this.people.push({ i, pal: D.PALETTE[level.queue[i]], look: D.makeLook(i + this.levelIndex * 131), d: 0, state: 'queue', idle: 0, x: 0, y: 0, hidden: !!hidden[i], pop: 0 });
    }
    this.obstacles = (level.obstacles || []).map((o, i) => ({ ...o, kind: (o.x * 7 + o.y * 13 + this.levelIndex) % 3, wobble: 0, i }));
    this.garages = (level.garages || []).map((g, i) => ({ x: g.x, y: g.y, dir: g.dir, kind: 'garage', ids: this.sim.garages[i].ids, wobble: 0, i: i + this.obstacles.length }));
    // Duck families: `vis` is how many of the rules' steps they have walked on screen so far.
    this.ducks = (level.ducks || []).map((d, i) => ({
      path: d.path, kind: 'duck', vis: 0, wait: 0, walk: 0, hop: 0, wobble: 0,
      ang: Math.atan2(d.path[1][1] - d.path[0][1], d.path[1][0] - d.path[0][0]), i: i + 2,
    }));
    this.garnish = [];
    this.noBay = 0;
    this.spawnQueue = [];
    this.keyFlights = [];
    // Closed bays open on screen when the passengers have visibly boarded, not the instant the
    // rules say so.
    this.bayOpenVis = level.bayOpen ? level.bayOpen.map((n) => n === 0) : null;
    this.bayQueue = Array.from({ length: level.bays }, () => []);
    this.bayBusy = new Array(level.bays).fill(null);
    this.relayout(true);
    for (const p of this.people) p.d = p.i * this.L.spacing + 7 * this.L.q;
    this._refreshArrows();
    this._progress();
    this._historyChanged();
  }

  resize(vw, vh, dpr) {
    this.vw = vw; this.vh = vh; this.dpr = dpr;
    this.canvas.width = Math.round(vw * dpr);
    this.canvas.height = Math.round(vh * dpr);
    this.canvas.style.width = vw + 'px';
    this.canvas.style.height = vh + 'px';
    this.bg.style.width = vw + 'px';
    this.bg.style.height = vh + 'px';
    if (this.level) this.relayout(false);
  }

  /** Recompute pixel positions. Any animation in flight is fast-forwarded first. */
  relayout(fresh) {
    if (!fresh) this.settle();
    const L = this.L = computeLayout(this.level, this.vw, this.vh, this.topPad, this.bottomPad, this.bigPeople);
    const u = L.u;
    for (const c of this.cars) {
      const g = D.vehicleGeo(c.len);
      c.hl = (g.L / 2) * u; c.hw = (g.W / 2) * u;
      c.h = D.vehicleHeight(c.len) * u;
      this._setHome(c);
      c.sprite = null;
      if (c.state === 'lot') { c.x = c.homeX; c.y = c.homeY; c.ang = DIR_ANG[c.dir]; }
      else if (c.state === 'docked') { c.x = L.bays[c.bay].x; c.y = this._stopY(c); c.ang = -Math.PI / 2; }
    }
    for (const o of this.obstacles) { const p = cellCenter(L, o.x, o.y); o.px = p.x; o.py = p.y; }
    for (const g of this.garages) { const p = cellCenter(L, g.x, g.y); g.px = p.x; g.py = p.y; }
    for (const d of this.ducks) this._placeDucks(d);
    this._makeGarnish();
    this.hiddenSprite = null;
    for (const p of this.people) {
      p.sprite = null;
      if (p.state === 'queue') p.d = (p.i - this.queueHead) * L.spacing;
    }
    this.props = makeProps(L, this.levelIndex + 1);
    this.puddles = this.theme.puddles ? makePuddles(L, this.levelIndex + 1, this.theme.puddles) : [];
    this.parts.length = 0;
    this._initAmbient();
    this._paintBg();
  }

  _paintBg() {
    const { vw, vh, dpr } = this;
    this.bg.width = Math.round(vw * dpr);
    this.bg.height = Math.round(vh * dpr);
    const b = this.bg.getContext('2d');
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintScenery(b, this.L, this.level, this.levelIndex + 1, this.theme, this.puddles);
  }

  /** The player's "Bigger passengers" switch. */
  setBigPeople(on) {
    if (this.bigPeople === !!on) return;
    this.bigPeople = !!on;
    if (this.level) this.relayout(false);
  }

  /** Call when web fonts have finished loading so painted labels use them. */
  repaint() {
    if (!this.level) return;
    for (const c of this.cars) c.sprite = null;
    this._paintBg();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._last = performance.now();
    requestAnimationFrame(this._frame);
  }
  stop() { this.running = false; }

  _frame(now) {
    if (!this.running) return;
    const dt = Math.min(0.05, (now - this._last) / 1000) * this.timeScale;
    this._last = now;
    if (this.level) {
      // Sub-step so fast-forwarding stays stable.
      let left = dt;
      while (left > 1e-5) { const h = Math.min(left, 1 / 30); this.update(h); left -= h; }
      this.render();
    }
    requestAnimationFrame(this._frame);
  }

  /** Run the simulation forward until nothing is moving. */
  settle() {
    if (!this.L) return;
    const q = this.quiet;
    this.quiet = true;
    for (let i = 0; i < 2000 && !this.isIdle(); i++) this.update(1 / 30);
    this.parts.length = 0;
    this.quiet = q;
  }

  _setHome(c) {
    if (!c.cells.length) return;
    let sx = 0, sy = 0;
    for (const [cx, cy] of c.cells) { const p = cellCenter(this.L, cx, cy); sx += p.x; sy += p.y; }
    c.homeX = sx / c.len; c.homeY = sy / c.len;
  }

  isIdle() {
    if (this.fifo.length || this.flights.length || this.spawnQueue.length || this.keyFlights.length) return false;
    for (const c of this.cars) if (c.state === 'exiting' || c.state === 'leaving' || c.state === 'departing') return false;
    for (const d of this.ducks) if (d.vis !== this.sim.moves) return false;
    return true;
  }

  // -------------------------------------------------------------------------------------------
  // Ducks and garden furniture
  // -------------------------------------------------------------------------------------------
  /** Put a duck family where its step count says it is. */
  _placeDucks(d) {
    const n = d.path.length, k = Math.floor(d.vis), t = d.vis - k;
    const a = d.path[duckStep(n, k)], b = d.path[duckStep(n, k + 1)];
    const e = easeInOut(t);
    const p = cellCenter(this.L, a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e);
    d.px = p.x; d.py = p.y;
  }

  /** Would stepping onto this space put the ducks under a vehicle that is still driving out? */
  _duckInTraffic(cell) {
    const L = this.L, u = L.u;
    const p = cellCenter(L, cell[0], cell[1]);
    for (const c of this.cars) {
      if (c.state !== 'exiting') continue;
      if (c.x < L.lotX - c.hl || c.x > L.lotX1 + c.hl || c.y < L.lotY - c.hl || c.y > L.lotY1 + c.hl) continue;
      const cs = Math.cos(c.ang), sn = Math.sin(c.ang);
      const dx = p.x - c.x, dy = p.y - c.y;
      const ahead = dx * cs + dy * sn, across = -dx * sn + dy * cs;
      if (Math.abs(across) < c.hw + 0.45 * u && ahead > -(c.hl + 0.45 * u)) return true;
    }
    return false;
  }

  _updateDucks(dt) {
    const target = this.sim.moves;
    for (const d of this.ducks) {
      d.hop = Math.max(0, d.hop - dt * 2.4);
      if (d.vis > target) d.vis = target; // only after an undo, which also snaps them itself
      if (d.vis === target) { d.walk = Math.max(0, d.walk - dt * 5); d.wait = 0; continue; }
      const n = d.path.length, k = Math.floor(d.vis);
      const from = d.path[duckStep(n, k)], to = d.path[duckStep(n, k + 1)];
      // About to set off: let any vehicle crossing the next space go by first (but not for ever).
      if (d.vis === k && !this.quiet && d.wait < 1.2 && this._duckInTraffic(to)) {
        d.wait += dt;
        d.walk = Math.max(0, d.walk - dt * 5);
        continue;
      }
      d.wait = 0;
      d.walk = 1;
      // One space takes about a third of a second; a family with catching up to do hurries.
      d.vis = Math.min(k + 1, target, d.vis + dt * (2.8 + 1.4 * (target - d.vis)));
      const want = Math.atan2(to[1] - from[1], to[0] - from[0]);
      let turn = want - d.ang;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      d.ang += turn * Math.min(1, dt * 14);
      this._placeDucks(d);
    }
  }

  /** Things standing in the gardens: a tree and a bush, or something seasonal in winter. */
  _makeGarnish() {
    const L = this.L, u = L.u;
    this.garnish = [];
    const winter = this.theme.name === 'winter';
    let n = 0;
    for (const f of this.level.features || []) {
      if (f.kind !== 'garden') continue;
      const x0 = L.lotX + f.x * u, y0 = L.lotY + f.y * u, w = f.w * u, h = f.h * u;
      const big = f.w * f.h > 4;
      const add = (kind, fx, fy, size) => this.garnish.push({ kind, px: x0 + fx * w, py: y0 + fy * h, size: size * u, tone: n % 3, wobble: 0, i: this.garnish.length + 1 });
      if (winter) {
        const tree = n % 2 === 0;
        if (big) { add('xmas', f.w > f.h ? 0.3 : 0.5, f.w > f.h ? 0.76 : 0.52, 1); add('snowman', f.w > f.h ? 0.72 : 0.5, f.w > f.h ? 0.74 : 0.9, 1); }
        else add(tree ? 'xmas' : 'snowman', 0.5, tree ? 0.78 : 0.74, 1);
      } else {
        if (big) { add('gtree', f.w > f.h ? 0.3 : 0.5, f.w > f.h ? 0.66 : 0.5, 0.46); add('gbush', f.w > f.h ? 0.74 : 0.5, f.w > f.h ? 0.66 : 0.84, 0.32); }
        else { add('gtree', 0.42, 0.68, 0.42); add('gbush', 0.78, 0.76, 0.26); }
      }
      n++;
    }
  }

  sfx(name, a, b) { if (!this.quiet && !this.attract && this.hooks.sfx) this.hooks.sfx(name, a, b); }
  emit(type, data) { if (!this.quiet && !this.attract && this.hooks.onEvent) this.hooks.onEvent(type, data); }

  // -------------------------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------------------------
  /**
   * The parked vehicle under a point. `slop` (in cells) lets a near miss still count, which
   * matters once the vehicles are small on a phone.
   */
  pick(px, py, slop = 0) {
    const u = this.L.u;
    let best = null, near = null, nearD = slop * u;
    for (const c of this.cars) {
      if (c.state !== 'lot') continue;
      const horiz = c.dir === 'E' || c.dir === 'W';
      const hx = (horiz ? c.hl : c.hw) + u * 0.05, hy = (horiz ? c.hw : c.hl) + u * 0.05;
      const top = c.y - hy - c.h * 0.7, bottom = c.y + hy - c.h * 0.25;
      const dx = Math.max(0, Math.abs(px - c.x) - hx);
      const dy = py < top ? top - py : py > bottom ? py - bottom : 0;
      if (dx === 0 && dy === 0) {
        // The car nearest the camera is drawn last, so it wins overlaps.
        if (!best || c.y > best.y) best = c;
      } else {
        const d = Math.hypot(dx, dy);
        if (d < nearD) { nearD = d; near = c; }
      }
    }
    return best || near;
  }

  tapAt(px, py, slop = 0) {
    const c = this.pick(px, py, slop);
    if (c) this.tapCar(c.id);
    else {
      const u = this.L.u;
      const d = this.ducks.find((f) => Math.hypot(px - f.px, py - (f.py - 0.1 * u)) < 0.6 * u);
      if (d && !this.ended) this._quack(d);
    }
    return c ? c.id : -1;
  }

  _quack(d) {
    d.hop = 1;
    this.sfx('quack');
    this.emit('ducks', {});
  }

  tapCar(id) {
    const c = this.cars[id];
    if (!c || this.ended) return false;
    // A vehicle the rules have already rolled out of its garage, but the screen has not yet.
    if (c.state === 'parked' && this.sim.vehicles[id].inLot) this._startSpawn(id);
    if (c.state !== 'lot') return false;
    const v = this.sim.vehicles[id];
    const L = this.L, u = L.u;
    if (this.sim.status !== 'playing') {
      c.wobble = 1;
      this.sfx('nope');
      return false;
    }
    const held = this.sim.held(v);
    if (held) {
      c.wobble = 1;
      c.badgePop = 1;
      this.stats.bumps++;
      this.sfx('nope');
      this.emit('held', { id, kind: held, left: v.clamp - this.sim.moves });
      return false;
    }
    const blk = this.sim.blocker(v);
    if (blk) {
      const [dx, dy] = DIR_VEC[c.dir];
      if (blk.duck) {
        // Nobody drives at the ducks: the driver thinks better of it and the family protests.
        c.wobble = 1;
        const d = this.ducks.find((f) => { const at = f.path[duckStep(f.path.length, this.sim.moves)]; return at[0] === blk.x && at[1] === blk.y; });
        if (d) this._quack(d);
        return false;
      }
      c.bump = { t: 0, dx, dy, amp: Math.min(blk.dist + 0.14, 0.5) * u };
      if (blk.obstacle) {
        const o = this.obstacles.find((ob) => ob.x === blk.x && ob.y === blk.y);
        if (o) o.wobble = 1;
      } else {
        const other = this.cars[blk.id];
        other.wobble = 1;
        other.flash = 0.6;
      }
      this.stats.bumps++;
      this.sfx('honk');
      this.emit('blocked', { id, by: blk });
      return false;
    }
    // The road is clear, but every free bay is painted for some other colour.
    let bay = this.sim.bayFor(v);
    if (bay < 0) {
      c.wobble = 1;
      this.noBay = 1;
      this.stats.bumps++;
      this.sfx('nope');
      const colours = (this.sim.bayColor || []).filter((col, b) => col && this.sim.bays[b] === -1 && this.sim.bayIsOpen(b));
      this.emit('nobay', { id, colours });
      return false;
    }
    // A bay painted in the vehicle's colour always wins. Otherwise pick a plain one: prefer one
    // nobody is using or heading for, then the nearest.
    const painted = this.sim.bayColor || [];
    if (!painted[bay]) {
      let bestScore = Infinity;
      for (let b = 0; b < this.sim.bays.length; b++) {
        if (this.sim.bays[b] !== -1 || !this.sim.bayIsOpen(b) || painted[b]) continue;
        const score = this.bayQueue[b].length * 100 + Math.abs(L.bays[b].x - c.x) / u;
        if (score < bestScore) { bestScore = score; bay = b; }
      }
    }
    const movesBefore = this.sim.moves;
    const events = this.sim.move(id, bay);
    if (!events) return false;
    bay = events[0].bay;
    this.stats.moves++;
    this.history.push({ id, bay });
    this._historyChanged();
    this.pointerId = -1; // any hint on screen was for the position we just left

    c.state = 'exiting';
    c.bay = bay;
    c.seq = this.seq++;
    c.path = this._exitPath(c, bay);
    c.s = 0; c.speed = 0; c.wait = 0; c.ghost = 0; c.age = 0; c.puffT = 0;
    c.holdS = this._holdS(c);
    c.squash = -0.6;
    this.bayQueue[bay].push(id);
    for (const e of events) {
      if (e.t === 'board') this.fifo.push(e);
      else if (e.t === 'spawn') this.spawnQueue.push({ id: e.id, after: id });
    }
    // Every departure brings the clamps one step closer to coming off.
    for (const o of this.cars) {
      if (o.clampVis && o.clamp > movesBefore && o.clamp <= this.sim.moves) o.releaseT = 0.3;
      else if (o.clampVis) o.badgePop = Math.max(o.badgePop, 0.6);
    }
    // The key is thrown across to whatever it unlocks.
    if (c.key >= 0) {
      const target = this.cars.find((o) => o.lock === c.key && o.lockVis);
      if (target) this.keyFlights.push({ tag: c.key, to: target, x0: c.x, y0: c.y - c.h, t: 0 });
    }
    this.sfx('vroom', c.len);
    this._refreshArrows();
    this.emit('move', { id, status: this.sim.status });
    return true;
  }

  _historyChanged() {
    if (this.hooks.onHistory && !this.attract) this.hooks.onHistory(this.history.length);
  }

  /**
   * Take back the last move. The rules are replayed from the start without it, and everything on
   * screen snaps to match: the vehicle is back in its space and its passengers back in the queue.
   */
  /** The seat a boarding passenger takes (two-tone vehicles seat their colours side by side). */
  _seat(ev) {
    const car = this.cars[ev.id];
    return D.seatFor(car.len, ev.seat, !!car.pal2);
  }

  undo() {
    if (this.attract || !this.history.length || this.ended === 'won') return false;
    const last = this.history.pop();
    const sim = new Sim(this.level);
    const seats = this.cars.map(() => []);
    for (const m of this.history) {
      for (const e of sim.move(m.id, m.bay)) {
        if (e.t === 'board') seats[e.id][this._seat(e)] = { look: this.people[e.qi].look, pop: 1 };
      }
    }
    this.sim = sim;
    const L = this.L;
    for (const c of this.cars) {
      const v = sim.vehicles[c.id];
      c.path = null; c.s = 0; c.speed = 0; c.wait = 0; c.ghost = 0;
      c.flash = 0; c.squash = 0; c.elev = 0; c.vz = 0; c.bump = null; c.wobble = 0; c.leaveT = 0;
      c.popping = false; c.sprite = null; c.intro = 1; c.spawnT = 1; c.releaseT = 0; c.badgePop = 0;
      c.bay = -1; c.seats = []; c.landed = 0;
      c.clampVis = v.clamp > sim.moves;
      c.lockVis = v.lock >= 0 && !sim.keyOut[v.lock];
      // A dust sheet that had not come off yet stays on; one already off stays off.
      if (c.cover) c.revealT = -1;
      if (v.inLot) {
        c.state = 'lot';
        c.cells = vehicleCells(v);
        this._setHome(c);
        c.x = c.homeX; c.y = c.homeY; c.ang = DIR_ANG[c.dir];
      } else if (v.parked) {
        c.state = 'parked';
        c.cells = [];
      } else if (v.gone) {
        c.state = 'gone';
      } else {
        c.state = 'docked';
        c.bay = v.bay;
        c.seats = seats[c.id];
        c.landed = v.fill;
        c.x = L.bays[v.bay].x; c.y = this._stopY(c); c.ang = -Math.PI / 2;
      }
    }
    for (const p of this.people) {
      if (p.i < sim.qi) { p.state = 'done'; continue; }
      p.state = 'queue';
      p.d = (p.i - sim.qi) * L.spacing;
      p.idle = 0; p.moving = false; p.pop = 0;
      const q = queuePos(L, p.d);
      p.x = q.x; p.y = q.y;
    }
    for (const d of this.ducks) { d.vis = sim.moves; d.wait = 0; d.walk = 0; d.hop = 0; this._placeDucks(d); }
    this.noBay = 0;
    this.queueHead = sim.qi;
    this.landedTotal = sim.qi;
    this.fifo.length = 0;
    this.flights.length = 0;
    this.spawnQueue.length = 0;
    this.keyFlights.length = 0;
    this.parts.length = 0;
    this.hopClock = 0; this.hopStreak = 0;
    for (let b = 0; b < sim.bays.length; b++) {
      this.bayQueue[b] = sim.bays[b] >= 0 ? [sim.bays[b]] : [];
      this.bayBusy[b] = sim.bays[b] >= 0 ? sim.bays[b] : null;
      if (this.bayOpenVis) this.bayOpenVis[b] = sim.qi >= this.level.bayOpen[b];
    }
    this.ended = null; this.endT = 0; this.endNotified = false; this.failHold = 0;
    this.bayFlash = 0; this.shake = 0;
    this.pointerId = -1;
    this.stats.moves = this.history.length;
    this._refreshArrows();
    for (const c of this.cars) if (c.state === 'lot') c.arrow = c.arrowTarget;
    // Show which vehicle came back.
    const back = this.cars[last.id];
    if (back.state === 'lot') { back.flash = 0.8; back.squash = 0.5; }
    this._progress();
    this._historyChanged();
    this.sfx('undo');
    return true;
  }

  /** Bring a vehicle out of its garage on screen. */
  _startSpawn(id) {
    const k = this.spawnQueue.findIndex((q) => q.id === id);
    if (k < 0) return;
    this.spawnQueue.splice(k, 1);
    const c = this.cars[id];
    const g = this.garages.find((gg) => gg.ids.includes(id));
    c.cells = vehicleCells(this.sim.vehicles[id]);
    this._setHome(c);
    c.state = 'lot';
    c.intro = 1;
    c.spawnT = this.quiet ? 1 : 0;
    c.fromX = g.px; c.fromY = g.py;
    c.x = this.quiet ? c.homeX : g.px; c.y = this.quiet ? c.homeY : g.py;
    c.ang = DIR_ANG[c.dir];
    g.wobble = 1;
    this.sfx('spawn');
    this._refreshArrows();
  }

  /**
   * Ask the solver for a good next vehicle. Returns its id; -1 when the position is lost;
   * -2 when nothing sensible can be suggested. `this.hintSure` says whether the suggestion is
   * proven to lead to a win or is only the most promising-looking move.
   */
  hint() {
    if (!this.sim || this.sim.status !== 'playing') return -1;
    const res = solve(this.sim, 80000, 320);
    this.hintSure = res.solvable;
    let id = -2;
    if (res.solvable) id = res.moves[0];
    else if (!res.aborted) return -1;
    else {
      // Too tangled to search to the end in time: fall back on digging towards the front
      // passenger's colour, which is right far more often than not.
      const plan = this.sim.frontPlan();
      if (!plan) return -1;
      const need = this.sim.queue[this.sim.qi];
      const movable = this.sim.movable();
      const pick = movable.find((m) => serves(this.sim.vehicles[m], need)) ?? movable.find((m) => plan.has(m));
      if (pick === undefined) return -2;
      id = pick;
    }
    this.pointerId = id;
    this.stats.hints++;
    return id;
  }

  showPointer(id) { this.pointerId = id; }

  _refreshArrows() {
    for (const c of this.cars) {
      if (c.state !== 'lot') continue;
      const free = this.sim.canExit(this.sim.vehicles[c.id]);
      c.arrowTarget = free ? 1 : 0.15;
      if (free && c.cover && c.revealT < 0) c.revealT = 0.3;
    }
  }

  _progress() {
    if (this.hooks.onProgress && !this.attract) this.hooks.onProgress(this.level.queue.length - this.landedTotal, this.level.queue.length);
  }

  // -------------------------------------------------------------------------------------------
  // Routes
  // -------------------------------------------------------------------------------------------
  _stopY(c) { return this.L.bayY0 + 0.2 * this.L.u + c.hl; }

  _exitPath(c, bay) {
    const L = this.L, u = L.u;
    const bx = L.bays[bay].x;
    const C = { x: c.x, y: c.y };
    const pts = [C];
    if (c.dir === 'N') {
      const off = Math.abs(bx - C.x);
      if (off >= 1.3 * u) {
        const ly = bx > C.x ? L.laneE : L.laneW;
        pts.push({ x: C.x, y: ly }, { x: bx, y: ly });
      } else if (off >= 0.06 * u) {
        pts.push({ x: C.x, y: L.yT + 0.55 * u }, { x: bx, y: L.yT - 0.55 * u });
      }
    } else if (c.dir === 'W') {
      pts.push({ x: L.xL, y: C.y }, { x: L.xL, y: L.laneE }, { x: bx, y: L.laneE });
    } else if (c.dir === 'E') {
      pts.push({ x: L.xR, y: C.y }, { x: L.xR, y: L.laneW }, { x: bx, y: L.laneW });
    } else {
      const left = C.x < L.cx - 1 || (Math.abs(C.x - L.cx) <= 1 && bx < L.cx);
      const sx = left ? L.xL : L.xR, ly = left ? L.laneE : L.laneW;
      pts.push({ x: C.x, y: L.yB }, { x: sx, y: L.yB }, { x: sx, y: ly }, { x: bx, y: ly });
    }
    pts.push({ x: bx, y: this._stopY(c) });
    return buildPath(pts, 0.62 * u);
  }

  /** How far along its route a vehicle may go before its nose would poke into the bay. */
  _holdS(c) {
    const { pts, cum } = c.path;
    const lim = this.L.bayY1 + 0.1 * this.L.u;
    for (let j = 0; j < pts.length; j++) {
      if (pts[j].y < lim) return Math.max(0, cum[j] - c.hl - 0.02 * this.L.u);
    }
    return c.path.total;
  }

  _departPath(c) {
    const L = this.L;
    return buildPath([{ x: c.x, y: c.y }, { x: c.x, y: L.yS }, { x: L.vw + c.hl + 4 * L.u, y: L.yS }], 0.6 * L.u);
  }

  _transform(c, s) {
    const wb = c.hl * 1.1;
    const f = pathAt(c.path, s + wb / 2), r = pathAt(c.path, s - wb / 2);
    return { x: (f.x + r.x) / 2, y: (f.y + r.y) / 2, ang: Math.atan2(f.y - r.y, f.x - r.x) };
  }

  /** Is `other` in the way of a vehicle about to be at transform t? */
  _ahead(c, t, other, ox, oy, oang) {
    const u = this.L.u;
    const cs = Math.cos(t.ang), sn = Math.sin(t.ang);
    const dx = ox - t.x, dy = oy - t.y;
    const fx = dx * cs + dy * sn, ly = -dx * sn + dy * cs;
    const da = oang - t.ang;
    const ac = Math.abs(Math.cos(da)), as = Math.abs(Math.sin(da));
    const ex = ac * other.hl + as * other.hw, ey = as * other.hl + ac * other.hw;
    return fx > 0 && fx < c.hl + ex + 0.14 * u && Math.abs(ly) < c.hw + ey - 0.05 * u;
  }

  _mustYield(c, t) {
    for (const o of this.cars) {
      if (o === c || (o.state !== 'exiting' && o.state !== 'departing' && o.state !== 'leaving')) continue;
      if (!this._ahead(c, t, o, o.x, o.y, o.ang)) continue;
      // Face to face: whoever set off first has priority.
      if (this._ahead(o, o, c, t.x, t.y, t.ang) && c.seq < o.seq && o.state !== 'leaving') continue;
      return true;
    }
    // Nobody drives through the ducks, even ones that are a step behind the rules.
    if (this.ducks.length) {
      const box = this._duckBox || (this._duckBox = {});
      box.hl = box.hw = 0.34 * this.L.u;
      for (const d of this.ducks) if (this._ahead(c, t, box, d.px, d.py, 0)) return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------------------------
  // Update
  // -------------------------------------------------------------------------------------------
  update(dt) {
    const L = this.L, u = L.u;
    // When the player is far ahead of the animation (or has already won), hurry it along.
    const backlog = this.fifo.length + (this.sim.status === 'won' ? 14 : 0);
    if (backlog > 8) dt *= 1 + Math.min(0.9, (backlog - 8) / 16);
    this.time += dt;
    this.introT += dt;
    if (!this.ended && !this.attract) this.stats.time += dt;
    this.shake = Math.max(0, this.shake - dt * 3.2);
    this.bayFlash = Math.max(0, this.bayFlash - dt * 1.6);
    this.noBay = Math.max(0, this.noBay - dt * 1.1);

    if (this.auto && !this.ended) {
      this.auto.t -= dt;
      if (this.auto.t <= 0 && this.auto.i < this.auto.moves.length && this.fifo.length < 6) {
        this.tapCar(this.auto.moves[this.auto.i++]);
        this.auto.t = 0.75 + (this.auto.i % 3) * 0.2;
      }
    }

    // Garages roll out their next vehicle once the one in front has pulled clear.
    for (let k = this.spawnQueue.length - 1; k >= 0; k--) {
      const t = this.cars[this.spawnQueue[k].after];
      if (t.state !== 'exiting' || t.s > t.hl * 2 + 0.4 * u) this._startSpawn(this.spawnQueue[k].id);
    }
    for (let k = this.keyFlights.length - 1; k >= 0; k--) {
      const f = this.keyFlights[k];
      f.t += dt / 0.5;
      if (f.t >= 1) {
        this.keyFlights.splice(k, 1);
        f.to.lockVis = false;
        f.to.flash = 0.8;
        f.to.squash = -0.4;
        this._burst(f.to.x, f.to.y - f.to.h, D.COVER, 8);
        this.sfx('unlock');
      }
    }

    for (const c of this.cars) this._updateCar(c, dt);
    if (this.ducks.length) this._updateDucks(dt);
    for (const o of this.obstacles) o.wobble = Math.max(0, o.wobble - dt * 2.4);
    for (const g of this.garages) g.wobble = Math.max(0, g.wobble - dt * 3);

    // Boarding: the front passenger hops once their vehicle has actually arrived.
    this.hopClock -= dt;
    if (this.fifo.length && this.hopClock <= 0) {
      const ev = this.fifo[0];
      const car = this.cars[ev.id];
      if (car.state === 'docked') {
        this.fifo.shift();
        const p = this.people[ev.qi];
        p.state = 'hop';
        const dist = Math.hypot(car.x - p.x, car.y - p.y);
        this.flights.push({ p, car, seat: this._seat(ev), t: 0, x0: p.x, y0: p.y, dur: HOP_DUR * (0.8 + Math.min(1, dist / (9 * u)) * 0.5) });
        this.queueHead = ev.qi + 1;
        this.hopClock = this.fifo.length > 14 ? HOP_GAP * 0.65 : HOP_GAP;
        this.hopStreak++;
        this.streakT = 0.5;
        this.sfx('hop', this.hopStreak);
      }
    }
    if (this.streakT > 0) { this.streakT -= dt; if (this.streakT <= 0) this.hopStreak = 0; }

    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      f.t += dt / f.dur;
      if (f.t >= 1) {
        this.flights.splice(i, 1);
        f.p.state = 'done';
        const car = f.car;
        car.seats[f.seat] = { look: f.p.look, pop: 0 };
        car.landed++;
        car.vz = Math.max(car.vz, 0) + u * 0.9;
        this.landedTotal++;
        this._progress();
        if (this.bayOpenVis) {
          for (let b = 0; b < this.bayOpenVis.length; b++) {
            if (this.bayOpenVis[b] || this.landedTotal < this.level.bayOpen[b]) continue;
            this.bayOpenVis[b] = true;
            const bx = L.bays[b].x, by = (L.bayY0 + L.bayY1) / 2;
            this._burst(bx, by, D.PALETTE.y, 10);
            for (let i = 0; i < 5; i++) this._puff(bx + (Math.random() - 0.5) * 0.6 * u, by + (Math.random() - 0.5) * 2 * u, 0.16 * u, 0.5);
            this.sfx('bayopen');
            this.emit('bayopen', { bay: b });
          }
        }
        this.sfx('seat', car.landed / car.cap);
        if (car.landed === car.cap) {
          car.state = 'leaving';
          car.leaveT = 0.34;
          car.flash = 0.75;
          this.sfx('full', car.len);
          this._burst(car.x, car.y - car.h, car.pal, 10);
          this.emit('full', { id: car.id });
        }
      }
    }

    // Queue shuffles forward.
    const walk = 7.5 * L.q * dt;
    for (let i = this.queueHead; i < this.people.length; i++) {
      const p = this.people[i];
      const target = (i - this.queueHead) * L.spacing;
      if (p.d > target + 0.5) { p.d = Math.max(target, p.d - walk); p.idle = 0; p.moving = true; }
      else { p.d = target; p.idle += dt; p.moving = false; }
      if (p.hidden && i - this.queueHead < REVEAL_AT) { p.hidden = false; p.sprite = null; p.pop = 1; }
      if (p.pop > 0) p.pop = Math.max(0, p.pop - dt * 3.5);
      const q = queuePos(L, p.d);
      p.x = q.x; p.y = q.y;
    }

    if (!this.quiet) this._updateAmbient(dt);

    // Particles
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) { this.parts[i] = this.parts[this.parts.length - 1]; this.parts.pop(); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy += (p.g || 0) * dt;
      if (p.drag) { const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; }
      p.rot += (p.vr || 0) * dt;
    }

    // End of level
    if (!this.ended) {
      if (this.sim.status === 'won' && this.isIdle()) {
        this.ended = 'won';
        this._confetti();
        this.sfx('win');
      } else if (this.sim.status === 'stuck' && !this.fifo.length && !this.flights.length && !this.cars.some((c) => c.state === 'exiting' || c.state === 'leaving')) {
        this.failHold = (this.failHold || 0) + dt;
        if (this.failHold > 0.45) {
          this.ended = 'failed';
          this.shake = 1;
          this.bayFlash = 1;
          this.sfx('fail');
        }
      } else this.failHold = 0;
    } else {
      this.endT += dt;
      if (this.ended === 'failed' && this.endT < 1.2) this.bayFlash = Math.max(this.bayFlash, 0.5 + 0.5 * Math.sin(this.endT * 14));
      if (!this.endNotified && this.endT > (this.ended === 'won' ? 1.1 : 1.3)) {
        this.endNotified = true;
        if (this.hooks.onEnd) this.hooks.onEnd(this.ended, this.stats, this.attract);
      }
    }
  }

  _updateCar(c, dt) {
    const L = this.L, u = L.u;
    c.age += dt;
    if (c.intro < 1) c.intro = Math.min(1, c.intro + dt * 2.2);
    c.flash = Math.max(0, c.flash - dt * 2.6);
    c.wobble = Math.max(0, c.wobble - dt * 2.6);
    c.squash *= Math.exp(-dt * 9);
    if (Math.abs(c.squash) < 0.004) c.squash = 0;
    // Little hop when passengers land.
    if (c.elev > 0 || c.vz > 0) {
      c.elev += c.vz * dt;
      c.vz -= u * 16 * dt;
      if (c.elev <= 0) { c.elev = 0; c.vz = 0; c.squash = Math.max(c.squash, 0.25); }
    }
    c.popping = false;
    for (const s of c.seats) if (s && s.pop < 1) { s.pop = Math.min(1, s.pop + dt * 6); if (s.pop < 1) c.popping = true; }
    if (c.arrowTarget !== undefined) c.arrow += (c.arrowTarget - c.arrow) * Math.min(1, dt * 8);
    if (c.revealT >= 0 && c.cover) {
      c.revealT -= dt;
      if (c.revealT <= 0) {
        c.cover = false;
        c.flash = 1;
        c.squash = -0.5;
        this._burst(c.x, c.y - c.h, D.COVER, 8);
        for (let i = 0; i < 6; i++) this._puff(c.x + (Math.random() - 0.5) * c.hl, c.y - c.h * 0.5 + (Math.random() - 0.5) * c.hw, 0.16 * u, 0.5);
        this.sfx('reveal');
        this.emit('reveal', { id: c.id });
      }
    }

    c.badgePop = Math.max(0, c.badgePop - dt * 3);
    if (c.releaseT > 0) {
      c.releaseT -= dt;
      if (c.releaseT <= 0) {
        c.clampVis = false;
        c.flash = 0.8;
        c.squash = -0.4;
        this._burst(c.x, c.y - c.h, D.PALETTE.y, 8);
        this.sfx('unlock');
      }
    }
    if (c.state === 'lot') {
      if (c.spawnT < 1) {
        // Rolling out of the garage.
        c.spawnT = Math.min(1, c.spawnT + dt / 0.34);
        const k = 1 - Math.pow(1 - c.spawnT, 3);
        c.x = c.fromX + (c.homeX - c.fromX) * k;
        c.y = c.fromY + (c.homeY - c.fromY) * k;
        if (c.spawnT >= 1) c.squash = 0.4;
        return;
      }
      if (c.bump) {
        c.bump.t += dt / 0.34;
        const t = c.bump.t;
        if (t >= 1) { c.bump = null; c.x = c.homeX; c.y = c.homeY; }
        else {
          // Lunge, thud, settle back.
          const k = t < 0.3 ? easeInOut(t / 0.3) : 1 - easeOutBack((t - 0.3) / 0.7);
          if (!c.bump.hit && t >= 0.3) {
            c.bump.hit = true;
            this.shake = Math.max(this.shake, 0.35);
            const nx = c.homeX + c.bump.dx * (c.hl + c.bump.amp), ny = c.homeY + c.bump.dy * (c.hl + c.bump.amp);
            this._bang(nx, ny - c.h * 0.4);
          }
          c.x = c.homeX + c.bump.dx * c.bump.amp * k;
          c.y = c.homeY + c.bump.dy * c.bump.amp * k;
        }
      }
      return;
    }

    if (c.state === 'exiting') {
      let limit = c.path.total;
      let holding = false;
      if (this.bayBusy[c.bay] !== c.id) {
        if (this.bayBusy[c.bay] === null && this.bayQueue[c.bay][0] === c.id && (!this.bayOpenVis || this.bayOpenVis[c.bay])) this.bayBusy[c.bay] = c.id;
        else { limit = c.holdS; holding = true; }
      }
      const remaining = Math.max(0, limit - c.s);
      const pace = this.pace;
      const vt = Math.min(SPEED * pace * u, Math.sqrt(2 * BRAKE * pace * u * remaining) + (holding ? 0 : 0.8 * u));
      c.speed = c.speed < vt ? Math.min(vt, c.speed + ACCEL * pace * u * dt) : vt;
      const ns = Math.min(limit, c.s + c.speed * dt);
      const t = this._transform(c, ns);
      if (c.ghost > 0) c.ghost -= dt;
      if (c.ghost <= 0 && ns > c.s && this._mustYield(c, t)) {
        c.speed = 0;
        c.wait += dt;
        if (c.wait > 0.9) { c.ghost = 1.6; c.wait = 0; }
      } else {
        c.s = ns; c.x = t.x; c.y = t.y; c.ang = t.ang;
        if (c.speed > 2 * u) c.wait = Math.max(0, c.wait - dt);
      }
      if (c.age < 0.45) {
        c.puffT -= dt;
        if (c.puffT <= 0) {
          c.puffT = 0.05;
          this._puff(c.x - Math.cos(c.ang) * c.hl, c.y - Math.sin(c.ang) * c.hl - c.h * 0.2, 0.11 * u, 0.4);
        }
      } else if (this.theme.rain && c.speed > 3 * u) {
        // Spray off the wet road.
        c.puffT -= dt;
        if (c.puffT <= 0) {
          c.puffT = 0.06;
          this._puff(c.x - Math.cos(c.ang) * c.hl, c.y - Math.sin(c.ang) * c.hl, 0.07 * u, 0.28);
        }
      }
      if (!holding && c.s >= c.path.total - 0.5) {
        c.state = 'docked';
        c.x = L.bays[c.bay].x; c.y = this._stopY(c); c.ang = -Math.PI / 2;
        c.speed = 0;
        c.squash = 0.55;
        this._puff(c.x - c.hw, c.y + c.hl * 0.8 - c.h * 0.2, 0.1 * u, 0.35);
        this._puff(c.x + c.hw, c.y + c.hl * 0.8 - c.h * 0.2, 0.1 * u, 0.35);
        this.sfx('dock');
        this.emit('dock', { id: c.id });
      }
      return;
    }

    if (c.state === 'leaving') {
      c.leaveT -= dt;
      if (c.leaveT <= 0) {
        c.state = 'departing';
        c.path = this._departPath(c);
        c.s = 0; c.speed = 0; c.wait = 0; c.ghost = 0; c.age = 0; c.puffT = 0;
        c.seq = this.seq++;
        c.squash = -0.6;
        this.sfx('toot', c.len);
      }
      return;
    }

    if (c.state === 'departing') {
      c.speed = Math.min(SPEED * 1.2 * this.pace * u, c.speed + ACCEL * this.pace * u * dt);
      const ns = c.s + c.speed * dt;
      const t = this._transform(c, ns);
      if (c.ghost > 0) c.ghost -= dt;
      if (c.ghost <= 0 && this._mustYield(c, t)) {
        c.speed = 0;
        c.wait += dt;
        if (c.wait > 0.7) { c.ghost = 1.6; c.wait = 0; }
      } else {
        c.s = ns; c.x = t.x; c.y = t.y; c.ang = t.ang;
      }
      if (c.age < 0.5) {
        c.puffT -= dt;
        if (c.puffT <= 0) {
          c.puffT = 0.05;
          this._puff(c.x - Math.cos(c.ang) * c.hl, c.y - Math.sin(c.ang) * c.hl - c.h * 0.2, 0.12 * u, 0.45);
        }
      }
      if (this.bayBusy[c.bay] === c.id && c.y < L.bayY0 + 0.1 * u) {
        this.bayBusy[c.bay] = null;
        const q = this.bayQueue[c.bay];
        const k = q.indexOf(c.id);
        if (k >= 0) q.splice(k, 1);
      }
      if (c.s >= c.path.total) {
        c.state = 'gone';
        if (this.bayBusy[c.bay] === c.id) this.bayBusy[c.bay] = null;
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Weather: petals, butterflies, blowing leaves, snow, rain with ripples, the odd thunderclap.
  // -------------------------------------------------------------------------------------------
  _initAmbient() {
    const th = this.theme, kind = th.ambient;
    const area = Math.min(3, Math.max(1, (this.vw * this.vh) / (390 * 844)));
    const base = { petal: 12, butterfly: 3, leaf: 14, snow: 46, rain: 85 }[kind];
    const more = kind === 'rain' ? th.rain : kind === 'snow' ? th.snow : kind === 'leaf' ? 1 + th.wind * 1.3 : 1;
    const n = Math.round(base * more * area);
    this.ambient = [];
    for (let i = 0; i < n; i++) {
      this.ambient.push({
        x: Math.random() * this.vw, y: Math.random() * this.vh, z: 0.6 + Math.random() * 0.8,
        ph: Math.random() * 6.28, rot: Math.random() * 6.28, tint: Math.floor(Math.random() * 4),
        tx: Math.random() * this.vw, ty: Math.random() * this.vh,
      });
    }
    // Streaks of visible wind when it is really blowing.
    this.streaks = [];
    if (th.wind >= 0.7) {
      for (let i = 0; i < 4; i++) this.streaks.push({ x: -Math.random() * this.vw, y: Math.random() * this.vh, len: 50 + Math.random() * 70, wait: Math.random() * 3 });
    }
    this.ripples = [];
    this.rippleT = 0;
    this.gust = 0;
    this.boltT = 3.5 + Math.random() * 4; // seconds until the next lightning strike
    this.flashT = -1;
    this.thunderT = -1;
  }

  _updateAmbient(dt) {
    const th = this.theme, kind = th.ambient, { vw, vh } = this, t = this.time;
    // The wind swells and drops rather than blowing steadily.
    const gust = th.wind ? th.wind * Math.max(0.15, 0.65 + 0.35 * Math.sin(t * 0.9) + 0.25 * Math.sin(t * 2.3 + 1)) : 0;
    this.gust = gust;
    for (const a of this.ambient) {
      if (kind === 'butterfly') {
        // Wander towards a target, pick a new one on arrival.
        const dx = a.tx - a.x, dy = a.ty - a.y, d = Math.hypot(dx, dy);
        if (d < 12) { a.tx = Math.random() * vw; a.ty = Math.random() * vh; }
        else {
          a.x += (dx / d) * 46 * dt + Math.sin(t * 3 + a.ph) * 22 * dt;
          a.y += (dy / d) * 46 * dt + Math.cos(t * 4.3 + a.ph) * 26 * dt;
        }
        continue;
      }
      if (kind === 'rain') {
        a.y += (760 + 260 * a.z) * dt;
        a.x += (60 + gust * 520) * dt;
        if (a.y > vh + 20) { a.y = -20 - Math.random() * 60; a.x = Math.random() * (vw + 240) - 240; }
        continue;
      }
      const leaf = kind === 'leaf';
      const fall = kind === 'snow' ? 42 : leaf ? 34 : 24;
      // In a gust the leaves stop falling and tumble along, bobbing up and down.
      a.y += (fall * (leaf ? Math.max(0.2, 1 - gust * 0.7) : 1) + (leaf ? Math.sin(t * 2.4 + a.ph * 3) * 60 * gust : 0)) * a.z * dt;
      a.x += (Math.sin(t * (kind === 'snow' ? 0.9 : 1.6) + a.ph) * 22 + (kind === 'snow' ? 6 : 14) + gust * (kind === 'snow' ? 170 : 240)) * a.z * dt;
      a.rot += (kind === 'snow' ? 0 : 1.6 + a.z + gust * 5) * dt;
      if (a.y > vh + 12) { a.y = -12; a.x = Math.random() * vw; }
      else if (a.y < -30) a.y = -12;
      if (a.x > vw + 12) { a.x = -12; if (gust > 0.3) a.y = Math.random() * vh; }
    }
    for (const s of this.streaks) {
      s.wait -= dt;
      if (s.wait > 0) continue;
      s.x += (620 + 380 * gust) * dt;
      if (s.x - s.len > vw) { s.x = -Math.random() * 200; s.y = Math.random() * vh; s.len = 50 + Math.random() * 70; s.wait = 0.4 + Math.random() * 2.4; }
    }
    if (th.rain) {
      // Raindrops landing: mostly in the puddles, some anywhere.
      this.rippleT -= dt;
      while (this.rippleT <= 0) {
        this.rippleT += 0.045 / th.rain;
        if (this.ripples.length > 70) break;
        if (this.puddles.length && Math.random() < 0.62) {
          const p = this.puddles[Math.floor(Math.random() * this.puddles.length)];
          this.ripples.push({ x: p.x + (Math.random() - 0.5) * p.rx * 1.3, y: p.y + (Math.random() - 0.5) * p.ry * 1.1, t: 0, big: 1 });
        } else {
          this.ripples.push({ x: Math.random() * vw, y: this.L.paveY0 + Math.random() * (vh - this.L.paveY0), t: 0, big: 0.5 });
        }
      }
      for (let i = this.ripples.length - 1; i >= 0; i--) {
        const r = this.ripples[i];
        r.t += dt / 0.6;
        if (r.t >= 1) { this.ripples[i] = this.ripples[this.ripples.length - 1]; this.ripples.pop(); }
      }
    }
    if (th.lightning) {
      this.boltT -= dt;
      if (this.boltT <= 0) {
        this.boltT = 7 + Math.random() * 9;
        this.flashT = 0;
        this.thunderT = 0.35 + Math.random() * 0.7; // the rumble follows the flash
      }
      if (this.flashT >= 0) { this.flashT += dt; if (this.flashT > 0.6) this.flashT = -1; }
      if (this.thunderT >= 0) {
        this.thunderT -= dt;
        if (this.thunderT < 0) { this.thunderT = -1; this.sfx('thunder'); }
      }
    }
  }

  /** Rings where the rain lands; drawn on the ground, underneath everything else. */
  _drawRipples(ctx) {
    const u = this.L.u;
    ctx.lineWidth = Math.max(1, 0.03 * u);
    for (const r of this.ripples) {
      const rad = (0.04 + r.t * 0.2 * r.big) * u;
      ctx.strokeStyle = `rgba(235,244,255,${(1 - r.t) * 0.55})`;
      ctx.beginPath(); ctx.ellipse(r.x, r.y, rad, rad * 0.5, 0, 0, 6.2832); ctx.stroke();
    }
  }

  _drawAmbient(ctx) {
    const kind = this.theme.ambient, t = this.time;
    if (kind === 'rain') {
      // One path for the whole shower.
      const slant = (60 + this.gust * 520) / 900;
      ctx.strokeStyle = 'rgba(214,230,255,0.5)';
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const a of this.ambient) {
        const len = 9 + a.z * 9;
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(a.x - slant * len, a.y - len);
      }
      ctx.stroke();
    }
    for (const a of this.ambient) {
      if (kind === 'rain') break;
      if (kind === 'snow') {
        ctx.fillStyle = `rgba(255,255,255,${0.55 + a.z * 0.3})`;
        ctx.beginPath(); ctx.arc(a.x, a.y, 1.3 + a.z * 1.5, 0, 6.2832); ctx.fill();
      } else if (kind === 'butterfly') {
        const flap = Math.abs(Math.sin(t * 13 + a.ph));
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.fillStyle = 'rgba(10,14,30,0.12)';
        ctx.beginPath(); ctx.ellipse(4, 14, 5, 2.5, 0, 0, 6.2832); ctx.fill();
        ctx.rotate(Math.sin(t * 1.3 + a.ph) * 0.5);
        ctx.fillStyle = ['#ffd54a', '#ffffff', '#ff9ac0', '#9fd0ff'][a.tint];
        for (const side of [-1, 1]) {
          ctx.beginPath(); ctx.ellipse(side * 4.2 * (0.25 + 0.75 * flap), -1.5, 4.2 * (0.25 + 0.75 * flap), 4.6, 0, 0, 6.2832); ctx.fill();
          ctx.beginPath(); ctx.ellipse(side * 3 * (0.25 + 0.75 * flap), 3, 3 * (0.25 + 0.75 * flap), 3, 0, 0, 6.2832); ctx.fill();
        }
        ctx.fillStyle = '#3a3142';
        ctx.fillRect(-0.8, -4, 1.6, 8.5);
        ctx.restore();
      } else {
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.rotate(a.rot);
        ctx.scale(1, 0.45 + 0.55 * Math.abs(Math.cos(a.rot * 1.3)));
        if (kind === 'petal') {
          ctx.fillStyle = a.tint % 2 ? 'rgba(255,196,220,0.9)' : 'rgba(255,255,255,0.9)';
          ctx.beginPath(); ctx.ellipse(0, 0, 3.4 * a.z, 2.1 * a.z, 0, 0, 6.2832); ctx.fill();
        } else {
          ctx.fillStyle = ['#e17c36', '#c85b2d', '#ebc146', '#ad4529'][a.tint];
          ctx.beginPath();
          ctx.moveTo(-5 * a.z, 0); ctx.quadraticCurveTo(0, -4 * a.z, 5 * a.z, 0); ctx.quadraticCurveTo(0, 4 * a.z, -5 * a.z, 0);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    if (this.streaks.length) {
      ctx.strokeStyle = 'rgba(255,255,255,0.3)';
      ctx.lineWidth = 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const s of this.streaks) {
        if (s.wait > 0) continue;
        ctx.moveTo(s.x - s.len, s.y);
        ctx.quadraticCurveTo(s.x - s.len * 0.5, s.y - 7, s.x, s.y + 2);
      }
      ctx.stroke();
    }
    if (this.flashT >= 0 && !this.calm) {
      // Two quick pulses, kept gentle.
      const f = this.flashT;
      const a = f < 0.07 ? 0.32 : f < 0.14 ? 0.05 : f < 0.26 ? 0.22 : Math.max(0, (0.6 - f) / 0.34) * 0.22;
      ctx.fillStyle = `rgba(236,242,255,${a})`;
      ctx.fillRect(0, 0, this.vw, this.vh);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Particles
  // -------------------------------------------------------------------------------------------
  _puff(x, y, size, life) {
    if (this.quiet) return;
    this.parts.push({ type: 'puff', x, y, vx: (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 20, life, max: life, size, rot: 0 });
  }

  _burst(x, y, pal, n) {
    if (this.quiet) return;
    const u = this.L.u;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.2832 + Math.random() * 0.5, sp = (2.2 + Math.random() * 2.4) * u;
      const life = 0.45 + Math.random() * 0.3;
      this.parts.push({ type: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.8, drag: 3.5, life, max: life, size: (0.1 + Math.random() * 0.1) * u, colour: i % 3 ? pal.lighter : '#ffffff', rot: Math.random() * 3, vr: 4 });
    }
    this.parts.push({ type: 'ring', x, y, vx: 0, vy: 0, life: 0.4, max: 0.4, size: 0.9 * u, colour: pal.lighter, rot: 0 });
  }

  _bang(x, y) {
    if (this.quiet) return;
    const u = this.L.u;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 6.2832 + Math.random(), sp = (1.5 + Math.random() * 1.5) * u;
      this.parts.push({ type: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, drag: 5, life: 0.35, max: 0.35, size: 0.11 * u, colour: i % 2 ? '#ffe36e' : '#ffffff', rot: Math.random() * 3, vr: 6 });
    }
    this.parts.push({ type: 'ring', x, y, vx: 0, vy: 0, life: 0.3, max: 0.3, size: 0.5 * u, colour: '#ffffff', rot: 0 });
  }

  _confetti() {
    if (this.quiet) return;
    const { vw, vh } = this;
    const cols = Object.values(D.PALETTE).map((p) => p.base).concat('#ffffff');
    const n = Math.min(220, Math.round(vw / 4) + 80);
    for (let i = 0; i < n; i++) {
      const side = i % 3;
      const life = 2.4 + Math.random() * 1.8;
      let x, y, vx, vy;
      if (side === 0) { x = Math.random() * vw; y = -20 - Math.random() * 200; vx = (Math.random() - 0.5) * 120; vy = 120 + Math.random() * 200; }
      else if (side === 1) { x = -10; y = vh * (0.35 + Math.random() * 0.3); vx = 250 + Math.random() * 450; vy = -500 - Math.random() * 350; }
      else { x = vw + 10; y = vh * (0.35 + Math.random() * 0.3); vx = -250 - Math.random() * 450; vy = -500 - Math.random() * 350; }
      this.parts.push({ type: 'confetti', x, y, vx, vy, g: 620, drag: 0.9, life, max: life, size: 6 + Math.random() * 7, colour: cols[i % cols.length], rot: Math.random() * 6, vr: (Math.random() - 0.5) * 14, w: 0.4 + Math.random() * 0.6 });
    }
  }

  // -------------------------------------------------------------------------------------------
  // Sprite caches: anything standing still is drawn once to a small canvas and then blitted.
  // -------------------------------------------------------------------------------------------
  _carSprite(c, bright) {
    const key = (c.cover ? 'c' : 'o') + c.landed + (bright ? 'b' : 'd') + c.state;
    // (A two-tone vehicle never changes its colours, so they need not be part of the key.)
    if (c.sprite && c.sprite.key === key) return c.sprite;
    const u = this.L.u, dpr = this.dpr;
    const ang = c.state === 'lot' ? DIR_ANG[c.dir] : -Math.PI / 2;
    const horiz = Math.abs(Math.cos(ang)) > 0.5;
    const ox = (horiz ? c.hl : c.hw) + 0.18 * u;
    const oy = (horiz ? c.hw : c.hl) + c.h + 0.12 * u;
    const below = (horiz ? c.hw : c.hl) + 0.22 * u;
    const cv = (c.sprite && c.sprite.canvas) || document.createElement('canvas');
    cv.width = Math.ceil(ox * 2 * dpr);
    cv.height = Math.ceil((oy + below) * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    D.drawVehicle(g, { len: c.len, pal: c.pal, pal2: c.pal2, x: ox, y: oy, ang, u, sx: 1, sy: 1, elev: 0, seats: c.seats, cover: c.cover, flash: 0, arrow: bright ? 1 : 0.15 });
    c.sprite = { canvas: cv, key, ox, oy, w: cv.width / dpr, h: cv.height / dpr };
    return c.sprite;
  }

  _hiddenSprite() {
    const fake = { pal: D.COVER, look: D.HIDDEN_LOOK, wear: this.wear };
    const r = this.L.personR, dpr = this.dpr;
    const ox = r * 2, oy = r * 3.9;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(ox * 2 * dpr);
    cv.height = Math.ceil((oy + r * 0.6) * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    D.drawPerson(g, ox, oy, r, { ...fake, noShadow: true, hidden: true });
    this.hiddenSprite = { canvas: cv, ox, oy, w: cv.width / dpr, h: cv.height / dpr };
    return this.hiddenSprite;
  }

  /** A coned-off bay, with how many more passengers must board before it opens. */
  _drawClosedBay(ctx, b, bx, bw) {
    const L = this.L, u = L.u;
    const x = bx - bw / 2 + 0.07 * u, y = L.bayY0 + 0.1 * u, w = bw - 0.14 * u, h = L.bayD * u - 0.2 * u;
    ctx.save();
    D.rr(ctx, x, y, w, h, 0.16 * u);
    ctx.fillStyle = 'rgba(20,24,40,0.45)';
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,205,40,0.55)';
    ctx.lineWidth = 0.13 * u;
    ctx.beginPath();
    for (let d = -h; d < w + h; d += 0.42 * u) { ctx.moveTo(x + d, y + h); ctx.lineTo(x + d + h, y); }
    ctx.stroke();
    ctx.restore();
    D.drawCone(ctx, bx, L.bayY0 + 0.55 * u, u * 0.8);
    D.drawBarrier(ctx, bx, L.bayY1 - 0.32 * u, u * 0.95);
    const left = Math.max(0, this.level.bayOpen[b] - this.landedTotal);
    const cy = (L.bayY0 + L.bayY1) / 2;
    ctx.fillStyle = '#ffffff';
    D.rr(ctx, bx - 0.4 * u, cy - 0.4 * u, 0.8 * u, 0.8 * u, 0.2 * u);
    ctx.fill();
    ctx.fillStyle = '#1f2547';
    ctx.font = `700 ${(left > 99 ? 0.34 : 0.42) * u}px Fredoka, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(left), bx, cy - 0.06 * u);
    // tiny passenger pictogram under the number
    ctx.beginPath(); ctx.arc(bx, cy + 0.19 * u, 0.055 * u, 0, 6.2832); ctx.fill();
    ctx.beginPath(); ctx.arc(bx, cy + 0.33 * u, 0.1 * u, Math.PI, 0); ctx.fill();
  }

  _personSprite(p) {
    const r = this.L.personR, dpr = this.dpr;
    const ox = r * 2, oy = r * 3.9;
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(ox * 2 * dpr);
    cv.height = Math.ceil((oy + r * 0.6) * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    D.drawPerson(g, ox, oy, r, { pal: p.pal, look: p.look, noShadow: true, wear: this.wear });
    p.sprite = { canvas: cv, ox, oy, w: cv.width / dpr, h: cv.height / dpr };
    return p.sprite;
  }

  // -------------------------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------------------------
  render() {
    const ctx = this.ctx, L = this.L, u = L.u, dpr = this.dpr;
    const time = this.time;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.vw, this.vh);
    if (this.shake > 0) {
      const a = this.shake * this.shake * u * 0.16;
      this.stage.style.transform = `translate3d(${(Math.sin(time * 71) * a).toFixed(1)}px,${(Math.cos(time * 57) * a).toFixed(1)}px,0)`;
      this._shook = true;
    } else if (this._shook) {
      this.stage.style.transform = '';
      this._shook = false;
    }

    if (this.ripples.length) this._drawRipples(ctx);

    // --- bay state ---
    const bw = M.bayW * u;
    const freeBays = this.sim.freeBayCount();
    for (let b = 0; b < L.B; b++) {
      const bx = L.bays[b].x;
      const head = this.bayQueue[b][0];
      let fill = null;
      if (this.bayFlash > 0) fill = `rgba(255,70,70,${0.5 * this.bayFlash})`;
      else if (head !== undefined && this.cars[head].state === 'exiting') {
        ctx.globalAlpha = 0.3 + 0.15 * Math.sin(time * 9);
        fill = this.cars[head].pal.base;
      } else if (freeBays === 1 && this.sim.bays[b] === -1 && this.sim.bayIsOpen(b) && this.sim.status === 'playing' && !this.attract) {
        fill = `rgba(255,170,40,${0.2 + 0.16 * Math.sin(time * 6)})`;
      }
      if (fill) {
        ctx.fillStyle = fill;
        D.rr(ctx, bx - bw / 2 + 0.07 * u, L.bayY0 + 0.1 * u, bw - 0.14 * u, L.bayD * u - 0.2 * u, 0.16 * u);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (this.bayOpenVis && !this.bayOpenVis[b]) this._drawClosedBay(ctx, b, bx, bw);
      // "Not for you": the free painted bays blink when a vehicle of another colour asks for one.
      if (this.noBay > 0 && this.sim.bayColor && this.sim.bayColor[b] && this.sim.bays[b] === -1 && this.sim.bayIsOpen(b)) {
        ctx.globalAlpha = this.noBay * (0.55 + 0.45 * Math.sin(time * 22));
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.16 * u;
        D.rr(ctx, bx - bw / 2 + 0.07 * u, L.bayY0 + 0.1 * u, bw - 0.14 * u, L.bayD * u - 0.2 * u, 0.16 * u);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    // --- the space the ducks are standing in, lit so it is plain which lane they block ---
    for (const d of this.ducks) {
      const at = d.path[duckStep(d.path.length, this.sim.moves)];
      const p = cellCenter(L, at[0], at[1]);
      const glow = 0.5 + 0.5 * Math.sin(time * 3.2 + d.i);
      ctx.strokeStyle = `rgba(255,214,60,${0.3 + 0.2 * glow})`;
      ctx.lineWidth = 0.17 * u;
      D.rr(ctx, p.x - 0.44 * u, p.y - 0.44 * u, 0.88 * u, 0.88 * u, 0.24 * u);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${0.8 + 0.2 * glow})`;
      ctx.lineWidth = 0.065 * u;
      ctx.stroke();
    }

    // --- queue ---
    const failing = this.ended === 'failed' || (this.sim.status === 'stuck' && this.failHold > 0);
    const pr = L.personR;
    let last = Math.min(this.people.length - 1, this.queueHead + 70);
    for (let i = last; i >= this.queueHead; i--) {
      const p = this.people[i];
      if (p.x > this.vw + u) continue;
      let air = 0, mood = '';
      let px = p.x;
      if (p.moving) air = Math.abs(Math.sin(time * 17 + p.look.phase * 6.28)) * 0.09 * L.q;
      else if (i === this.queueHead) {
        if (failing) { mood = 'cross'; px += Math.sin(time * 40) * 0.02 * u; }
        else if (p.idle > 0.6) air = Math.abs(Math.sin((p.idle - 0.6) * 5.5)) * 0.1 * L.q;
      } else if (failing && i < this.queueHead + 5) mood = 'cross';
      const breathe = 1 + 0.03 * Math.sin(time * 2.4 + p.look.phase * 6.28);
      if (p.hidden && !mood) {
        const sp = this.hiddenSprite || this._hiddenSprite();
        ctx.fillStyle = 'rgba(10,14,30,0.24)';
        ctx.beginPath(); ctx.ellipse(px, p.y + pr * 0.28, pr, pr * 0.42, 0, 0, 6.2832); ctx.fill();
        ctx.drawImage(sp.canvas, px - sp.ox, p.y - air - sp.oy * breathe, sp.w, sp.h * breathe);
      } else if (mood || i === this.queueHead || p.pop > 0) {
        D.drawPerson(ctx, px, p.y, pr, { pal: p.pal, look: p.look, air, mood, scale: (i === this.queueHead ? 1.1 : 1) * (1 + 0.35 * p.pop), squash: breathe, wear: this.wear });
      } else {
        const sp = p.sprite || this._personSprite(p);
        ctx.fillStyle = 'rgba(10,14,30,0.24)';
        ctx.beginPath(); ctx.ellipse(px, p.y + pr * 0.28, pr, pr * 0.42, 0, 0, 6.2832); ctx.fill();
        ctx.drawImage(sp.canvas, px - sp.ox, p.y - air - sp.oy * breathe, sp.w, sp.h * breathe);
      }
    }
    if (failing && this.queueHead < this.people.length) {
      const p = this.people[this.queueHead];
      const by = p.y - pr * 4.3 + Math.sin(time * 9) * 0.03 * u;
      ctx.fillStyle = '#ffffff';
      D.rr(ctx, p.x - 0.26 * u, by - 0.26 * u, 0.52 * u, 0.46 * u, 0.16 * u);
      ctx.fill();
      ctx.beginPath(); ctx.moveTo(p.x - 0.08 * u, by + 0.18 * u); ctx.lineTo(p.x, by + 0.32 * u); ctx.lineTo(p.x + 0.08 * u, by + 0.18 * u); ctx.fill();
      ctx.fillStyle = '#f24a55';
      ctx.font = `700 ${0.36 * u}px Fredoka, system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('!?', p.x, by - 0.02 * u);
    }

    // --- obstacles and vehicles, far to near ---
    const list = this._list || (this._list = []);
    list.length = 0;
    for (const o of this.obstacles) list.push(o);
    for (const g of this.garages) list.push(g);
    for (const g of this.garnish) list.push(g);
    for (const d of this.ducks) list.push(d);
    for (const c of this.cars) if (c.state !== 'gone' && c.state !== 'parked') list.push(c);
    list.sort((a, b) => (a.py ?? a.y) - (b.py ?? b.y));
    for (const it of list) {
      if (it.py !== undefined) {
        const wob = it.wobble > 0 ? Math.sin(it.wobble * 28) * it.wobble * 0.06 * u : 0;
        const s = this.introT < 0.8 ? easeOutBack(clamp(this.introT * 2.2 - it.i * 0.12, 0, 1)) : 1;
        if (s <= 0) continue;
        ctx.save();
        if (it.kind === 'duck') {
          ctx.translate(it.px, it.py);
          ctx.scale(s, s);
          D.drawDucks(ctx, 0, 0.04 * u, u, it.ang, time, it.walk, it.hop);
          ctx.restore();
          continue;
        }
        if (typeof it.kind === 'string' && it.kind !== 'garage') {
          ctx.translate(it.px, it.py);
          ctx.scale(s, s);
          if (it.kind === 'gtree') D.drawTree(ctx, 0, 0, it.size, Math.sin(time * 1.1 + it.i) * it.size * 0.035, this.theme.trees[it.tone]);
          else if (it.kind === 'gbush') D.drawBush(ctx, 0, 0, it.size, this.theme.bushes[it.tone % 2]);
          else if (it.kind === 'xmas') D.drawXmasTree(ctx, 0, 0, u, time);
          else D.drawSnowman(ctx, 0, 0, u * 1.05);
          ctx.restore();
          continue;
        }
        ctx.translate(it.px + wob, it.py + 0.12 * u);
        ctx.scale(s, s);
        if (it.kind === 'garage') {
          const stock = [];
          for (const id of it.ids) if (this.cars[id].state === 'parked') stock.push(this.cars[id].pal);
          D.drawGarage(ctx, 0, -0.06 * u, u, DIR_ANG[it.dir], stock);
        } else if (it.kind === 0) D.drawCone(ctx, 0, 0, u);
        else if (it.kind === 1) D.drawPlanter(ctx, 0, 0, u, Math.sin(time * 1.4 + it.i) * 0.012 * u);
        else D.drawBarrier(ctx, 0, 0, u);
        ctx.restore();
        continue;
      }
      const c = it;
      if ((c.state === 'lot' || c.state === 'docked') && c.intro >= 1 && c.spawnT >= 1 && !c.squash && !c.flash && !c.wobble && !c.elev && !c.popping
        && (c.state === 'docked' || Math.abs(c.arrow - c.arrowTarget) < 0.04)) {
        const sp = this._carSprite(c, c.state === 'docked' || c.arrowTarget > 0.5);
        ctx.drawImage(sp.canvas, Math.round((c.x - sp.ox) * dpr) / dpr, Math.round((c.y - sp.oy) * dpr) / dpr, sp.w, sp.h);
        continue;
      }
      let sx = 1 - c.squash * 0.12, sy = 1 + c.squash * 0.1;
      let scale = 1;
      if (c.intro < 1) scale = easeOutBack(clamp(c.intro * (1 + this.cars.length * 0.035) - c.id * 0.035, 0, 1));
      else if (c.spawnT < 1) scale = 0.5 + 0.5 * c.spawnT;
      if (scale <= 0.01) continue;
      let ang = c.ang;
      if (c.wobble > 0) ang += Math.sin(c.wobble * 30) * c.wobble * 0.07;
      this._v = this._v || {};
      const v = this._v;
      v.len = c.len; v.pal = c.pal; v.pal2 = c.pal2; v.x = c.x; v.y = c.y; v.ang = ang; v.u = u * scale;
      v.sx = sx; v.sy = sy; v.elev = c.elev; v.seats = c.seats; v.cover = c.cover; v.flash = c.flash;
      v.arrow = c.state === 'lot' ? c.arrow : 1;
      D.drawVehicle(ctx, v);
    }

    // --- clamps, padlocks and keys, floating above their vehicles ---
    for (const c of this.cars) {
      if (c.state !== 'lot' || c.intro < 1 || c.spawnT < 1) continue;
      const pop = 1 + 0.3 * c.badgePop;
      if (c.clampVis) D.drawBadge(ctx, c.x, c.y - c.h, 0.27 * u, 'clamp', Math.max(1, c.clamp - this.sim.moves), pop);
      else if (c.lockVis) D.drawBadge(ctx, c.x, c.y - c.h, 0.25 * u, 'lock', c.lock, pop);
      else if (c.key >= 0) D.drawBadge(ctx, c.x, c.y - c.h, 0.25 * u, 'key', c.key, 1 + 0.06 * Math.sin(time * 4 + c.id));
    }
    for (const f of this.keyFlights) {
      const e = easeInOut(f.t);
      const tx = f.to.x, ty = f.to.y - f.to.h;
      D.drawBadge(ctx, f.x0 + (tx - f.x0) * e, f.y0 + (ty - f.y0) * e - Math.sin(Math.PI * f.t) * 1.2 * u, 0.25 * u, 'key', f.tag, 1 + 0.4 * Math.sin(Math.PI * f.t));
    }

    // --- greenery ---
    for (const p of this.props) {
      if (p.kind === 'tree') D.drawTree(ctx, p.x, p.y, p.size, Math.sin(time * 1.1 + p.phase) * p.size * 0.035, this.theme.trees[p.tone]);
      else D.drawBush(ctx, p.x, p.y, p.size, this.theme.bushes[p.tone % 2]);
    }

    // --- passengers in mid-air ---
    for (const f of this.flights) {
      const car = f.car;
      const g = D.seatLocal(car.len, f.seat);
      const cs = Math.cos(car.ang), sn = Math.sin(car.ang);
      const tx = car.x + (g[0] * cs - g[1] * sn) * u, ty = car.y + (g[0] * sn + g[1] * cs) * u;
      const t = f.t, e = easeInOut(t);
      const x = f.x0 + (tx - f.x0) * e, y = f.y0 + (ty - f.y0) * e;
      const arc = Math.sin(Math.PI * t) * (1.1 + 0.25 * f.dur / HOP_DUR) * u;
      const air = arc + e * (car.h + car.elev);
      const scale = t < 0.6 ? 1 + 0.15 * Math.sin((t / 0.6) * Math.PI) : 1 - ((t - 0.6) / 0.4) * 0.45;
      D.drawPerson(ctx, x, y + e * pr * 0.9, pr, { pal: f.p.pal, look: f.p.look, air, scale, mood: 'happy', squash: 1 + 0.12 * Math.sin(Math.PI * t), wear: this.wear });
    }

    // --- particles ---
    for (const p of this.parts) {
      const k = p.life / p.max;
      if (p.type === 'puff') {
        ctx.fillStyle = `rgba(245,246,250,${0.55 * k})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1 + (1 - k) * 1.7), 0, 6.2832); ctx.fill();
      } else if (p.type === 'spark') {
        ctx.globalAlpha = Math.min(1, k * 1.6);
        ctx.fillStyle = p.colour;
        D.drawSpark(ctx, p.x, p.y, p.size * (0.5 + k * 0.5), p.rot);
        ctx.globalAlpha = 1;
      } else if (p.type === 'ring') {
        ctx.globalAlpha = k * 0.8;
        ctx.strokeStyle = p.colour;
        ctx.lineWidth = 0.07 * u * k + 1;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1 - k * 0.8), 0, 6.2832); ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (p.type === 'confetti') {
        ctx.globalAlpha = Math.min(1, p.life * 1.5);
        ctx.fillStyle = p.colour;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.cos(p.rot * 1.7));
        ctx.fillRect(-p.size / 2, -p.size * p.w / 2, p.size, p.size * p.w);
        ctx.restore();
        ctx.globalAlpha = 1;
      }
    }

    this._drawAmbient(ctx);

    // --- hint pointer ---
    if (this.pointerId >= 0) {
      const c = this.cars[this.pointerId];
      if (c.state === 'lot') this._drawPointer(ctx, c.x, c.y - c.h, u, time);
      else this.pointerId = -1;
    }
  }

  _drawPointer(ctx, x, y, u, time) {
    const ph = (time * 1.25) % 1;
    for (let i = 0; i < 2; i++) {
      const k = (ph + i * 0.5) % 1;
      ctx.globalAlpha = (1 - k) * 0.9;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 0.07 * u;
      ctx.beginPath(); ctx.arc(x, y, (0.22 + k * 0.55) * u, 0, 6.2832); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    // A gloved hand tapping.
    const tap = Math.max(0, Math.sin(time * 7.85));
    const s = u * 0.95 * (1 - tap * 0.08);
    const hx = x + 0.2 * u, hy = y + 0.12 * u + (1 - tap) * 0.18 * u;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(-0.42);
    ctx.fillStyle = 'rgba(10,14,30,0.25)';
    D.rr(ctx, -0.1 * s + 0.05 * s, 0.07 * s, 0.2 * s, 0.6 * s, 0.1 * s); ctx.fill();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#2a2233';
    ctx.lineWidth = 0.07 * s;
    ctx.fillStyle = '#ffffff';
    const shape = () => {
      ctx.beginPath();
      ctx.moveTo(-0.09 * s, 0.42 * s);
      ctx.lineTo(-0.09 * s, 0.06 * s);
      ctx.arc(0, 0.06 * s, 0.09 * s, Math.PI, 0);
      ctx.lineTo(0.09 * s, 0.3 * s);
      ctx.arc(0.17 * s, 0.31 * s, 0.08 * s, Math.PI, 0);
      ctx.arc(0.32 * s, 0.35 * s, 0.07 * s, Math.PI, 0);
      ctx.lineTo(0.39 * s, 0.62 * s);
      ctx.arc(0.19 * s, 0.62 * s, 0.2 * s, 0, Math.PI * 0.75);
      ctx.lineTo(-0.24 * s, 0.56 * s);
      ctx.arc(-0.17 * s, 0.47 * s, 0.085 * s, Math.PI * 0.75, Math.PI * 1.75);
      ctx.closePath();
    };
    shape(); ctx.stroke();
    shape(); ctx.fill();
    ctx.restore();
  }
}
