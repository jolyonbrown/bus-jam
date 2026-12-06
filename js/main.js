// App shell: menus, HUD, tutorial tips, saving progress. The board itself lives in game.js.

import { LEVELS } from './levels.js';
import { Game } from './game.js';
import * as audio from './audio.js';
import * as D from './draw.js';
import { serves } from './sim.js';
import { THEMES, paintPond, paintGarden, paintDuckPath, paintColourBay, mulberry32 } from './scene.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ---------------------------------------------------------------------------------------------
// Saved progress
// ---------------------------------------------------------------------------------------------
const SAVE_KEY = 'mind-the-jam-v1';
const save = { unlocked: 1, stars: [], sfx: true, music: true, big: false, seen: {} };
try {
  Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'));
} catch { /* private mode, or corrupt data: start afresh */ }
// The level set was rebuilt with much bigger car parks. Unlocked levels carry over, but stars
// earned on the old layouts would be meaningless on the new ones.
const LEVEL_SET = 2;
const migrated = save.set !== LEVEL_SET && (save.stars || []).some((n) => n > 0);
if (save.set !== LEVEL_SET) { save.stars = []; save.set = LEVEL_SET; }
// Finishing what used to be the last level must open the levels added since.
for (let i = 0; i < LEVELS.length - 1; i++) if ((save.stars[i] || 0) > 0) save.unlocked = Math.max(save.unlocked, i + 2);
save.unlocked = Math.min(save.unlocked, LEVELS.length);
// Someone who had finished the game when it was shorter gets told there is more to play.
const knownLevels = save.count || 32;
const grown = knownLevels < LEVELS.length && (save.stars[knownLevels - 1] || 0) > 0 ? LEVELS.length - knownLevels : 0;
save.count = LEVELS.length;
if (params.has('unlock')) save.unlocked = LEVELS.length;
function persist() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* storage unavailable */ }
}

// ---------------------------------------------------------------------------------------------
// What each level teaches
// ---------------------------------------------------------------------------------------------
const INTROS = {
  2: { key: 'bus', tag: 'New vehicle', title: 'Buses', text: 'Long, awkward to park, and they carry six passengers.', art: 'bus' },
  3: { key: 'bubble', tag: 'New vehicle', title: 'Bubble cars', text: 'Tiny two-seaters. Handy for clearing a path, but they hog a whole bay.', art: 'bubble' },
  4: { key: 'cones', tag: 'New hazard', title: 'Roadworks', text: 'Cones, planters and barriers never move. Find another way round.', art: 'cones' },
  7: { key: 'mystery', tag: 'New twist', title: 'Under wraps', text: 'A covered vehicle keeps its colour secret until its way out is clear.', art: 'mystery' },
  12: { key: 'coach', tag: 'New vehicle', title: 'Coaches', text: 'Four spaces long with eight seats. Slow to fill, and a devil to dig out.', art: 'coach' },
  14: { key: 'clamp', tag: 'New hazard', title: 'Wheel clamps', text: 'A clamped vehicle is stuck until its number reaches zero. The number drops each time any vehicle leaves the car park.', art: 'clamp' },
  17: { key: 'hidden', tag: 'New twist', title: 'Mystery passengers', text: 'Some of the queue keep their colour to themselves until they are nearly at the front.', art: 'hidden' },
  20: { key: 'lock', tag: 'New hazard', title: 'Lock & key', text: 'A padlocked vehicle cannot move until the vehicle carrying the matching key has driven out.', art: 'lock' },
  23: { key: 'repairs', tag: 'New hazard', title: 'Bay closed', text: 'Some bays start coned off. Each one opens when the number on it has counted down, one passenger boarded at a time.', art: 'repairs' },
  26: { key: 'garage', tag: 'New twist', title: 'Multi-storey', text: 'The garage rolls its vehicles out one at a time, in the order shown on its roof. The big dot is next.', art: 'garage' },
  32: { key: 'pond', tag: 'New scenery', title: 'Ponds & gardens', text: 'The town has been busy planting. Nothing drives through a pond or a garden, so some vehicles have a longer wait for a clear road.', art: 'pond' },
  35: { key: 'duo', tag: 'New vehicle', title: 'Two-tone', text: 'Two colours share the ride, sitting side by side. Each seat takes the colour painted around it, and the vehicle only leaves when every seat is full.', art: 'duo' },
  38: { key: 'paint', tag: 'New twist', title: 'Painted bays', text: 'A painted bay only takes vehicles of its own colour, and they always park there when it is free. Everyone else needs a plain bay.', art: 'paint' },
  41: { key: 'ducks', tag: 'New hazard', title: 'Ducks crossing', text: 'Nobody drives through a family of ducks. They waddle one space along their path each time a vehicle leaves, so sometimes it pays to wait.', art: 'ducks' },
};
/** The last page of "How to play": the rules every level shares. */
const BASICS = { key: 'basics', title: 'The basics', text: 'Tap a vehicle with a clear road and it parks in a bay. Passengers board their own colour, and a full vehicle drives away. Run out of bays and you\'re jammed!', art: 'basics' };

