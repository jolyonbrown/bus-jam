// Layout maths and the static scenery (grass, roads, bays, pavement) for a level.

import * as D from './draw.js';
import { garageLane } from './sim.js';

// All in cell units.
export const M = {
  pave: 2.45, street: 1.15, bayD: 3.2, top: 1.5, side: 1.2, bottom: 1.15,
  marginX: 0.35, marginB: 0.35, bayW: 1.08, lane: 0.37,
};

// The town moves through the seasons as the levels go by (three levels each).
export const THEMES = [
  {
    name: 'spring', grass: '#8fd273', stripe: 'rgba(255,255,255,0.05)',
    blots: ['rgba(40,120,60,0.06)', 'rgba(250,255,170,0.07)'], tuft: 'rgba(46,130,62,0.5)',
    flowers: ['#ffffff', '#fff1a3', '#ffc2dc', '#ffffff'], flowerRate: 0.55,
    trees: [['#256f3a', '#318a48', '#42a659', '#62c273'], ['#1f7a48', '#2a9457', '#39ad66', '#55c67c'], ['#d6779c', '#e891b1', '#f5acc6', '#ffcbdd']],
    bushes: [['#2b7f52', '#3a9a64', '#56b87d'], ['#2f8f47', '#43aa5c', '#63c577']],
    ambient: 'petal',
  },
  {
    name: 'summer', grass: '#7dcb5b', stripe: 'rgba(255,255,200,0.07)',
    blots: ['rgba(30,110,50,0.07)', 'rgba(255,255,140,0.09)'], tuft: 'rgba(40,120,50,0.5)',
    flowers: ['#ffffff', '#ffe36e', '#ff9db6', '#b9a2ff', '#ff8f6b'], flowerRate: 0.7,
    trees: [['#1d6b34', '#27853f', '#35a04d', '#50bd66'], ['#3a8a2c', '#4ea33a', '#69bd4b', '#8bd565'], ['#17705a', '#208a6d', '#2ea683', '#49c29c']],
    bushes: [['#267a44', '#339555', '#4eb46f'], ['#3f8f2f', '#57aa40', '#78c75a']],
    ambient: 'butterfly',
  },
  {
    name: 'autumn', grass: '#b6c467', stripe: 'rgba(255,240,180,0.07)',
    blots: ['rgba(150,110,30,0.08)', 'rgba(255,230,140,0.1)'], tuft: 'rgba(130,120,40,0.5)',
    flowers: ['#e8873a', '#d1622f', '#f1c14a', '#b5472a'], flowerRate: 0.5, litter: true,
    trees: [['#a8432a', '#c85b2d', '#e17c36', '#f3a048'], ['#8f3626', '#ad4529', '#cc5f2c', '#e37f38'], ['#bf8b24', '#d7a632', '#ebc146', '#f8da6c']],
    bushes: [['#7f6a2b', '#9a8437', '#b9a34a'], ['#9a4d2a', '#b96633', '#d58543']],
    ambient: 'leaf',
  },
  {
    name: 'winter', grass: '#e9f1f8', stripe: 'rgba(255,255,255,0.35)',
    blots: ['rgba(120,160,200,0.1)', 'rgba(255,255,255,0.55)'], tuft: 'rgba(110,130,150,0.45)',
    flowers: [], flowerRate: 0,
    trees: [['#1d5a44', '#27705a', '#dbe8f1', '#ffffff'], ['#234f5a', '#2f6672', '#d5e4ee', '#ffffff'], ['#1f6140', '#2a7a52', '#e3eef5', '#ffffff']],
    bushes: [['#2a6b55', '#cfdfe9', '#ffffff'], ['#31705f', '#d8e6ef', '#ffffff']],
    ambient: 'snow',
  },
];
// Weather sits on top of the season. `wear` is how the queue dresses for it.
const WEATHER = {
  clear: {},
  rain: { ambient: 'rain', rain: 1, puddles: 1, wear: 'umbrella', sound: 'rain', tint: 'rgba(34,52,88,0.15)' },
  storm: { ambient: 'rain', rain: 1.9, wind: 0.55, puddles: 1.6, wear: 'umbrella', sound: 'storm', lightning: true, tint: 'rgba(22,30,64,0.27)' },
  windy: { wind: 1, sound: 'wind' },
  snow: {},
  blizzard: { snow: 2.4, wind: 0.8, sound: 'wind', tint: 'rgba(226,236,248,0.2)' },
};
// One entry per level; the seasons still turn every three levels.
const FORECAST = [
  'clear', 'clear', 'rain', /* summer */ 'clear', 'clear', 'storm', /* autumn */ 'clear', 'windy', 'rain', /* winter */ 'snow', 'snow', 'blizzard',
  'clear', 'rain', 'storm', /* summer */ 'clear', 'clear', 'storm', /* autumn */ 'windy', 'rain', 'clear', /* winter */ 'snow', 'blizzard', 'snow',
  'rain', 'clear', 'clear', /* summer */ 'clear', 'storm', 'clear', /* autumn */ 'windy', 'storm',
  // Levels 33-50. Each new idea is introduced on a calm day.
  'clear', /* winter */ 'snow', 'blizzard', 'snow', /* spring */ 'clear', 'rain', 'clear', /* summer */ 'clear', 'storm', 'clear',
  /* autumn */ 'windy', 'rain', 'storm', /* winter */ 'snow', 'blizzard', 'snow', /* spring */ 'rain', 'clear',
];

