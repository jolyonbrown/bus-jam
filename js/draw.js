// Drawing primitives: vehicles, passengers, props. Everything is vector art drawn on a 2D canvas.
// Solid objects use "sprite stacking": the same footprint drawn several times, each copy a little
// higher up the screen, which gives a chunky toy-like 3D look that still works at any rotation.

export function mix(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const r = Math.round(((pa >> 16) & 255) * (1 - t) + ((pb >> 16) & 255) * t);
  const g = Math.round(((pa >> 8) & 255) * (1 - t) + ((pb >> 8) & 255) * t);
  const bl = Math.round((pa & 255) * (1 - t) + (pb & 255) * t);
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
}

function makePal(base, name) {
  return {
    name,
    base,
    light: mix(base, '#ffffff', 0.22),
    lighter: mix(base, '#ffffff', 0.5),
    side: mix(base, '#1a1030', 0.28),
    skirt: mix(base, '#141022', 0.55),
    deep: mix(base, '#141022', 0.42),
  };
}

// Chosen to stay apart at small sizes and for colour-deficient eyes, not just to look nice.
// Colours that share a hue family differ in lightness too: deep red / mid orange / pale yellow,
// and dark blue / light purple (to many eyes purple is simply "blue with some red", so with
// equal lightness those two are indistinguishable). tools/palette.py measures every pair under
// simulated protan, deutan and tritan vision; run it before changing any of these.
export const PALETTE = {
  r: makePal('#ee2530', 'Red'),
  b: makePal('#274eea', 'Blue'),
  y: makePal('#ffe433', 'Yellow'),
  g: makePal('#35a67d', 'Green'),
  p: makePal('#c773f3', 'Purple'),
  o: makePal('#f99d2e', 'Orange'),
  c: makePal('#50e0f2', 'Cyan'),
};
export const COVER = makePal('#aeb6c4', 'Mystery');
/** How a passenger looks while their colour is still hidden. */
export const HIDDEN_LOOK = { skin: '#d5dae3', hair: '#8d95a6', style: 0, phase: 0 };

const GLASS = '#26344d';
const GLASS_LIGHT = '#5f83b3';
const TYRE = '#22252d';

export function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function flashed(pal, f) {
  return {
    base: mix(pal.base, '#ffffff', f), light: mix(pal.light, '#ffffff', f), lighter: mix(pal.lighter, '#ffffff', f),
    side: mix(pal.side, '#ffffff', f * 0.8), skirt: mix(pal.skirt, '#ffffff', f * 0.5), deep: mix(pal.deep, '#ffffff', f * 0.7),
  };
}

// Geometry per vehicle length, in cell units. x runs along the vehicle (front is +x).
// glass/roof are [rearX, frontX, halfWidth, cornerRadius].
const GEO = {
  1: {
    L: 0.78, W: 0.64, r: 0.22, body: 4, cab: 4,
    glass: [-0.31, 0.2, 0.265, 0.17], roof: [-0.25, 0.08, 0.232, 0.13],
    pips: [[-0.085, -0.105], [-0.085, 0.105]], pipR: 0.086,
    arrow: [0.285, 0.055], wheels: [-0.18, 0.2], wheelLen: 0.2,
  },
  2: {
    L: 1.78, W: 0.66, r: 0.17, body: 4, cab: 5,
    glass: [-0.62, 0.42, 0.275, 0.13], roof: [-0.5, 0.2, 0.245, 0.1],
    pips: [[0.02, -0.117], [0.02, 0.117], [-0.31, -0.117], [-0.31, 0.117]], pipR: 0.096,
    arrow: [0.63, 0.1], wheels: [-0.52, 0.55], wheelLen: 0.3,
  },
  3: {
    L: 2.8, W: 0.72, r: 0.13, body: 6, cab: 6, stripe: 4,
    glass: [-1.35, 1.32, 0.325, 0.1], roof: [-1.29, 1.08, 0.295, 0.09],
    pips: [[0.36, -0.14], [0.36, 0.14], [-0.2, -0.14], [-0.2, 0.14], [-0.76, -0.14], [-0.76, 0.14]], pipR: 0.108,
    arrow: [0.83, 0.1], wheels: [-0.85, 0.92], wheelLen: 0.34,
  },
  4: {
    L: 3.8, W: 0.74, r: 0.15, body: 6, cab: 7, stripe: 4,
    glass: [-1.85, 1.82, 0.335, 0.1], roof: [-1.79, 1.56, 0.305, 0.09],
    pips: [[0.82, -0.145], [0.82, 0.145], [0.26, -0.145], [0.26, 0.145], [-0.3, -0.145], [-0.3, 0.145], [-0.86, -0.145], [-0.86, 0.145]], pipR: 0.108,
    arrow: [1.29, 0.1], wheels: [-1.4, -1.02, 1.38], wheelLen: 0.34,
    // Luggage pod on the back of the roof marks it out as a coach rather than a long bus.
    pod: [-1.68, -1.22],
  },
};

export const STACK_STEP = 0.03;
export function vehicleGeo(len) { return GEO[len]; }
export function vehicleHeight(len) { const g = GEO[len]; return (g.body + g.cab + 1) * STACK_STEP; }

/** Position (in cell units, vehicle-local) of seat number i. */
export function seatLocal(len, i) { return GEO[len].pips[i]; }

/**
 * Two-tone vehicles. The two colours run side by side down the vehicle, so their passengers sit
 * next to each other: the second colour has one seat in each row, along one side, starting from
 * the front row. (A bus has four seats for its first colour and two for its second, so its back
 * row is all first colour.)
 */
export function firstSeatCount(len) { return 2 * Math.ceil(len / 2); }
export function secondSeat(len, i) { return i % 2 === 1 && (i >> 1) < 2 * len - firstSeatCount(len); }
/**
 * Which seat a boarding passenger takes. The rules number a vehicle's places with the first
 * colour's before the second colour's; this turns that number into a seat on the vehicle.
 */