/** The explainer cards for everything on a level: newest first, the basics last. */
function guideFor(i) {
  const lv = LEVELS[i];
  const all = lv.vehicles.concat(...(lv.garages || []).map((g) => g.stock));
  const has = {
    bus: all.some((v) => v.len === 3),
    bubble: all.some((v) => v.len === 1),
    cones: (lv.obstacles || []).length > 0,
    mystery: all.some((v) => v.mystery),
    coach: all.some((v) => v.len === 4),
    clamp: all.some((v) => v.clamp),
    hidden: (lv.hidden || []).length > 0,
    lock: all.some((v) => v.lock !== undefined),
    repairs: (lv.bayOpen || []).some((n) => n > 0),
    garage: (lv.garages || []).length > 0,
    pond: (lv.features || []).length > 0,
    duo: all.some((v) => v.color2),
    paint: (lv.bayColor || []).some(Boolean),
    ducks: (lv.ducks || []).length > 0,
  };
  const cards = Object.keys(INTROS).map(Number).sort((a, b) => b - a).map((k) => INTROS[k]).filter((c) => has[c.key]);
  cards.push(BASICS);
  return cards;
}
const FAIL_TIPS = [
  'Read the queue from the front: the next few colours tell you which vehicles to free.',
  'Every parked vehicle holds a bay until it is full. Don\'t bring out colours nobody is waiting for yet.',
  'Sometimes you must dig a blocker out early. Check its passengers are not too far back in the queue.',
  'Stuck? The lightbulb shows a safe move, at the cost of a star.',
  'Undo takes back one move at a time, as far as you like. Handy when a finger slips.',
  'Small vehicles fill fast and free their bay quickly. Big ones sit there for a while.',
  'A vehicle nobody is waiting for still costs a bay. Count your free bays before you dig.',
];
/** A tip for the "Jammed!" card. Levels with the later twists get tips about those first. */
function failTip() {
  const lv = LEVELS[current];
  const duo = lv.vehicles.some((v) => v.color2);
  const extra = [];
  if (lv.bayColor) extra.push('A painted bay is a spare space for its own colour. Use it, and keep the plain bays for everyone else.');
  if (duo) extra.push('A two-tone vehicle holds its bay until both colours have boarded. Check the queue has both coming up.');
  if (lv.bayColor && duo) extra.push('A two-tone vehicle can use a painted bay that matches either of its colours.');
  if (lv.ducks) extra.push('The ducks move one space per departure. A road they block now may be clear in a move or two.');
  const tips = extra.concat(FAIL_TIPS);
  return tips[(fails + current) % tips.length];
}
const COLOUR_WORD = { r: 'red', b: 'blue', y: 'yellow', g: 'green', p: 'purple', o: 'orange', c: 'cyan' };
const listed = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]);

/**
 * Why the level is jammed, in words. A painted bay standing empty looks like a way out, so when
 * there is one the card says whose bay it is and why nobody could use it.
 */
function jamReason() {
  const sim = game.sim;
  const free = [];
  (sim.bayColor || []).forEach((c, b) => { if (c && sim.bays[b] === -1 && sim.bayIsOpen(b) && !free.includes(c)) free.push(c); });
  if (!free.length) return { text: 'Every bay is taken and the next passenger has no ride.', tip: failTip() };
  const names = listed(free.map((c) => `<b>${COLOUR_WORD[c]}</b>`));
  const plain = listed(free.map((c) => COLOUR_WORD[c]));
  const many = free.length > 1;
  const waiting = sim.vehicles.some((v) => v.inLot && free.some((c) => serves(v, c)));
  return {
    text: `Every plain bay is taken. The ${names} ${many ? 'bays are' : 'bay is'} still free, but only ${many ? `${plain} vehicles` : `a ${plain} vehicle`} may park there, and ${waiting ? 'none of them can get out' : 'there are none left to bring out'}.`,
    tip: `Down to your last plain bay? Before you fill it, check the next passenger has a ride, or that the move lets a ${free.map((c) => COLOUR_WORD[c]).join(' or ')} vehicle out.`,
  };
}

// ---------------------------------------------------------------------------------------------
// Game + sizing
// ---------------------------------------------------------------------------------------------
let mode = 'title';      // title | levels | play
let current = 0;
let fails = 0;
let hintUsed = false;
let undoUsed = false;
let tutorialStep = 0;
let attractTimer = 0;

const game = new Game($('scene'), $('backdrop'), {
  sfx: (name, a) => {
    audio.play(name, a);
    // A little rumble on phones that support it.
    if (save.sfx && navigator.vibrate) {
      if (name === 'honk' || name === 'nope') navigator.vibrate(18);
      else if (name === 'fail') navigator.vibrate([70, 50, 70]);
      else if (name === 'full') navigator.vibrate(10);
    }
  },
  onEnd,
  onProgress: (left) => { $('hud-left').textContent = left; },
  onHistory: (n) => { $('btn-undo').disabled = n === 0; },
  onWeather: (kind) => audio.setAmbience(kind),
  onEvent,
});