export function themeFor(levelIndex) {
  const season = THEMES[Math.floor(levelIndex / 3) % THEMES.length];
  const weather = FORECAST[levelIndex % FORECAST.length];
  const wx = WEATHER[weather];
  const wear = wx.wear || (season.name === 'winter' ? 'scarf' : season.name === 'summer' ? 'shades' : null);
  // Even a calm autumn day has a breeze to move the leaves about.
  const wind = wx.wind ?? (season.name === 'autumn' ? 0.4 : 0);
  return { ...season, weather, rain: 0, snow: 1, ...wx, wind, wear, ambient: wx.ambient || season.ambient };
}

/** Where the puddles lie on a wet day: mostly on the roads, a couple on the pavement. */
export function makePuddles(L, seed, amount) {
  const { u, vw } = L;
  const rand = mulberry32(seed * 3571 + 29);
  const zones = [
    [0, L.streetY0 + 0.2 * u, vw, L.streetY1 - 0.2 * u, 3],
    [L.ringX0 + 0.3 * u, L.bayY1 + 0.2 * u, L.ringX1 - 0.3 * u, L.lotY - 0.2 * u, 3],
    [L.ringX0 + 0.25 * u, L.lotY, L.lotX - 0.25 * u, L.lotY1, 2],
    [L.lotX1 + 0.25 * u, L.lotY, L.ringX1 - 0.25 * u, L.lotY1, 2],
    [L.lotX, L.lotY1 + 0.2 * u, L.lotX1, L.ringY1 - 0.25 * u, 2],
    [0, L.paveY0 + 0.25 * u, vw, L.paveY0 + 0.7 * u, 2],
  ];
  const out = [];
  for (const [x0, y0, x1, y1, n] of zones) {
    if (x1 <= x0 || y1 <= y0) continue;
    const want = Math.round(n * amount);
    for (let i = 0, tries = 0; i < want && tries < 40; tries++) {
      const rx = (0.28 + rand() * 0.34) * u;
      const ry = Math.min(rx * (0.42 + rand() * 0.2), (y1 - y0) / 2);
      const x = x0 + rx + rand() * Math.max(1, x1 - x0 - 2 * rx), y = y0 + ry + rand() * Math.max(1, y1 - y0 - 2 * ry);
      if (out.some((p) => Math.abs(p.x - x) < p.rx + rx && Math.abs(p.y - y) < p.ry + ry + 0.1 * u)) continue;
      out.push({ x, y, rx, ry, lobe: rand() * 6.28 });
      i++;
    }
  }
  return out;
}

export function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeLayout(level, vw, vh, topPad, bottomPad, big = false) {
  const W = level.w, H = level.h, B = level.bays;
  const ringW = Math.max(W + 2 * M.side, B * M.bayW + 0.7);
  const totalW = ringW + 2 * M.marginX;
  // Bays are a little deeper than the longest vehicle in the level (coaches need the room).
  let longest = 0;
  for (const v of level.vehicles) longest = Math.max(longest, v.len);
  for (const g of level.garages || []) for (const st of g.stock) longest = Math.max(longest, st.len);
  const bayD = longest >= 4 ? M.bayD + 1 : M.bayD;
  // Everything below the pavement, in cells.
  const rest = M.street + bayD + M.top + H + M.bottom + M.marginB;
  const availH = vh - topPad - bottomPad;
  // On a phone the cell size is capped so the small early lots are not drawn enormous next to
  // the big late ones. Tablets and desktops have the room, so there the board fills the screen.
  const wide = vw >= 600;
  const cap = wide ? 80 : 46;
  // Passengers: on a phone they scale with the cells. On bigger screens they also get a
  // comfortable minimum size of their own, and the pavement grows to fit them. `big` is the
  // player's "Bigger passengers" switch.
  const k = big ? 1.35 : 1;
  const minPr = wide ? Math.min(15, vw * 0.0175, vh * 0.013) * k : 0;
  let u = Math.min(vw / totalW, availH / (rest + M.pave * k), cap);
  let pr = 0.18 * u * k;
  if (pr < minPr) {
    pr = minPr;
    u = Math.min(vw / totalW, (availH - (M.pave / 0.18) * pr) / rest, cap);
  }
  u = Math.max(12, u);
  const q = pr / 0.18; // the queue's own unit: what a cell would be if passengers scaled with it
  const paveH = M.pave * q;
  const cx = vw / 2;
  const y0 = topPad + Math.max(0, (availH - paveH - rest * u) * 0.4);
  const L = { u, q, vw, vh, W, H, B, cx, bayD };
  L.paveY0 = y0;
  L.paveY1 = y0 + paveH;
  L.streetY0 = L.paveY1;
  L.streetY1 = L.streetY0 + M.street * u;
  L.yS = (L.streetY0 + L.streetY1) / 2;
  L.bayY0 = L.streetY1;
  L.bayY1 = L.bayY0 + bayD * u;
  L.lotY = L.bayY1 + M.top * u;
  L.lotX = cx - (W * u) / 2;
  L.lotX1 = L.lotX + W * u;
  L.lotY1 = L.lotY + H * u;
  L.yT = (L.bayY1 + L.lotY) / 2;
  L.laneE = L.yT - M.lane * u; // eastbound traffic keeps left (north), as in Britain
  L.laneW = L.yT + M.lane * u;
  L.ringX0 = cx - (ringW * u) / 2;
  L.ringX1 = cx + (ringW * u) / 2;
  L.xL = (L.ringX0 + L.lotX) / 2;
  L.xR = (L.ringX1 + L.lotX1) / 2;
  L.ringY1 = L.lotY1 + M.bottom * u;
  L.yB = (L.lotY1 + L.ringY1) / 2;
  L.bays = [];
  for (let i = 0; i < B; i++) L.bays.push({ x: cx + (i - (B - 1) / 2) * M.bayW * u });
  // Queue: front at the right-hand end of the kerbside row, snaking back along a second row.
  L.qYA = L.paveY1 - 0.4 * q;
  L.qYB = L.qYA - 0.82 * q;
  L.spacing = 0.55 * q;
  L.personR = pr;
  L.qXF = L.ringX1 - 0.5 * u;
  L.qXL = L.ringX0 + 0.6 * u;
  // With bigger passengers the kerbside row would hold too few of them, so where the screen is
  // wider than the car park the row runs on to the left.
  const further = Math.max(0.85 * q, L.qXF - 14 * L.spacing);
  if (further < L.qXL) L.qXL = further;
  L.qR = (L.qYA - L.qYB) / 2;
  L.qLA = L.qXF - L.qXL;
  L.qArc = Math.PI * L.qR;
  return L;
}