export function seatFor(len, slot, twoTone) {
  if (!twoTone) return slot;
  const n1 = firstSeatCount(len), second = slot >= n1;
  let k = second ? slot - n1 : slot;
  for (let i = 0; i < 2 * len; i++) if (secondSeat(len, i) === second && k-- === 0) return i;
  return slot;
}
/** How far back along the vehicle the second colour's side reaches (cell units, front is +x). */
function secondFrom(len) {
  const pips = GEO[len].pips, rows = 2 * len - firstSeatCount(len); // one of its seats per row
  return rows >= len ? -GEO[len].L / 2 : (pips[2 * rows - 1][0] + pips[2 * rows][0]) / 2;
}
const BAND = 0.03; // half the width of the cream band between the two colours

/** Paint the second colour's part of a rounded panel: the +y side, from x = from forwards. */
function secondSide(ctx, x, y, w, h, r, from, colour, band) {
  ctx.save();
  rr(ctx, x, y, w, h, r);
  ctx.clip();
  const x0 = Math.max(x, from);
  ctx.fillStyle = colour;
  ctx.fillRect(x0, 0, x + w - x0, y + h);
  if (band) {
    ctx.fillStyle = band;
    ctx.fillRect(x0 - (from > x ? BAND : 0), -BAND, x + w - x0 + BAND, BAND * 2);
    if (from > x) ctx.fillRect(from - BAND, 0, BAND * 2, y + h);
  }
  ctx.restore();
}

function chevron(ctx, x, s, lw, colour, alpha) {
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = colour;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x - s * 0.55, -s);
  ctx.lineTo(x + s * 0.55, 0);
  ctx.lineTo(x - s * 0.55, s);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/**
 * Draw a vehicle. v: { len, pal, x, y, ang, u, sx, sy, elev, seats:[{look,pop}], arrow, cover, flash }
 * A two-tone vehicle also has pal2: the colour of its second side and the seats along it.
 */