function fit() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  if (mode === 'play') {
    const r = $('hud').getBoundingClientRect();
    game.topPad = Math.round(r.bottom + (r.height ? 8 : 62));
    game.bottomPad = 8;
  } else {
    game.topPad = 12;
    game.bottomPad = 8;
  }
  game.resize(vw, vh, dpr);
}
game.bigPeople = !!save.big;
window.addEventListener('resize', fit);
window.addEventListener('orientationchange', () => setTimeout(fit, 250));
if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
document.addEventListener('visibilitychange', () => {
  audio.suspendAudio(document.hidden);
  if (document.hidden) game.stop(); else game.start();
});
// Coming back from the app switcher or a restored page does not always fire visibilitychange.
window.addEventListener('pageshow', () => audio.suspendAudio(false));
window.addEventListener('focus', () => audio.suspendAudio(false));
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { game.repaint(); drawMascots(); });

// ---------------------------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------------------------
let toastTimer = 0;
function toast(html, ms = 4200) {
  const t = $('toast');
  t.innerHTML = html;
  t.dataset.sticky = ms ? '0' : '1';
  t.classList.add('show');
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function hideToast() { clearTimeout(toastTimer); $('toast').classList.remove('show'); }
// Tips never block the board: tapping where one sits plays through it and tidies it away.
$('scene').addEventListener('pointerdown', (e) => {
  const t = $('toast');
  if (!t.classList.contains('show') || t.dataset.sticky === '1') return;
  const r = t.getBoundingClientRect();
  if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 10 && e.clientY <= r.bottom) hideToast();
});

// ---------------------------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------------------------
function setMode(m) {
  mode = m;
  if (m !== 'play') audio.setAmbience(null);
  document.body.classList.toggle('menu', m !== 'play');
  $('title').hidden = m !== 'title';
  $('levels').hidden = m !== 'levels';
  $('hud').hidden = m !== 'play';
  $('sound-menu').hidden = true;
  closeModal();
  hideToast();
}

function startAttract() {
  clearTimeout(attractTimer);
  if (mode === 'play') return;
  const pool = [2, 3, 4, 5, 6];
  const i = pool[Math.floor(Math.random() * pool.length)];
  fit();
  game.load(LEVELS[i], { index: i, attract: true });
}

function showTitle() {
  setMode('title');
  const done = save.unlocked > 1 || (save.stars[0] || 0) > 0;
  $('play-label').textContent = done ? (save.unlocked > LEVELS.length - 1 && (save.stars[LEVELS.length - 1] || 0) > 0 ? 'Play again' : 'Continue') : 'Play';
  startAttract();
}

const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6.1 6.6.9-4.8 4.7 1.2 6.6L12 17.7l-5.9 3.1 1.2-6.6L2.5 9.5l6.6-.9z"/></svg>';
const LOCK = '<svg class="lock" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

function showLevels() {
  setMode('levels');
  if (!game.attract) startAttract();
  const grid = $('level-grid');
  grid.innerHTML = '';
  let total = 0;
  LEVELS.forEach((lv, i) => {
    const stars = save.stars[i] || 0;
    total += stars;
    const b = document.createElement('button');
    const locked = i + 1 > save.unlocked;
    b.className = 'tile' + (locked ? ' locked' : '') + (!locked && !stars && i + 1 === save.unlocked ? ' next' : '');
    b.style.animationDelay = `${i * 14}ms`;
    b.title = lv.name;
    if (locked) {
      b.innerHTML = `${LOCK}<span class="num">${i + 1}</span>`;
      b.disabled = true;
      b.setAttribute('aria-label', `Level ${i + 1}, locked`);
    } else {
      b.innerHTML = `<span class="num">${i + 1}</span><span class="nm">${lv.name}</span><span class="stars">${[0, 1, 2].map((k) => STAR.replace('<svg', `<svg class="${k < stars ? 'on' : ''}"`)).join('')}</span>`;
      b.setAttribute('aria-label', `Level ${i + 1}, ${lv.name}, ${stars} of 3 stars`);
      b.addEventListener('click', () => { audio.play('click'); startLevel(i, true); });
    }
    grid.appendChild(b);
  });
  $('star-total').textContent = `${total}/${LEVELS.length * 3}`;
  // On a phone the grid is taller than the screen: open it at the level to play next.
  const here = grid.querySelector('.tile.next') || grid.children[Math.min(save.unlocked, LEVELS.length) - 1];
  if (here) here.scrollIntoView({ block: 'center' });
}

function startLevel(i, fresh) {
  clearTimeout(attractTimer);
  current = i;
  if (fresh) fails = 0;
  hintUsed = false;
  undoUsed = false;
  tutorialStep = 0;
  setMode('play');
  $('hud-num').textContent = `Level ${i + 1}`;
  $('hud-name').textContent = LEVELS[i].name;
  $('btn-hint').classList.remove('used');
  $('btn-undo').classList.remove('used');
  fit();
  game.load(LEVELS[i], { index: i });
  const intro = INTROS[i];
  if (intro && !save.seen[intro.key]) {
    save.seen[intro.key] = true;
    persist();
    showIntro(intro);
  } else {
    levelTips();
  }
}