/** Position of a queue slot `d` pixels behind the front of the queue. */
export function queuePos(L, d) {
  if (d <= L.qLA) return { x: L.qXF - d, y: L.qYA };
  const e = d - L.qLA;
  if (e <= L.qArc) {
    const th = e / L.qR;
    return { x: L.qXL - L.qR * Math.sin(th), y: (L.qYA + L.qYB) / 2 + L.qR * Math.cos(th) };
  }
  return { x: L.qXL + (e - L.qArc), y: L.qYB };
}

export function cellCenter(L, cx, cy) {
  return { x: L.lotX + (cx + 0.5) * L.u, y: L.lotY + (cy + 0.5) * L.u };
}

function arrowMark(ctx, x, y, ang, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(-s, -s * 0.16); ctx.lineTo(s * 0.15, -s * 0.16); ctx.lineTo(s * 0.15, -s * 0.5);
  ctx.lineTo(s, 0);
  ctx.lineTo(s * 0.15, s * 0.5); ctx.lineTo(s * 0.15, s * 0.16); ctx.lineTo(-s, s * 0.16);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * A pond filling a block of spaces: stone rim, water, lily pads. In winter it is frozen over.
 * (x, y) is the top-left corner in pixels; w and h are in pixels too.
 */
export function paintPond(ctx, x, y, w, h, u, theme, rand) {
  const winter = theme.name === 'winter';
  const r = 0.44 * u;
  ctx.fillStyle = 'rgba(10,14,30,0.28)';
  D.rr(ctx, x + 0.06 * u, y + 0.1 * u, w - 0.1 * u, h - 0.1 * u, r); ctx.fill();
  ctx.fillStyle = winter ? '#eef3f8' : '#ddd6c3';
  D.rr(ctx, x + 0.05 * u, y + 0.05 * u, w - 0.1 * u, h - 0.1 * u, r); ctx.fill();
  ctx.fillStyle = winter ? '#c5d2de' : '#b3ab97';
  D.rr(ctx, x + 0.13 * u, y + 0.13 * u, w - 0.26 * u, h - 0.26 * u, r - 0.07 * u); ctx.fill();
  const wx = x + 0.16 * u, wy = y + 0.17 * u, ww = w - 0.32 * u, wh = h - 0.33 * u;
  ctx.save();
  D.rr(ctx, wx, wy, ww, wh, r - 0.1 * u);
  ctx.fillStyle = winter ? '#cfe4f1' : '#3f86ae';
  ctx.fill();
  ctx.clip();
  // The rim's shadow along the far edge, and lighter water towards the near one.
  ctx.fillStyle = winter ? 'rgba(90,120,150,0.2)' : 'rgba(10,30,60,0.28)';
  ctx.fillRect(wx, wy, ww, 0.09 * u);
  ctx.fillStyle = winter ? 'rgba(255,255,255,0.4)' : 'rgba(150,215,240,0.22)';
  ctx.beginPath(); ctx.ellipse(wx + ww * 0.5, wy + wh * 0.72, ww * 0.42, wh * 0.26, 0, 0, 6.2832); ctx.fill();
  ctx.lineCap = 'round';
  if (winter) {
    // Skate marks and a few cracks in the ice.
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = Math.max(1, 0.03 * u);
    for (let i = 0; i < 5; i++) {
      const sx = wx + (0.15 + rand() * 0.7) * ww, sy = wy + (0.15 + rand() * 0.7) * wh, a = rand() * 3.14, len = (0.2 + rand() * 0.3) * u;
      ctx.beginPath();
      ctx.moveTo(sx - Math.cos(a) * len, sy - Math.sin(a) * len);
      ctx.quadraticCurveTo(sx + Math.sin(a) * len * 0.3, sy - Math.cos(a) * len * 0.3, sx + Math.cos(a) * len, sy + Math.sin(a) * len);
      ctx.stroke();
    }
  } else {
    ctx.strokeStyle = 'rgba(210,238,250,0.5)';
    ctx.lineWidth = Math.max(1, 0.035 * u);
    for (let i = 0; i < 4; i++) {
      const sx = wx + (0.2 + rand() * 0.6) * ww, sy = wy + (0.2 + rand() * 0.6) * wh, len = (0.12 + rand() * 0.14) * u;
      ctx.beginPath(); ctx.moveTo(sx - len, sy); ctx.quadraticCurveTo(sx, sy - 0.05 * u, sx + len, sy); ctx.stroke();
    }
    // Lily pads, or leaves that have blown in during the autumn.
    const pads = Math.max(2, Math.round((ww * wh) / (u * u) * 0.9));
    for (let i = 0; i < pads; i++) {
      const lx = wx + (0.18 + rand() * 0.64) * ww, ly = wy + (0.2 + rand() * 0.6) * wh, a = rand() * 6.28;
      if (theme.litter) {
        ctx.fillStyle = theme.flowers[Math.floor(rand() * theme.flowers.length)];
        ctx.beginPath(); ctx.ellipse(lx, ly, 0.1 * u, 0.05 * u, a, 0, 6.2832); ctx.fill();
        continue;
      }
      ctx.fillStyle = '#2f8f55';
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.arc(lx, ly, 0.13 * u, a, a + 5.5); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#4bb673';
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.arc(lx, ly, 0.09 * u, a, a + 5.5); ctx.closePath(); ctx.fill();
      if (i % 2 === 0) {
        ctx.fillStyle = '#ffd9e8';
        ctx.beginPath(); ctx.arc(lx, ly, 0.05 * u, 0, 6.2832); ctx.fill();
        ctx.fillStyle = '#ffb400';
        ctx.beginPath(); ctx.arc(lx, ly, 0.022 * u, 0, 6.2832); ctx.fill();
      }
    }
  }
  ctx.restore();
}

/** A little garden: kerb, lawn in the season's colours, flowers. Trees and so on are props. */
export function paintGarden(ctx, x, y, w, h, u, theme, rand) {
  ctx.fillStyle = 'rgba(10,14,30,0.28)';
  D.rr(ctx, x + 0.06 * u, y + 0.1 * u, w - 0.1 * u, h - 0.1 * u, 0.26 * u); ctx.fill();
  ctx.fillStyle = '#ddd6c3';
  D.rr(ctx, x + 0.05 * u, y + 0.05 * u, w - 0.1 * u, h - 0.1 * u, 0.26 * u); ctx.fill();
  const gx = x + 0.14 * u, gy = y + 0.14 * u, gw = w - 0.28 * u, gh = h - 0.28 * u;
  ctx.save();
  D.rr(ctx, gx, gy, gw, gh, 0.18 * u);
  ctx.fillStyle = theme.grass;
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = theme.stripe;
  for (let sx = gx; sx < gx + gw; sx += 0.5 * u) ctx.fillRect(sx, gy, 0.25 * u, gh);
  ctx.fillStyle = 'rgba(10,30,20,0.16)';
  ctx.fillRect(gx, gy, gw, 0.07 * u);
  const dots = Math.round((gw * gh) / (u * u) * 7);
  for (let i = 0; i < dots; i++) {
    const fx = gx + (0.08 + rand() * 0.84) * gw, fy = gy + (0.1 + rand() * 0.82) * gh, t = rand(), c = rand();
    if (t >= Math.max(0.35, theme.flowerRate)) {
      ctx.strokeStyle = theme.tuft;
      ctx.lineWidth = Math.max(1, u * 0.03);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(fx - u * 0.05, fy); ctx.lineTo(fx - u * 0.08, fy - u * 0.09);
      ctx.moveTo(fx, fy); ctx.lineTo(fx, fy - u * 0.12);
      ctx.moveTo(fx + u * 0.05, fy); ctx.lineTo(fx + u * 0.08, fy - u * 0.09);
      ctx.stroke();
    } else if (theme.litter) {
      ctx.fillStyle = theme.flowers[Math.floor(c * theme.flowers.length)];
      ctx.beginPath(); ctx.ellipse(fx, fy, u * 0.08, u * 0.04, c * 6, 0, 6.2832); ctx.fill();
    } else if (theme.flowers.length) {
      ctx.fillStyle = theme.flowers[Math.floor(c * theme.flowers.length)];
      const pr = u * 0.045;
      for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(fx + Math.cos(k * 1.57) * pr, fy + Math.sin(k * 1.57) * pr, pr, 0, 6.2832); ctx.fill(); }
      ctx.fillStyle = '#ffb400';
      ctx.beginPath(); ctx.arc(fx, fy, pr * 0.7, 0, 6.2832); ctx.fill();
    }
  }
  ctx.restore();
}