export function drawVehicle(ctx, v) {
  const g = GEO[v.len];
  const u = v.u;
  const step = u * STACK_STEP;
  let pal = v.cover ? COVER : v.pal;
  let pal2 = v.cover || v.len < 2 ? null : v.pal2 || null;
  if (v.flash > 0.01) {
    const f = Math.min(1, v.flash);
    pal = flashed(pal, f);
    if (pal2) pal2 = flashed(pal2, f);
  }
  const from2 = pal2 ? secondFrom(v.len) : 0;
  const sx = (v.sx || 1) * u, sy = (v.sy || 1) * u;
  const hl = g.L / 2, hw = g.W / 2;
  const top = g.body + g.cab + 1;
  const elev = v.elev || 0;

  // Ground shadow
  ctx.save();
  ctx.translate(v.x + u * 0.05, v.y + u * 0.09);
  ctx.rotate(v.ang);
  ctx.scale(sx, sy);
  ctx.fillStyle = 'rgba(10,14,30,0.26)';
  rr(ctx, -hl - 0.02, -hw - 0.02, g.L + 0.04, g.W + 0.04, g.r + 0.02);
  ctx.fill();
  ctx.restore();

  for (let k = 0; k <= top; k++) {
    ctx.save();
    ctx.translate(v.x, v.y - elev - k * step);
    ctx.rotate(v.ang);
    ctx.scale(sx, sy);

    if (k <= 1) {
      ctx.fillStyle = TYRE;
      for (const wx of g.wheels) {
        for (const side of [-1, 1]) {
          rr(ctx, wx - g.wheelLen / 2, side * (hw + 0.035) - 0.07, g.wheelLen, 0.14, 0.05);
          ctx.fill();
        }
      }
    }

    if (k >= 1 && k <= g.body) {
      const isTop = k === g.body;
      ctx.fillStyle = isTop ? pal.base : k === 1 ? pal.skirt : (g.stripe === k ? '#f4f1e6' : pal.side);
      rr(ctx, -hl, -hw, g.L, g.W, g.r);
      ctx.fill();
      if (pal2 && g.stripe !== k) {
        // One side in the second colour, with a cream band where the two meet.
        secondSide(ctx, -hl, -hw, g.L, g.W, g.r, from2, isTop ? pal2.base : k === 1 ? pal2.skirt : pal2.side, k < 2 ? null : isTop ? '#fffdf4' : '#e6e1d2');
      }
      if (k >= 2) {
        // Lights are painted on every body layer so they show on the visible flank too.
        ctx.fillStyle = isTop ? '#fff6c9' : '#ffe58a';
        for (const side of [-1, 1]) {
          rr(ctx, hl - 0.085, side * (hw - 0.17) - 0.075, 0.085, 0.15, 0.035);
          ctx.fill();
        }
        ctx.fillStyle = isTop ? '#ff6b6b' : '#d83a3a';
        for (const side of [-1, 1]) {
          rr(ctx, -hl, side * (hw - 0.15) - 0.065, 0.06, 0.13, 0.03);
          ctx.fill();
        }
      }
      if (isTop) {
        // Soft sheen along the bonnet edge.
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = pal.light;
        rr(ctx, -hl + 0.1, -hw + 0.05, g.L - 0.2, 0.07, 0.035);
        ctx.fill();
        ctx.globalAlpha = 1;
        if (v.len < 3 && !v.cover) chevron(ctx, g.arrow[0], g.arrow[1], v.len === 1 ? 0.045 : 0.06, '#ffffff', 0.35 + 0.65 * (v.arrow ?? 1));
      }
    } else if (k > g.body && k < top) {
      const [x0, x1, ghw, gr] = g.glass;
      ctx.fillStyle = GLASS;
      rr(ctx, x0, -ghw, x1 - x0, ghw * 2, gr);
      ctx.fill();
      if (k === top - 1) {
        // Windscreen glint
        ctx.fillStyle = GLASS_LIGHT;
        ctx.globalAlpha = 0.75;
        rr(ctx, g.roof[1] + 0.03, -ghw + 0.05, x1 - g.roof[1] - 0.07, ghw * 0.8, 0.04);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    } else if (k === top) {
      const [x0, x1, rhw, rad] = g.roof;
      ctx.fillStyle = pal.light;
      rr(ctx, x0, -rhw, x1 - x0, rhw * 2, rad);
      ctx.fill();
      if (pal2) secondSide(ctx, x0, -rhw, x1 - x0, rhw * 2, rad, from2, pal2.light, '#fffdf4');
      ctx.fillStyle = pal.lighter;
      ctx.globalAlpha = 0.5;
      rr(ctx, x0 + 0.05, -rhw + 0.035, x1 - x0 - 0.1, 0.05, 0.025);
      ctx.fill();
      ctx.globalAlpha = 1;
      if (v.cover) {
        // Dust sheet: a couple of creases and a big question mark, kept upright.
        ctx.strokeStyle = 'rgba(70,80,100,0.35)';
        ctx.lineWidth = 0.02;
        ctx.beginPath();
        ctx.moveTo(x0 + 0.1, -rhw + 0.05); ctx.lineTo(x0 + 0.22, rhw - 0.05);
        ctx.moveTo(x1 - 0.12, -rhw + 0.05); ctx.lineTo(x1 - 0.2, rhw - 0.05);
        ctx.stroke();
        ctx.rotate(-v.ang);
        ctx.fillStyle = '#4c566b';
        ctx.font = `700 ${v.len === 1 ? 0.3 : 0.4}px Fredoka, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const c = Math.cos(v.ang), s = Math.sin(v.ang);
        const mx = (x0 + x1) / 2;
        ctx.fillText('?', mx * c, mx * s + 0.02);
      } else {
        const seats = v.seats || [];
        for (let i = 0; i < g.pips.length; i++) {
          const [px, py] = g.pips[i];
          const seat = seats[i];
          ctx.fillStyle = pal2 && secondSeat(v.len, i) ? pal2.deep : pal.deep;
          ctx.beginPath(); ctx.arc(px, py, g.pipR, 0, 6.2832); ctx.fill();
          if (seat) {
            const pop = seat.pop ?? 1;
            ctx.fillStyle = '#ffffff';
            ctx.beginPath(); ctx.arc(px, py, g.pipR * 1.06 * pop, 0, 6.2832); ctx.fill();
            ctx.fillStyle = seat.look.skin;
            ctx.beginPath(); ctx.arc(px, py, g.pipR * 0.86 * pop, 0, 6.2832); ctx.fill();
            // Hair: a cap on the side of the head facing away from the camera (screen-up).
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(-v.ang);
            ctx.fillStyle = seat.look.hair;
            ctx.beginPath();
            ctx.arc(0, 0, g.pipR * 0.86 * pop, Math.PI * 1.08, Math.PI * 1.92);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          } else {
            ctx.fillStyle = 'rgba(255,255,255,0.16)';
            ctx.beginPath(); ctx.arc(px, py, g.pipR * 0.55, 0, 6.2832); ctx.fill();
          }
        }
        if (g.pod) {
          ctx.fillStyle = pal.lighter;
          rr(ctx, g.pod[0], -rhw + 0.07, g.pod[1] - g.pod[0], rhw * 2 - 0.14, 0.07);
          ctx.fill();
          if (pal2) secondSide(ctx, g.pod[0], -rhw + 0.07, g.pod[1] - g.pod[0], rhw * 2 - 0.14, 0.07, from2, pal2.lighter, null);
          ctx.strokeStyle = pal.side;
          ctx.lineWidth = 0.022;
          ctx.beginPath();
          ctx.moveTo((g.pod[0] + g.pod[1]) / 2, -rhw + 0.11); ctx.lineTo((g.pod[0] + g.pod[1]) / 2, rhw - 0.11);
          ctx.stroke();
        }
        if (v.len >= 3) chevron(ctx, g.arrow[0], g.arrow[1], 0.06, '#ffffff', 0.35 + 0.65 * (v.arrow ?? 1));
      }
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------------------------
// Passengers
// ---------------------------------------------------------------------------------------------
const SKINS = ['#ffe0c2', '#f6cba0', '#e0a878', '#b97d54', '#8a5a3c', '#fbd4b4'];
const HAIRS = ['#2c2530', '#5a3a26', '#8c5a2e', '#d9a441', '#b5462f', '#e6e1d8', '#3b3f58'];

export function makeLook(i) {
  // Small deterministic hash so the crowd looks the same on every run of a level.
  let h = (i + 1) * 2654435761 >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
  h >>>= 0; // keep it unsigned so the modulo below can never go negative
  return {
    skin: SKINS[h % SKINS.length],
    hair: HAIRS[(h >>> 5) % HAIRS.length],
    style: (h >>> 10) % 5 % 4,
    phase: ((h >>> 14) % 100) / 100,
    shades: (h >>> 21) % 100 < 40, // wears sunglasses when the sun is out
  };
}

/**
 * Draw a passenger standing at (x, y) (feet position). r is the body radius in pixels.
 * o: { pal, look, air (height above ground in px), squash, scale, mood, wear }
 * wear dresses them for the weather: 'umbrella', 'scarf' or 'shades'.
 */
export function drawPerson(ctx, x, y, r, o) {
  const scale = o.scale ?? 1;
  const air = o.air || 0;
  const sq = o.squash ?? 1;
  const pal = o.pal;
  const look = o.look;
  if (!o.noShadow) {
    // Shadow shrinks as the passenger jumps.
    const sh = Math.max(0.35, 1 - air / (r * 9));
    ctx.fillStyle = `rgba(10,14,30,${0.24 * sh})`;
    ctx.beginPath();
    ctx.ellipse(x, y + r * 0.28, r * 1.0 * sh * scale, r * 0.42 * sh * scale, 0, 0, 6.2832);
    ctx.fill();
  }

  ctx.save();
  ctx.translate(x, y - air);
  ctx.scale(scale * (2 - sq), scale * sq);
  const up = o.mood === 'happy';

  // Long hair sits behind everything else.
  const hy = -r * 1.78, hr = r * 0.82;
  if (look.style === 1) {
    ctx.fillStyle = look.hair;
    ctx.beginPath(); ctx.arc(0, hy + hr * 0.2, hr * 1.14, 0, 6.2832); ctx.fill();
  }
  // Body: a rounded peg with a darker rim along the bottom.
  ctx.fillStyle = pal.side;
  rr(ctx, -r, -r * 1.3, r * 2, r * 1.74, r * 0.9); ctx.fill();
  ctx.fillStyle = pal.base;
  rr(ctx, -r, -r * 1.3, r * 2, r * 1.5, r * 0.9); ctx.fill();
  ctx.fillStyle = pal.light;
  ctx.globalAlpha = 0.7;
  rr(ctx, -r * 0.66, -r * 0.82, r * 0.3, r * 0.7, r * 0.15); ctx.fill();
  ctx.globalAlpha = 1;
  // Hands: by the sides, or thrown in the air mid-jump.
  ctx.fillStyle = look.skin;
  const hx = r * (up ? 1.12 : 1.0), hdy = up ? -r * 1.42 : -r * 0.42;
  ctx.beginPath(); ctx.arc(-hx, hdy, r * 0.24, 0, 6.2832); ctx.fill();
  ctx.beginPath(); ctx.arc(hx, hdy, r * 0.24, 0, 6.2832); ctx.fill();

  // Head
  ctx.fillStyle = 'rgba(10,14,30,0.16)';
  ctx.beginPath(); ctx.ellipse(0, -r * 1.02, hr * 0.78, hr * 0.26, 0, 0, 6.2832); ctx.fill();
  ctx.fillStyle = look.skin;
  ctx.beginPath(); ctx.arc(0, hy, hr, 0, 6.2832); ctx.fill();
  // Hair / hat — always leaves the face clear.
  const st = look.style;
  if (st === 3) {
    ctx.fillStyle = pal.deep;
    ctx.beginPath(); ctx.arc(0, hy - hr * 0.12, hr * 1.04, Math.PI, 0); ctx.closePath(); ctx.fill();
    rr(ctx, -hr * 1.3, hy - hr * 0.26, hr * 1.5, hr * 0.26, hr * 0.13); ctx.fill();
    ctx.fillStyle = pal.light;
    ctx.beginPath(); ctx.arc(0, hy - hr * 1.12, hr * 0.14, 0, 6.2832); ctx.fill();
  } else {
    ctx.fillStyle = look.hair;
    ctx.beginPath();
    ctx.arc(0, hy, hr * 1.04, Math.PI * 1.04, Math.PI * 1.96);
    ctx.quadraticCurveTo(0, hy - hr * (st === 0 ? 0.5 : 0.1), -hr * 1.03, hy - hr * 0.13);
    ctx.closePath();
    ctx.fill();
    if (st === 2) { ctx.beginPath(); ctx.arc(0, hy - hr * 1.08, hr * 0.4, 0, 6.2832); ctx.fill(); }
  }
  const ey = hy + hr * 0.3;
  if (o.hidden) {
    // Colour under wraps: just a question mark where the face would be.
    ctx.fillStyle = '#4c566b';
    ctx.font = `700 ${hr * 1.5}px Fredoka, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, hy + hr * 0.12);
  } else {
    ctx.fillStyle = '#2a2233';
    ctx.strokeStyle = '#2a2233';
    ctx.lineWidth = Math.max(0.8, hr * 0.13);
    ctx.lineCap = 'round';
    if (o.mood === 'cross') {
      ctx.beginPath();
      ctx.moveTo(-hr * 0.56, ey - hr * 0.22); ctx.lineTo(-hr * 0.2, ey - hr * 0.06);
      ctx.moveTo(hr * 0.56, ey - hr * 0.22); ctx.lineTo(hr * 0.2, ey - hr * 0.06);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(-hr * 0.36, ey + hr * 0.08, hr * 0.11, 0, 6.2832); ctx.fill();
      ctx.beginPath(); ctx.arc(hr * 0.36, ey + hr * 0.08, hr * 0.11, 0, 6.2832); ctx.fill();
      ctx.beginPath(); ctx.arc(0, ey + hr * 0.62, hr * 0.2, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    } else {
      if (o.wear === 'shades' && look.shades) {
        // Sunglasses
        rr(ctx, -hr * 0.66, ey - hr * 0.2, hr * 0.56, hr * 0.4, hr * 0.14); ctx.fill();
        rr(ctx, hr * 0.1, ey - hr * 0.2, hr * 0.56, hr * 0.4, hr * 0.14); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-hr * 0.12, ey - hr * 0.06); ctx.lineTo(hr * 0.12, ey - hr * 0.06); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        rr(ctx, -hr * 0.58, ey - hr * 0.14, hr * 0.2, hr * 0.1, hr * 0.05); ctx.fill();
        rr(ctx, hr * 0.18, ey - hr * 0.14, hr * 0.2, hr * 0.1, hr * 0.05); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(-hr * 0.36, ey, hr * 0.13, 0, 6.2832); ctx.fill();
        ctx.beginPath(); ctx.arc(hr * 0.36, ey, hr * 0.13, 0, 6.2832); ctx.fill();
      }
      ctx.fillStyle = 'rgba(255,120,130,0.4)';
      ctx.beginPath(); ctx.arc(-hr * 0.62, ey + hr * 0.3, hr * 0.17, 0, 6.2832); ctx.fill();
      ctx.beginPath(); ctx.arc(hr * 0.62, ey + hr * 0.3, hr * 0.17, 0, 6.2832); ctx.fill();
      if (up) { ctx.strokeStyle = '#2a2233'; ctx.beginPath(); ctx.arc(0, ey + hr * 0.18, hr * 0.24, Math.PI * 0.12, Math.PI * 0.88); ctx.stroke(); }
    }
  }

  if (o.wear === 'scarf') {
    // A cream scarf, striped in the passenger's own colour so it never muddies who they are.
    ctx.fillStyle = '#fff3dc';
    rr(ctx, -r * 0.84, -r * 1.2, r * 1.68, r * 0.42, r * 0.2); ctx.fill();
    rr(ctx, r * 0.18, -r * 1.02, r * 0.44, r * 0.86, r * 0.14); ctx.fill();
    ctx.fillStyle = pal.deep;
    ctx.fillRect(r * 0.18, -r * 0.52, r * 0.44, r * 0.1);
    ctx.fillRect(r * 0.18, -r * 0.34, r * 0.44, r * 0.1);
    ctx.fillStyle = 'rgba(120,90,50,0.18)';
    ctx.fillRect(-r * 0.84, -r * 0.86, r * 1.68, r * 0.08);
  } else if (o.wear === 'umbrella') {
    // Umbrella in the passenger's colour: handle from the right hand, canopy over the head.
    const cx = r * 0.42, cy = -r * 2.52, rx = r * 1.38, ry = r * 0.92;
    ctx.strokeStyle = '#4a4152';
    ctx.lineWidth = Math.max(1, r * 0.13);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(hx, hdy); ctx.lineTo(cx + r * 0.24, cy); ctx.stroke();
    const canopy = () => {
      ctx.beginPath();
      ctx.moveTo(cx - rx, cy);
      ctx.ellipse(cx, cy, rx, ry, 0, Math.PI, 0);
      // scalloped hem, right to left
      for (let k = 3; k >= 0; k--) {
        const x1 = cx - rx + (rx * 2 * (k + 1)) / 4, x0 = cx - rx + (rx * 2 * k) / 4;
        ctx.quadraticCurveTo((x0 + x1) / 2, cy - r * 0.26, x0, cy);
      }
      ctx.closePath();
    };
    ctx.fillStyle = 'rgba(10,14,30,0.16)';
    ctx.beginPath(); ctx.ellipse(cx, cy + r * 0.16, rx * 0.9, r * 0.2, 0, 0, 6.2832); ctx.fill();
    ctx.fillStyle = pal.base;
    canopy(); ctx.fill();
    // lighter panel and ribs
    ctx.save();
    canopy(); ctx.clip();
    ctx.fillStyle = pal.light;
    ctx.beginPath(); ctx.ellipse(cx - rx * 0.5, cy, rx * 0.36, ry * 1.1, 0, 0, 6.2832); ctx.fill();
    ctx.fillStyle = pal.side;
    ctx.beginPath(); ctx.ellipse(cx + rx * 0.62, cy, rx * 0.3, ry * 1.1, 0, 0, 6.2832); ctx.fill();
    ctx.restore();
    ctx.fillStyle = pal.deep;
    ctx.beginPath(); ctx.arc(cx, cy - ry, r * 0.13, 0, 6.2832); ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------------------------
export function drawCone(ctx, x, y, u) {
  ctx.fillStyle = 'rgba(10,14,30,0.25)';
  rr(ctx, x - u * 0.23, y - u * 0.13, u * 0.52, u * 0.42, u * 0.08); ctx.fill();
  ctx.fillStyle = '#2f333d';
  rr(ctx, x - u * 0.26, y - u * 0.2, u * 0.52, u * 0.42, u * 0.08); ctx.fill();
  ctx.fillStyle = '#ff7a1a';
  rr(ctx, x - u * 0.26, y - u * 0.24, u * 0.52, u * 0.42, u * 0.08); ctx.fill();
  const n = 11;
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const rad = u * (0.19 - 0.14 * t);
    ctx.fillStyle = (t > 0.3 && t < 0.52) || (t > 0.7 && t < 0.84) ? '#fff6ea' : (k === n ? '#ffa457' : '#ff6a13');
    ctx.beginPath();
    ctx.arc(x, y - u * 0.05 - k * u * 0.04, rad, 0, 6.2832);
    ctx.fill();
  }
}

export function drawPlanter(ctx, x, y, u, sway) {
  ctx.fillStyle = 'rgba(10,14,30,0.25)';
  rr(ctx, x - u * 0.33, y - u * 0.2, u * 0.72, u * 0.62, u * 0.1); ctx.fill();
  for (let k = 0; k <= 5; k++) {
    ctx.fillStyle = k === 5 ? '#c98d54' : k % 2 ? '#8a5a34' : '#9c6a3e';
    rr(ctx, x - u * 0.36, y - u * 0.3 - k * u * 0.035, u * 0.72, u * 0.62, u * 0.1); ctx.fill();
  }
  ctx.fillStyle = '#4a3222';
  rr(ctx, x - u * 0.29, y - u * 0.405, u * 0.58, u * 0.47, u * 0.07); ctx.fill();
  const blobs = [[-0.13, -0.02, 0.19], [0.13, 0.0, 0.18], [0, -0.14, 0.2], [0.02, 0.06, 0.16]];
  for (let k = 0; k < 4; k++) {
    for (const [bx, by, br] of blobs) {
      ctx.fillStyle = ['#23803f', '#2e9a4c', '#3db55d', '#58cf74'][k];
      ctx.beginPath();
      ctx.arc(x + bx * u + sway * k * 0.3, y - u * 0.26 + by * u - k * u * 0.055, br * u * (1 - k * 0.14), 0, 6.2832);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#ff8fb8';
  ctx.beginPath(); ctx.arc(x - u * 0.1 + sway, y - u * 0.52, u * 0.045, 0, 6.2832); ctx.fill();
  ctx.fillStyle = '#ffe36e';
  ctx.beginPath(); ctx.arc(x + u * 0.12 + sway, y - u * 0.44, u * 0.04, 0, 6.2832); ctx.fill();
}

export function drawBarrier(ctx, x, y, u) {
  ctx.fillStyle = 'rgba(10,14,30,0.25)';
  rr(ctx, x - u * 0.36, y - u * 0.02, u * 0.8, u * 0.3, u * 0.06); ctx.fill();
  for (let k = 0; k <= 9; k++) {
    const yy = y - u * 0.1 - k * u * 0.035;
    if (k < 9) {
      ctx.fillStyle = k < 2 ? '#5b616e' : '#e9edf2';
      rr(ctx, x - u * 0.4, yy, u * 0.8, u * 0.24, u * 0.06); ctx.fill();
      if (k >= 2) {
        ctx.fillStyle = '#f0463c';
        for (let i = 0; i < 3; i++) ctx.fillRect(x - u * 0.33 + i * u * 0.27, yy, u * 0.13, u * 0.24);
      }
    } else {
      ctx.fillStyle = '#ffffff';
      rr(ctx, x - u * 0.4, yy, u * 0.8, u * 0.24, u * 0.06); ctx.fill();
      ctx.fillStyle = '#ff6b5e';
      for (let i = 0; i < 3; i++) { rr(ctx, x - u * 0.33 + i * u * 0.27, yy + u * 0.02, u * 0.13, u * 0.2, u * 0.02); ctx.fill(); }
    }
  }
  // Warning lamp
  ctx.fillStyle = '#ffb300';
  ctx.beginPath(); ctx.arc(x, y - u * 0.42, u * 0.07, 0, 6.2832); ctx.fill();
  ctx.fillStyle = '#fff3b0';
  ctx.beginPath(); ctx.arc(x - u * 0.02, y - u * 0.44, u * 0.03, 0, 6.2832); ctx.fill();
}

export function drawTree(ctx, x, y, s, sway, shades) {
  ctx.fillStyle = 'rgba(10,14,30,0.2)';
  ctx.beginPath(); ctx.ellipse(x + s * 0.18, y + s * 0.2, s * 0.95, s * 0.6, 0, 0, 6.2832); ctx.fill();
  ctx.fillStyle = '#7a5233';
  rr(ctx, x - s * 0.11, y - s * 0.5, s * 0.22, s * 0.6, s * 0.08); ctx.fill();
  const blobs = [[-0.42, 0.05, 0.56], [0.42, 0.02, 0.56], [0, -0.3, 0.62], [0, 0.18, 0.56]];
  for (let k = 0; k < 4; k++) {
    ctx.fillStyle = shades[k];
    for (const [bx, by, br] of blobs) {
      ctx.beginPath();
      ctx.arc(x + bx * s * (1 - k * 0.12) + sway * (k + 1) * 0.35, y - s * 0.75 + by * s - k * s * 0.2, br * s * (1 - k * 0.16), 0, 6.2832);
      ctx.fill();
    }
  }
}

export function drawBush(ctx, x, y, s, shades) {
  ctx.fillStyle = 'rgba(10,14,30,0.18)';
  ctx.beginPath(); ctx.ellipse(x + s * 0.1, y + s * 0.18, s * 0.9, s * 0.42, 0, 0, 6.2832); ctx.fill();
  const blobs = [[-0.45, 0, 0.42], [0.45, 0.02, 0.4], [0, -0.1, 0.52]];
  for (let k = 0; k < 3; k++) {
    ctx.fillStyle = shades[k];
    for (const [bx, by, br] of blobs) {
      ctx.beginPath();
      ctx.arc(x + bx * s, y + by * s - s * 0.1 - k * s * 0.16, br * s * (1 - k * 0.15), 0, 6.2832);
      ctx.fill();
    }
  }
}

export function drawLamp(ctx, x, y, u) {
  ctx.fillStyle = 'rgba(10,14,30,0.2)';
  ctx.beginPath(); ctx.ellipse(x + u * 0.05, y + u * 0.03, u * 0.14, u * 0.07, 0, 0, 6.2832); ctx.fill();
  ctx.fillStyle = '#4a5162';
  rr(ctx, x - u * 0.035, y - u * 0.75, u * 0.07, u * 0.78, u * 0.03); ctx.fill();
  ctx.fillStyle = '#353b49';
  rr(ctx, x - u * 0.16, y - u * 0.84, u * 0.32, u * 0.12, u * 0.05); ctx.fill();
  ctx.fillStyle = '#fff2b3';
  rr(ctx, x - u * 0.12, y - u * 0.76, u * 0.24, u * 0.05, u * 0.02); ctx.fill();
}

export function drawBusStopSign(ctx, x, y, u) {
  ctx.fillStyle = 'rgba(10,14,30,0.2)';
  ctx.beginPath(); ctx.ellipse(x + u * 0.05, y + u * 0.03, u * 0.14, u * 0.07, 0, 0, 6.2832); ctx.fill();
  ctx.fillStyle = '#596173';
  rr(ctx, x - u * 0.035, y - u * 1.0, u * 0.07, u * 1.02, u * 0.03); ctx.fill();
  ctx.fillStyle = '#1d4fd1';
  rr(ctx, x - u * 0.27, y - u * 1.3, u * 0.54, u * 0.44, u * 0.1); ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = u * 0.035;
  rr(ctx, x - u * 0.215, y - u * 1.245, u * 0.43, u * 0.33, u * 0.07); ctx.stroke();
  // little bus pictogram
  ctx.fillStyle = '#ffffff';
  rr(ctx, x - u * 0.13, y - u * 1.19, u * 0.26, u * 0.19, u * 0.04); ctx.fill();
  ctx.fillStyle = '#1d4fd1';
  rr(ctx, x - u * 0.1, y - u * 1.165, u * 0.2, u * 0.07, u * 0.015); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(x - u * 0.075, y - u * 0.985, u * 0.03, 0, 6.2832); ctx.fill();
  ctx.beginPath(); ctx.arc(x + u * 0.075, y - u * 0.985, u * 0.03, 0, 6.2832); ctx.fill();
}

export function drawBench(ctx, x, y, u) {
  ctx.fillStyle = 'rgba(10,14,30,0.2)';
  rr(ctx, x - u * 0.42, y - u * 0.05, u * 0.9, u * 0.22, u * 0.05); ctx.fill();
  for (let k = 0; k < 4; k++) {
    ctx.fillStyle = k === 3 ? '#c88f58' : '#8d5f39';
    rr(ctx, x - u * 0.45, y - u * 0.16 - k * u * 0.03, u * 0.9, u * 0.22, u * 0.05); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(90,55,30,0.5)';
  ctx.lineWidth = u * 0.02;
  ctx.beginPath();
  ctx.moveTo(x - u * 0.4, y - u * 0.14); ctx.lineTo(x + u * 0.4, y - u * 0.14);
  ctx.stroke();
  for (let k = 0; k < 6; k++) {
    ctx.fillStyle = k === 5 ? '#b57e4a' : '#7c5230';
    rr(ctx, x - u * 0.45, y - u * 0.3 - k * u * 0.03, u * 0.9, u * 0.07, u * 0.03); ctx.fill();
  }
}

/**
 * A little multi-storey that rolls vehicles out one at a time. `stock` lists the palettes still
 * inside, next one first; `ang` is the way its door faces.
 */
export function drawGarage(ctx, x, y, u, ang, stock) {
  const s = 0.43 * u;
  ctx.fillStyle = 'rgba(10,14,30,0.26)';
  rr(ctx, x - s + u * 0.05, y - s + u * 0.1, s * 2, s * 2, u * 0.08); ctx.fill();
  const n = 11;
  for (let k = 0; k <= n; k++) {
    const yy = y - k * u * 0.034;
    // Alternating floors with dark open decks between them.
    ctx.fillStyle = k === n ? '#e8ebf2' : (k % 4 === 2 || k % 4 === 3) ? '#3a4152' : '#c3c9d6';
    rr(ctx, x - s, yy - s, s * 2, s * 2, u * 0.08); ctx.fill();
  }
  const top = y - n * u * 0.034;
  ctx.fillStyle = '#2b4fd6';
  rr(ctx, x - s * 0.82, top - s * 0.82, s * 1.64, s * 1.64, u * 0.06); ctx.fill();
  // Door arrow
  ctx.save();
  ctx.translate(x, top);
  ctx.rotate(ang);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(s * 0.76, 0); ctx.lineTo(s * 0.42, -s * 0.3); ctx.lineTo(s * 0.42, s * 0.3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  // What is still inside: next out is the big dot.
  if (stock.length) {
    // Dots run across the roof, nudged away from the door so the arrow stays visible.
    const horizDoor = Math.abs(Math.cos(ang)) > 0.5;
    const ox = x - Math.cos(ang) * s * 0.2, oy = top - Math.sin(ang) * s * 0.2;
    const show = stock.slice(0, 3);
    const gap = s * 0.42;
    show.forEach((pal, i) => {
      const r = i === 0 ? s * 0.23 : s * 0.15;
      const t = (i - (show.length - 1) / 2) * gap;
      // Vertical doors get a row, horizontal doors a column, so the arrow is never covered.
      const px = horizDoor ? ox : ox + t, py = horizDoor ? oy + t : oy;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(px, py, r + u * 0.025, 0, 6.2832); ctx.fill();
      ctx.fillStyle = pal.base;
      ctx.beginPath(); ctx.arc(px, py, r, 0, 6.2832); ctx.fill();
    });
    if (stock.length > 3) {
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${s * 0.42}px Fredoka, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('+', x - Math.cos(ang) * s * 0.62, top - Math.sin(ang) * s * 0.62 + s * 0.02);
    }
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `700 ${s * 0.9}px Fredoka, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('P', x - s * 0.12, top + s * 0.05);
  }
}

/** One duck seen from above and a little behind: body, head, beak. `a` is the way it faces. */
function duck(ctx, x, y, s, a, body, shade, lift) {
  const cs = Math.cos(a), sn = Math.sin(a);
  ctx.fillStyle = 'rgba(10,14,30,0.26)';
  ctx.beginPath(); ctx.ellipse(x + s * 0.06, y + s * 0.1, s * 0.56, s * 0.4, a, 0, 6.2832); ctx.fill();
  const yy = y - lift;
  // tail
  ctx.fillStyle = shade;
  ctx.beginPath(); ctx.ellipse(x - cs * s * 0.5, yy - sn * s * 0.5 - s * 0.1, s * 0.22, s * 0.16, a, 0, 6.2832); ctx.fill();
  // body, in two layers for a little height
  ctx.beginPath(); ctx.ellipse(x, yy - s * 0.06, s * 0.54, s * 0.38, a, 0, 6.2832); ctx.fill();
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.ellipse(x, yy - s * 0.2, s * 0.5, s * 0.34, a, 0, 6.2832); ctx.fill();
  // beak, then the head over its root
  const hx = x + cs * s * 0.4, hy = yy + sn * s * 0.4 - s * 0.42;
  ctx.fillStyle = '#f08a1c';
  ctx.beginPath(); ctx.ellipse(hx + cs * s * 0.3, hy + sn * s * 0.3 + s * 0.04, s * 0.17, s * 0.11, a, 0, 6.2832); ctx.fill();
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.arc(hx, hy, s * 0.27, 0, 6.2832); ctx.fill();
  // eyes either side of the head
  ctx.fillStyle = '#23202b';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(hx + cs * s * 0.1 - sn * side * s * 0.17, hy + sn * s * 0.1 + cs * side * s * 0.17, s * 0.055, 0, 6.2832);
    ctx.fill();
  }
}

/**
 * A duck family: mother and ducklings in a tight huddle that fits one space. `ang` is the way
 * they are heading, `walk` (0-1) how hard they are waddling, `hop` a little jump when disturbed.
 */
export function drawDucks(ctx, x, y, u, ang, time, walk, hop = 0) {
  const cs = Math.cos(ang), sn = Math.sin(ang);
  const wag = Math.sin(time * 15) * 0.16 * walk;
  const place = (along, across) => [x + (cs * along - sn * across) * u, y + (sn * along + cs * across) * u * 0.9];
  // Far-side birds first, so nearer ones overlap them.
  const birds = [
    { p: place(-0.37, 0.15), s: 0.2, a: ang - wag * 1.5, body: '#ffd84a', shade: '#dfa81c', ph: 2.1 },
    { p: place(-0.29, -0.15), s: 0.2, a: ang + wag * 1.5, body: '#ffd84a', shade: '#dfa81c', ph: 1.0 },
    { p: place(0.09, 0), s: 0.4, a: ang + wag, body: '#ffffff', shade: '#c3ccdb', ph: 0 },
  ].sort((a, b) => a.p[1] - b.p[1]);
  for (const b of birds) {
    const lift = (Math.abs(Math.sin(time * 15 + b.ph)) * 0.035 * walk + Math.sin(Math.min(1, hop) * Math.PI) * 0.16) * u;
    duck(ctx, b.p[0], b.p[1], b.s * u, b.a, b.body, b.shade, lift);
  }
}

export function drawSnowman(ctx, x, y, u) {
  ctx.fillStyle = 'rgba(10,14,30,0.2)';
  ctx.beginPath(); ctx.ellipse(x + u * 0.06, y + u * 0.05, u * 0.34, u * 0.16, 0, 0, 6.2832); ctx.fill();
  const ball = (cy, r) => {
    ctx.fillStyle = '#c9d8e6';
    ctx.beginPath(); ctx.arc(x, y - cy * u + u * 0.03, r * u, 0, 6.2832); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(x - u * 0.015, y - cy * u, r * u * 0.94, 0, 6.2832); ctx.fill();
  };
  ball(0.2, 0.28);
  ball(0.56, 0.2);
  // scarf, buttons, face, hat
  ctx.fillStyle = '#e23b4a';
  rr(ctx, x - u * 0.19, y - u * 0.46, u * 0.38, u * 0.09, u * 0.04); ctx.fill();
  rr(ctx, x + u * 0.07, y - u * 0.44, u * 0.09, u * 0.2, u * 0.03); ctx.fill();
  ctx.fillStyle = '#2a2d38';
  for (const by of [0.14, 0.27]) { ctx.beginPath(); ctx.arc(x, y - by * u, u * 0.028, 0, 6.2832); ctx.fill(); }
  for (const ex of [-0.07, 0.07]) { ctx.beginPath(); ctx.arc(x + ex * u, y - u * 0.61, u * 0.026, 0, 6.2832); ctx.fill(); }
  ctx.fillStyle = '#f08a1c';
  ctx.beginPath(); ctx.moveTo(x, y - u * 0.58); ctx.lineTo(x + u * 0.16, y - u * 0.54); ctx.lineTo(x, y - u * 0.51); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2a2d38';
  rr(ctx, x - u * 0.2, y - u * 0.77, u * 0.4, u * 0.06, u * 0.03); ctx.fill();
  rr(ctx, x - u * 0.12, y - u * 0.97, u * 0.24, u * 0.22, u * 0.04); ctx.fill();
  ctx.fillStyle = '#e23b4a';
  ctx.fillRect(x - u * 0.12, y - u * 0.83, u * 0.24, u * 0.05);
}

export function drawXmasTree(ctx, x, y, u, time) {
  ctx.fillStyle = 'rgba(10,14,30,0.2)';
  ctx.beginPath(); ctx.ellipse(x + u * 0.08, y + u * 0.05, u * 0.42, u * 0.18, 0, 0, 6.2832); ctx.fill();
  ctx.fillStyle = '#7a5233';
  rr(ctx, x - u * 0.07, y - u * 0.16, u * 0.14, u * 0.2, u * 0.04); ctx.fill();
  const tiers = [[0.1, 0.4, '#1d6a44'], [0.36, 0.33, '#22794e'], [0.6, 0.26, '#288858'], [0.82, 0.18, '#2f9a64']];
  for (const [base, half, colour] of tiers) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(x - half * u, y - base * u); ctx.lineTo(x + half * u, y - base * u); ctx.lineTo(x, y - (base + 0.42) * u);
    ctx.closePath();
    ctx.fill();
    // a dusting of snow along each tier
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    rr(ctx, x - half * u * 0.8, y - base * u - u * 0.035, half * u * 1.6, u * 0.05, u * 0.025); ctx.fill();
  }
  const lights = [[-0.2, 0.2, '#ffd21f'], [0.16, 0.26, '#ff5a6a'], [-0.06, 0.46, '#58c7ff'], [0.14, 0.52, '#ffd21f'], [-0.12, 0.7, '#ff5a6a'], [0.05, 0.88, '#58c7ff']];
  lights.forEach(([lx, ly, colour], i) => {
    const glow = 0.6 + 0.4 * Math.sin(time * 3 + i * 1.7);
    ctx.globalAlpha = 0.55 + 0.45 * glow;
    ctx.fillStyle = colour;
    ctx.beginPath(); ctx.arc(x + lx * u, y - ly * u, u * 0.045, 0, 6.2832); ctx.fill();
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffe14a';
  drawSpark(ctx, x, y - u * 1.26, u * 0.12, 0.39);
}

// Padlock-and-key pairs are told apart by the colour of their tag.
export const TAGS = [
  { bg: '#ffffff', fg: '#1f2547' },
  { bg: '#1f2547', fg: '#ffffff' },
  { bg: '#ff5fa8', fg: '#ffffff' },
];

/**
 * A marker floating over a vehicle. kind: 'clamp' (with the number of departures still needed),
 * 'lock' or 'key' (with a tag index).
 */
export function drawBadge(ctx, x, y, r, kind, value, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = 'rgba(10,14,30,0.3)';
  ctx.beginPath(); ctx.arc(r * 0.08, r * 0.16, r * 1.02, 0, 6.2832); ctx.fill();
  if (kind === 'clamp') {
    // Yellow warning triangle with the countdown inside.
    ctx.lineJoin = 'round';
    ctx.lineWidth = r * 0.52;
    ctx.strokeStyle = '#2a2233';
    ctx.fillStyle = '#ffd21f';
    const tri = () => { ctx.beginPath(); ctx.moveTo(0, -r * 0.82); ctx.lineTo(r * 0.86, r * 0.62); ctx.lineTo(-r * 0.86, r * 0.62); ctx.closePath(); };
    tri(); ctx.stroke();
    ctx.strokeStyle = '#ffd21f';
    ctx.lineWidth = r * 0.3;
    tri(); ctx.stroke(); ctx.fill();
    ctx.fillStyle = '#2a2233';
    ctx.font = `700 ${r * (value > 9 ? 0.9 : 1.08)}px Fredoka, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(value), 0, r * 0.18);
  } else {
    const tag = TAGS[value % TAGS.length];
    ctx.fillStyle = '#2a2233';
    ctx.beginPath(); ctx.arc(0, 0, r * 1.02, 0, 6.2832); ctx.fill();
    ctx.fillStyle = tag.bg;
    ctx.beginPath(); ctx.arc(0, 0, r * 0.86, 0, 6.2832); ctx.fill();
    ctx.fillStyle = tag.fg;
    ctx.strokeStyle = tag.fg;
    ctx.lineCap = 'round';
    if (kind === 'lock') {
      ctx.lineWidth = r * 0.18;
      ctx.beginPath(); ctx.arc(0, -r * 0.14, r * 0.26, Math.PI, 0); ctx.stroke();
      rr(ctx, -r * 0.42, -r * 0.14, r * 0.84, r * 0.62, r * 0.12); ctx.fill();
      ctx.fillStyle = tag.bg;
      ctx.beginPath(); ctx.arc(0, r * 0.14, r * 0.1, 0, 6.2832); ctx.fill();
    } else {
      ctx.rotate(-0.6);
      ctx.lineWidth = r * 0.17;
      ctx.beginPath(); ctx.arc(-r * 0.3, 0, r * 0.22, 0, 6.2832); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r * 0.08, 0); ctx.lineTo(r * 0.56, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(r * 0.34, 0); ctx.lineTo(r * 0.34, r * 0.24); ctx.moveTo(r * 0.54, 0); ctx.lineTo(r * 0.54, r * 0.2); ctx.stroke();
    }
  }
  ctx.restore();
}

/** Four-point sparkle. */
export function drawSpark(ctx, x, y, s, rot) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * 6.2832;
    const rad = i % 2 ? s * 0.32 : s;
    ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