function levelTips() {
  if (current === 0) {
    tutorialPoint();
    toast('The queue wants a <b>red</b> ride first. Tap a red car with a clear road ahead!', 0);
  } else if (current === 1 && !save.seen.bays) {
    save.seen.bays = true;
    persist();
    toast('Only <b>3 bays</b> here. If they are all taken and the next passenger can\'t board, you\'re jammed!', 7000);
  } else if (!save.seen.duoPaint && LEVELS[current].bayColor && LEVELS[current].vehicles.some((v) => v.color2)) {
    save.seen.duoPaint = true;
    persist();
    toast('A <b>two-tone</b> vehicle can use a painted bay that matches <b>either</b> of its colours.', 7000);
  }
}

/** Point at a sensible vehicle on the first level (does not count as a hint). */
function tutorialPoint() {
  const sim = game.sim;
  if (!sim || sim.status !== 'playing') return;
  const need = sim.queue[sim.qi];
  const movable = sim.movable();
  const id = movable.find((m) => serves(sim.vehicles[m], need)) ?? movable[0];
  if (id !== undefined) game.showPointer(id);
}

function onEvent(type, data) {
  if (mode !== 'play') return;
  if (type === 'held') {
    if (data.kind === 'clamp') toast(`<b>Clamped!</b> ${data.left} more ${data.left === 1 ? 'vehicle has' : 'vehicles have'} to leave before it is released.`, 3600);
    else toast('<b>Padlocked!</b> Send out the vehicle carrying the matching key first.', 3600);
  }
  if (type === 'nobay') {
    const names = data.colours.map((c) => COLOUR_WORD[c]);
    const list = listed(names);
    toast(names.length ? `<b>No bay for that one!</b> The free ${names.length > 1 ? 'bays are' : 'bay is'} painted for <b>${list}</b> only.` : '<b>No bay free!</b>', 3800);
  }
  if (type === 'ducks') toast('<b>Ducks crossing!</b> They waddle on one space each time a vehicle leaves.', 3600);
  if (type === 'bayopen' && !save.seen.bayopen) {
    save.seen.bayopen = true;
    persist();
    toast('<b>Bay open!</b> One more space to work with.', 3000);
  }
  if (type === 'blocked' && !save.seen.blocked) {
    save.seen.blocked = true;
    persist();
    toast('<b>Boxed in!</b> A vehicle can only leave if the road in front of it is clear.', 4800);
  }
  if (current === 0) {
    if (type === 'move') {
      tutorialStep++;
      game.showPointer(-1);
      if (tutorialStep === 1) toast('Passengers only board a vehicle of <b>their own colour</b>.', 0);
      else if (tutorialStep === 2) toast('A full vehicle drives away and <b>frees its bay</b>.', 0);
      else toast('Empty the car park and the queue to win!', 5000);
    } else if (type === 'full') {
      setTimeout(() => { if (mode === 'play' && current === 0) tutorialPoint(); }, 350);
    }
  }
  if (type === 'reveal' && !save.seen.reveal) {
    save.seen.reveal = true;
    persist();
    toast('The cover is off! Now you know who it is for.', 2600);
  }
}

// ---------------------------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------------------------
function openModal(html) {
  $('card').innerHTML = html;
  // Restart the entrance animation.
  $('modal').hidden = true;
  void $('modal').offsetWidth;
  $('modal').hidden = false;
  const first = $('card').querySelector('.btn');
  if (first) first.focus({ preventScroll: true });
}
function closeModal() { $('modal').hidden = true; guide = null; about = false; }

// "About" (on the title screen): who made the game, and where to find them.
let about = false;
function showAbout() {
  const link = (href, label, where, cls = '') => `<a href="${href}" target="_blank" rel="noopener"${cls ? ` class="${cls}"` : ''}><b>${label}</b><span>${where}</span></a>`;
  openModal(`
    <span class="tag">About</span>
    <h2>Mind the Jam!</h2>
    <p class="sub">A traffic-jam puzzle made by Jolyon Brown for his favourite puzzler.</p>
    <p class="sub">No ads, no lives, no time limits. Just jams.</p>
    <nav class="links">
      ${link('https://jolyonbrown.com', 'Blog', 'jolyonbrown.com')}
      ${link('https://github.com/jolyonbrown', 'GitHub', '@jolyonbrown')}
      ${link('https://x.com/eddie_catflap', 'X', '@eddie_catflap')}
      ${link('https://ko-fi.com/eddie_catflap', 'Buy me a coffee', 'Ko-fi', 'kofi')}
    </nav>
    <div class="actions"><button class="btn plain" id="m-ok">Close</button></div>`);
  about = true;
  $('m-ok').addEventListener('click', () => { audio.play('click'); closeModal(); });
}