/** The trodden strip a duck family walks along. Cells are [x, y]; (ox, oy) is the lot's corner. */
export function paintDuckPath(ctx, ox, oy, cells, u, theme) {
  const xs = cells.map((c) => c[0]), ys = cells.map((c) => c[1]);
  const x = ox + Math.min(...xs) * u + 0.1 * u, y = oy + Math.min(...ys) * u + 0.1 * u;
  const w = (Math.max(...xs) - Math.min(...xs) + 1) * u - 0.2 * u, h = (Math.max(...ys) - Math.min(...ys) + 1) * u - 0.2 * u;
  const winter = theme.name === 'winter';
  ctx.fillStyle = winter ? '#6f6c6b' : '#6f5a3e';
  D.rr(ctx, x, y, w, h, 0.3 * u); ctx.fill();
  ctx.fillStyle = winter ? '#878482' : '#86694a';
  D.rr(ctx, x + 0.06 * u, y + 0.06 * u, w - 0.12 * u, h - 0.12 * u, 0.25 * u); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = Math.max(1, 0.04 * u);
  ctx.setLineDash([0.16 * u, 0.13 * u]);
  D.rr(ctx, x + 0.02 * u, y + 0.02 * u, w - 0.04 * u, h - 0.04 * u, 0.28 * u); ctx.stroke();
  ctx.setLineDash([]);
  // Webbed footprints, left and right, along the strip.
  const horiz = w > h;
  ctx.fillStyle = winter ? 'rgba(40,40,50,0.45)' : 'rgba(48,32,16,0.5)';
  const n = Math.round((horiz ? w : h) / (0.36 * u));
  for (let i = 0; i < n; i++) {
    const along = (i + 0.5) / n, side = (i % 2 ? 1 : -1) * 0.09 * u;
    const fx = horiz ? x + along * w : x + w / 2 + side, fy = horiz ? y + h / 2 + side : y + along * h;
    ctx.save();
    ctx.translate(fx, fy);
    if (!horiz) ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(-0.06 * u, 0); ctx.lineTo(0.06 * u, -0.055 * u); ctx.lineTo(0.035 * u, 0); ctx.lineTo(0.06 * u, 0.055 * u);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

/** A bay painted for one colour. Bright and solid, so it is obvious even with a vehicle in it. */
export function paintColourBay(ctx, x, y, w, h, u, pal, label) {
  ctx.fillStyle = pal.base;
  D.rr(ctx, x, y, w, h, 0.16 * u); ctx.fill();
  ctx.save();
  ctx.clip();
  // Chevron bands pointing into the bay, in a slightly lighter shade.
  ctx.strokeStyle = pal.light;
  ctx.lineWidth = 0.13 * u;
  ctx.beginPath();
  for (let cy = y + h + 0.3 * u; cy > y - 0.3 * u; cy -= 0.52 * u) {
    ctx.moveTo(x - 0.05 * u, cy); ctx.lineTo(x + w / 2, cy - 0.3 * u); ctx.lineTo(x + w + 0.05 * u, cy);
  }
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.08 * u;
  D.rr(ctx, x, y, w, h, 0.16 * u); ctx.stroke();
  if (label) {
    ctx.fillStyle = pal.deep;
    ctx.font = `600 ${0.42 * u}px Fredoka, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h - 0.38 * u);
  }
}

export function paintScenery(ctx, L, level, seed, theme, puddles = []) {
  const { u, vw, vh } = L;
  const rand = mulberry32(seed * 7919 + 13);

  // --- grass ---
  ctx.fillStyle = theme.grass;
  ctx.fillRect(0, 0, vw, vh);
  ctx.fillStyle = theme.stripe;
  const band = 1.6 * u;
  for (let x = -vh; x < vw + band; x += band * 2) {
    ctx.beginPath();
    ctx.moveTo(x, 0); ctx.lineTo(x + band, 0); ctx.lineTo(x + band + vh * 0.5, vh); ctx.lineTo(x + vh * 0.5, vh);
    ctx.closePath();
    ctx.fill();
  }
  const blots = Math.round((vw * vh) / (u * u * 9));
  for (let i = 0; i < blots; i++) {
    ctx.fillStyle = theme.blots[rand() < 0.5 ? 0 : 1];
    ctx.beginPath();
    ctx.ellipse(rand() * vw, rand() * vh, (0.6 + rand() * 1.8) * u, (0.3 + rand() * 0.8) * u, rand() * 3, 0, 6.2832);
    ctx.fill();
  }
  const flowers = Math.round((vw * vh) / (u * u * 2.2));
  for (let i = 0; i < flowers; i++) {
    const x = rand() * vw, y = rand() * vh;
    const t = rand();
    const pickCol = rand();
    if (t >= theme.flowerRate) {
      // grass tuft
      ctx.strokeStyle = theme.tuft;
      ctx.lineWidth = Math.max(1, u * 0.03);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - u * 0.06, y); ctx.lineTo(x - u * 0.09, y - u * 0.1);
      ctx.moveTo(x, y); ctx.lineTo(x, y - u * 0.14);
      ctx.moveTo(x + u * 0.06, y); ctx.lineTo(x + u * 0.09, y - u * 0.1);
      ctx.stroke();
    } else if (theme.litter) {
      // fallen leaf
      ctx.fillStyle = theme.flowers[Math.floor(pickCol * theme.flowers.length)];
      ctx.beginPath();
      ctx.ellipse(x, y, u * 0.07, u * 0.035, pickCol * 6, 0, 6.2832);
      ctx.fill();
    } else {
      ctx.fillStyle = theme.flowers[Math.floor(pickCol * theme.flowers.length)];
      const pr = u * 0.035;
      for (let k = 0; k < 4; k++) {
        ctx.beginPath();
        ctx.arc(x + Math.cos(k * 1.57) * pr, y + Math.sin(k * 1.57) * pr, pr, 0, 6.2832);
        ctx.fill();
      }
      ctx.fillStyle = '#ffb400';
      ctx.beginPath(); ctx.arc(x, y, pr * 0.7, 0, 6.2832); ctx.fill();
    }
  }

  // --- kerbs (drawn as a slightly larger shape underneath the tarmac) ---
  const k = 0.09 * u;
  const cr = 0.75 * u;
  ctx.fillStyle = '#d8d2c2';
  ctx.fillRect(0, L.streetY0, vw, L.streetY1 - L.streetY0 + k);
  D.rr(ctx, L.ringX0 - k, L.streetY0, L.ringX1 - L.ringX0 + 2 * k, L.ringY1 - L.streetY0 + k, cr + k);
  ctx.fill();
  ctx.fillStyle = 'rgba(20,30,40,0.14)';
  D.rr(ctx, L.ringX0 - k, L.streetY0 + k * 0.6, L.ringX1 - L.ringX0 + 2 * k, L.ringY1 - L.streetY0 + k, cr + k);
  ctx.fill();
  ctx.fillRect(0, L.streetY1 + k, vw, k * 0.6);

  // --- tarmac ---
  const tarmac = '#5e6474';
  ctx.fillStyle = tarmac;
  ctx.fillRect(0, L.streetY0, vw, L.streetY1 - L.streetY0);
  D.rr(ctx, L.ringX0, L.streetY0 - cr, L.ringX1 - L.ringX0, L.ringY1 - L.streetY0 + cr, cr);
  ctx.fill();
  // speckle
  const specks = Math.round(((L.ringX1 - L.ringX0) * (L.ringY1 - L.streetY0)) / (u * u) * 5);
  for (let i = 0; i < specks; i++) {
    ctx.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)';
    const x = L.ringX0 + rand() * (L.ringX1 - L.ringX0), y = L.streetY0 + rand() * (L.ringY1 - L.streetY0);
    ctx.fillRect(x, y, u * 0.04, u * 0.04);
  }

  // --- pavement ---
  ctx.fillStyle = '#e9e2d2';
  ctx.fillRect(0, L.paveY0, vw, L.paveY1 - L.paveY0);
  ctx.strokeStyle = 'rgba(120,105,80,0.13)';
  ctx.lineWidth = Math.max(1, u * 0.02);
  ctx.beginPath();
  const tile = 0.6125 * u;
  for (let y = L.paveY0 + tile; y < L.paveY1 - 2; y += tile) { ctx.moveTo(0, y); ctx.lineTo(vw, y); }
  let row = 0;
  for (let y = L.paveY0; y < L.paveY1 - 2; y += tile, row++) {
    for (let x = (L.cx % (tile * 2)) - tile * 2 + (row % 2 ? tile : 0); x < vw; x += tile * 2) {
      ctx.moveTo(x, y); ctx.lineTo(x, Math.min(y + tile, L.paveY1));
    }
  }
  ctx.stroke();
  // kerb stone along the street
  ctx.fillStyle = '#cfc8b6';
  ctx.fillRect(0, L.paveY1 - 0.11 * u, vw, 0.11 * u);
  ctx.fillStyle = 'rgba(60,50,40,0.25)';
  ctx.fillRect(0, L.paveY1 - 0.015 * u, vw, 0.03 * u);
  // back edge
  ctx.fillStyle = 'rgba(60,50,40,0.18)';
  ctx.fillRect(0, L.paveY0, vw, 0.05 * u);

  // queue lane: a slightly darker strip, so pale colours such as yellow stand out on it
  const q = L.q;
  ctx.strokeStyle = 'rgba(92,100,128,0.2)';
  ctx.lineWidth = 0.56 * q;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(vw + q, L.qYB);
  ctx.lineTo(L.qXL, L.qYB);
  ctx.arc(L.qXL, (L.qYA + L.qYB) / 2, L.qR, -Math.PI / 2, Math.PI / 2, true);
  ctx.lineTo(L.qXF, L.qYA);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = Math.max(1, 0.035 * q);
  for (let x = L.qXL + 0.5 * q; x < vw; x += 1.1 * q) {
    ctx.beginPath();
    ctx.moveTo(x + 0.08 * q, L.qYB - 0.1 * q); ctx.lineTo(x - 0.04 * q, L.qYB); ctx.lineTo(x + 0.08 * q, L.qYB + 0.1 * q);
    ctx.stroke();
  }
  for (let x = L.qXL + 0.8 * q; x < L.qXF - 0.7 * q; x += 1.1 * q) {
    ctx.beginPath();
    ctx.moveTo(x - 0.08 * q, L.qYA - 0.1 * q); ctx.lineTo(x + 0.04 * q, L.qYA); ctx.lineTo(x - 0.08 * q, L.qYA + 0.1 * q);
    ctx.stroke();
  }
  // boarding spot
  ctx.fillStyle = 'rgba(255,196,0,0.35)';
  ctx.beginPath(); ctx.arc(L.qXF, L.qYA, 0.3 * q, 0, 6.2832); ctx.fill();
  ctx.strokeStyle = '#ffc400';
  ctx.lineWidth = 0.06 * q;
  ctx.beginPath(); ctx.arc(L.qXF, L.qYA, 0.3 * q, 0, 6.2832); ctx.stroke();

  // --- street markings ---
  ctx.fillStyle = 'rgba(255,255,255,0.32)';
  for (let x = L.cx % (3.2 * u) - 3.2 * u; x < vw + u; x += 3.2 * u) {
    if (x > L.ringX0 - 0.6 * u && x < L.ringX1 + 0.6 * u) continue;
    arrowMark(ctx, x, L.yS, 0, 0.3 * u);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(0, L.streetY0 + 0.08 * u, vw, 0.035 * u);

  // --- bays ---
  const bw = M.bayW * u;
  for (let i = 0; i < L.B; i++) {
    const bx = L.bays[i].x;
    ctx.fillStyle = 'rgba(22,26,44,0.2)';
    D.rr(ctx, bx - bw / 2 + 0.07 * u, L.bayY0 + 0.1 * u, bw - 0.14 * u, L.bayD * u - 0.2 * u, 0.16 * u);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 0.045 * u;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.font = `600 ${0.42 * u}px Fredoka, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), bx, L.bayY1 - 0.48 * u);
  }

  // --- ring road markings ---
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 0.04 * u;
  ctx.setLineDash([0.32 * u, 0.3 * u]);
  ctx.beginPath();
  ctx.moveTo(L.ringX0 + 0.5 * u, L.yT); ctx.lineTo(L.ringX1 - 0.5 * u, L.yT);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,255,255,0.2)';
  for (let y = L.lotY + 1.0 * u; y < L.lotY1 - 0.3 * u; y += 2.4 * u) {
    arrowMark(ctx, L.xL, y, -Math.PI / 2, 0.26 * u);
    arrowMark(ctx, L.xR, y, -Math.PI / 2, 0.26 * u);
  }
  arrowMark(ctx, L.lotX + 0.8 * u, L.yB, Math.PI, 0.26 * u);
  arrowMark(ctx, L.lotX1 - 0.8 * u, L.yB, 0, 0.26 * u);

  // --- puddles ---
  for (const p of puddles) {
    const lx = p.x + Math.cos(p.lobe) * p.rx * 0.55, ly = p.y + Math.sin(p.lobe) * p.ry * 0.5;
    const shape = (grow) => {
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, p.rx + grow, p.ry + grow, 0, 0, 6.2832);
      ctx.ellipse(lx, ly, p.rx * 0.62 + grow, p.ry * 0.7 + grow, 0, 0, 6.2832);
    };
    ctx.fillStyle = 'rgba(20,28,50,0.22)';
    shape(0.035 * u); ctx.fill();
    ctx.fillStyle = 'rgba(134,170,214,0.5)';
    shape(0); ctx.fill();
    // a streak of reflected sky
    ctx.fillStyle = 'rgba(225,238,255,0.4)';
    ctx.beginPath();
    ctx.ellipse(p.x - p.rx * 0.25, p.y - p.ry * 0.3, p.rx * 0.4, p.ry * 0.22, -0.2, 0, 6.2832);
    ctx.fill();
  }

  // --- the lot ---
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  D.rr(ctx, L.lotX - 0.05 * u, L.lotY - 0.05 * u, L.W * u + 0.1 * u, L.H * u + 0.1 * u, 0.2 * u);
  ctx.fill();
  ctx.fillStyle = '#4b5160';
  D.rr(ctx, L.lotX, L.lotY, L.W * u, L.H * u, 0.16 * u);
  ctx.fill();
  for (let y = 0; y < L.H; y++) {
    for (let x = 0; x < L.W; x++) {
      ctx.fillStyle = (x + y) % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(255,255,255,0.065)';
      D.rr(ctx, L.lotX + x * u + 0.05 * u, L.lotY + y * u + 0.05 * u, 0.9 * u, 0.9 * u, 0.14 * u);
      ctx.fill();
    }
  }

  // "Keep clear" boxes in front of each garage door.
  for (const g of level.garages || []) {
    const lane = garageLane(g, L.W, L.H);
    if (!lane.length) continue;
    const x0 = Math.min(...lane.map((c) => c[0])), x1 = Math.max(...lane.map((c) => c[0]));
    const y0 = Math.min(...lane.map((c) => c[1])), y1 = Math.max(...lane.map((c) => c[1]));
    const bx = L.lotX + x0 * u + 0.07 * u, by = L.lotY + y0 * u + 0.07 * u;
    const bw2 = (x1 - x0 + 1) * u - 0.14 * u, bh = (y1 - y0 + 1) * u - 0.14 * u;
    ctx.save();
    D.rr(ctx, bx, by, bw2, bh, 0.12 * u);
    ctx.fillStyle = 'rgba(255,205,40,0.1)';
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,205,40,0.5)';
    ctx.lineWidth = Math.max(1, 0.035 * u);
    ctx.beginPath();
    for (let d = -bh; d < bw2 + bh; d += 0.3 * u) {
      ctx.moveTo(bx + d, by); ctx.lineTo(bx + d + bh, by + bh);
      ctx.moveTo(bx + d + bh, by); ctx.lineTo(bx + d, by + bh);
    }
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,205,40,0.75)';
    ctx.lineWidth = Math.max(1, 0.05 * u);
    D.rr(ctx, bx, by, bw2, bh, 0.12 * u);
    ctx.stroke();
  }

  // --- landmarks and duck paths (their own random numbers, so nothing else shifts) ---
  const frand = mulberry32(seed * 6151 + 101);
  for (const f of level.features || []) {
    const paint = f.kind === 'pond' ? paintPond : paintGarden;
    paint(ctx, L.lotX + f.x * u, L.lotY + f.y * u, f.w * u, f.h * u, u, theme, frand);
  }
  for (const d of level.ducks || []) paintDuckPath(ctx, L.lotX, L.lotY, d.path, u, theme);

  // --- hedge and street furniture behind the queue ---
  for (let x = (L.cx % (0.85 * u)) - u; x < vw + u; x += 0.85 * u) {
    D.drawBush(ctx, x + (rand() - 0.5) * 0.2 * u, L.paveY0 - 0.02 * u + (rand() - 0.5) * 0.08 * u, (0.42 + rand() * 0.1) * u, theme.bushes[rand() < 0.5 ? 1 : 0]);
  }
  D.drawLamp(ctx, L.ringX0 + 0.1 * u, L.paveY0 + 0.5 * u, u);
  D.drawLamp(ctx, L.ringX1 - 0.1 * u, L.paveY0 + 0.5 * u, u);
  D.drawBench(ctx, L.cx, L.paveY0 + 0.52 * u, u);
  // Kept short so it never hides anyone standing in the back row.
  D.drawBusStopSign(ctx, Math.min(L.qXF + 0.64 * L.q, vw - 0.24 * L.q), L.qYA + 0.2 * L.q, L.q * 0.7);

  // Overcast light on the scenery only: vehicles and passengers keep their full colour, so the
  // puzzle stays just as readable in a storm.
  if (theme.tint) {
    ctx.fillStyle = theme.tint;
    ctx.fillRect(0, 0, vw, vh);
  }

  // Painted bays are part of the puzzle, so they go on after the weather and keep their colour.
  if (level.bayColor) {
    for (let i = 0; i < L.B; i++) {
      const c = level.bayColor[i];
      if (c) paintColourBay(ctx, L.bays[i].x - bw / 2 + 0.07 * u, L.bayY0 + 0.1 * u, bw - 0.14 * u, L.bayD * u - 0.2 * u, u, D.PALETTE[c], String(i + 1));
    }
  }
}