// "How to play" (in the menu): the explainer cards for this level, to flip through.
let guide = null;
function showGuide() {
  const cards = guideFor(current);
  const page = (c, i, tag) => `<${tag} class="${tag === 'p' ? 'sub' : ''}" data-page="${i}" aria-hidden="${i > 0}">${tag === 'p' ? c.text : c.title}</${tag}>`;
  openModal(`
    <span class="tag" id="guide-tag"></span>
    <div class="stack">${cards.map((c, i) => page(c, i, 'h2')).join('')}</div>
    <canvas class="art" id="intro-art" width="440" height="260"></canvas>
    <div class="stack">${cards.map((c, i) => page(c, i, 'p')).join('')}</div>
    <div class="actions">
      <button class="btn" id="m-ok">Got it!</button>
      ${cards.length > 1 ? '<div class="row"><button class="btn plain" id="m-prev">‹ Previous</button><button class="btn plain" id="m-more">Next ›</button></div>' : ''}
    </div>`);
  // A long title is shrunk to fit on one line, so every page is the same height.
  for (const h of $('card').querySelectorAll('.stack h2')) {
    for (let size = 33; h.scrollWidth > h.clientWidth && size >= 22; size--) h.style.fontSize = `${size}px`;
  }
  guide = { cards, at: 0 };
  flipGuide(0);
  $('m-ok').addEventListener('click', () => { audio.play('click'); closeModal(); });
  if (cards.length > 1) {
    $('m-prev').addEventListener('click', () => { audio.play('click'); flipGuide(-1); });
    $('m-more').addEventListener('click', () => { audio.play('click'); flipGuide(1); });
  }
}
/** Turn the page (it goes round and round). */
function flipGuide(step) {
  if (!guide) return;
  const n = guide.cards.length;
  guide.at = (guide.at + step + n) % n;
  for (const el of $('card').querySelectorAll('[data-page]')) el.setAttribute('aria-hidden', String(Number(el.dataset.page) !== guide.at));
  $('guide-tag').textContent = n > 1 ? `On this level · ${guide.at + 1} of ${n}` : 'How to play';
  drawIntroArt(guide.cards[guide.at].art);
}

function showIntro(intro) {
  openModal(`
    <span class="tag">${intro.tag}</span>
    <h2>${intro.title}</h2>
    <canvas class="art" id="intro-art" width="440" height="260"></canvas>
    <p class="sub">${intro.text}</p>
    <div class="actions"><button class="btn" id="m-ok">Got it!</button></div>`);
  drawIntroArt(intro.art);
  $('m-ok').addEventListener('click', () => { audio.play('click'); closeModal(); levelTips(); });
}

function fmtTime(s) {
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

function onEnd(result, stats, attract) {
  if (attract) {
    attractTimer = setTimeout(startAttract, result === 'won' ? 900 : 300);
    return;
  }
  if (mode !== 'play') return;
  hideToast();
  game.showPointer(-1);
  if (result === 'won') {
    const stars = Math.max(1, 3 - fails - (hintUsed ? 1 : 0) - (undoUsed ? 1 : 0));
    const helped = hintUsed && undoUsed ? 'a hint and an undo' : hintUsed ? 'a hint' : 'an undo';
    $('btn-undo').disabled = true;
    save.stars[current] = Math.max(save.stars[current] || 0, stars);
    save.unlocked = Math.max(save.unlocked, Math.min(LEVELS.length, current + 2));
    persist();
    const last = current === LEVELS.length - 1;
    const total = save.stars.reduce((a, b) => a + (b || 0), 0);
    const praise = stars === 3 ? ['Spotless!', 'First-class!', 'Smooth operator!', 'Right on time!'][current % 4] : stars === 2 ? 'Nicely done!' : 'Made it!';
    openModal(`
      <span class="tag">Level ${current + 1} · ${LEVELS[current].name}</span>
      <h2>${last ? 'Town unjammed!' : praise}</h2>
      <div class="big-stars">${[0, 1, 2].map((k) => STAR.replace('<svg', `<svg class="${k < stars ? 'on' : ''}" style="animation-delay:${0.25 + k * 0.28}s"`)).join('')}</div>
      <p class="sub">${last ? `That was the last level. You have ${total} of ${LEVELS.length * 3} stars.` : stars === 3 ? 'No jams, no hints, no undos. Three stars!' : (hintUsed || undoUsed) && fails === 0 ? `Solved with ${helped}. Go without for three stars.` : 'Win first time, without hints or undos, for three stars.'}</p>
      <div class="stats"><span>Time <b>${fmtTime(stats.time)}</b></span><span>Bumps <b>${stats.bumps}</b></span></div>
      <div class="actions">
        ${last ? '<button class="btn" id="m-levels2">Level select</button>' : '<button class="btn" id="m-next">Next level</button>'}
        <div class="row"><button class="btn plain" id="m-replay">Replay</button>${last ? '' : '<button class="btn plain" id="m-levels">Levels</button>'}</div>
      </div>`);
    for (let k = 0; k < stars; k++) setTimeout(() => { if (!$('modal').hidden) audio.play('star', k); }, 330 + k * 280);
    const next = $('m-next');
    if (next) next.addEventListener('click', () => { audio.play('click'); startLevel(current + 1, true); });
    for (const id of ['m-levels', 'm-levels2']) if ($(id)) $(id).addEventListener('click', () => { audio.play('click'); showLevels(); });
    $('m-replay').addEventListener('click', () => { audio.play('click'); startLevel(current, true); });
  } else {
    const why = jamReason();
    openModal(`
      <span class="tag">Level ${current + 1} · ${LEVELS[current].name}</span>
      <h2 class="bad">Jammed!</h2>
      <p class="sub">${why.text}</p>
      <p class="tip">${why.tip}</p>
      <div class="actions">
        <button class="btn" id="m-undo">Undo last move</button>
        <div class="row"><button class="btn plain" id="m-retry">Start again</button><button class="btn plain" id="m-levels">Levels</button></div>
      </div>`);
    $('m-undo').addEventListener('click', () => { audio.play('click'); doUndo(); });
    $('m-retry').addEventListener('click', () => { audio.play('click'); fails++; startLevel(current, false); });
    $('m-levels').addEventListener('click', () => { audio.play('click'); showLevels(); });
  }
}

/** Take back one move (from the HUD button, the keyboard, or the "Jammed!" dialog). */
function doUndo() {
  if (mode !== 'play' || !game.undo()) return;
  closeModal();
  if (!undoUsed) toast('Back one move. <b>Undo costs a star</b>, just like a hint.', 3600);
  else hideToast();
  undoUsed = true;
  $('btn-undo').classList.add('used');
  if (current === 0) tutorialPoint();
}

// ---------------------------------------------------------------------------------------------
// Little illustrations
// ---------------------------------------------------------------------------------------------
function drawMascots() {
  const c = $('mascots');
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  const u = 96;
  const look = (n) => ({ look: D.makeLook(n), pop: 1 });
  D.drawVehicle(ctx, { len: 2, pal: D.PALETTE.r, x: 118, y: 150, ang: -0.12, u, seats: [look(1), look(2), look(3)], arrow: 1 });
  D.drawVehicle(ctx, { len: 3, pal: D.PALETTE.y, x: 396, y: 96, ang: 0.06, u, seats: [look(4), look(5), look(6), look(7), look(8)], arrow: 1 });
  D.drawVehicle(ctx, { len: 1, pal: D.PALETTE.b, x: 572, y: 170, ang: 0.2, u, seats: [look(9)], arrow: 1 });
  for (let i = 0; i < 3; i++) D.drawPerson(ctx, 250 + i * 46, 200 - (i === 1 ? 8 : 0), 17, { pal: [D.PALETTE.g, D.PALETTE.p, D.PALETTE.o][i], look: D.makeLook(20 + i), mood: 'happy' });
}

function drawIntroArt(kind) {
  const c = $('intro-art');
  c.width = 440; // wipes the last picture and anything it left set
  const ctx = c.getContext('2d');
  const u = 92;
  const look = (n) => ({ look: D.makeLook(n), pop: 1 });
  ctx.fillStyle = '#5e6474';
  D.rr(ctx, 6, 6, c.width - 12, c.height - 12, 34);
  ctx.fill();
  if (kind === 'basics') {
    D.drawVehicle(ctx, { len: 2, pal: D.PALETTE.r, x: 142, y: 152, ang: 0, u: u * 1.15, seats: [look(1), look(2)], arrow: 1 });
    for (let i = 0; i < 3; i++) D.drawPerson(ctx, 292 + i * 50, 186, 24, { pal: [D.PALETTE.r, D.PALETTE.r, D.PALETTE.b][i], look: D.makeLook(40 + i), mood: 'happy' });
  } else if (kind === 'bus') {
    D.drawVehicle(ctx, { len: 3, pal: D.PALETTE.g, x: 220, y: 150, ang: 0, u, seats: [look(1), look(2), look(3), look(4)], arrow: 1 });
  } else if (kind === 'bubble') {
    D.drawVehicle(ctx, { len: 1, pal: D.PALETTE.p, x: 130, y: 150, ang: 0, u: u * 1.25, seats: [look(1)], arrow: 1 });
    D.drawVehicle(ctx, { len: 1, pal: D.PALETTE.o, x: 310, y: 150, ang: Math.PI / 2, u: u * 1.25, seats: [look(2), look(3)], arrow: 1 });
  } else if (kind === 'cones') {
    D.drawCone(ctx, 105, 160, u * 1.3);
    D.drawPlanter(ctx, 220, 170, u * 1.3, 0);
    D.drawBarrier(ctx, 340, 165, u * 1.3);
  } else if (kind === 'coach') {
    D.drawVehicle(ctx, { len: 4, pal: D.PALETTE.p, x: 220, y: 150, ang: 0, u, seats: [look(1), look(2), look(3), look(4), look(5)], arrow: 1 });
  } else if (kind === 'clamp') {
    D.drawVehicle(ctx, { len: 2, pal: D.PALETTE.o, x: 220, y: 158, ang: 0, u: u * 1.5, seats: [], arrow: 0.15 });
    D.drawBadge(ctx, 206, 118, u * 0.44, 'clamp', 3);
  } else if (kind === 'hidden') {
    for (let i = 0; i < 6; i++) {
      const shown = i >= 4;
      D.drawPerson(ctx, 78 + i * 57, 185, 24, shown ? { pal: [D.PALETTE.g, D.PALETTE.r][i - 4], look: D.makeLook(30 + i), mood: 'happy' } : { pal: D.COVER, look: D.HIDDEN_LOOK, hidden: true });
    }
  } else if (kind === 'lock') {
    D.drawVehicle(ctx, { len: 2, pal: D.PALETTE.b, x: 125, y: 158, ang: 0, u: u * 1.15, seats: [], arrow: 1 });
    D.drawBadge(ctx, 113, 128, u * 0.34, 'key', 0);
    D.drawVehicle(ctx, { len: 2, pal: D.PALETTE.r, x: 320, y: 158, ang: 0, u: u * 1.15, seats: [], arrow: 0.15 });
    D.drawBadge(ctx, 308, 128, u * 0.34, 'lock', 0);
  } else if (kind === 'repairs') {
    const bw = 110, bx = 220, by = 40, bh = 180;
    ctx.save();
    D.rr(ctx, bx - bw / 2, by, bw, bh, 18);
    ctx.fillStyle = 'rgba(20,24,40,0.45)';
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,205,40,0.6)';
    ctx.lineWidth = 14;
    ctx.beginPath();
    for (let d = -bh; d < bw + bh; d += 44) { ctx.moveTo(bx - bw / 2 + d, by + bh); ctx.lineTo(bx - bw / 2 + d + bh, by); }
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 5;
    D.rr(ctx, bx - bw / 2, by, bw, bh, 18); ctx.stroke();
    D.drawCone(ctx, bx, 96, u);
    D.drawBarrier(ctx, bx, 200, u * 1.1);
    ctx.fillStyle = '#ffffff';
    D.rr(ctx, bx - 38, 108, 76, 60, 16); ctx.fill();
    ctx.fillStyle = '#1f2547';
    ctx.font = '700 40px Fredoka, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('12', bx, 140);
  } else if (kind === 'garage') {
    D.drawGarage(ctx, 120, 170, u * 1.6, 0, [D.PALETTE.g, D.PALETTE.o, D.PALETTE.b, D.PALETTE.r]);
    D.drawVehicle(ctx, { len: 2, pal: D.PALETTE.y, x: 315, y: 160, ang: 0, u: u * 1.05, seats: [], arrow: 1 });
  } else if (kind === 'pond') {
    const summer = THEMES[1];
    paintPond(ctx, 34, 52, 190, 160, 80, summer, mulberry32(5));
    paintGarden(ctx, 240, 52, 166, 160, 80, summer, mulberry32(9));
    D.drawTree(ctx, 306, 168, 34, 0, summer.trees[0]);
    D.drawBush(ctx, 366, 178, 22, summer.bushes[1]);
  } else if (kind === 'duo') {
    D.drawVehicle(ctx, { len: 3, pal: D.PALETTE.r, pal2: D.PALETTE.b, x: 220, y: 156, ang: 0, u: u * 1.2, seats: [look(1), look(2), look(3), undefined, look(4)], arrow: 1 });
  } else if (kind === 'paint') {
    paintColourBay(ctx, 62, 30, 96, 204, 92, D.PALETTE.r, '');
    D.drawVehicle(ctx, { len: 2, pal: D.PALETTE.r, x: 110, y: 150, ang: -Math.PI / 2, u, seats: [look(1), look(2)], arrow: 1 });
    ctx.fillStyle = 'rgba(22,26,44,0.3)';
    D.rr(ctx, 282, 30, 96, 204, 15); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 5;
    ctx.stroke();
    D.drawVehicle(ctx, { len: 2, pal: D.PALETTE.g, x: 330, y: 150, ang: -Math.PI / 2, u, seats: [look(3)], arrow: 1 });
  } else if (kind === 'ducks') {
    const k = 136;
    paintDuckPath(ctx, 16, 62, [[0, 0], [1, 0], [2, 0]], k, THEMES[1]);
    ctx.strokeStyle = 'rgba(255,214,60,0.45)';
    ctx.lineWidth = 18;
    D.rr(ctx, 16 + k + 8, 70, k - 16, k - 16, 30); ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    ctx.stroke();
    D.drawDucks(ctx, 16 + 1.5 * k, 136, k, 0, 0.1, 0);
  } else {
    D.drawVehicle(ctx, { len: 2, pal: D.PALETTE.r, x: 135, y: 150, ang: 0, u, seats: [], cover: true });
    D.drawVehicle(ctx, { len: 1, pal: D.PALETTE.b, x: 335, y: 150, ang: Math.PI, u: u * 1.1, seats: [], cover: true });
  }
}