/** Trees and bushes that live on the grass around the car park. */
export function makeProps(L, seed) {
  const { u, vw, vh } = L;
  const rand = mulberry32(seed * 104729 + 7);
  const props = [];
  const grassArea = vw * vh - (L.ringX1 - L.ringX0 + u) * (L.ringY1 - L.paveY0 + u) - Math.max(0, vw - (L.ringX1 - L.ringX0)) * (L.streetY1 - L.paveY0);
  const want = Math.min(34, Math.round(grassArea / (u * u * 7)));
  let guard = 0;
  while (props.length < want && guard++ < 600) {
    const x = rand() * vw, y = L.streetY1 + 0.4 * u + rand() * (vh - L.streetY1);
    const tree = rand() < 0.62;
    const size = tree ? (0.42 + rand() * 0.26) * u : (0.3 + rand() * 0.16) * u;
    const pad = tree ? size * 1.15 : size * 0.9;
    if (x > L.ringX0 - pad && x < L.ringX1 + pad && y < L.ringY1 + pad + (tree ? size * 0.9 : 0)) continue;
    if (y - size * 2 < L.streetY1 + 0.15 * u) continue;
    if (props.some((p) => Math.hypot(p.x - x, p.y - y) < (p.size + size) * 0.95)) continue;
    props.push({ kind: tree ? 'tree' : 'bush', x, y, size, tone: Math.floor(rand() * 3), phase: rand() * 6.28 });
  }
  props.sort((a, b) => a.y - b.y);
  return props;
}