// ---------------------------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------------------------
function applySound() {
  audio.setSfx(save.sfx);
  audio.setMusic(save.music);
  $('opt-sfx').checked = save.sfx;
  $('opt-music').checked = save.music;
  $('chip-sfx').setAttribute('aria-pressed', String(save.sfx));
  $('chip-music').setAttribute('aria-pressed', String(save.music));
  persist();
}

// Browsers only allow audio after a gesture (and iOS is fussy about which one).
for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
  window.addEventListener(ev, () => audio.initAudio(), { capture: true, passive: true });
}

$('btn-play').addEventListener('click', () => {
  audio.play('click');
  const next = Math.min(save.unlocked, LEVELS.length) - 1;
  const allDone = (save.stars[LEVELS.length - 1] || 0) > 0;
  startLevel(allDone ? 0 : next, true);
});
$('btn-levels').addEventListener('click', () => { audio.play('click'); showLevels(); });
$('btn-levels-back').addEventListener('click', () => { audio.play('click'); showTitle(); });
// The menu button opens a small panel: level select and the sound switches.
$('btn-back').addEventListener('click', (e) => {
  e.stopPropagation();
  audio.play('click');
  $('sound-menu').hidden = !$('sound-menu').hidden;
});
$('btn-to-levels').addEventListener('click', () => { audio.play('click'); showLevels(); });
$('btn-guide').addEventListener('click', () => {
  audio.play('click');
  $('sound-menu').hidden = true;
  if (mode === 'play' && $('modal').hidden) showGuide();
});
$('btn-undo').addEventListener('click', () => { audio.play('click'); doUndo(); });
$('btn-restart').addEventListener('click', () => {
  audio.play('click');
  // Restarting a level you have already started counts as a failed attempt.
  if (game.stats.moves > 0 && !game.ended) fails++;
  startLevel(current, false);
});
$('btn-hint').addEventListener('click', () => {
  if (game.ended) return;
  audio.play('click');
  const id = game.hint();
  if (id >= 0) {
    if (!game.hintSure) toast('This is a tangle! My <b>best guess</b> is this one.', 3800);
    else if (!hintUsed) toast('Try this one. <b>Hints cost a star</b>, so use them wisely!', 3800);
    hintUsed = true;
    $('btn-hint').classList.add('used');
  } else if (id === -1) {
    toast('There is <b>no way out</b> from here. Hit restart and try another order.', 5000);
  } else {
    toast('This one has me stumped too!', 3000);
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!$('sound-menu').hidden && !e.target.closest('#sound-menu') && !e.target.closest('#btn-back')) $('sound-menu').hidden = true;
});
$('opt-sfx').addEventListener('change', (e) => { save.sfx = e.target.checked; applySound(); audio.play('click'); });
$('opt-music').addEventListener('change', (e) => { save.music = e.target.checked; applySound(); });
// Kept per device, so a phone and a tablet can each have their own setting.
$('opt-big').checked = !!save.big;
$('opt-big').addEventListener('change', (e) => {
  save.big = e.target.checked;
  persist();
  audio.play('click');
  game.setBigPeople(save.big);
});
$('chip-sfx').addEventListener('click', () => { save.sfx = !save.sfx; applySound(); audio.play('click'); });
$('chip-music').addEventListener('click', () => { save.music = !save.music; applySound(); });
$('chip-about').addEventListener('click', () => { audio.play('click'); showAbout(); });

window.addEventListener('keydown', (e) => {
  if (guide && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    flipGuide(e.key === 'ArrowLeft' ? -1 : 1);
  } else if (e.key === 'Escape') {
    if (!$('sound-menu').hidden) $('sound-menu').hidden = true;
    else if (guide || about) closeModal();
    else if (mode === 'play' && $('modal').hidden) showLevels();
    else if (mode === 'levels') showTitle();
  } else if (mode === 'play' && (e.key === 'u' || e.key === 'U' || ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')))) {
    // Works while playing and from the "Jammed!" dialog.
    if ($('modal').hidden || $('m-undo')) { e.preventDefault(); doUndo(); }
  } else if (mode === 'play' && $('modal').hidden) {
    if (e.key === 'r' || e.key === 'R') $('btn-restart').click();
    else if (e.key === 'h' || e.key === 'H') $('btn-hint').click();
    else if (e.key === '?') showGuide();
  }
});

// ---------------------------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------------------------
applySound();
drawMascots();
if (params.has('speed')) game.timeScale = Math.max(0.1, Number(params.get('speed')) || 1);
window.__mtj = { game, LEVELS, save, startLevel, showLevels, showTitle };
fit();
const jump = Number(params.get('level'));
if (jump >= 1 && jump <= LEVELS.length) startLevel(jump - 1, true);
else {
  showTitle();
  if (migrated) setTimeout(() => toast('<b>Bigger car parks have arrived!</b> Your unlocked levels are kept; stars start afresh.', 7000), 700);
  else if (grown) setTimeout(() => toast(`<b>${grown} new levels!</b> Ponds, ducks, two-tone vehicles and painted bays. Your stars are all still here.`, 8000), 700);
  persist();
}
game.start();
