// Edge Cockpit: builds the cockpit console, turns touches into key presses and
// follows Game.log for the status display, the moods and the pages.
import { GLYPHS } from './lib/glyphs.js';
import { met, meet, merge, listOf as peopleList, howText, lastText, nextMark } from './lib/people.js';
import { parseLine, reduce, lawless, EMPTY, version, missingLines, untested, place, tally, stamp, NEW_TALLY, minutes, shipName, alertsFor, hangarText, hangarReady, culprit, logFor, shardName, weaponName, placeName, worstInjury, droppedText } from './lib/gamelog.js';
import { pageFor, pageById } from './lib/pages.js';
import { lookup } from './lib/ships.js';
import * as bridge from './bridge.js';
import * as controls from './controls.js';
import { scene, init as initScenes, moduleOf, MODULE_NAMES, CUSTOM, swipeList, swipeIndex, SWIPE, HIDDEN, swipeBase } from './scenes.js';
import { cleanPage, refuseItem, pageForShip, FIELDS, LIVE_FIELDS, duplicate, blank as blankPage, newId } from './lib/custom.js';
import { outline, render as shipRender } from './outlines.js';
import { ART } from './backdrops.js';
import * as arrange from './arrange.js';
import * as editor from './editor.js';
import * as perf from './perf.js';
import * as world from './world.js';
import * as chart from './starchart.js';
import * as phone from './phone.js';
import { keepAwake } from './awake.js';
import * as haptics from './haptics.js';
import * as tele from './lib/telemetry.js';
import { Keys } from './lib/renamed.js';
import * as tp from './telepages.js';
import * as approach from './lib/approach.js';
import { reportText, issueBody } from './lib/report.js';
import * as history from './lib/history.js';
import * as sig from './signature.js';
import { tally as tallyFinds } from './lib/signature.js';
import { tr, trn, trf, group, applyDom, DATES, NUMS } from './lib/i18n.js';

// The page's own text, from the strings table, before anything reads it.
applyDom();

const $ = id => document.getElementById(id);
// On a phone (link.js set this up), the console shows one plate at a time.
const onPhone = !!window.__EC_PHONE__;
// A device big enough for the whole console (a tablet across, another computer) shows all of it.
let whole = false;
// Pairing comes first: the console below waits for the PC to answer.
if (onPhone) window.__EC_PHONE__.onState(st => phone.linkScreen(st, window.__EC_PHONE__.error));
const stage = $('stage');
const load = async f => (await fetch('vendor/' + f)).json();
const [layout, shipsDb, bundledOverrides, consoleXml] = await Promise.all([
  load('star-citizen.json'), load('ships.json'), load('ship-overrides.json'),
  fetch('vendor/binds.xml').then(r => r.text()),
]);

// Brushed metal and grain, drawn once as small tiles.
const tile = s => `url("data:image/svg+xml,${encodeURIComponent(s)}")`;
const noise = (w, ht, freq, alpha) => tile(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${ht}"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 ${alpha} 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`);
document.documentElement.style.setProperty('--noise', noise(200, 200, '.85', '.05'));
document.documentElement.style.setProperty('--brush', noise(400, 200, '.004 .9', '.07'));

// Ship roles: the repo's overrides, then the player's own file (Documents\Edge Cockpit\ships.json).
const overrides = { ships: { ...bundledOverrides.ships } };
async function loadUserShips() {
  try {
    const text = await bridge.userShips();
    overrides.ships = { ...bundledOverrides.ships, ...(text ? JSON.parse(text).ships : {}) };
  } catch { /* a typo in the file: keep the bundled roles */ }
}
await loadUserShips();

// Every key by label, from every page of the layout. Old names of renamed keys find them too.
const KEYS = new Keys();
(function walk(o) {
  if (Array.isArray(o)) o.forEach(walk);
  else if (o && typeof o === 'object') {
    if (o.label && (o.action || o.steps) && !KEYS.has(o.label)) KEYS.set(o.label, o);
    Object.values(o).forEach(walk);
  }
})(layout);
// Kit a ship may lack, and the keys that need it.
const KIT_KEYS = { missiles: ['Arm more missiles', 'Arm fewer missiles', 'Reset armed missiles', 'Missile mode'], emp: ['EMP'], qed: ['QED'], tractor: ['Tractor rotate', 'Tractor detach', 'Beam closer', 'Beam farther'] };

// ---------- your pages (lib/custom.js) ----------
// Kept in this console's storage; each one joins the main deck after the curated pages, so
// showing, swiping and the soft keys treat it like any page. The curated pages are not touched.
const mainPages = layout.decks.find(d => d.id === 'main').pages;
// The Telemetry pages join the deck too; only the Telemetry soft key reaches them, and only while
// the game link is live with the Telemetry layout on.
for (const t of tp.TELE_PAGES) mainPages.push({ id: t.id, name: t.name, theme: { accent: '#58d2f0', code: 'TLM', glyph: t.glyph }, groups: [], rows: [] });
const CURATED = mainPages.length;
// A Device keeps no pages of its own: it shows the PC's, which arrive with the shared state.
const devicePages = new Map();
function storedPages() {
  if (window.__EC_PHONE__) return [...devicePages.values()];
  try { return JSON.parse(localStorage.getItem('xfd-pages') || '[]'); } catch { return []; /* broken: start empty */ }
}
function loadPages() {
  const list = storedPages();
  CUSTOM.clear();
  mainPages.length = CURATED;
  for (const raw of Array.isArray(list) ? list : []) {
    const spec = cleanPage(raw);
    if (!spec || CUSTOM.has(spec.id)) continue;
    // A page from a file or an older build may hold a key the rules no longer allow there
    // (a guessed switch, an uncovered eject): it isn't drawn.
    for (const pl of spec.plates) pl.add = pl.add.filter(it => !refuseItem(it, KEYS));
    CUSTOM.set(spec.id, spec);
    const from = spec.from && mainPages.find(p => p.id === spec.from);
    mainPages.push({ id: spec.id, name: spec.name, custom: true, theme: from?.theme || from && mainPages.find(p => p.id === (from.role?.tab || from.tab))?.theme || undefined });
  }
}
loadPages();
const savePages = list => { try { localStorage.setItem('xfd-pages', JSON.stringify(list)); } catch { /* private mode */ } };
/** Stores a page of yours (null deletes it) and tells the other screens. */
function putPage(id, spec, tell = true) {
  if (window.__EC_PHONE__) { if (spec) devicePages.set(id, spec); else devicePages.delete(id); }
  else savePages([...storedPages().filter(p => p?.id !== id), ...(spec ? [spec] : [])]);
  if (tell) bridge.share({ pages: { [id]: spec } });
}

// ---------- settings ----------
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem('xfd-' + k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('xfd-' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
// Night mode is off, on, or auto (dark from 20:00 to 07:00 by this PC's clock). Older builds stored a boolean.
const NIGHT_FROM = 20, NIGHT_TO = 7;
// Maker theme: auto (the ship's maker), off, or one maker's theme always. Older builds stored a boolean.
const THEMED = new Set(['DRAK', 'AEGS', 'ORIG', 'MISC', 'ANVL', 'RSI', 'CRUS', 'ARGO', 'CNOU']);
const themeMode = v => (v === false ? 'off' : v === 'off' || THEMED.has(v) ? v : 'auto');
// Ship plates shown on this screen: all four unless you left some out (at least one stays).
const SHIP_PLATES = ['power', 'role', 'flight', 'gear'];
const platesMode = v => (Array.isArray(v) && v.some(x => SHIP_PLATES.includes(x)) ? SHIP_PLATES.filter(x => v.includes(x)) : SHIP_PLATES);
// Curated ship pages in the swipe: all of them unless you left some out (none only with pages of your own).
const shipPagesMode = v => (Array.isArray(v) ? SWIPE.filter(x => v.includes(x)) : SWIPE);
// Night backlight in percent; 0 leaves the backlight alone.
const nightLevel = v => [0, 10, 30, 50].includes(+v) ? +v : 30;
const nightMode = v => (v === true ? 'on' : ['on', 'auto'].includes(v) ? v : 'off');
const opts = { night: nightMode(store.get('night', 'off')), sound: store.get('sound', true), flash: store.get('flash', true), auto: store.get('auto', true), recap: store.get('recap', true), alertSound: store.get('alertSound', true), mute: store.get('mute', false), anywhere: store.get('anywhere', false), stack: store.get('stack', true), large: store.get('large', false), shapes: store.get('shapes', false), calm: store.get('calm', false), plates: platesMode(store.get('plates', null)), shipPages: shipPagesMode(store.get('shipPages', null)), size: store.get('size', 'fit') === 'actual' ? 'actual' : 'fit', makerTheme: themeMode(store.get('makerTheme', 'auto')), vibrate: store.get('vibrate', true), nightLight: nightLevel(store.get('nightLight', 30)), layout: store.get('layout', 'telemetry') === 'classic' ? 'classic' : 'telemetry', gameSend: store.get('gameSend', true), tlHidden: [].concat(store.get('tlHidden', [])).filter(tp.isTele) };
// The game link (see the game link section): off until the game shares its telemetry.
let link = { link: 'off', port: 2942, actions: [], live: {} };
/** The welcome screen's module, once it has been opened (welcome.js). */
let welcome = null;
/** A key the game takes through the link, so it needs no keyboard bind (5.0, taps only). */
const byGame = k => !!k && k.role !== 'hold' && tele.viaGame(link, k, 'tap', opts.gameSend);
/** A key the console can press: a keyboard bind, or the game takes it. */
const reach = k => !!k && (!!bindOf(k) || byGame(k));
// Vibration is for paired phones and tablets only; the Edge has no motor.
if (onPhone) haptics.enable(opts.vibrate);
stage.classList.toggle('large', opts.large);
document.body.classList.toggle('shapes', opts.shapes);
document.body.classList.toggle('calm', opts.calm);

// ---------- binds: the player's actionmaps.xml, then our Xeneon profile, then the defaults ----------
function parseActionmaps(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const kb = {}, stick = {}, mouse = {};
  if (doc.querySelector('parsererror')) return { kb, stick, mouse };
  doc.querySelectorAll('action').forEach(a => {
    const name = a.getAttribute('name');
    a.querySelectorAll('rebind').forEach(rb => {
      const input = (rb.getAttribute('input') || '').trim();
      const m = input.match(/^kb\d*_(.*)$/);
      if (m) kb[name] = m[1].trim() || null;
      const j = input.match(/^(js|gp)\d*_(.+)$/);
      if (j && j[2].trim()) stick[name] = input;
      const mo = input.match(/^mo\d*_(.+)$/);
      if (mo && mo[1].trim()) mouse[name] = mo[1].trim();
    });
  });
  return { kb, stick, mouse };
}
// The game keeps keys and mouse buttons in one Keyboard/Mouse slot. Our profile only binds
// actions whose slot is empty by default; where the default is a mouse button (Operator mode:
// middle button) the console presses that button.
const { kb: consoleBinds } = parseActionmaps(consoleXml);
/** Keys earlier versions of our profile gave, from its '<!-- was: action key -->' lines. */
const consoleWas = [...consoleXml.matchAll(/<!-- was: (\S+) (\S+) -->/g)].map(m => [m[1], m[2]]);
const sameKey = (a, b) => !!a && !!b && a.split('+').sort().join('+') === b.split('+').sort().join('+');
let mine = { kb: {}, stick: {}, mouse: {} };
/** A bind the console can press: keys, with a mouse button last at most, or one wheel notch (no axis). */
const pressable = v => !!v && !/maxis/.test(v) && (!/mwheel/.test(v) || /^mwheel_(up|down)$/.test(v));
function bindOf(k) {
  if (!k?.action) return null;
  if (Object.hasOwn(mine.kb, k.action)) {
    const v = mine.kb[k.action];
    return pressable(v) ? v : null;
  }
  return k.defaultKey || consoleBinds[k.action] || null;
}
async function reloadBinds() {
  const text = await bridge.readBinds().catch(() => null);
  mine = text ? parseActionmaps(text) : { kb: {}, stick: {}, mouse: {} };
  const n = Object.keys(mine.kb).length;
  $('binds-note').textContent = text ? trn('binds.fromFile', n) : tr('binds.noFile');
  cache.clear();
  render();
  paintBindHealth();
  paintSetup();
  paintBackups();
}

// ---------- binds copies: the app keeps the last few versions of actionmaps.xml ----------
// When a game update (or a deleted USER folder) wipes the player's binds, Keybinds says so
// and Restore puts the newest copy back in the game's Control Profiles.
let backups = null;
const when = s => new Date(s * 1000).toLocaleString(DATES, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
async function paintBackups() {
  backups = await bridge.bindsBackups().catch(() => null);
  const newest = backups?.copies?.[0];
  const lost = !!(backups?.lost && newest);
  $('act-restore').hidden = !newest;
  $('act-keep').hidden = !lost;
  if (newest) $('restore-note').textContent = trn('binds.restoreNote', newest.binds, { at: when(newest.at), kept: backups.copies.length });
  const card = $('binds-lost');
  card.hidden = !lost;
  if (lost) {
    card.querySelector('b').textContent = tr('binds.lost');
    card.querySelector('p').textContent = tr('binds.lostNote', { now: backups.now == null ? tr('binds.lostNone') : trn('binds.lostHolds', backups.now), at: when(newest.at), held: newest.binds });
  }
  paintBindHealth();
}
/** Every bind and device option in an actionmaps.xml, as a Control Profile the game can load. */
function backupProfile(text, at) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) return null;
  const prof = doc.querySelector('ActionProfiles[profileName="default"]') || doc.querySelector('ActionProfiles');
  if (!prof) return null;
  const e = controls.esc, ser = new XMLSerializer();
  const devices = [...prof.querySelectorAll(':scope > options')]
    .map(o => [o.getAttribute('type'), o.getAttribute('instance')])
    .filter(([t, i]) => /^(keyboard|mouse|joystick|gamepad)$/.test(t || '') && /^\d+$/.test(i || ''))
    .map(([t, i]) => `   <${t} instance="${i}"/>`);
  if (!devices.length) devices.push('   <keyboard instance="1"/>');
  const body = [...prof.children].filter(c => ['deviceoptions', 'options', 'modifiers', 'actionmap'].includes(c.tagName)).map(c => ' ' + ser.serializeToString(c).replace(/ xmlns="[^"]*"/g, ''));
  if (!body.some(b => b.startsWith(' <actionmap'))) return null;
  return `<ActionMaps version="1" optionsVersion="2" rebindVersion="2" profileName="edge-cockpit-backup">
 <CustomisationUIHeader label="edge-cockpit-backup" description="${e(tr('binds.backupDescription', { at: when(at) }))}" image="">
  <devices>
${devices.join('\n')}
  </devices>
 </CustomisationUIHeader>
${body.join('\n')}
</ActionMaps>
`;
}
async function restoreBinds() {
  const newest = backups?.copies?.[0];
  if (!newest) return;
  try {
    const xml = backupProfile(await bridge.readBindsBackup(newest.file), newest.at);
    if (!xml) { toast(tr('binds.copyEmpty')); return; }
    await bridge.installProfileBinds(xml, true);
    toast(tr('binds.restored'));
  } catch (err) { toast(String(err?.message || err)); }
}
async function keepBinds() {
  await bridge.dismissBindsLoss().catch(() => {});
  await paintBackups();
  toast(tr('binds.kept'));
}

/** Modifiers the game also binds on their own, so a chord with one presses that action too. */
const LONE_MODIFIERS = { rshift: tr('health.lone.rshift'), lshift: tr('health.lone.lshift'), lctrl: tr('health.lone.lctrl') };
/**
 * The keybind check: every key the console can send, against the binds in use.
 * Missing: no keyboard key at all. Stick only: bound to a joystick, which the panel
 * can't press. Shared: two different actions on the same key in the same part of the
 * game, with the same press type, so one press does both.
 */
function bindHealth() {
  const byAction = new Map();
  const add = k => { if (k?.action && !byAction.has(k.action)) byAction.set(k.action, k); };
  for (const k of KEYS.values()) { add(k); k.steps?.forEach(st => add(st.key)); }
  const missing = [], stick = [], shared = [], mouse = [], held = [], game = [], seen = new Map();
  for (const k of byAction.values()) {
    const spec = bindOf(k);
    // An earlier profile of ours put a key where the game's default mouse button was.
    if (/mouse\d|mwheel/.test(k.defaultKey || '') && consoleWas.some(([a, key]) => a === k.action && sameKey(key, spec))) mouse.push(tr('health.lostButton', { key: k.label, button: mouseText(k.defaultKey) }));
    if (!spec) { (byGame(k) ? game : mine.stick[k.action] ? stick : missing).push(k.label); continue; }
    // The game fires a modifier's own action even mid-chord: right Shift alone is Lock rotation.
    const parts = spec.split('+'), lone = parts.find(p => Object.hasOwn(LONE_MODIFIERS, p));
    if (parts.length > 1 && lone && spec !== k.defaultKey) held.push(tr('health.heldKey', { key: k.label, bind: keyText(spec), also: LONE_MODIFIERS[lone] }));
    const id = `${k.actionmap || ''}|${k.activation || ''}|${spec}`;
    const other = seen.get(id);
    // The game itself puts some actions on one key and picks by context (mining and salvage mode on M).
    if (other && !(spec === k.defaultKey && spec === other.defaultKey)) shared.push(tr('health.sharedKey', { a: other.label, b: k.label, bind: keyText(spec) }));
    else seen.set(id, k);
  }
  return { total: byAction.size, missing, stick, shared, mouse, held, game };
}
function mouseText(spec) { return spec.split('+').map(p => ({ mouse1: tr('health.mouse1'), mouse2: tr('health.mouse2'), mouse3: tr('health.mouse3') }[p] || keyText(p))).join(' + '); }
const listOf = (a, n = 4) => a.slice(0, n).join(', ') + (a.length > n ? trn('common.andMore', a.length - n) : '');
function paintBindHealth() {
  const h = bindHealth();
  const bad = h.missing.length + h.stick.length;
  const row = $('bind-health');
  const odd = h.mouse.length + h.held.length;
  row.className = `health ${bad || odd ? 'warn' : h.shared.length ? 'info' : 'ok'}`;
  row.querySelector('b').textContent = bad
    ? trn('health.cantPress', bad, { total: h.total })
    : h.game.length ? trn('health.allPress', h.total) : trn('health.allBound', h.total);
  const lines = [];
  if (h.missing.length) lines.push(tr('health.missing', { keys: listOf(h.missing) }));
  if (h.stick.length) lines.push(tr('health.stick', { keys: listOf(h.stick) }));
  if (h.game.length) lines.push(tr('health.game', { keys: listOf(h.game) }));
  if (h.shared.length) lines.push(tr('health.shared', { keys: listOf(h.shared, 2) }));
  if (h.mouse.length) lines.push(tr('health.mouse', { keys: listOf(h.mouse) }));
  if (h.held.length) lines.push(tr('health.held', { keys: listOf(h.held, 2) }));
  if (bad || odd) lines.push(tr('health.fix'));
  row.querySelector('p').textContent = lines.join('\n') || tr('health.checked');
  const chip = $('binds-chip'), lost = !!backups?.lost;
  chip.hidden = !bad && !lost;
  chip.querySelector('span').textContent = lost ? tr('chips.bindsReset') : trn('chips.unbound', bad);
  $('binds-dot').hidden = !bad && !lost;
  return h;
}
const keyText = spec => (spec || '').split('+').map(p => ({ mwheel_up: 'Wheel up', mwheel_down: 'Wheel down' }[p] || p.replace(/^mouse(\d)$/, 'Mouse $1'))).map(p => ({ ralt: 'RAlt', lalt: 'LAlt', rctrl: 'RCtrl', lctrl: 'LCtrl', rshift: 'RShift', lshift: 'LShift', backspace: 'Bksp',
  comma: ',', period: '.', slash: '/', backslash: '\\', semicolon: ';', apostrophe: "'", lbracket: '[', rbracket: ']', minus: '-', equals: '=' }[p] || p.toUpperCase())).join(' ');

// ---------- sound ----------
let audio;
function tick(kind) {
  haptics.buzz(kind);
  if (!opts.sound || opts.mute) return;
  try {
    audio ||= new AudioContext();
    const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
    const f = { critical: 160, arm: 320, toggle: 540, hold: 280, page: 900, error: 110, detent: 1400 }[kind] || 720;
    o.type = kind === 'critical' || kind === 'error' ? 'sawtooth' : 'triangle';
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * .55, t + .05);
    g.gain.setValueAtTime(kind === 'detent' ? .05 : .12, t); g.gain.exponentialRampToValueAtTime(.0001, t + .08);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .09);
  } catch { /* no audio device */ }
}

// ---------- alerts ----------
// A banner and a short tone when something changes that needs you: a CrimeStat, armistice, your ship disabled.
let bannerTimer;
function raise({ text, tone }) {
  const b = $('banner');
  b.className = `banner ${tone}`;
  b.textContent = text;
  void b.offsetWidth;
  b.classList.add('show');
  stage.classList.remove('flash-bad', 'flash-warn', 'flash-good');
  void stage.offsetWidth;
  stage.classList.add(`flash-${tone}`);
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { b.classList.remove('show'); stage.classList.remove(`flash-${tone}`); }, 4000);
  if (opts.alertSound && !opts.mute) alertTone(tone);
}
function alertTone(tone) {
  try {
    audio ||= new AudioContext();
    const notes = { bad: [880, 660, 880, 660], warn: [660, 520], good: [520, 780] }[tone] || [660];
    notes.forEach((f, i) => {
      const t = audio.currentTime + i * .14, o = audio.createOscillator(), g = audio.createGain();
      o.type = tone === 'bad' ? 'square' : 'triangle';
      o.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.09, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + .12);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .13);
    });
  } catch { /* no audio device */ }
}

// ---------- toast ----------
let toastTimer;
function toast(text, action) {
  $('toast-text').textContent = text;
  const b = $('toast-act');
  b.hidden = !action;
  if (action) { b.textContent = action.label; b.onclick = () => { $('toast').classList.remove('show'); action.run(); }; }
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), action ? 6000 : 3200);
}

// ---------- sending keys ----------
// How long a tap holds the key, by Star Citizen activation mode; hold keys are held at least this long.
const HOLD_MS = { delayed_press: 350, delayed_press_medium: 1100, delayed_press_long: 1600, delayed_hold: 350, delayed_hold_long: 1600, delayed_hold_no_retrigger: 350 };
const holdMs = k => HOLD_MS[k.activation] || 70;

const flash = (node, cls) => { if (!node) return; node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls); setTimeout(() => node.classList.remove(cls), 600); };
function failed(err, k, node) {
  const msg = String(err?.message || err);
  flash(node, 'error');
  tick('error');
  if (msg === 'no-game') toast(tr('send.noGame'), { label: tr('send.testMode'), run: () => setOpt('anywhere', true) });
  else if (msg === 'blocked') toast(tr('send.blocked'), { label: tr('send.restartAdmin'), run: bridge.runAsAdmin });
  else if (msg === 'unbound') toast(tr('send.unbound', { key: k.label }), { label: tr('send.addBinds'), run: installBinds });
  else toast(msg);
}

// A missile key sweeps the rack's tubes once: feedback that the key went out, not a count.
function missileSweep(k) {
  const m = /_(increase|decrease|reset)_max_missiles$/.exec(k.action || '');
  if (!m) return;
  for (const r of document.querySelectorAll('.mrack')) {
    r.classList.remove('increase', 'decrease', 'reset');
    void r.offsetWidth;  // restart the animation on a quick second press
    r.classList.add(m[1]);
  }
}

async function send(k, mode, ms, node) {
  if (K.dry) return true;  // the page editor's Try it: presses light up, nothing is sent
  // Through the game when it takes this action: no keybind or focus needed. Anything but
  // "ok" (an action it refuses, a dropped link) falls back to the key.
  let refused = null;
  if (tele.viaGame(link, k, mode, opts.gameSend)) {
    const r = await bridge.gameAction(k.action).catch(() => 'failed');
    if (r !== 'ok') refused = r;
    else lastPress = { label: k.label, via: 'ok' };
    if (r === 'ok') {
      missileSweep(k);
      if (info.focused && /^spaceship|^vehicle/.test(k.actionmap || '')) { watch.shipKeys++; paintPatch(); }
      if (!$('sheet').hidden) paintLink();
      return true;
    }
  }
  const spec = bindOf(k);
  if (mode !== 'up') lastPress = { label: k.label, via: refused || 'key' };
  if (!spec) { failed('unbound', k, node); return false; }
  // A double-tap action (power throttle to maximum or minimum) needs two taps: one moves a step.
  const taps = mode === 'tap' && k.activation === 'double_tap' ? 2 : 1;
  for (let i = 0; i < taps; i++) {
    if (i) await sleep(80);
    try { await bridge.sendKey(spec, mode, ms, opts.anywhere); } catch (e) { failed(e, k, node); return false; }
  }
  if (mode !== 'up') missileSweep(k);
  if (mode !== 'up' && info.focused && /^spaceship|^vehicle/.test(k.actionmap || '')) { watch.shipKeys++; paintPatch(); }
  return true;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Runs a key once: a tap long enough for its activation mode, or a macro's steps. */
async function fire(k, node) {
  if (!k) return false;
  if (k.role === 'macro') {
    for (const step of k.steps) {
      if (step.delay) await sleep(step.delay);
      else if (step.key) {
        if (!(await send(step.key, 'tap', holdMs(step.key), node))) return false;
        if (step.key.state) flip(step.key.state);
      }
    }
    return true;
  }
  return send(k, 'tap', holdMs(k), node);
}

// Readouts that follow what you press, since the game doesn't report them.
const local = { speed: 50, laser: 50, spacing: 50, beam: 50, navmode: 0 };

async function wheel(clicks, node, mods) {
  if (K.dry) return;
  try { await bridge.wheel(clicks, opts.anywhere, mods); } catch (e) { failed(e, { label: tr('send.wheel') }, node); }
}

// Controls that step a value the game keeps: each names its raise and lower actions with the game's
// default bind. The speed limiter steps with LAlt + wheel (the bare wheel picks weapon presets);
// laser power and beam spacing read the bare wheel (the wheel axis of `axis`). scripts/check_layout.py checks these against
// the game's defaults.
const STEPS = {
  limiter: { label: 'scenes.speedLimit', up: ['v_ifcs_speed_limiter_increment', 'lalt+mwheel_up'], down: ['v_ifcs_speed_limiter_decrement', 'lalt+mwheel_down'] },
  laser: { label: 'scenes.laserPower', axis: 'v_increase_mining_throttle', up: ['v_increase_mining_throttle', 'maxis_z'], down: ['v_decrease_mining_throttle', 'maxis_z'] },
  spacing: { label: 'scenes.beamSpacing', axis: 'v_salvage_beam_spacing_rel', up: ['v_salvage_increase_beam_spacing', 'maxis_z'], down: ['v_salvage_decrease_beam_spacing', 'maxis_z'] },
};
/** The player's bind for a stepping action: their keyboard or mouse slot, else the game default. */
function stepBind(action, stock) {
  const kb = Object.hasOwn(mine.kb, action) ? mine.kb[action] : undefined;
  return kb || mine.mouse[action] || (kb === undefined ? stock : null);
}
/**
 * Steps a value by `steps` (positive raises it) through whatever its action is bound to: a key,
 * a wheel turn with the bind's modifiers (the wheel axis counts), or the game default.
 */
async function step(id, steps, node) {
  const c = STEPS[id];
  const [action, stock] = c[steps > 0 ? 'up' : 'down'];
  const v = stepBind(action, stock);
  const w = v?.match(/^(?:(.*)\+)?(?:mwheel_(up|down)|maxis_z)$/);
  if (w) return wheel((w[2] ? (w[2] === 'up' ? 1 : -1) : Math.sign(steps)) * Math.abs(steps), node, w[1] || null);
  if (v && !/mouse|maxis/.test(v)) {
    for (let i = 0; i < Math.abs(steps); i++) if (!(await send({ label: tr(c.label), action }, 'tap', 60, node))) return;
    return;
  }
  failed(tr('send.stepUnbound', { key: tr(c.label) }), null, node);
}

/**
 * Gives a touch target its key's behaviour: tap, hold (down while touched), a long
 * press or double tap for a second action, a macro, or tap twice for a critical key.
 * `label` is a separate element that lights with the target (dial wedges).
 */
function bind(node, k, { label } = {}) {
  const fired = () => { if (opts.flash) flash(node, 'fired'); };
  const role = k.role;
  if (role === 'hold') {
    const min = holdMs(k);
    node.style.setProperty('--hold-ms', Math.max(min, 250) + 'ms');
    let t0 = 0, sent = null;
    controls.pressable(node, {
      down: () => { t0 = performance.now(); sent = send(k, 'down', null, node); tick('hold'); node.classList.add('held'); label?.classList.add('lit'); },
      up: async () => {
        const wait = Math.max(0, min - (performance.now() - t0));
        const ok = await sent;
        if (wait) await sleep(wait);
        if (ok) await send(k, 'up', null, node);
        node.classList.remove('held'); label?.classList.remove('lit');
      },
    });
    return;
  }
  if (role === 'critical') {
    let timer;
    const st = node.querySelector('.st');
    const disarm = () => { node.classList.remove('armed'); if (st) st.textContent = ''; };
    controls.pressable(node, {
      up: async () => {
        clearTimeout(timer);
        if (!node.classList.contains('armed')) { tick('arm'); node.classList.add('armed'); if (st) st.textContent = tr('keys.tapAgain'); timer = setTimeout(disarm, 3000); }
        else { tick('critical'); disarm(); if (await fire(k, node)) fired(); }
      },
    });
    return;
  }
  const primary = async () => {
    // The key goes first; the click and the light follow.
    const sent = fire(k, node);
    tick(k.state ? 'toggle' : 'tap');
    if (role === 'macro') node.classList.add('held');
    if (await sent) { fired(); if (k.state) flip(k.state); }
    node.classList.remove('held');
  };
  const alt = async other => { tick('toggle'); if (await fire(other, node)) { fired(); toast(other.label); } };
  let longTimer, longDone = false, lastUp = 0, single;
  controls.pressable(node, {
    down: () => {
      longDone = false;
      label?.classList.add('lit');
      if (k.more?.hold) longTimer = setTimeout(() => { longDone = true; alt(k.more.hold); }, 550);
    },
    up: () => {
      label?.classList.remove('lit');
      clearTimeout(longTimer);
      if (longDone) return;
      if (k.more?.double) {
        const now = performance.now();
        if (now - lastUp < 300) { clearTimeout(single); lastUp = 0; alt(k.more.double); return; }
        lastUp = now; single = setTimeout(primary, 300);
        return;
      }
      primary();
    },
    cancel: () => { clearTimeout(longTimer); label?.classList.remove('lit'); },
  });
}

// ---------- switch state ----------
// The game doesn't report what a toggle key leaves on or off (G-safe, doors, lights), and
// it can change in game without the panel, so a toggle shows no state: it flicks and springs
// back. Keys that set one state (gimbals locked, gear down) show the last one sent, and
// nothing until one is sent.
const states = {};
const tracked = st => st.kind === 'set';
const isOn = st => st.kind === 'set' && states[st.key] === st.value;
const known = key => key in states;
function flip(st) {
  // The game reports a switch a moment after it moves: until then, what the console just set stands.
  if (teleKeys.has(st.key)) holdoff[st.key] = performance.now() + HOLDOFF_MS;
  if (tracked(st)) { states[st.key] = st.value; repaint(); bridge.share({ st: { [st.key]: st.value } }); return; }
  // A toggle flips whatever the game had, so the matching switch no longer knows, unless the game says.
  if (st.key in states && !teleKeys.has(st.key)) { delete states[st.key]; repaint(); bridge.share({ st: { [st.key]: null } }); }
  for (const node of document.querySelectorAll(`#console [data-state]`)) {
    if (JSON.parse(node.dataset.state).key !== st.key) continue;
    node.classList.add('on');
    setTimeout(() => node.classList.remove('on'), 350);
  }
}
/** State another screen (the PC or a phone) changed. */
/** A page of yours left: nothing points at it any more. */
function pageGone(id) {
  loadPages(); cache.delete(id);
  if (lastShip === id) lastShip = 'flight';
  if (rolePage === id) rolePage = null;
  if (current === id) show('flight');
}
function shared(s) {
  // Pages of yours, saved on another screen (the PC keeps them; a Device shows them).
  if (s.pages && typeof s.pages === 'object') {
    for (const [id, spec] of Object.entries(s.pages)) {
      const clean = spec && cleanPage(spec);
      if (spec && !clean) continue;
      putPage(id, clean, false);
      if (!clean) pageGone(id);
      else if (!(editor.isOpen() && current === id)) { loadPages(); cache.delete(id); if (current === id) render(); }
    }
  }
  // A page being edited on another screen: shown here as it changes, until Done.
  if ('preview' in s && !editor.isOpen()) {
    const spec = s.preview && cleanPage(s.preview);
    if (spec && CUSTOM.has(spec.id)) CUSTOM.set(spec.id, spec);
    else if (!s.preview) loadPages();
    for (const id of CUSTOM.keys()) cache.delete(id);
    if (CUSTOM.has(current)) render();
  }
  if (s.gl && onPhone) { link = { ...link, link: s.gl.link, actions: s.gl.actions || [] }; gameBinds(); }
  if (Array.isArray(s.tk)) teleKeys = new Set(s.tk);
  if ('st' in s) {
    if (s.st === null) for (const key of Object.keys(states)) delete states[key];
    else for (const [k, v] of Object.entries(s.st)) { if (v === null) delete states[k]; else states[k] = v; }
    repaint();
  }
  if (Array.isArray(s.sp) && onPhone) { opts.shipPages = shipPagesMode(s.sp); applyShipPages(); }
  if (s.page && s.page !== current) show(s.page, true);
}
function repaint() {
  for (const node of document.querySelectorAll('#console [data-state]')) {
    const st = JSON.parse(node.dataset.state);
    if (!tracked(st)) { paintLamp(node, st); continue; }
    const on = isOn(st);
    node.classList.toggle('on', on);
    const s = node.querySelector(':scope > .cap > .st, :scope > .st');
    if (s && st.labels) s.textContent = st.labels[on ? 0 : 1];
  }
  for (const node of document.querySelectorAll('#console .painted')) node.paint();
  paintCounts();
  paintVitalKeys();
}

// ---------- game link: Star Citizen's own telemetry ----------
// With the game sharing its state, switches show where the ship really is, push-buttons for
// what the game reports get a lamp, and the status display shows the game's instruments. What
// the game doesn't send keeps the classic behaviour. With telemetry off, nothing changes.
const teleOn = () => link.link === 'live' && opts.layout !== 'classic';
/** Your aUEC balance while the game link is live and sends it, else null (the game left it out of Game.log in 2025). */
const balance = () => { const b = link.link === 'live' ? link.live?.actor?.state?.uec_balance : null; return b == null ? null : Number(b); };
let teleKeys = new Set();           // state keys whose value came from the game
const holdoff = {};                 // key -> until when the game's value waits
const HOLDOFF_MS = 800;
let linkShared = '', byGameNow = '';
/** Keys with no keyboard bind that the game takes: the bind health, and GAME on their caps. */
function gameBinds() {
  const g = paintBindHealth().game.join('|');
  if (g !== byGameNow) { byGameNow = g; cache.clear(); render(); }
}
function applyTelemetry(u) {
  if (u) link = u;
  if (onPhone) return;
  noteBalance();
  const want = {};
  if (teleOn()) {
    Object.assign(want, tele.switchesOf(link.live), tele.keyLamps(link.live));
    const cm = tele.countermeasures(link.live), g = tele.guns(link.live);
    if (cm.decoy != null) want.cm_decoy = cm.decoy;
    if (cm.noise != null) want.cm_noise = cm.noise;
    if (g) want.guns_ready = `${g.ready}/${g.total}`;
  }
  const now = performance.now(), changed = {};
  for (const k of teleKeys) if (!(k in want)) { delete states[k]; changed[k] = null; }
  for (const [k, v] of Object.entries(want)) {
    if ((holdoff[k] || 0) > now) continue;
    if (states[k] !== v) { states[k] = v; changed[k] = v; }
  }
  const keys = Object.keys(want), moved = keys.length !== teleKeys.size || keys.some(k => !teleKeys.has(k));
  teleKeys = new Set(keys);
  const gl = JSON.stringify({ link: link.link, actions: link.actions });
  if (gl !== linkShared) gameBinds();
  if (Object.keys(changed).length || moved || gl !== linkShared) {
    repaint();
    bridge.share({ st: changed, tk: keys, gl: JSON.parse(gl) });
    linkShared = gl;
  }
  paintTele();
  paintGauges();
  if (!$('sheet').hidden) paintLink();
}
let lastGauges = 'tl-instruments', gaugesShown = null;
/** The Telemetry pages: filled from each update; when telemetry goes away, back to the ship. */
let seatSeen = '';
function paintGauges() {
  const on = teleOn();
  if (on) {
    tp.observe(link.live);
    // Into a gunner's seat: the Turret page; out of it: back to the ship.
    const st = link.live?.actor?.state, seat = st ? `${st.crew_role}:${st.seat_name || ''}` : '';
    if (seat !== seatSeen) {
      seatSeen = seat;
      if (tp.isGunner(link.live)) { if (current !== 'tl-turret' && !opts.tlHidden.includes('tl-turret')) show('tl-turret'); }
      else if (current === 'tl-turret' && seat) show(shownPage(rolePage || lastShip));
      // Into the pilot seat. 4.10 often logs nothing when you sit back down, so Follow game
      // would stay on On foot: the game link says which ship.
      const cls = link.live?.vehicle?.class_name;
      if (st?.crew_role === 1 && cls && !game.seated) {
        game = reduce(game, { type: 'seat', seated: true, ship: cls, id: /_(\d+)$/.exec(link.live.vehicle.name || '')?.[1] || null });
        follow(false);
        paintStatus();
      }
    }
    autoApproach(st);
    autoMining();
  } else { seatSeen = ''; tp.forget(); leaveApproach(); }
  if (on !== gaugesShown) { gaugesShown = on; paintSoftkeys(); }
  // Status screens of yours that show game values follow every update.
  if (CUSTOM.has(current)) for (const node of document.querySelectorAll('#console .custom-screen.painted')) node.paint();
  if (!tp.isTele(current)) return;
  if (!on) { show(opts.auto && lastAuto ? lastAuto : shownPage(rolePage || lastShip)); return; }
  tp.paint($('console'), link.live);
}
// Follow game, flying from the pilot seat: Approach around the ground (lib/approach.js), then back
// to the page you were on. A page you pick meanwhile wins until the next landing or takeoff.
// Out of the pilot seat (on foot, another seat, the link gone) it hands the page back at once, to
// what Follow game shows now: On foot after you get out, rather than the ship page you left.
// Follow game, 5.0 and later: in a mining ship, switching to scanning or mining mode opens its page,
// once per switch. No recording has the field yet, so this waits.
let opSeen = null;
function autoMining() {
  const op = tele.operatorMode(link.live);
  if (op === opSeen) return;
  opSeen = op;
  // Only in a mining ship: fighters scan too.
  if (!opts.auto || (op !== tele.OP.scanning && op !== tele.OP.mining) || !rolePage || moduleOf(rolePage) !== 'mining') return;
  if (current !== rolePage) show(rolePage);
}
let approachState = approach.idle(), approachBack = null, approachFollow = null, seatLeftAt = -Infinity;
function autoApproach(st) {
  const d = tp.flightOf(link.live);
  if (!d.v || st?.crew_role !== 1) { leaveApproach(); return; }
  const r = approach.step(approachState, d, performance.now());
  approachState = r.state;
  // Game.log just said you got out: the last vehicle updates can't open it again. Only for a
  // moment: 4.10 often logs no line when you sit back down, so the log can't gate it for good.
  const can = opts.auto && performance.now() - seatLeftAt > approach.HOLD_MS && tp.pages(link.live).some(p => p.id === 'tl-approach');
  if (r.act === 'open' && can && current !== 'tl-approach') { const back = current; show('tl-approach'); approachBack = back; approachFollow = lastAuto; }
  else if (r.act === 'close') handBack();
}
/** Back from an automatic Approach: where Follow game went meanwhile, else the page you were on. */
function handBack() {
  const back = approachBack, was = approachFollow;
  approachBack = approachFollow = null;
  if (!back || current !== 'tl-approach' || !opts.auto) return;
  show(lastAuto && lastAuto !== was ? lastAuto : back);
}
function leaveApproach() {
  if (approachBack) handBack();
  approachState = approach.idle(); approachBack = approachFollow = null;
}
/** A push-button whose state the game reports: a lamp, and the state under its label. */
const ON_OFF = [tr('common.on'), tr('common.off')];
function paintLamp(node, st) {
  const cap = node.matches('.cap') ? node : node.querySelector(':scope > .cap');
  if (!cap) return;
  const show = teleKeys.has(st.key) && typeof states[st.key] === 'boolean';
  cap.classList.toggle('glamp', show);
  cap.classList.toggle('glamp-on', show && states[st.key]);
  let t = cap.querySelector(':scope > .lvt');
  if (!show) { t?.remove(); cap.querySelector(':scope > .lv')?.remove(); return; }
  if (!t) { cap.insertAdjacentHTML('beforeend', '<span class="lv"></span><span class="lvt"></span>'); t = cap.querySelector(':scope > .lvt'); }
  t.textContent = (st.labels || ON_OFF)[states[st.key] ? 0 : 1];
}
/** Decoys and noise left on their keys, and guns ready over the gun groups. */
const GUNS_READY = trf('keys.gunsReady'), GUN_GROUPS = tr('keys.gunGroups');
function paintCounts() {
  for (const [label, key] of [['Decoy', 'cm_decoy'], ['Noise', 'cm_noise']]) {
    for (const cap of document.querySelectorAll(`#console [data-k="${label}"] > .cap`)) {
      const v = teleKeys.has(key) ? states[key] : null;
      let c = cap.querySelector(':scope > .cnt');
      if (v == null) { c?.remove(); continue; }
      if (!c) { cap.insertAdjacentHTML('beforeend', '<span class="cnt"></span>'); c = cap.querySelector(':scope > .cnt'); }
      c.textContent = v;
    }
  }
  for (const p of document.querySelectorAll('#console .guns-placard')) p.textContent = teleKeys.has('guns_ready') ? GUNS_READY({ n: states.guns_ready }) : GUN_GROUPS;
}
// The status display's role line, and the ship's role alone while you sit in its pilot seat.
let baseRole = '', seatRole = null, teleShown = '', teleShape = '';
const teleSet = () => !!setupSeen && (setupSeen.env || setupSeen.channels.some(([, on]) => on));
// On everywhere it can be: 4.10's variable and each channel's user.cfg (PTU added later counts).
const teleAll = () => !!setupSeen && setupSeen.env && setupSeen.channels.every(([, on]) => on);
/**
 * Whether the game link works, on the status screen: live, linked (the game answers but shares
 * nothing until your character spawns), or no answer while the game runs with telemetry turned on.
 * Nothing when it is off and not turned on, so the classic console looks as it did.
 */
function paintTeleChip() {
  const c = $('tele-chip');
  const st = link.link === 'live' ? ['ok', TL.chipLive]
    : link.link === 'linked' ? ['info', TL.chipLinked]
    : teleSet() && info.running ? ['warn', TL.chipNoAnswer] : null;
  // Only what changed, so the room the status screen made (squeezed) stays as it set it.
  const was = c.hidden ? '' : c.querySelector('span').textContent;
  if ((st ? st[1] : '') === was) return;
  c.hidden = !st;
  if (st) { for (const t of ['ok', 'info', 'warn']) c.classList.toggle(t, t === st[0]); c.querySelector('span').textContent = st[1]; }
  fitChips();
}
/** The status display's telemetry: the ship's instruments seated, your vitals on foot. */
// Its words, looked up once: it repaints with every telemetry update.
const TL = {
  chipLive: tr('chips.telemetryLive'), chipLinked: tr('tele.chipLinked'), chipNoAnswer: tr('tele.chipNoAnswer'),
  shipLine: trf('tele.shipLine'), shields: tr('tele.shields'), hull: tr('tele.hull'), boost: tr('tele.boost'),
  speed: tr('tele.speed'), radarAlt: tr('tele.radarAlt'), vertical: tr('tele.vertical'), lightsClear: tr('tele.lightsClear'),
  footLine: trf('tele.footLine'), eva: tr('tele.eva'), onFoot: tr('tele.onFoot'), breathable: tr('tele.breathable'), notBreathable: tr('tele.notBreathable'),
  health: tr('tele.health'), oxygen: tr('tele.oxygen'), hunger: tr('tele.hunger'), thirst: tr('tele.thirst'),
  bodyTemp: tr('tele.bodyTemp'), heart: tr('tele.heart'), beats: tr('tele.beats'), outside: tr('tele.outside'), gravity: tr('tele.gravity'),
};
// On foot, Consume and Heal target take the status card's caution or warning colour, with the
// reading that called for it, once hunger, thirst or health gets low. Plain otherwise.
const VITAL_KEYS = [['Consume', ['thirst', 'hunger']], ['Heal target', ['health']]];
const VITAL_WORD = { health: tr('tele.health'), hunger: tr('tele.hunger'), thirst: tr('tele.thirst') };
function paintVitalKeys() {
  const body = teleOn() && !game.menu ? tele.vitals(link.live) : null;
  for (const [label, kinds] of VITAL_KEYS) {
    let worst = null;
    for (const k of body ? kinds : []) {
      const g = body[k], st = g ? tele.vitalStep(k, g.pct) : '';
      if (st && (!worst || (st === 'warning' && worst.st !== 'warning') || (st === worst.st && g.pct < worst.pct))) worst = { k, st, pct: g.pct };
    }
    const text = worst ? `${VITAL_WORD[worst.k]} ${worst.pct} %` : '';
    for (const node of document.querySelectorAll(`#console [data-k="${label}"]`)) {
      node.classList.toggle('v-caution', worst?.st === 'caution');
      node.classList.toggle('v-warning', worst?.st === 'warning');
      const face = node.querySelector(':scope > .rbtn, :scope > .cap');
      let t = face?.querySelector(':scope > .vread');
      if (!worst) { t?.remove(); continue; }
      if (!t) { face.querySelector(':scope > b, :scope > .lg').insertAdjacentHTML('afterend', '<span class="vread"></span>'); t = face.querySelector(':scope > .vread'); }
      if (t.textContent !== text) t.textContent = text;
    }
  }
}
function paintTele() {
  paintVitalKeys();
  const mfd = $('mfd'), facts = mfd.querySelector('.facts');
  paintTeleChip();
  const on = teleOn() && !game.menu && !game.down;
  const v = on ? link.live.vehicle : null, body = on && !v ? tele.vitals(link.live) : null;
  const esc = controls.esc;
  let html = '', role = baseRole;
  if (v) {
    const ins = tele.instruments(v), ann = v.annunciators;
    const line = tele.shipLine(link.live);
    if (line && game.seated) role = TL.shipLine({ role: seatRole ?? baseRole, line });
    // What this game version doesn't send (4.10: shields, hull, vertical speed) is left out, not shown as a dash.
    const bar = (n, val, c, way) => val == null ? '' : `<span>${n}</span><i style="--v:${val}%;--c:${c}"></i><em>${way === -1 ? '<b class="dn">▼</b>' : way === 1 ? '<b class="up">▲</b>' : ''}${val}%</em>`;
    const num = (n, val, unit) => val == null ? '' : `<span>${n}<b>${esc(String(val))}<small> ${unit}</small></b></span>`;
    const bars = bar(TL.shields, ins.shields, 'var(--cyan)', tp.shieldTrend()) + bar(TL.hull, ins.hull, 'var(--ok)') + bar(TL.boost, ins.boost, 'var(--hold)');
    const nums = num(TL.speed, ins.speed, 'm/s') + num(TL.radarAlt, ins.radarAlt == null ? null : ins.radarAlt < 100 ? ins.radarAlt.toFixed(1) : Math.round(ins.radarAlt), 'm') + num(TL.vertical, ins.vertical, 'm/s');
    // The warning lights that are lit, in words; ten in full don't fit here, so the rest stay out.
    const lit = ann ? tele.ANNUNCIATORS.map(k => ({ k, l: tele.lamp(ann[k]) })).filter(x => x.l.cls === 'm' || x.l.cls === 'x') : [];
    html = (ann ? `<div class="ann">${lit.length ? lit.map(({ k, l }) => `<b class="${l.cls}${l.flash ? ' fl' : ''}">${tele.ANNUNCIATOR_NAMES[k]}</b>`).join('') : `<span class="clear">${TL.lightsClear}</span>`}</div>` : '')
      + (bars ? `<div class="bars">${bars}</div>` : '') + (nums ? `<div class="rd">${nums}</div>` : '');
  } else if (body) {
    if (body.breathable != null) role = TL.footLine({ where: body.eva ? TL.eva : TL.onFoot, air: body.breathable ? TL.breathable : TL.notBreathable });
    // Two lists, label then value, so all eight fit with the mission and location under them.
    // A flat fill in steps, not a gradient: grey while fine, amber then red past the marks on the track.
    const bar = (k, n, x) => {
      const st = x ? tele.vitalStep(k, x.pct) : '', [c1, c2] = tele.VITAL_STEPS[k];
      return `<span>${n}</span><i class="${st}" style="--v:${x ? x.pct : 0}%;--c1:${c1}%;--c2:${c2}%"></i><em class="${st}">${x ? `${x.pct}<small>%</small>` : '—'}</em>`;
    };
    const num = (n, val, unit, st = '') => `<span>${n}</span><em class="${st}">${val == null ? '—' : `${esc(String(val))}<small>${unit}</small>`}</em>`;
    html = `<div class="vit"><div class="bars">${bar('health', TL.health, body.health)}${bar('oxygen', TL.oxygen, body.oxygen)}${bar('hunger', TL.hunger, body.hunger)}${bar('thirst', TL.thirst, body.thirst)}</div>`
      + `<div class="vn">${num(TL.bodyTemp, body.body == null ? null : body.body.toFixed(1), '°C', tele.bodyStep(body.body))}${num(TL.heart, body.heart, TL.beats)}`
      + `${num(TL.outside, body.outside == null ? null : Math.round(body.outside), '°C')}${num(TL.gravity, body.gravity == null ? null : body.gravity.toFixed(2), 'g')}</div></div>`;
  }
  // A role line or a row of warning lights that wraps differently moves what's under it.
  const shape = role + '|' + (html.match(/<div class="ann">.*?<\/div>/)?.[0] || '');
  const reshaped = shape !== teleShape;
  teleShape = shape;
  if ($('ship-role').textContent !== role) $('ship-role').textContent = role;
  if (html === teleShown) { if (reshaped) fitChips(); return; }
  const had = teleShown;
  teleShown = html;
  let box = $('tlm');
  if (!html) { box?.remove(); mfd.classList.remove('tlm-on'); }
  else {
    if (!box) { box = document.createElement('div'); box.id = 'tlm'; box.className = 'tlm'; facts.prepend(box); }
    // Ten times a second: change only the numbers and bars that moved.
    tp.refill(box, box.childNodes.length ? had : '', html);
    mfd.classList.add('tlm-on');
  }
  if (!had !== !html || reshaped) fitChips();
}
/** Settings › Game link. With `fresh`, asks the PC how telemetry is set up. */
let setupSeen = null;
// Why the game turned a press down (link.why in the strings).
const PRESS_WHY = new Set(['unknown', 'inactive', 'rate-limited', 'filtered', 'hold', 'failed', 'no-link', 'timeout']);
async function paintLink(fresh) {
  if (onPhone) return;
  if (fresh) setupSeen = await bridge.telemetrySetup().catch(() => null);
  const live = link.link === 'live', linked = link.link === 'linked', sends = link.actions.length > 0;
  const state = $('link-state');
  state.className = 'chip ' + (live ? 'ok' : linked ? 'info' : 'warn');
  state.querySelector('span').textContent = live ? tr('link.live') : linked ? tr('link.linked') : tr('common.off');
  $('link-note').textContent = live
    ? tr(sends ? 'link.liveSends' : 'link.liveReads', { port: link.port })
    : linked ? tr('link.linkedNote', { port: link.port })
    : teleSet() && info.running ? tr('link.noAnswer', { port: link.port })
    : tr('settings.link.offNote');
  document.querySelectorAll('#layout-seg button').forEach(b => b.classList.toggle('cur', b.dataset.v === opts.layout));
  paintGaugePages();
  const set = teleSet(), all = teleAll();
  // Partly on (a channel added since): the button turns on the rest.
  $('tele-act').textContent = all ? tr('link.turnOff') : tr('settings.link.turnOn');
  const off = setupSeen ? [!setupSeen.env && '4.10', ...setupSeen.channels.filter(([, on]) => !on).map(([c]) => tr('link.channelCfg', { c }))].filter(Boolean) : [];
  $('tele-act-note').textContent = set
    ? tr(off.length ? 'link.onForNotIn' : 'link.onFor', { on: [setupSeen.env && '4.10', ...setupSeen.channels.filter(([, on]) => on).map(([c]) => tr('link.channelOn', { c }))].filter(Boolean).join(', '), off: off.join(', ') })
    : tr('settings.link.turnOnNote');
  const why = lastPress && !['ok', 'key'].includes(lastPress.via) && (PRESS_WHY.has(lastPress.via) ? tr(`link.why.${lastPress.via}`) : lastPress.via);
  $('press-note').textContent = !lastPress ? tr('settings.link.nothingPressed') : lastPress.via === 'ok' ? tr('link.pressGame', { key: lastPress.label })
    : lastPress.via === 'key' ? tr('link.pressKey', { key: lastPress.label }) : tr('link.pressRefused', { key: lastPress.label, why });
  $('rec-act').textContent = recording ? tr('link.recordStop') : tr('settings.link.record');
  $('rec-note').textContent = recording ? tr('link.recording') : live ? tr('settings.link.recordNote') : tr('link.recordWaits');
  welcome?.refresh();
}
/** Settings > Game link > Telemetry pages: lit = in the swipe; dim = waiting for something the game hasn't sent. */
function paintGaugePages() {
  const seg = $('tlpages-seg');
  if (!seg.childElementCount) for (const p of tp.TELE_PAGES) {
    const b = controls.h(`<button data-v="${p.id}">${controls.esc(p.name)}</button>`);
    controls.pressable(b, { up: () => {
      const hid = opts.tlHidden.includes(p.id) ? opts.tlHidden.filter(x => x !== p.id) : [...opts.tlHidden, p.id];
      // At least one page stays.
      if (hid.length >= tp.TELE_PAGES.length) { toast(tr('link.onePageStays')); return; }
      tick('toggle');
      setOpt('tlHidden', hid);
      if (tp.isTele(current)) paintGauges();
      paintGaugePages();
    } });
    seg.append(b);
  }
  const waits = [];
  for (const b of seg.children) {
    const id = b.dataset.v, why = tp.waitsFor(id, link.live), mine = !opts.tlHidden.includes(id);
    b.classList.toggle('cur', mine);
    b.classList.toggle('waits', mine && !!why);
    if (mine && why) waits.push(tr('link.pageWaits', { page: tp.TELE_PAGES.find(p => p.id === id).name, why }));
  }
  $('tlpages-note').textContent = waits.length ? tr('link.pagesWaiting', { waits: waits.join('. ') }) : tr('link.pagesNote');
}
async function toggleTelemetry() {
  const set = teleAll();
  try {
    setupSeen = await bridge.telemetryEnable(!set);
    toast(set ? tr('link.offNext') : tr('link.onRestart'));
  } catch (e) { toast(tr('common.notChanged', { why: e?.message || e })); }
  paintLink();
  paintTeleChip();
}
let recording = false;
let lastPress = null;
async function toggleRecord() {
  if (!recording && link.link === 'off') { toast(tr('link.startFirst')); return; }
  try {
    const file = await bridge.telemetryRecord(!recording);
    recording = !recording;
    if (file) toast(tr('common.savedTo', { file }));
  } catch (e) { recording = false; toast(tr('link.noRecording', { why: e?.message || e })); }
  paintLink();
}

// ---------- the console ----------
// Ship weapon actionmaps, and on-foot weapons by their icon.
const isWeapon = k => /^spaceship_(weapons|missiles|defensive)$/.test(k.actionmap || '') || /^(rifle|pistol|knife|grenade)$/.test(k.icon || '');
// Colour family of a key: emergency red, weapons amber, flight cyan, everything else systems white.
const FLIGHT = /^spaceship_(movement|quantum|docking|view)$/;
const family = k => !k ? 'sys' : k.role === 'critical' || /eject|self_destruct|panic|emergency/.test(k.action || '') ? 'emg'
  : isWeapon(k) || /^spaceship_target(ing|ing_advanced|_hailing)$/.test(k.actionmap || '') ? 'wpn'
  : FLIGHT.test(k.actionmap || '') ? 'flt' : 'sys';
const theme = page => page.theme || pageById(layout, page.role?.tab || page.tab || 'flight')?.theme || { accent: '#5cc8e6', glyph: 'ship' };
// The Log page's rows, newest first, and the server-lag chip's last stall.
const LOG_MAX = 50, LAG_MS = 45000;
let logRows = [], lagSeen = null, lagTimer = null, liveLog = false, chartFix = null, lastMap = 'map';
let current = 'flight', rolePage = null, lastShip = 'flight', pageAccent = '#5cc8e6', makerAccent = null;
for (const b of SWIPE) if (!opts.shipPages.includes(b)) HIDDEN.add(b);
current = lastShip = shownPage('flight');
/** The page to show for one that may be out of the swipe: a left-out ship page gives way to Flight, else the first page still in. */
function shownPage(id) {
  const base = !CUSTOM.has(id) && swipeBase(id);
  if (!base || !HIDDEN.has(base)) return id;
  return HIDDEN.has('flight') ? swipeList()[0] : 'flight';
}
/** Takes the left-out ship pages out of the swipe, here and on every Device. */
function applyShipPages() {
  HIDDEN.clear();
  for (const b of SWIPE) if (!opts.shipPages.includes(b)) HIDDEN.add(b);
  if (!onPhone) bridge.share({ sp: opts.shipPages });
  cache.clear();
  const to = shownPage(current);
  if (to !== current) show(to); else render();
}
const applyAccent = () => stage.style.setProperty('--accent', makerAccent || pageAccent);

const K = {
  key: l => KEYS.get(l) || null,
  hidden: () => opts.tlHidden,
  fitted: k => {
    const lacks = pageById(layout, current)?.role?.lacks || [];
    return !lacks.some(kit => KIT_KEYS[kit]?.includes(k.label));
  },
  bindText: k => (k.role === 'macro' ? '' : mine.stick[k.action] ? tr('keys.bind.stick') : !bindOf(k) && byGame(k) ? tr('keys.bind.game') : keyText(bindOf(k))),
  isWeapon,
  family,
  bind, fire, wheel, step, flip, isOn, known, local, tick, toast, theme,
  fired: node => { if (opts.flash) flash(node, 'fired'); },
  scale: () => (onPhone && !whole ? phone.phoneScale() : stacked ? sized(twoRows()) : oneRow()),
  swipe: dir => {
    const list = swipeList(), i = swipeIndex(current);
    const base = list[(i + dir + list.length) % list.length];
    tick('page');
    show(!CUSTOM.has(base) && rolePage?.startsWith(base) ? rolePage : base);
  },
  go: id => { tick('page'); show(id); },
  tele: () => link.live,
  repaint: () => paintGauges(),
  /** A live value for a status screen on a page of yours: only what Game.log gave. */
  live: f => {
    if (LIVE_FIELDS.has(f)) return teleOn() ? tp.fieldValue(f, link.live) : null;
    if (f === 'armistice') return game.armistice ? tr('fields.armisticeZone') : tr('fields.weaponsFree');
    if (f === 'ship') return game.seated && game.ship ? shipName(game.ship) : null;
    if (f === 'location') {  // as the status display words it: the place, else the jurisdiction
      const at = game.location ? place(game.location) : null;
      return (at ? [at.name, at.system].filter(Boolean).join(' · ') : (game.jurisdiction || '').replace(/ Jurisdiction$/, '')) || null;
    }
    if (f === 'kills') return String(session.kills || 0);
    if (f === 'shard') { const sh = shardName(game.shard); return sh ? [sh.region, sh.n].filter(Boolean).join(' ') : null; }
    if (f === 'qtTarget') return game.qtTarget ? placeName(game.qtTarget) : null;
    if (f === 'mission') return game.mission?.status === 'active' ? game.mission.contract : null;
    const v = game[f];
    return v == null ? null : String(typeof v === 'object' ? v.name ?? '' : v) || null;
  },
  fieldName: f => FIELDS[f] || '',
  /** A game value on a status screen of yours, as an instrument; null for text. */
  gauge: (f, w, h) => (LIVE_FIELDS.has(f) && teleOn() ? tp.fieldGauge(f, link.live, w, h) : null),
  /** The role module you put on this ship page in arrange mode, if not its own. */
  moduleFor: id => { const role = moduleOf(id), m = role && store.get(`module:${role}`, null); return m && MODULE_NAMES[m] && m !== role ? m : null; },
};
// ---------- your keys ----------
// A spare slot ("Not fitted", where the ship lacks the kit) takes any tap key you pick, and any
// tap key on a page can be swapped for another: long-press it to choose, long-press again to
// change it or go back to stock. Kept per page and slot; a cyan dot marks a key you changed.
let slotN = 0;
const mapN = new Map();
const pickable = k => !k.more && k.role !== 'hold' && k.role !== 'critical';
function longPress(node, fn) {
  let t = null, done = false, at = null;
  const stop = e => { clearTimeout(t); t = null; if (done) { e.stopImmediatePropagation(); node.classList.remove('pressed', 'lit', 'held'); } };
  node.addEventListener('pointerdown', e => {
    done = false; at = e;
    if (!node.hasPointerCapture?.(e.pointerId)) node.setPointerCapture?.(e.pointerId);
    t = setTimeout(() => { done = true; node.classList.remove('pressed'); tick('toggle'); fn(); }, 700);
  }, true);
  node.addEventListener('pointermove', e => { if (t && at && Math.hypot(e.clientX - at.clientX, e.clientY - at.clientY) > 12) { clearTimeout(t); t = null; } }, true);
  node.addEventListener('pointerup', stop, true);
  node.addEventListener('pointercancel', stop, true);
}
K.spare = (x, y, w, ht, r) => {
  const id = `slot:${current}:${slotN++}`;
  const k = KEYS.get(store.get(id, null));
  const el = k && pickable(k) ? controls.keycap(x, y, w, ht, k, { fitted: true, r, kb: w >= 100 }) : controls.blank(x, y, w, ht, r, w >= 100 ? tr('keys.holdToAdd') : '+');
  el.classList.add('spare');
  longPress(el, () => openPicker(id, k));
  return el;
};
/** The key you put in place of a stock key here, if any: { id, key }. Ids follow the stock label, so they survive layout changes. */
K.mapped = stock => {
  if (!stock || !pickable(stock)) return null;
  const n = mapN.get(stock.label) || 0;
  mapN.set(stock.label, n + 1);
  const id = `map:${current}:${stock.label}${n ? `#${n}` : ''}`;
  const k = KEYS.get(store.get(id, null));
  return { id, key: k && pickable(k) && k !== stock ? k : null };
};
K.remappable = (el, id, stock, now) => longPress(el, () => openPicker(id, now || stock, stock));

const PICK_GROUPS = [
  ['flight', tr('picker.group.flight'), /^spaceship_(movement|quantum|docking|view)$/],
  ['weapons', tr('picker.group.weapons'), /^spaceship_(weapons|missiles|defensive|targeting|targeting_advanced|target_hailing)$/],
  ['systems', tr('picker.group.systems'), /^(spaceship_(power|hud|general|radar|scanning)|lights_controller|seat_general|vehicle_\w+|ui_notification|default)$/],
  ['work', tr('picker.group.work'), /^(spaceship_(mining|salvage)|tractor_beam)$/],
  ['foot', tr('picker.group.foot'), /^(player|player_emotes|incapacitated|mapui|player_input_optical_tracking)$/],
];
// Sub-groups inside a tab, by the game's actionmap.
const SUBGROUPS = Object.fromEntries(Object.entries({
  spaceship_movement: 'flightAssists', spaceship_quantum: 'quantum', spaceship_docking: 'docking', spaceship_view: 'view',
  spaceship_weapons: 'guns', spaceship_missiles: 'missiles', spaceship_defensive: 'defensive', spaceship_targeting: 'targeting',
  spaceship_targeting_advanced: 'targeting', spaceship_target_hailing: 'targeting', spaceship_power: 'power', spaceship_hud: 'hud',
  spaceship_general: 'ship', spaceship_radar: 'radar', spaceship_scanning: 'radar', lights_controller: 'lights',
  seat_general: 'seat', vehicle_mfd: 'mfds', vehicle_general: 'ship', ui_notification: 'other', default: 'other',
  spaceship_mining: 'mining', spaceship_salvage: 'salvage', tractor_beam: 'tractor',
  player: 'onFoot', player_emotes: 'emotes', incapacitated: 'downed', mapui: 'map', player_input_optical_tracking: 'other',
}).map(([map, sub]) => [map, tr(`picker.sub.${sub}`)]));
// Remote turrets: entering one is a seat action, the rest the turret's own.
const turret = k => k.actionmap === 'turret_movement' || /^v_enter_remote_turret_/.test(k.action || '');
const SUB_TURRETS = tr('picker.sub.turrets'), SUB_OTHER = tr('picker.sub.other');
const subOf = k => (turret(k) ? SUB_TURRETS : SUBGROUPS[k.actionmap] || SUB_OTHER);
const groupOf = k => (turret(k) ? 'weapons' : PICK_GROUPS.find(g => g[2].test(k.actionmap || ''))?.[0] || 'systems');
const RECENT = 'pick-recent';
let picking = null, pickStock = null, pickNow = null, query = '', typing = false, pickTab = 'flight';
// The page editor's pick: { title, now, base, refuse(label), onPick(label) }. Every key is offered;
// the ones its rules refuse show why, and a switch picks the base of a set-on / set-off pair.
let pickFor = null;
function openEditorPicker(o) {
  pickFor = o;
  picking = 'editor'; pickStock = null; pickNow = KEYS.get(o.now) || KEYS.get(`${o.now} on`) || null;
  query = ''; typing = false;
  $('pick-title').textContent = o.title;
  $('pick-clear').hidden = true;
  $('pick-now').innerHTML = o.list ? trn('picker.found', o.list.length) : o.now ? tr('picker.now', { key: `<b>${controls.esc(o.now)}</b>` }) : tr('picker.empty');
  $('picker').classList.toggle('listing', !!o.list);
  showPickGroup(suggested().length ? 'sug' : pickNow ? groupOf(pickNow) : 'flight');
  $('picker').hidden = false;
}
function openPicker(id, k, stock = null) {
  pickFor = null;
  $('picker').classList.remove('listing');
  picking = id; pickStock = stock; pickNow = k;
  query = ''; typing = false;
  const changed = stock ? k && k !== stock : !!k;
  $('pick-title').textContent = stock ? tr('picker.change') : tr('picker.title');
  $('pick-clear').hidden = !changed;
  $('pick-clear').querySelector('span').textContent = stock ? tr('picker.backToStock') : tr('picker.clear');
  $('pick-now').innerHTML = stock
    ? tr('picker.stock', { key: `<b>${controls.esc(stock.label)}</b>` }) + (changed ? `<br>${tr('picker.now', { key: `<b class="mine">${controls.esc(k.label)}</b>` })}` : '')
    : k ? tr('picker.now', { key: `<b>${controls.esc(k.label)}</b>` }) : tr('picker.empty');
  showPickGroup(suggested().length ? 'sug' : k ? groupOf(k) : 'flight');
  $('picker').hidden = false;
}
const pickKeys = () => [...KEYS.values()].filter(k => (pickFor ? !k.steps || k.role === 'macro' : pickable(k)));
/** Keys like the one in the slot, and the ones you picked lately. */
function suggested() {
  const out = [];
  const ref = pickStock || pickNow;
  if (ref) {
    const all = pickKeys();
    const same = all.filter(k => k !== ref && k.actionmap === ref.actionmap);
    const near = all.filter(k => k !== ref && k.actionmap !== ref.actionmap && subOf(k) === subOf(ref));
    const list = [ref, ...same, ...near].slice(0, 18);
    out.push([tr('picker.like', { key: ref.label }), list]);
  }
  const recent = store.get(RECENT, []).map(l => KEYS.get(l)).filter(k => k && pickable(k));
  if (recent.length) out.push([tr('picker.recent'), recent]);
  return out;
}
/** Folds "X", "X on" and "X off" into one tile with Toggle / On / Off. */
const SEG_TEXT = { Toggle: tr('picker.toggle'), On: tr('common.on'), Off: tr('common.off') };
function fold(keys) {
  const by = new Map(keys.map(k => [k.label, k]));
  const seen = new Set(), tiles = [];
  for (const k of keys) {
    if (seen.has(k)) continue;
    const base = k.label.replace(/ (on|off)$/i, '');
    const t = by.get(base), on = by.get(`${base} on`) || by.get(`${base} On`), off = by.get(`${base} off`) || by.get(`${base} Off`);
    const parts = [[t, 'Toggle'], [on, 'On'], [off, 'Off']].filter(([v]) => v);
    if (parts.length > 1) { parts.forEach(([v]) => seen.add(v)); tiles.push({ label: base, keys: parts }); }
    else { seen.add(k); tiles.push({ label: k.label, keys: [[k, '']] }); }
  }
  return tiles;
}
function tileEl({ label, keys }, hit = '') {
  if (pickFor) return editorTile({ label, keys }, hit);
  const k0 = keys[0][0];
  const isNow = keys.some(([k]) => k === pickNow);
  const name = hit ? controls.esc(label).replace(new RegExp(`(${hit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'i'), '<em>$1</em>') : controls.esc(label);
  const b = controls.h(`<div class="pick fam-${family(k0)} ${isNow ? 'cur' : ''} ${keys.length > 1 ? 'fold' : ''}" role="button">${controls.icon(k0.icon, 22)}<span class="pn">${name}</span>${keys.length > 1
    ? `<span class="pseg">${keys.map(([k, t]) => `<button data-l="${controls.esc(k.label)}" class="${k === pickNow ? 'on' : ''}">${SEG_TEXT[t]}</button>`).join('')}</span>` : ''}</div>`);
  // Pointer capture retargets the lift to the tile, so the segment is read where the touch began.
  let seg = null;
  controls.pressable(b, { down: e => { seg = e.target.closest?.('button[data-l]'); }, up: () => setSlot(seg ? seg.dataset.l : k0.label) });
  return b;
}
const BASE = /^(.*) (on|off)$/i;
/** A tile in the page editor's picker: dimmed with the reason when its rules refuse it. */
function editorTile({ label, keys }, hit) {
  const k0 = keys[0][0];
  const name = hit ? controls.esc(label).replace(new RegExp(`(${hit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'i'), '<em>$1</em>') : controls.esc(label);
  const base = pickFor.base;
  const pickLabel = base ? (keys.some(([, t]) => t === 'On') ? label : k0.label.replace(BASE, '$1')) : null;
  const segs = base ? [] : keys.filter(([, t]) => t);
  const why = base ? pickFor.refuse(pickLabel) : keys.map(([k]) => pickFor.refuse(k.label)).every(Boolean) ? pickFor.refuse(k0.label) : '';
  const unbound = !why && (base ? !(reach(KEYS.get(`${pickLabel} on`)) && reach(KEYS.get(`${pickLabel} off`))) : !reach(k0));
  const isNow = base ? pickFor.now === pickLabel : keys.some(([k]) => k === pickNow);
  const b = controls.h(`<div class="pick fam-${family(k0)} ${isNow ? 'cur' : ''} ${segs.length > 1 ? 'fold' : ''} ${why ? 'no' : ''}" role="button">${controls.icon(k0.icon, 22)}<span class="pn">${name}${
    why ? `<small class="why">${controls.esc(why.split(/[,.;]/)[0])}</small>` : unbound ? `<small class="amber">${tr('picker.unbound')}</small>` : ''}</span>${segs.length > 1
    ? `<span class="pseg">${segs.map(([k, t]) => `<button data-l="${controls.esc(k.label)}" ${pickFor.refuse(k.label) ? 'disabled' : ''}>${SEG_TEXT[t]}</button>`).join('')}</span>` : ''}</div>`);
  let seg = null;
  controls.pressable(b, { down: e => { seg = e.target.closest?.('button[data-l]'); }, up: () => {
    const l = base ? pickLabel : seg ? seg.dataset.l : keys.map(([k]) => k.label).find(x => !pickFor.refuse(x));
    const no = !l || pickFor.refuse(l);
    if (no) { tick('error'); toast(no || why); return; }
    setSlot(l);
  } });
  return b;
}
function section(title, keys, hit) {
  const tiles = fold(keys);
  // In the page editor, what the rules refuse comes last.
  if (pickFor) tiles.sort((a, b) => !!refusedTile(a) - !!refusedTile(b));
  if (!tiles.length) return [];
  return [controls.h(`<div class="pk-h">${controls.esc(title)}</div>`), Object.assign(document.createElement('div'), { className: 'pk-row' })].map((el, i) => {
    if (i) el.append(...tiles.map(t => tileEl(t, hit)));
    return el;
  });
}
function showPickGroup(g) {
  pickTab = g;
  document.querySelectorAll('#pick-tabs .tab[data-g]').forEach(t => t.classList.toggle('cur', t.dataset.g === g && !query));
  paintPick();
}
function paintPick() {
  const out = [];
  const q = query.trim().toLowerCase();
  if (pickFor?.list) {
    const row = Object.assign(document.createElement('div'), { className: 'pk-row' });
    for (const it of pickFor.list) {
      const b = controls.h(`<div class="pick" role="button">${controls.icon('download', 22)}<span class="pn">${controls.esc(it.label)}<small class="why">${controls.esc(it.note || '')}</small></span></div>`);
      controls.pressable(b, { up: () => setSlot(it.label) });
      row.appendChild(b);
    }
    out.push(row);
  } else if (q) {
    const words = q.split(/\s+/);
    const hits = pickKeys().filter(k => words.every(w => k.label.toLowerCase().includes(w))).sort((a, b) => a.label.localeCompare(b.label));
    $('pick-count').textContent = trn('picker.count', hits.length);
    out.push(...section(tr('picker.results'), hits, words[0]));
    if (!hits.length) out.push(controls.h(`<p class="pk-none">${tr('picker.none')}</p>`));
  } else {
    $('pick-count').textContent = '';
    if (pickTab === 'sug') for (const [t, keys] of suggested()) out.push(...section(t, keys));
    else {
      const keys = pickKeys().filter(k => groupOf(k) === pickTab).sort((a, b) => a.label.localeCompare(b.label));
      const subs = [...new Set(keys.map(subOf))];
      for (const s of subs) out.push(...section(s, keys.filter(k => subOf(k) === s)));
    }
  }
  $('pick-grid').replaceChildren(...out);
  $('pick-grid').scrollTop = 0;
  $('pick-q').textContent = query || tr('picker.search');
  $('pick-search').classList.toggle('typing', typing);
  $('pick-search').classList.toggle('empty', !query);
  $('pick-kb').hidden = !typing;
  $('picker').classList.toggle('typing', typing);
}
const refusedTile = ({ label, keys }) => (pickFor.base ? pickFor.refuse(keys.some(([, t]) => t === 'On') ? label : keys[0][0].label.replace(BASE, '$1')) : keys.every(([k]) => pickFor.refuse(k.label)));
function setSlot(label) {
  tick('toggle');
  if (pickFor) {
    const o = pickFor;
    pickFor = null; picking = null;
    $('picker').hidden = true;
    if (label && KEYS.has(label)) store.set(RECENT, [label, ...store.get(RECENT, []).filter(l => l !== label)].slice(0, 9));
    if (label) o.onPick(label);
    return;
  }
  const stockPick = pickStock && label === pickStock.label;
  if (label && !stockPick) {
    store.set(picking, label);
    store.set(RECENT, [label, ...store.get(RECENT, []).filter(l => l !== label)].slice(0, 9));
  } else { try { localStorage.removeItem('xfd-' + picking); } catch { /* private mode */ } }
  $('picker').hidden = true;
  cache.delete(picking.split(':')[1]);
  picking = null; pickStock = null; pickNow = null;
  render();
}
// The panel never takes focus from the game, so search types on its own keyboard.
function buildPickKeyboard() {
  const rows = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
  const kb = $('pick-kb');
  const key = (t, v, cls = '') => {
    const b = controls.h(`<button class="${cls}">${t}</button>`);
    controls.pressable(b, { up: () => {
      tick('tap');
      if (v === 'back') query = query.slice(0, -1);
      else if (v === 'clear') query = '';
      else if (v === 'done') typing = false;
      else query = (query + v).replace(/^\s+/, '').replace(/\s{2,}/g, ' ');
      paintPick();
    } });
    return b;
  };
  kb.append(...rows[0].split('').map(c => key(c, c.toLowerCase())), key('⌫', 'back', 'w'), key('+', '+'),
    ...rows[1].split('').map(c => key(c, c.toLowerCase())), key(tr('keyboard.clear'), 'clear', 'w'), key(tr('common.done'), 'done', 'w primary'),
    ...rows[2].split('').map(c => key(c, c.toLowerCase())), key(tr('keyboard.space'), ' ', 'space'));
}
$('pick-tabs').append(...[['sug', tr('picker.suggested')], ...PICK_GROUPS].map(([g, name]) => {
  const t = controls.h(`<button class="tab" data-g="${g}"><span>${name}</span></button>`);
  controls.pressable(t, { up: () => { tick('page'); query = ''; typing = false; showPickGroup(g); } });
  return t;
}), $('pick-clear'));
buildPickKeyboard();
controls.pressable($('pick-search'), { up: () => { tick('tap'); typing = true; paintPick(); } });
controls.pressable($('pick-clear'), { up: () => setSlot(null) });
controls.pressable($('pick-close'), { up: () => { $('picker').hidden = true; picking = null; pickFor = null; } });

controls.init(K);
initScenes(K);
tp.init(K);

const cache = new Map(); // built plates by page, so switching back is instant
function render() {
  const page = pageById(layout, current);
  pageAccent = theme(page).accent;
  applyAccent();
  if (!cache.has(current)) { slotN = 0; mapN.clear(); cache.set(current, scene(page)); }
  for (const p of cache.get(current)) { phone.unfold(p); p.classList.toggle('moved', !onPhone && !!p.dataset.slot && (moved.has(p.dataset.slot) || (SHIP_PLATES.includes(p.dataset.slot) && !opts.plates.includes(p.dataset.slot)))); }
  $('console').replaceChildren(...cache.get(current));
  const role = moduleOf(current);
  if (role && !CUSTOM.has(current)) arrange.place($('console'), arrange.orderFor(role));
  stack();
  if (!onPhone) fit();
  repaint();
  paintQuantum();
  paintLog();
  world.paint();
  chart.showing(current === 'chart');
  if (tp.isTele(current)) paintGauges();
  paintSoftkeys();
  // A phone folds the plates as painted.
  if (onPhone) fit();
}

function show(id, remote) {
  if (!pageById(layout, id) || arrange.isEditing() || (editor.isOpen() && id !== current)) return;
  if (!remote && id !== current) bridge.share({ page: id });
  if (moduleOf(id)) lastShip = id;
  if (tp.isTele(id)) lastGauges = id;
  if (id === 'map' || id === 'chart') lastMap = id;
  // A page picked during an automatic approach: stay there, nothing to hand back.
  if (id !== 'tl-approach') approachBack = null;
  const changed = id !== current;
  if (changed && (current === 'world' || id === 'world')) world.showing(id === 'world');
  current = id;
  if (changed) render(); else paintSoftkeys();
}

// Soft keys under the status display.
const SOFT = [
  { label: tr('softkeys.ship'), icon: 'ship', go: () => shownPage(rolePage || lastShip), is: id => !!moduleOf(id) },
  { label: tr('softkeys.onFoot'), icon: 'helmet', go: () => 'onfoot', is: id => id === 'onfoot' || id === 'emotes' },
  // Again on the Map page, the Map softkey opens the system chart, and back.
  { label: tr('softkeys.map'), icon: 'map', go: () => current === 'map' ? 'chart' : current === 'chart' ? 'map' : lastMap, is: id => id === 'map' || id === 'chart' },
  { label: tr('softkeys.downed'), icon: 'medical', go: () => 'downed', is: id => id === 'downed' },
  { label: tr('softkeys.log'), icon: 'list', go: () => 'log', is: id => id === 'log' },
  { label: tr('softkeys.verse'), icon: 'globe', go: () => 'world', is: id => id === 'world' },
  { label: tr('softkeys.telemetry'), icon: 'gauge', go: () => { const list = tp.pages(link.live); return list.some(p => p.id === lastGauges) ? lastGauges : list[0].id; }, is: tp.isTele, tele: true },
  { label: tr('softkeys.settings'), icon: 'cog', go: null },
];
function buildSoftkeys() {
  const nav = $('softkeys');
  nav.replaceChildren(...SOFT.map(s => {
    const node = controls.h(`<div class="well"><div class="cap"><span class="led"></span>${controls.icon(s.icon, 18)}<span class="lg${s.label.length > 8 ? ' long' : ''}">${s.label}</span></div></div>`);
    controls.pressable(node, { up: () => { tick('page'); if (s.go) { openSheet(false); show(s.go()); } else openSheet(true); } });
    s.node = node;
    return node;
  }));
}
// The open Settings sheet takes the highlight from the page under it.
function paintSoftkeys() {
  const sheet = !$('sheet').hidden;
  for (const s of SOFT) s.node?.classList.toggle('cur', sheet ? !s.go : !!s.is?.(current));
  const tl = teleOn();
  $('softkeys').classList.toggle('with-gauges', tl);
  for (const s of SOFT) if (s.tele && s.node) s.node.hidden = !tl;
}

// ---------- settings sheet ----------
// Start with Windows and Screen off live in the app, since they matter before the console loads.
const APP_OPTS = ['autostart', 'screen_off', 'phones_only'];
function setOpt(name, v) {
  opts[name] = v;
  if (APP_OPTS.includes(name)) bridge.setPref(name, v); else store.set(name, v);
  if (name === 'stack' || name === 'size') fit();
  if (name === 'plates') render();
  if (name === 'shipPages') { applyShipPages(); paintShipPages(); }
  if (name === 'plates' || name === 'size') paintScreenOpts();
  if (name === 'makerTheme') paintStatus();
  if (name === 'vibrate' && onPhone) haptics.enable(v);
  paintNight();
  stage.classList.toggle('large', !!opts.large);
  document.body.classList.toggle('shapes', !!opts.shapes);
  document.body.classList.toggle('calm', !!opts.calm);
  document.querySelectorAll('.opt[data-opt]').forEach(o => o.classList.toggle('on', !!opts[o.dataset.opt]));
  // Mute all wins over the two sound switches, which stay as set for when sound comes back.
  document.querySelectorAll('.opt[data-opt=sound], .opt[data-opt=alertSound]').forEach(o => o.classList.toggle('muted', !!opts.mute));
  $('auto').classList.toggle('on', opts.auto);
  if (name === 'anywhere') paintIdle();
  if (name === 'auto' && v) follow(true);
  if (name === 'layout') { applyTelemetry(); paintLink(); }
  if (name === 'gameSend') gameBinds();
}
const isNight = (d = new Date()) => opts.night === 'on' || (opts.night === 'auto' && (d.getHours() >= NIGHT_FROM || d.getHours() < NIGHT_TO));
// The backlight level last asked of the PC (undefined: not yet), and whether the screen answered.
let nightSent, nightAnswered = null;
function paintNight() {
  const night = isNight();
  stage.classList.toggle('night', night);
  document.querySelectorAll('#night-seg button').forEach(b => b.classList.toggle('cur', b.dataset.v === opts.night));
  document.querySelectorAll('#nightlight-seg button').forEach(b => b.classList.toggle('cur', +b.dataset.v === opts.nightLight));
  const hh = h => `${String(h).padStart(2, '0')}:00`;
  const light = opts.nightLight && nightAnswered !== false;
  $('night-note').textContent = opts.night === 'auto' ? tr(night ? 'night.autoDimmed' : 'night.autoBright', { from: hh(NIGHT_FROM), to: hh(NIGHT_TO) }) : opts.night === 'on' ? (light ? tr('night.onLight', { level: opts.nightLight }) : tr('night.on')) : tr('settings.screen.nightNote');
  $('nightlight-note').textContent = nightAnswered === false ? tr('night.cantDim')
    : !opts.nightLight ? tr('night.lightOff') : tr('settings.screen.nightLightNote');
  // The PC turns the backlight down at night and back up after, once per change.
  if (onPhone) return;
  const want = night && opts.nightLight ? opts.nightLight : null;
  if (want === nightSent) return;
  nightSent = want;
  bridge.nightBacklight(want).then(ok => { if (ok != null && ok !== nightAnswered) { nightAnswered = ok; paintNight(); } }).catch(() => {});
}
// ---------- display: which screen the console lives on ----------
async function paintDisplays() {
  const d = await bridge.displays().catch(() => null);
  const box = $('displays');
  if (!d) { box.innerHTML = ''; return; }
  const cur = d.list.find(x => x.id === d.current);
  const card = (id, name, note) => `<button class="disp${(d.picked ?? null) === id ? ' cur' : ''}" data-id="${controls.esc(id ?? '')}"><b>${controls.esc(name)}</b><small>${controls.esc(note)}</small></button>`;
  // Scale shows when the screens differ, which is when a move between them can go wrong.
  const mixed = new Set(d.list.map(x => x.scale ?? 100)).size > 1;
  box.innerHTML = card(null, tr('displays.auto'), cur ? tr('displays.now', { name: cur.name }) : tr('displays.finds')) +
    d.list.map(x => card(x.id, x.name, [`${x.width} × ${x.height}`, mixed && x.scale && tr('displays.scale', { scale: x.scale }), x.touch && tr('displays.touch'), x.primary && tr('displays.main')].filter(Boolean).join(' · '))).join('');
  box.querySelectorAll('.disp').forEach(b => controls.pressable(b, { up: async () => {
    tick('toggle');
    await bridge.setDisplay(b.dataset.id || null);
    paintDisplays();
  } }));
  const bad = fitWrong(d);
  // One warning row at a time, size first: the touch chip stays on the status screen.
  $('touch-health').hidden = d.touch_ok || bad;
  $('touch-chip').hidden = d.touch_ok;
  $('fit-health').hidden = !bad;
  $('fit-chip').hidden = !bad;
  if (bad) {
    const [[ww, wh], [gw, gh]] = [d.fit.want, d.fit.got];
    $('fit-health').querySelector('b').textContent = tr('fit.wrong', { gw, gh, ww, wh });
    $('fit-health').querySelector('p').textContent = mixed ? tr('fit.mixed') : tr('fit.notWhole');
    $('act-refit').querySelector('small').textContent = tr('fit.refitNote', { screen: cur?.name || tr('fit.itsScreen') });
  }
}
/** The console's size after its last move differs from its screen's. */
const fitWrong = d => !!d?.fit && (d.fit.want[0] !== d.fit.got[0] || d.fit.want[1] !== d.fit.got[1]);
async function refit() {
  const ok = await bridge.refit().catch(() => false);
  toast(ok ? tr('fit.fixed') : tr('fit.still'));
  paintDisplays(); paintSetup();
}
bridge.onDisplays(() => { paintDisplays(); paintSetup(); });
const TAB_ICONS = { link: 'radar', general: 'cog', screen: 'bulb', feedback: 'pulse', phones: 'phone', binds: 'list', profile: 'person', about: 'download' };
function showSection(sec) {
  document.querySelectorAll('.tab[data-sec]').forEach(t => t.classList.toggle('cur', t.dataset.sec === sec));
  document.querySelectorAll('.pane').forEach(p => { p.hidden = p.dataset.sec !== sec; });
  if (sec === 'screen') paintDisplays();
  if (sec === 'phones') paintPhones();
  if (sec === 'link') paintLink(true);
}
function openSheet(open, sec) {
  if (onPhone) { if (open) phone.openSettings({ set: (plate, mode) => bridge.phoneSet(plate, mode), opts, setOpt, vibrates: !!haptics.can }); return; }
  if (sec) showSection(sec); $('sheet').hidden = !open; paintSoftkeys();
}
document.querySelectorAll('.tab[data-sec]').forEach(t => {
  t.querySelector('svg').innerHTML = GLYPHS[TAB_ICONS[t.dataset.sec]] || '';
  controls.pressable(t, { up: () => { tick('page'); showSection(t.dataset.sec); } });
});
showSection('general');
document.querySelectorAll('.opt[data-opt]').forEach(o => controls.pressable(o, { up: () => { tick('toggle'); setOpt(o.dataset.opt, !opts[o.dataset.opt]); } }));
document.querySelectorAll('#night-seg button').forEach(b => controls.pressable(b, { up: () => { tick('toggle'); setOpt('night', b.dataset.v); } }));
document.querySelectorAll('#nightlight-seg button').forEach(b => controls.pressable(b, { up: () => { tick('toggle'); setOpt('nightLight', +b.dataset.v); } }));
document.querySelectorAll('#theme-seg button').forEach(b => controls.pressable(b, { up: () => { tick('toggle'); setOpt('makerTheme', b.dataset.v); } }));
document.querySelectorAll('#layout-seg button').forEach(b => controls.pressable(b, { up: () => { tick('toggle'); setOpt('layout', b.dataset.v); } }));
document.querySelectorAll('#plates-seg button').forEach(b => controls.pressable(b, { up: () => {
  const v = b.dataset.v, on = opts.plates.includes(v);
  if (on && opts.plates.length === 1) { tick('arm'); toast(tr('plates.keepOne')); return; }
  tick('toggle');
  setOpt('plates', on ? opts.plates.filter(x => x !== v) : SHIP_PLATES.filter(x => x === v || opts.plates.includes(x)));
} }));
document.querySelectorAll('#size-seg button').forEach(b => controls.pressable(b, { up: () => { tick('toggle'); setOpt('size', b.dataset.v); } }));
// Language: every word is looked up as the modules load, so a new one takes a reload.
{
  const want = store.get('lang', 'auto');
  document.querySelectorAll('#lang-seg button').forEach(b => {
    b.classList.toggle('cur', b.dataset.v === want);
    controls.pressable(b, { up: () => { if (b.dataset.v === store.get('lang', 'auto')) return; tick('toggle'); store.set('lang', b.dataset.v); location.reload(); } });
  });
}
// Ship pages in the swipe: each one in or out; the last one stays unless you have pages of your own.
const shipPageName = id => tr(`shipPage.${id.replace(/-(\w)/g, (m, c) => c.toUpperCase())}`);
$('shippages-seg').innerHTML = SWIPE.map(id => `<button data-v="${id}">${controls.esc(shipPageName(id))}</button>`).join('');
document.querySelectorAll('#shippages-seg button').forEach(b => controls.pressable(b, { up: () => {
  const v = b.dataset.v, on = opts.shipPages.includes(v);
  if (on && opts.shipPages.length === 1 && !CUSTOM.size) { tick('arm'); toast(tr('shipPages.keepOne')); return; }
  tick('toggle');
  setOpt('shipPages', on ? opts.shipPages.filter(x => x !== v) : SWIPE.filter(x => x === v || opts.shipPages.includes(x)));
} }));
function paintShipPages() {
  document.querySelectorAll('#shippages-seg button').forEach(b => b.classList.toggle('cur', opts.shipPages.includes(b.dataset.v)));
  const out = SWIPE.length - opts.shipPages.length;
  $('shippages-note').textContent = out ? tr('shipPages.leftOut', { n: out }) : tr('settings.general.pagesNote');
}
paintShipPages();
function paintScreenOpts() {
  document.querySelectorAll('#plates-seg button').forEach(b => b.classList.toggle('cur', opts.plates.includes(b.dataset.v)));
  document.querySelectorAll('#size-seg button').forEach(b => b.classList.toggle('cur', b.dataset.v === opts.size));
  $('plates-note').textContent = opts.plates.length === SHIP_PLATES.length ? tr('settings.screen.platesNote') : trn('plates.leftOut', SHIP_PLATES.length - opts.plates.length);
  $('size-note').textContent = opts.size === 'actual' ? tr('size.actual') : tr('size.fit');
}
paintScreenOpts();
controls.pressable($('sheet-close'), { up: () => openSheet(false) });
controls.pressable($('auto'), { up: () => { tick('toggle'); setOpt('auto', !opts.auto); } });
async function installBinds() {
  try { await bridge.installBinds(); toast(tr('binds.installed')); }
  catch (e) { toast(String(e?.message || e)); }
}
// ---------- wipe lock: touches off for a while, to clean the screen ----------
const WIPE_S = 15;
let wipeEnd = 0, wipeTimer = 0;
function wipe(on = true) {
  clearInterval(wipeTimer);
  $('wipe').hidden = !on;
  if (!on) return;
  wipeEnd = Date.now() + WIPE_S * 1000;
  const paint = () => {
    const left = Math.ceil((wipeEnd - Date.now()) / 1000);
    if (left <= 0) { wipe(false); return; }
    $('wipe-left').textContent = tr('wipe.leftFor', { left });
  };
  paint();
  wipeTimer = setInterval(paint, 1000);
}
// Every press on the lock is swallowed; holding it 1 s ends it early.
{
  let hold = 0;
  const box = $('wipe');
  box.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); clearTimeout(hold); hold = setTimeout(() => { tick('tap'); wipe(false); }, 1000); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) box.addEventListener(ev, () => clearTimeout(hold));
  box.addEventListener('contextmenu', e => e.preventDefault());
  // The clock: hold 1 s to start it.
  let clockHold = 0;
  $('clock').addEventListener('pointerdown', e => { clockHold = setTimeout(() => { tick('toggle'); wipe(true); }, 1000); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) $('clock').addEventListener(ev, () => clearTimeout(clockHold));
}
// The game saved new binds: read them again and say what that did to the console's keys.
bridge.onBinds(async () => {
  const before = bindHealth();
  await reloadBinds();
  const after = bindHealth();
  const lost = after.missing.length + after.stick.length - before.missing.length - before.stick.length;
  toast(lost > 0 ? trn('binds.changedLost', lost) : lost < 0 ? trn('binds.changedGained', -lost) : tr('binds.changed'));
});
// ---------- report a problem: a report file and a bug form filled in; nothing is sent ----------
async function reportData() {
  const [sys, shown] = await Promise.all([bridge.reportInfo().catch(() => ({})), bridge.displays().catch(() => ({ list: [] }))]);
  const h = bindHealth();
  return {
    at: new Date().toISOString(), version: prefs.version, os: sys.os, webview: sys.webview,
    screens: (shown.list || []).map(d => ({ ...d, current: d.id === shown.current })),
    game: { channel: info.channel, build: game.build?.branch ? version(game.build.branch) : null, changelist: game.build?.changelist, running: info.running },
    binds: { total: h.total, missing: h.missing.length, stick: h.stick.length, shared: h.shared.length, copies: backups?.copies?.length ?? 0, lost: !!backups?.lost },
    page: current, ship: game.ship || null, settings: opts, missing: $('patch').hidden ? null : $('patch').dataset.miss,
    lines: recent, me: game.me?.name,
  };
}
async function reportProblem(title = 'Bug: ') {
  const d = await reportData();
  let path = null;
  try { path = await bridge.saveReport(reportText(d)); }
  catch (err) { toast(tr('report.noFile', { why: err?.message || err })); }
  const opened = await bridge.reportIssue(title, issueBody(d, path));
  toast(opened === false ? tr('report.noBrowser') : tr('report.saved'));
}
const acts = { 'act-binds': [() => reloadBinds().then(() => toast(tr('binds.reloaded'))), 'reload'], 'act-install': [installBinds, 'layers'],
  'act-restore': [restoreBinds, 'back'], 'act-keep': [keepBinds, 'x'], 'act-report': [() => reportProblem(), 'chat'],
  'act-admin': [bridge.runAsAdmin, 'shield'], 'act-sleep': [() => { openSheet(false); bridge.sleepScreen(); }, 'moon'],
  'act-refit': [refit, 'reload'], 'act-update': [installUpdate, 'download'], 'act-touch': [() => bridge.fixTouch().then(ok => ok || toast(tr('touch.noSetup'))), 'hand'], 'act-save': [saveProfile, 'download'], 'act-load': [loadProfile, 'reload'], 'act-quit': [bridge.quit, 'power'], 'act-setup': [() => { openSheet(false); showSetup(); }, 'hand'], 'act-wipe': [() => { openSheet(false); wipe(true); }, 'wiper'], 'act-legend': [() => { openSheet(false); showLegend(); }, 'help'], 'act-welcome': [() => { openSheet(false); openWelcome(); }, 'ship'], 'act-telemetry': [toggleTelemetry, 'power'], 'act-record': [toggleRecord, 'camera'] };
for (const [id, [run, icon]] of Object.entries(acts)) {
  $(id).querySelector('svg').innerHTML = GLYPHS[icon] || '';
  controls.pressable($(id), { up: () => { tick('tap'); run(); } });
}
$('qt').querySelector('svg').innerHTML = GLYPHS.quantum;

// ---------- profile: settings, plate order, ship roles and keyboard binds in one file ----------
// Saved as Documents\Edge Cockpit\profile.json, to copy to another PC or keep as a backup.
const PROFILE_OPTS = ['layout', 'gameSend', 'night', 'nightLight', 'sound', 'flash', 'auto', 'recap', 'alertSound', 'mute', 'anywhere', 'stack', 'large', 'shapes', 'calm', 'makerTheme', 'plates', 'shipPages', 'size', 'autostart', 'screen_off', 'phones_only'];
const KEPT_AS_IS = new Set(['layout', 'night', 'nightLight', 'makerTheme', 'plates', 'size']);
/** The keyboard binds in an actionmaps.xml, as a Control Profile the game can load. */
function bindsProfile(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) return null;
  const e = controls.esc, maps = [];
  doc.querySelectorAll('actionmap').forEach(m => {
    const acts = [];
    m.querySelectorAll(':scope > action').forEach(a => {
      const kb = [...a.querySelectorAll('rebind')].map(r => r.getAttribute('input') || '').find(i => /^kb\d*_/.test(i));
      if (kb !== undefined) acts.push(`  <action name="${e(a.getAttribute('name'))}">\n   <rebind input="${e(kb)}"/>\n  </action>`);
    });
    if (acts.length) maps.push(` <actionmap name="${e(m.getAttribute('name'))}">\n${acts.join('\n')}\n </actionmap>`);
  });
  if (!maps.length) return null;
  return `<ActionMaps version="1" optionsVersion="2" rebindVersion="2" profileName="edge-cockpit-profile">
 <CustomisationUIHeader label="edge-cockpit-profile" description="${e(tr('profile.bindsDescription'))}" image="">
  <devices>
   <keyboard instance="1"/>
  </devices>
 </CustomisationUIHeader>
 <modifiers/>
${maps.join('\n')}
</ActionMaps>
`;
}
async function saveProfile() {
  const plates = {}, slots = {}, keys = {}, modules = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith('xfd-order:')) plates[k.slice(10)] = store.get(k.slice(4), null);
    if (k?.startsWith('xfd-slot:')) slots[k.slice(9)] = store.get(k.slice(4), null);
    if (k?.startsWith('xfd-map:')) keys[k.slice(8)] = store.get(k.slice(4), null);
    if (k?.startsWith('xfd-module:')) modules[k.slice(11)] = store.get(k.slice(4), null);
  }
  const ships = await bridge.userShips().catch(() => null);
  const binds = await bridge.readBinds().catch(() => null);
  const profile = {
    app: 'edge-cockpit', format: 1, version: prefs.version, saved: new Date().toISOString(),
    settings: Object.fromEntries(PROFILE_OPTS.map(k => [k, KEPT_AS_IS.has(k) ? opts[k] : !!opts[k]])),
    plates,
    slots,
    keys,
    modules,
    pages: storedPages(),
    ships: (() => { try { return ships ? JSON.parse(ships) : null; } catch { return null; } })(),
    binds: binds ? bindsProfile(binds) : null,
  };
  try { toast(tr('profile.saved', { file: await bridge.saveProfile(JSON.stringify(profile, null, 2)) })); }
  catch (e) { toast(tr('profile.notSaved', { why: e?.message || e })); }
}
async function loadProfile() {
  let p = null;
  try { p = JSON.parse(await bridge.loadProfile() || 'null'); } catch { /* not JSON */ }
  if (p?.app !== 'edge-cockpit') { toast(tr('profile.none')); return; }
  for (const k of PROFILE_OPTS) {
    const v = p.settings?.[k];
    if (k === 'night' && v !== undefined) setOpt(k, nightMode(v));
    else if (k === 'nightLight' && v !== undefined) setOpt(k, nightLevel(v));
    else if (k === 'makerTheme' && v !== undefined) setOpt(k, themeMode(v));
    else if (k === 'plates' && v !== undefined) setOpt(k, platesMode(v));
    else if (k === 'shipPages' && v !== undefined) setOpt(k, shipPagesMode(v));
    else if (k === 'size' && (v === 'fit' || v === 'actual')) setOpt(k, v);
    else if (typeof v === 'boolean') setOpt(k, v);
  }
  for (const [role, order] of Object.entries(p.plates || {})) if (Array.isArray(order)) store.set(`order:${role}`, order);
  for (const [slot, label] of Object.entries(p.slots || {})) if (typeof label === 'string' && KEYS.has(label)) store.set(`slot:${slot}`, label);
  for (const [id, label] of Object.entries(p.keys || {})) if (typeof label === 'string' && KEYS.has(label)) store.set(`map:${id}`, label);
  for (const [role, m] of Object.entries(p.modules || {})) if (typeof m === 'string' && MODULE_NAMES[m]) store.set(`module:${role}`, m);
  // Pages of yours in the profile replace the ones by the same id.
  for (const raw of Array.isArray(p.pages) ? p.pages : []) { const spec = cleanPage(raw); if (spec) putPage(spec.id, spec); }
  loadPages();
  if (p.ships && typeof p.ships === 'object') await bridge.saveUserShips(JSON.stringify(p.ships, null, 2)).catch(() => {});
  let note = tr('profile.loaded');
  if (typeof p.binds === 'string') {
    try { await bridge.installProfileBinds(p.binds); note = tr('profile.loadedBinds'); }
    catch (e) { note = tr('profile.loadedNoBinds', { why: e?.message || e }); }
  }
  await loadUserShips();
  cache.clear();
  render();
  toast(note);
}

// ---------- screen off ----------
// The app turns the screen off when the game isn't running. The console then shows
// nothing at all and draws nothing; a touch anywhere wakes it.
function setDark(dark) {
  $('dark').hidden = !dark;
  document.body.classList.toggle('is-dark', dark);
  if (dark) { openSheet(false); bridge.releaseKeys(); }
}
bridge.onScreen?.(setDark);
$('dark').addEventListener('pointerdown', () => bridge.wakeScreen());

// ---------- updates ----------
// Checked a little after start and every six hours after that, never while the game runs.
let update = null;
function notesHtml(md) {
  const out = [];
  for (const raw of (md || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const text = controls.esc(line.replace(/^[-*]\s+|^#+\s*/, '')).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
    out.push(/^#+\s/.test(line) ? `<h4>${text}</h4>` : /^[-*]\s/.test(line) ? `<li>${text}</li>` : `<p>${text}</p>`);
  }
  return out.join('');
}
function paintUpdate() {
  const chip = $('update');
  chip.hidden = !update;
  if (update) chip.querySelector('span').textContent = tr('update.chip', { version: update.version });
  $('act-update').hidden = !update;
  $('tab-dot').hidden = !update;
  const seen = store.get('whats-new', null);
  const notes = update?.notes || (seen?.version === prefs.version ? seen.notes : '');
  $('upd-state').textContent = update ? tr('update.readyNotes', { version: update.version }) : notes ? tr('update.whatsNew', { version: prefs.version }) : tr('update.upToDate');
  $('upd-notes').hidden = !notes;
  $('upd-notes').innerHTML = notesHtml(notes);
  paintPrompt();
}
// ---------- session recap ----------
// When you leave the game: how long you played and what the log saw, from this session's lines only.
let session = { ...NEW_TALLY };
function showRecap() {
  const t = session, mins = minutes(t);
  if (!opts.recap || onPhone || !t.start || mins < 1) return;
  const ships = t.ships.map(m => lookup(shipsDb.ships, overrides.ships, m)?.name || shipName(m));
  const stat = (n, label) => `<div class="rc-stat"><b>${n}</b><span>${label}</span></div>`;
  // The time keeps its own span, as before: one text run would shape the title a pixel differently.
  const time = mins >= 60 ? tr('recap.hoursMins', { h: Math.floor(mins / 60), m: mins % 60 }) : tr('recap.mins', { m: mins });
  $('rc-title').innerHTML = tr('recap.time', { time: `<span id="rc-time">${controls.esc(time)}</span>` });
  $('rc-stats').innerHTML = [t.kills ? stat(t.kills, tr('recap.kills')) : stat(t.injuries, trn('recap.injuries', t.injuries)), stat(t.deaths, trn('recap.down', t.deaths)),
    stat(t.missions, trn('recap.missions', t.missions)), stat(t.routes, trn('recap.routes', t.routes)),
    t.failed ? stat(t.failed, tr('recap.failed')) : '', t.crimeMax ? stat(t.crimeMax, tr('recap.crime')) : ''].join('');
  const row = (k, v) => (v.length ? `<p><small>${k}</small>${v.map(controls.esc).join(' · ')}</p>` : '');
  $('rc-lists').innerHTML = row(tr('recap.flew'), ships) + row(tr('recap.visited'), t.places) + (t.dropped ? `<p class="ended"><small>${tr('recap.ended')}</small>${controls.esc(droppedText(t.dropped))}</p>` : '');
  $('recap').hidden = false;
  session = { ...NEW_TALLY };
}
controls.pressable($('rc-close'), { up: () => { tick('tap'); $('recap').hidden = true; } });

// ---------- setup check: on first run, and from Settings > General ----------
// Each row says only what the app can see. Admin rights are known only while the game is in front.
let setupOpen = false;
async function paintSetup() {
  if (!setupOpen) return;
  const d = await bridge.displays().catch(() => null);
  const touch = d?.list.find(x => x.touch);
  const h = bindHealth(), bad = h.missing.length + h.stick.length;
  const ch = info.channel ? info.channel.split(/[\\/]/).pop().toUpperCase() : null;
  const cur = d?.list.find(x => x.id === d.current);
  const scales = d && new Set(d.list.map(x => x.scale ?? 100)).size > 1 ? tr('setup.mainScale', { scale: d.list.find(x => x.primary)?.scale ?? 100 }) : '';
  const rows = [
    !d || !cur ? ['unknown', tr('setup.screen'), tr('setup.inApp')]
      : fitWrong(d) ? ['warn', tr('setup.wrongSize', { w: d.fit.got[0], h: d.fit.got[1], screen: cur.name }), tr('setup.shouldBe', { w: d.fit.want[0], h: d.fit.want[1] }), tr('settings.screen.refit'), refit]
      : ['ok', tr('setup.fills', { screen: cur.name }), (cur.scale ? tr('setup.sizeScale', { w: cur.width, h: cur.height, scale: cur.scale }) : tr('setup.size', { w: cur.width, h: cur.height })) + scales],
    !d ? ['unknown', tr('setup.touch'), tr('setup.inApp')]
      : !touch ? ['warn', tr('setup.noTouch'), tr('setup.noTouchNote')]
      : !d.touch_ok ? ['warn', tr('settings.screen.touchElsewhere'), tr('setup.touchWrong', { name: touch.name }), tr('settings.screen.fixTouch'), () => bridge.fixTouch()]
      : ['ok', tr('setup.touchFound'), tr('setup.touchFoundNote', { name: touch.name, w: touch.width, h: touch.height })],
    !ch ? ['warn', tr('setup.noGame'), tr('setup.noGameNote')]
      : ['ok', tr('setup.gameFound'), tr('setup.gameFoundNote', { channel: `${ch}${game.build?.branch ? ' ' + version(game.build.branch) : ''}`, log: info.log ? tr('setup.logReadable') : tr('setup.noLog') })],
    bad ? ['warn', tr('setup.pickProfile'), trn('setup.pickProfileWaits', bad), tr('send.addBinds'), installBinds]
      : h.mouse.length ? ['warn', tr('setup.pickAgain'), tr('setup.givesBack', { keys: listOf(h.mouse) }), tr('send.addBinds'), installBinds]
      : h.held.length ? ['warn', tr('setup.pickAgain'), tr('setup.alsoFire', { keys: listOf(h.held, 2) }), tr('send.addBinds'), installBinds]
      : ['ok', tr('setup.allBound'), trn('setup.allBoundNote', h.total)],
    info.game_elevated == null ? ['unknown', tr('setup.admin'), tr('setup.adminInFront')]
      : info.game_elevated && !info.elevated ? ['warn', tr('setup.gameAdmin'), tr('setup.gameAdminNote'), tr('send.restartAdmin'), bridge.runAsAdmin]
      : ['ok', tr('setup.sameRights'), info.elevated ? tr('setup.bothAdmin') : tr('setup.neitherAdmin')],
  ];
  const ready = rows.filter(r => r[0] === 'ok').length;
  $('su-count').textContent = tr('setup.count', { ready, total: rows.length });
  const esc = controls.esc;
  $('su-rows').innerHTML = rows.map(([cls, b, p, btn], i) => `<div class="su-row ${cls}"><i></i><div class="txt"><b>${esc(b)}</b><p>${esc(p)}</p></div>${btn ? `<button data-i="${i}">${esc(btn)}</button>` : ''}</div>`).join('');
  $('su-rows').querySelectorAll('button').forEach(b => controls.pressable(b, { up: () => { tick('tap'); rows[b.dataset.i][4](); } }));
}
function showSetup() { setupOpen = true; $('setup').hidden = false; $('su-test').textContent = ''; paintSetup(); }
controls.pressable($('su-done'), { up: () => {
  tick('tap'); setupOpen = false; $('setup').hidden = true; store.set('setup-done', true);
  // The first time, the legend follows the setup check.
  if (!store.get('legend-seen', false)) showLegend();
} });
// ---------- controls legend: once after the first setup check, then from the ? on the status screen ----------
// Each sample is drawn with the console's own key styles, so it looks like the key it explains.
const LEGEND = [
  ['<div class="well key fam-flt"><div class="cap"><span class="lg">Autoland</span><span class="kb">N</span></div></div>', tr('legend.tap'), tr('legend.tapNote')],
  ['<div class="well key fam-wpn"><div class="cap"><span class="lg">Fire</span><svg class="ring-h" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><circle class="f" cx="8" cy="8" r="6" pathLength="1"/></svg></div></div>', tr('legend.hold'), tr('legend.holdNote')],
  [`<div class="well key fam-wpn"><div class="cap"><span class="lg">Decoy</span><span class="tg">${tr('keys.tag.long')}</span></div></div>`, tr('legend.long'), tr('legend.longNote')],
  ['<div class="well key fam-sys cut"><div class="cap"><span class="lg">Flight ready</span><span class="notch"></span></div></div>', tr('legend.macro'), tr('legend.macroNote')],
  [`<div class="well pair fam-flt"><div class="cap half a"><span class="lg">${tr('keys.pairOn')}</span><span class="led"></span></div><div class="cap half b"><span class="lg">${tr('keys.pairOff')}</span><span class="led"></span></div></div>`, tr('legend.pair'), tr('legend.pairNote'), tr('legend.pairLive')],
  [`<div class="well key fam-flt"><div class="cap glamp glamp-on"><span class="lg">G-safe</span><span class="lv"></span><span class="lvt">${tr('common.on')}</span></div></div>`, tr('legend.lamp'), tr('legend.lampNote'), null, true],
  [`<div class="well key fam-emg"><div class="cap"><span class="lg">Self destruct</span><span class="tg">${tr('keys.tag.guard')}</span></div></div>`, tr('legend.guard'), tr('legend.guardNote')],
  [`<div class="guard"><div class="cover"><span class="hinge"></span><span>${tr('keys.liftCover')}</span></div></div>`, tr('legend.cover'), tr('legend.coverNote')],
  ['<div class="well key fam-flt"><div class="cap"><span class="lg">Ping</span><span class="mine"></span></div></div>', tr('legend.mine'), tr('legend.mineNote')],
  ['<div class="lgd-fams"><i class="fam-wpn"></i><i class="fam-flt"></i><i class="fam-sys"></i><i class="fam-emg"></i></div>', tr('legend.colours'), tr('legend.coloursNote')],
  [`<div class="well blank"><div class="cap"><span class="lg">${tr('keys.notFitted')}</span></div></div>`, tr('legend.notFitted'), tr('legend.notFittedNote')],
];
function showLegend() {
  const esc = controls.esc;
  // With telemetry live, the switches show the game's state, so the legend says so.
  const live = teleOn();
  $('lgd-rows').innerHTML = LEGEND.filter(r => live || !r[4]).map(([sample, b, p0, p1]) => [sample, b, live && p1 ? p1 : p0]).map(([sample, b, p]) => `<div class="lgd-row"><div class="lgd-s" aria-hidden="true">${sample}</div><div class="txt"><b>${esc(b)}</b><p>${esc(p)}</p></div></div>`).join('');
  $('legend').hidden = false;
}
controls.pressable($('lgd-done'), { up: () => { tick('tap'); $('legend').hidden = true; store.set('legend-seen', true); } });
controls.pressable($('help'), { up: () => { tick('tap'); showLegend(); } });

// Test a key: mobiGlas, which opens and closes without changing anything in game.
controls.pressable($('su-key'), { up: async () => {
  const k = KEYS.get('mobiGlas'), out = $('su-test');
  const ok = await fire(k, $('su-key'));
  out.className = 'su-test ' + (ok ? 'ok' : 'warn');
  out.textContent = ok ? tr('setup.testSent', { bind: keyText(bindOf(k)) }) : tr('setup.testNotSent');
} });

/** Asks once per version, with its notes, and only while the game isn't running. Later waits for the next version. */
function paintPrompt() {
  const ask = !!update && !info.running && store.get('upd-later', null) !== update.version;
  const el = $('upd-prompt');
  if (ask && el.hidden) {
    $('upd-p-title').textContent = `Edge Cockpit ${update.version}`;
    $('upd-p-notes').innerHTML = notesHtml(update.notes) || `<p>${tr('update.fixes')}</p>`;
    tick('tap');
  }
  el.hidden = !ask;
}
controls.pressable($('upd-later'), { up: () => { tick('tap'); store.set('upd-later', update?.version); paintPrompt(); } });
controls.pressable($('upd-now'), { up: () => { tick('tap'); $('upd-prompt').hidden = true; installUpdate(); } });
async function checkUpdate() {
  if (!bridge.inApp || info.running) return;
  try { update = await bridge.checkUpdate(); } catch { update = null; }
  paintUpdate();
}
async function installUpdate() {
  if (!update) return;
  if (info.running) { toast(tr('update.notWhilePlaying')); return; }
  store.set('whats-new', { version: update.version, notes: update.notes, fresh: true });
  toast(tr('update.installing', { version: update.version }));
  try { await bridge.installUpdate(); } catch (e) { toast(tr('update.failed', { why: e?.message || e })); }
}
controls.pressable($('update'), { up: () => { tick('tap'); openSheet(true, 'about'); } });
controls.pressable($('binds-chip'), { up: () => { tick('tap'); openSheet(true, 'binds'); } });
controls.pressable($('tele-chip'), { up: () => { tick('tap'); openSheet(true, 'link'); } });
controls.pressable($('touch-chip'), { up: () => { tick('tap'); openSheet(true, 'screen'); } });
$('touch-chip').querySelector('span').textContent = tr('chips.touch');
controls.pressable($('fit-chip'), { up: () => { tick('tap'); refit(); } });
$('fit-chip').querySelector('span').textContent = tr('chips.fit');
controls.pressable($('act-identify'), { up: () => { tick('tap'); bridge.identifyScreens().catch(() => toast(tr('displays.identifyInApp'))); } });
$('toast-act').addEventListener('pointerdown', e => e.stopPropagation());

// ---------- game state ----------
// here: when Game.log last named your place, and whether you travelled since.
let placeSeen = { at: 0, moved: false };
let game = { ...EMPTY }, ship = null, lastAuto = null, lastSeq = 0;
const MAKERS = { AEGS: '#ff6b5b', ANVL: '#7fb2ff', DRAK: '#ff9f43', MISC: '#5fe0c8', RSI: '#9fb4ff', ORIG: '#f5f0e6', CRUS: '#6ec1ff', ARGO: '#f0b54a',
  CNOU: '#9be15d', ESPR: '#c49bff', KRIG: '#e0c070', BANU: '#d4a373', MRAI: '#ff7eb6', TMBL: '#f7d154', GRIN: '#b0e0a8', XIAN: '#7ef0ff', CRSD: '#6ec1ff', GAMA: '#c0d0e0' };
const glyph = n => `<svg class="i" viewBox="0 0 24 24">${GLYPHS[n] || ''}</svg>`;

// Maker names as plain text, for the large faint type behind the status screen.
const MAKER_NAMES = { AEGS: ['Aegis', 'Dynamics'], ANVL: ['Anvil', 'Aerospace'], DRAK: ['Drake', 'Interplanetary'], MISC: ['MISC', 'Musashi Industrial'],
  RSI: ['RSI', 'Roberts Space Industries'], ORIG: ['Origin', 'Jumpworks'], CRUS: ['Crusader', 'Industries'], CRSD: ['Crusader', 'Industries'],
  ARGO: ['Argo', 'Astronautics'], CNOU: ['Consolidated', 'Outland'], ESPR: ['Esperia', ''], KRIG: ['Kruger', 'Intergalactic'], BANU: ['Banu', ''],
  MRAI: ['Mirai', ''], TMBL: ['Tumbril', 'Land Systems'], GRIN: ['Greycat', 'Industrial'], XIAN: ['Aopoa', ''], GAMA: ['Gatac', 'Manufacture'] };

// The backdrop behind the status screen: the ship's render from FleetYards (fetched once,
// then kept), dimmed and faded, over the maker's name. Without a render (offline, or none),
// themed makers get their line art instead. A dark fade keeps the text readable.
let backdropKey = null;
// Shrinks one line of text from `max` px until it fits its box.
function fitText(el, max, min = 1) {
  el.style.fontSize = max + 'px';
  const room = el.clientWidth, need = el.scrollWidth;
  if (need > room) el.style.fontSize = Math.max(min, Math.floor(max * room / need)) + 'px';
}
function paintBackdrop(cls, artMaker, nameMaker) {
  const key = `${cls}|${artMaker}|${nameMaker}`;
  if (key === backdropKey) return;
  backdropKey = key;
  const mfd = $('mfd');
  mfd.querySelectorAll(':scope > .art, :scope > .shot, :scope > .mkname').forEach(e => e.remove());
  mfd.classList.remove('rendered');
  const art = () => {
    if (!artMaker || mfd.querySelector(':scope > .art')) return;
    mfd.prepend(controls.h(`<svg class="art" viewBox="0 0 338 588" preserveAspectRatio="none" aria-hidden="true">${ART[artMaker]()}<rect x="0" y="200" width="338" height="388" fill="url(#art-fade)"/></svg>`));
  };
  const words = MAKER_NAMES[nameMaker];
  if (words) {
    const t = document.createElement('div');
    t.className = 'mkname';
    t.setAttribute('aria-hidden', 'true');
    const b = document.createElement('b'), s = document.createElement('small');
    b.textContent = words[0]; s.textContent = words[1];
    t.append(b, s);
    mfd.append(t);
    // Sized by measuring, so long names (Crusader, Consolidated) fit the screen's width.
    fitText(b, 76); fitText(s, 15);
    requestAnimationFrame(fitMakerName);
  }
  if (!cls) return art();
  shipRender(cls).then(url => {
    if (backdropKey !== key) return;
    if (!url) return art();
    const img = new Image();
    img.className = 'shot'; img.alt = ''; img.decoding = 'async'; img.src = url;
    mfd.prepend(img);
    mfd.classList.add('rendered');
  });
}
let figureFor = null; // the ship whose outline is showing or loading
function paintFigure(fig, cls, fallback) {
  if (figureFor === cls) return;
  figureFor = cls;
  fig.innerHTML = fallback;
  // Outlines come from FleetYards the first time and are cached on disk after that.
  outline(cls).then(svg => { if (svg && figureFor === cls) fig.innerHTML = svg; });
}

// With no game to send to, the controls grey out (not in Test mode, which sends anywhere).
const paintIdle = () => stage.classList.toggle('idle', !info.running && !opts.anywhere);
function paintStatus() {
  const fig = $('figure');
  fig.classList.remove('wait');
  let name, role;
  seatRole = null;
  if (!info.running && game.menu) {
    name = tr('status.standingBy'); role = tr('status.waiting');
    figureFor = null; fig.innerHTML = glyph('ship'); fig.classList.add('wait');
  } else if (game.menu) { name = tr('status.menu'); role = tr('status.menuNote'); figureFor = null; fig.innerHTML = glyph('layers'); fig.classList.add('wait'); }
  else if (game.down) { name = tr('status.downed'); role = tr('status.downedNote'); figureFor = null; fig.innerHTML = glyph('medical'); }
  else if (game.seated && game.ship) {
    name = ship?.name || game.ship.replace(/^[A-Z]{3,5}_/, '').replace(/_/g, ' ');
    const r = layout.roles.find(x => x.id === ship?.role);
    seatRole = r ? r.name : tr('status.ship');
    role = tr('status.pilotSeat', { role: seatRole });
    paintFigure(fig, game.ship, glyph(theme(pageById(layout, current)).glyph || 'ship'));
  } else {
    name = game.me?.name || tr('status.onFoot');
    // On foot, the ship you last flew stays in view, dimmed.
    const last = store.get('last-ship', null);
    const lastName = last && (lookup(shipsDb.ships, overrides.ships, last)?.name || last.replace(/^[A-Z]{3,5}_/, '').replace(/_/g, ' '));
    role = last ? tr('status.lastFlew', { ship: lastName }) : game.me ? tr('status.onFoot') : tr('status.inVerse');
    if (last) { paintFigure(fig, last, glyph('helmet')); fig.classList.add('parked'); }
    else { figureFor = null; fig.innerHTML = glyph('helmet'); }
  }
  fig.classList.toggle('parked', !game.seated && !game.menu && !game.down && !!store.get('last-ship', null));
  if (game.seated && game.ship && store.get('last-ship', null) !== game.ship) store.set('last-ship', game.ship);
  const maker = game.seated && game.ship ? MAKERS[game.ship.split('_')[0]] : null;
  makerAccent = maker;
  applyAccent();
  stage.style.setProperty('--ship', maker || 'var(--accent)');
  // Maker themes: the plate metal and title trim of the maker of the ship you sit in.
  const code = game.seated && game.ship ? game.ship.split('_')[0] : null;
  const themeCode = opts.makerTheme === 'auto' ? code : opts.makerTheme;
  if (THEMED.has(themeCode)) stage.dataset.maker = themeCode; else delete stage.dataset.maker;
  const off = opts.makerTheme === 'off', artMaker = THEMED.has(themeCode) ? themeCode : null;
  paintBackdrop(off ? null : game.seated && game.ship || null, artMaker, off ? null : code || artMaker);
  document.querySelectorAll('#theme-seg button').forEach(b => b.classList.toggle('cur', b.dataset.v === opts.makerTheme));
  paintIdle();
  // Long names (Constellation Andromeda) shrink to one line rather than run into the role below.
  if ($('ship-name').textContent !== name) { $('ship-name').textContent = name; fitText($('ship-name'), 28, 16); }
  baseRole = role;
  $('ship-role').textContent = role;

  // Law: red for CrimeStat; amber outside monitored space, with comms down or in lawless
  // space (calls for help go nowhere); green in armistice.
  const law = $('law');
  let lawText = null, lawCls = '';
  if (game.crime > 0) { lawText = tr('law.crime', { level: game.crime }); lawCls = 'bad'; }
  else if (game.restricted) { lawText = tr('law.restricted'); lawCls = 'warn'; }
  else if (game.private) { lawText = tr('law.private'); lawCls = 'warn'; }
  else if (game.monitored === 'down') { lawText = tr('law.commsDown'); lawCls = 'warn'; }
  else if (game.monitored === 'no') { lawText = tr('law.unmonitored'); lawCls = 'warn'; }
  else if (lawless(game) && !game.jurisdiction) { lawText = tr('law.lawless'); lawCls = 'warn'; }
  else if (game.armistice) { lawText = tr('law.armistice'); lawCls = 'ok'; }
  else if (game.monitored === 'yes') { lawText = tr('law.monitored'); lawCls = 'info'; }
  law.hidden = !lawText || game.menu;
  law.className = 'chip ' + lawCls;
  law.querySelector('span').textContent = lawText || '';
  // Where: the place you last opened an inventory at, then its kind, system and jurisdiction.
  const at = game.location ? place(game.location) : null;
  const juris = (game.jurisdiction || '').replace(/ Jurisdiction$/, '');
  const ungoverned = /ungoverned|lawless|unclaimed/i.test(juris);
  $('where').hidden = game.menu || (!at && !juris);
  $('where-name').textContent = at ? [at.name, at.system].filter(Boolean).join(' · ') : juris;
  $('where-note').innerHTML = [at?.kind, at && juris].filter(Boolean).map(t => controls.esc(t)).join(' · ')
    .replace(controls.esc(juris), ungoverned && at ? `<em>${controls.esc(juris)}</em>` : controls.esc(juris));
  $('where').classList.toggle('lawless', ungoverned && !at);
  paintOrrery(at);

  const chip = (id, text, cls = '') => { const c = $(id); c.hidden = !text || game.menu; c.className = 'chip ' + cls; c.querySelector('span').textContent = text || ''; };
  chip('kills', game.kills ? tr('chips.kills', { n: game.kills }) : null, 'info');
  // Injuries the game reported, the one needing the most care first. A med pen logs nothing, so a tap clears them.
  const hurt = worstInjury(game.injuries), more = game.injuries.length - 1;
  chip('injury', hurt ? (more > 0 ? tr('chips.injuryMore', { limb: hurt.limb, tier: hurt.tier, more }) : tr('chips.injury', { limb: hurt.limb, tier: hurt.tier })) : null, 'warn');
  chip('fuel', game.lowFuel && game.seated ? tr('chips.lowFuel') : null, 'warn');
  chip('party', game.party ? (game.party.calibrating ? tr('chips.partyOf', { n: game.party.calibrating }) : tr('chips.party')) : null, 'info');
  // Why the game threw you out shows at the menu too, until you are back in or tap it.
  const drop = $('dropped');
  drop.hidden = !game.dropped;
  drop.querySelector('span').textContent = droppedText(game.dropped) || '';
  chip('wreck', game.wrecked && game.seated ? (game.wrecked > 1 ? tr('chips.destroyed') : tr('chips.disabled')) : null, 'bad');
  // The ship you called at a fleet terminal, or the hangar ATC gave you, as far as the log tells.
  const hangar = hangarText(game);
  chip('hangar', hangar, hangarReady(game) ? 'ok' : 'info');
  // A game build of another major version than the panel knows: say so, and carry on.
  const odd = untested(game);
  $('build').hidden = !odd;
  $('build').querySelector('span').textContent = odd ? tr('chips.untested', { build: version(game.build.branch) }) : '';
  // Quantum: where the drive is set to, from the route or the marker, then where it arrived.
  const qtTo = game.qtTarget || game.qtRoute?.to, qtAt = !qtTo && game.qtArrived;
  $('qt').hidden = !qtTo && !qtAt;
  $('qt').classList.toggle('arrived', !!qtAt);
  $('qt-name').textContent = qtTo ? tr('status.quantumTo', { place: navName(qtTo) }) : qtAt ? tr('status.arrived', { place: navName(qtAt) }) : '';
  // Server lag: the log names each stall of your client; the chip shows for a while after one.
  const lagOn = !!game.lag && game.lag.n !== lagSeen && liveLog;
  if (lagOn) { lagSeen = game.lag.n; clearTimeout(lagTimer); $('lag').hidden = false; lagTimer = setTimeout(() => { $('lag').hidden = true; }, LAG_MS); }
  if (game.menu) $('lag').hidden = true;
  $('lag').querySelector('span').textContent = game.lag ? (game.lag.len >= 1 ? tr('chips.lagFor', { s: Math.round(game.lag.len) }) : tr('chips.lag')) : '';

  const esc = controls.esc;
  const m = game.mission, card = $('mission');
  card.hidden = !m || (!m.contract && !m.objective);
  if (m) {
    card.className = 'mission' + (m.status === 'complete' ? ' done' : m.status === 'failed' || m.status === 'withdrawn' ? ' failed' : '');
    $('mission-kind').textContent = m.status === 'active' ? tr('status.mission') : tr(`status.missionStatus.${m.status}`);
    $('mission-obj').textContent = m.status === 'active' ? m.objective || '' : '';
    // Where the objective's marker points. The game logs no distance, so only whether you're there.
    const here = m.target && place(game.location).name.toLowerCase().includes(m.target.toLowerCase());
    $('mission-at').innerHTML = m.target && m.status === 'active' ? `→ ${esc(m.target)}${here ? ` <em>${tr('status.youAreHere')}</em>` : ''}` : '';
    $('mission-text').innerHTML = m.runs?.length
      ? m.runs.map(r => r.em === null ? esc(r.text) : `<span class="em${r.em}">${esc(r.text)}</span>`).join('')
      : esc(m.contract || '');
    $('mission-tags').innerHTML = (m.tags || []).map(t => `<span class="${/^bp$/i.test(t) ? 'bp' : ''}">${esc(/^bp$/i.test(t) ? tr('status.blueprint') : t)}</span>`).join('');
    if (m.seq !== lastSeq && lastSeq) { card.classList.add('flash'); setTimeout(() => card.classList.remove('flash'), 3000); }
    lastSeq = m.seq;
  }

  // Moods: the whole panel reacts to where you are and what is happening.
  const inWorld = !game.menu;
  stage.classList.toggle('standby', !info.running || game.menu);
  stage.classList.toggle('armistice', inWorld && game.armistice && !game.down);
  // The red frame is for what needs you now: a CrimeStat, or the ship you're in disabled.
  // Unmonitored or lawless space is only a note on the law chip.
  stage.classList.toggle('alert', inWorld && (game.crime > 0 || (game.seated && game.wrecked > 0)));
  stage.classList.toggle('downed', inWorld && game.down);
  // A disabled ship swaps Flight ready and All systems on for Self repair and Emergency exit.
  stage.classList.toggle('wrecked', inWorld && game.seated && game.wrecked > 0);
  paintQuantum();
  paintLog();
  paintPatch();
  paintTele();
  fitChips();
  requestAnimationFrame(fitMakerName);
}
// Chips that would run off the status screen give way, the least pressing first, so Follow game
// and the ones that need you stay in sight.
const CHIP_ORDER = ['tele-chip', 'kills', 'build', 'update', 'binds-chip', 'patch', 'touch-chip', 'fit-chip', 'lag', 'party', 'hangar', 'fuel', 'injury', 'wreck', 'dropped', 'law'];
function fitChips() {
  const screen = $('auto').closest('.facts')?.parentElement, r = screen?.getBoundingClientRect();
  if (!r?.height) return;
  // A role line long enough to wrap (seat, flying, mode) pushes the facts down instead of under it.
  const role = screen.querySelector(':scope > .role');
  if (role) screen.style.setProperty('--role-x', Math.max(0, role.offsetHeight - 13) + 'px');
  // First the ship shrinks, then gives way, until the facts and Follow game fit; the other chips after.
  CHIP_ORDER.forEach(id => $(id).classList.add('squeezed'));
  for (const fit of ['', 'tight', 'tighter']) {
    screen.classList.remove('tight', 'tighter');
    if (fit) screen.classList.add(fit);
    if ($('auto').getBoundingClientRect().bottom <= r.bottom - 10) break;
  }
  CHIP_ORDER.forEach(id => $(id).classList.remove('squeezed'));
  // Still too tall (on foot with vitals, a mission and a location): the system map goes first, it
  // only repeats the location in pictures; then the chips; then the mission's second line.
  const fits = () => $('auto').getBoundingClientRect().bottom <= r.bottom - 10;
  screen.classList.remove('no-orrery', 'no-mtext');
  if (!fits()) screen.classList.add('no-orrery');
  for (const id of CHIP_ORDER) {
    if (fits()) break;
    if (!$(id).hidden) $(id).classList.add('squeezed');
  }
  if (!fits()) screen.classList.add('no-mtext');
}
// The maker's name only shows where the status text leaves room for it.
function fitMakerName() {
  const t = $('mfd').querySelector(':scope > .mkname');
  if (t) t.classList.toggle('clash', document.querySelector('#mfd .facts').getBoundingClientRect().bottom > t.getBoundingClientRect().top - 8);
}

// ---------- the Log page: what the game log said this session ----------
/** Minutes played, as the Log page shows them: 1 h 05, 42 min. */
const played = m => (m >= 60 ? tr('log.hours', { h: Math.floor(m / 60), m: String(m % 60).padStart(2, '0') }) : tr('recap.mins', { m }));
const hhmm = ts => ts ? new Date(ts).toLocaleTimeString(DATES, { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
const shipLabel = m => lookup(shipsDb.ships, overrides.ships, m)?.name || shipName(m);
const lastRow = kind => logRows.find(r => r.kind === kind);
// ---------- history: each session's log, kept by the app so it outlives the game's backups ----------
// The PC reads every log backup once (a year back), keeps what each said in history.json, and adds
// balance changes the game link sends. A phone only shows it.
let hist = null, histLoading = false, histSaveTimer = 0, histVer = 0, histGen = 0;
let histView = { tab: store.get('log-tab', 'sessions'), range: store.get('log-range', 'week'), group: store.get('log-group', 'title'), page: 0 };
const HIST_ROWS = 4;
async function loadHistory() {
  if (histLoading) return;
  histLoading = true;
  const gen = histGen, stale = () => gen !== histGen;
  const saved = history.load(await bridge.historyLoad().catch(() => null));
  if (!stale()) {
    // Balance changes that came while the history was not loaded yet.
    hist = pendingMoney.length ? { ...saved, money: [...saved.money, ...pendingMoney] } : saved;
    if (pendingMoney.length) { pendingMoney = []; saveHistory(); }
    histVer++;
    paintLog();
    // Backups not read yet, newest first, a few at a time so the console stays responsive.
    for (let i = 0; !onPhone && i < 100; i++) {
      const logs = await bridge.pastLogs({ skip: history.read(hist), days: 366, max: 6 }).catch(() => []);
      if (stale() || !logs.length) break;
      for (const l of logs) hist = history.addLog(hist, l.name, l.lines);
      histVer++;
      saveHistory(0);
      paintLog();
      await new Promise(r => setTimeout(r, 300));
      if (stale()) break;
    }
  }
  histLoading = false;
  histVer++;
  // A new Game.log while reading: start again with its backups.
  if (stale()) hist = null;
  paintLog();
}
// People: players the log named, from this Game.log (people) and the log backups the history kept. Marks are yours, kept on this PC.
let people = {}, peopleSid = null, logTab = 'timeline';
let peopleView = { range: store.get('people-range', 'month'), page: 0 };
const marks = () => store.get('people-marks', {});
function saveHistory(delay = 3000) {
  if (onPhone || !hist) return;
  clearTimeout(histSaveTimer);
  const h = hist;
  histSaveTimer = setTimeout(() => { histSaveTimer = 0; bridge.historySave(JSON.stringify(hist || h)).catch(() => {}); }, delay);
}
/** Saves now what waits to be saved (before the history is read again). */
function flushHistory() {
  if (!histSaveTimer || !hist) return;
  clearTimeout(histSaveTimer); histSaveTimer = 0;
  bridge.historySave(JSON.stringify(hist)).catch(() => {});
}
// Balance changes while the game link is live: the first balance of each link is where counting starts.
let lastBalance = null, pendingMoney = [];
function noteBalance() {
  const b = balance();
  if (b == null) { if (lastBalance != null) { lastBalance = null; if (current === 'log') paintLog(); } return; }
  if (onPhone || b === lastBalance) return;
  const at = new Date().toISOString(), where = game.location ? placeName(game.location) : null;
  if (hist) {
    const next = history.addBalance(hist, lastBalance, b, at, where);
    if (next !== hist) { hist = next; histVer++; saveHistory(); }
  } else if (lastBalance != null) pendingMoney = history.addBalance({ money: pendingMoney }, lastBalance, b, at, where).money;
  lastBalance = b;
  if (current === 'log') paintLog();
}

const span = played;
const aUEC = n => Math.round(n).toLocaleString(NUMS);
const signed = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${aUEC(Math.abs(n))}`;
function dayTime(iso) {
  const d = new Date(iso), now = new Date(), days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 86_400_000);
  const t = d.toLocaleTimeString(DATES, { hour: '2-digit', minute: '2-digit', hour12: false });
  return tr('log.day', { day: days === 0 ? tr('log.today') : days === 1 ? tr('log.yesterday') : d.toLocaleDateString(DATES, days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short' }), time: t });
}
const dayOnly = iso => dayTime(iso).replace(/ \d\d:\d\d$/, '');
const RANGE_TEXT = group('hist.range');
const GROUP_TEXT = group('hist.group');
const WHAT_TEXT = group('hist.what');
const H = group('hist.col');

/** The History card's table: { head: [[label, cls, width]], rows: [[cells]], foot, empty }. */
function historyTable(v, now) {
  const esc = controls.esc;
  const current = session.start ? history.digest(session) : null;
  const list = history.sessions(hist, v.range, now, current);
  const when = RANGE_TEXT[v.range];
  switch (v.tab) {
    case 'combat': {
      const ev = history.combat(list);
      return { head: [[H.when, '', '22%'], [H.what, '', '22%'], [H.by, '', '28%'], [H.ship, '', '']],
        rows: ev.map(e => [dayTime(e.at), WHAT_TEXT[e.what], [e.by, e.weapon].filter(Boolean).join(' · ') || '–', e.ship ? shipLabel(e.ship) : '–'].map(esc)),
        foot: tr('hist.foot.combat', { when, downed: trn('hist.n.times', list.reduce((n, s) => n + s.deaths, 0)), ships: trn('hist.n.ships', ev.filter(e => e.what === 'destroyed').length),
          kills: list.some(s => s.kills) ? tr('hist.foot.kills', { kills: trn('hist.n.kills', list.reduce((n, s) => n + s.kills, 0)) }) : '' }),
        empty: tr('hist.empty.combat') };
    }
    case 'contracts': {
      const g = v.group || 'title', c = history.contracts(list, g);
      const unnamed = tr(`hist.unnamed.${g}`);
      return { head: [[GROUP_TEXT[g], '', '44%'], [H.taken, 'r', '10%'], [H.completed, 'r', '13%'], [H.failed, 'r', '10%'], [H.withdrawn, 'r', '13%'], [H.last, 'r', '']],
        rows: c.map(r => [esc(r.title ?? unnamed), r.taken, r.complete, r.failed, r.withdrawn, esc(dayOnly(r.last))]),
        foot: tr(g === 'title' ? 'hist.foot.contracts' : 'hist.foot.contractsBy', { when, taken: trn('hist.n.contracts', c.reduce((n, r) => n + r.taken, 0)), done: c.reduce((n, r) => n + r.complete, 0) }),
        empty: tr('hist.empty.contracts') };
    }
    case 'money': {
      const m = history.money(hist, v.range, now, list);
      const b = balance();
      const what = x => {
        const t = x.trade;
        if (!t) return x.place || '–';
        const q = t.scu ? tr('hist.trade.cargo', { n: +t.qty.toFixed(2) }) : t.qty > 1 ? tr('hist.trade.items', { n: t.qty, item: t.item || tr('hist.trade.anItem') }) : t.item || tr('hist.trade.anItem');
        return tr(t.what === 'buy' ? 'hist.trade.bought' : 'hist.trade.sold', { what: q, shop: t.shop ? tr('hist.trade.shop', { shop: t.shop }) : '' });
      };
      return { head: [[H.when, '', '20%'], [H.change, 'r', '15%'], [H.balance, 'r', '15%'], [H.whatWhere, '', '']],
        rows: m.rows.map(x => [esc(dayTime(x.at)), signed(x.delta), x.balance == null ? '–' : aUEC(x.balance), esc(what(x))]),
        foot: tr('hist.foot.money', { when, earned: aUEC(m.earned), spent: aUEC(m.spent) }),
        empty: b == null && !onPhone ? tr('hist.empty.noLink') : tr('hist.empty.money') };
    }
    case 'ships': {
      const sh = history.ships(list);
      return { head: [[H.ship, '', '34%'], [H.flown, 'r', '13%'], [H.sessions, 'r', '12%'], [H.disabled, 'r', '12%'], [H.destroyed, 'r', '13%'], [H.lastFlown, 'r', '']],
        rows: sh.map(r => [esc(shipLabel(r.ship)), r.min ? span(r.min) : '–', r.sessions, r.disabled, r.destroyed, r.last ? esc(dayOnly(r.last)) : '–']),
        foot: tr('hist.foot.ships', { when }),
        empty: tr('hist.empty.ships') };
    }
    default: {
      // Injuries, as the game stopped logging kills in 2026, unless a session shown logs one.
      const kills = list.some(t => t.kills);
      return { head: [[H.started, '', '24%'], [H.played, '', '13%'], [kills ? H.kills : H.injuries, 'r', '11%'], [H.downed, 'r', '11%'], [H.contracts, 'r', '12%'], [H.ships, '', '']],
        rows: list.map(t => [esc(dayTime(t.start)), span(t.min), kills ? t.kills : t.injuries, t.deaths, t.missions, esc(t.ships.map(m => shipLabel(m)).join(', ') || '–')]),
        foot: tr('hist.foot.sessions', { when, sessions: trn('hist.n.sessions', list.length), played: span(list.reduce((n, t) => n + t.min, 0)) }),
        empty: tr('hist.empty.sessions') };
    }
  }
}
const histSeg = (items, cur, attr) => `<span class="seg">${items.map(([v, l]) => `<button data-${attr}="${v}" class="${v === cur ? 'cur' : ''}">${l}</button>`).join('')}</span>`;
let histKey = '';
function paintPast() {
  if (!$('lg-past')) return;
  if (!hist) { loadHistory(); return; }
  const v = histView, now = Date.now();
  const key = `${histVer}|${v.tab}|${v.range}|${v.group}|${v.page}|${session.start}|${session.end}|${balance() == null}`;
  if (key === histKey && $('lg-hbar').childElementCount) return;
  histKey = key;
  const t = historyTable(v, now);
  const pages = Math.max(1, Math.ceil(t.rows.length / HIST_ROWS));
  v.page = Math.min(v.page, pages - 1);
  $('lg-hbar').innerHTML = histSeg(['sessions', 'combat', 'contracts', 'money', 'ships'].map(k => [k, tr(`hist.tab.${k}`)]), v.tab, 'ht')
    + (v.tab === 'contracts' ? histSeg(['title', 'kind', 'org'].map(k => [k, tr(`hist.by.${k}`)]), v.group, 'hg') : '')
    + '<span class="sp"></span>' + histSeg(['week', 'month', 'year'].map(k => [k, tr(`hist.span.${k}`)]), v.range, 'hr');
  const rows = t.rows.slice(v.page * HIST_ROWS, (v.page + 1) * HIST_ROWS);
  $('lg-past').innerHTML = `<tr>${t.head.map(([h, c, w]) => `<th class="${c}"${w ? ` style="width:${w}"` : ''}>${h}</th>`).join('')}</tr>`
    + (rows.length ? rows.map(r => `<tr>${r.map((x, i) => `<td class="${t.head[i][1]}${typeof x === 'string' && /^[+−]/.test(x) ? (x[0] === '+' ? ' plus' : ' minus') : ''}">${x}</td>`).join('')}</tr>`).join('')
      : `<tr><td class="empty" colspan="${t.head.length}">${histLoading && v.tab !== 'money' ? tr('hist.reading') : t.empty}</td></tr>`);
  $('lg-past-note').innerHTML = `<span>${t.foot}</span>${pages > 1 ? `<span class="pager hpg"><button class="pg" data-hp="-1" aria-label="${tr('wd.prev')}">‹</button><span><b>${v.page + 1}</b> / ${pages}</span><button class="pg" data-hp="1" aria-label="${tr('wd.next')}">›</button></span>` : ''}`;
  if (onPhone) phone.repainted([$('lg-past').closest('.past')]);
}
document.addEventListener('pointerup', historyTap);
function historyTap(e) {
  const b = e.target.closest('button');
  if (!b || !b.closest('.past')) return;
  const d = b.dataset;
  if (d.ht) { histView = { ...histView, tab: d.ht, page: 0 }; store.set('log-tab', d.ht); }
  else if (d.hr) { histView = { ...histView, range: d.hr, page: 0 }; store.set('log-range', d.hr); }
  else if (d.hg) { histView = { ...histView, group: d.hg, page: 0 }; store.set('log-group', d.hg); }
  else if (d.hp) histView = { ...histView, page: Math.max(0, histView.page + Number(d.hp)) };
  else return;
  tick('tap');
  paintPast();
}
const PEOPLE_ROWS = 7;
// The People tab's range and pages.
document.addEventListener('pointerup', e => {
  const b = e.target.closest('#lg-prange button, #lg-people-note .pg');
  if (!b) return;
  const d = b.dataset;
  if (d.pr) { peopleView = { range: d.pr, page: 0 }; store.set('people-range', d.pr); }
  else peopleView = { ...peopleView, page: Math.max(0, peopleView.page + Number(d.pp)) };
  tick('tap');
  if (logTab === 'finds') paintFinds(); else paintPeople();
});
/** The Finds tab: what your decodes found, where, over the span picked. Ties are left out. */
function paintFinds() {
  const esc = controls.esc, range = peopleView.range;
  const all = tallyFinds(sig.finds(), range, Date.now());
  $('lg-prange').innerHTML = ['week', 'month', 'year'].map(k => `<button data-pr="${k}" class="${k === range ? 'cur' : ''}">${tr(`hist.span.${k}`)}</button>`).join('');
  $('lg-people-note').innerHTML = `<span>${tr('finds.note')}</span>`;
  const day = t => { const d = new Date(t); return `${d.toLocaleDateString(DATES, { day: 'numeric', month: 'short' })} ${hhmm(t)}`; };
  const rows = all.slice(0, PEOPLE_ROWS).map(f => `<tr><td><b>${esc(f.name)}</b><small>${tr(`sig.kind.${f.kind}`)}</small></td><td>${f.place ? esc(f.place) : `<i>${tr('finds.noPlace')}</i>`}</td><td class="n">${f.scans}</td><td class="n">${f.rocks}</td><td>${day(f.last)}</td></tr>`).join('');
  $('lg-finds').innerHTML = `<tr><th>${tr('finds.col.rock')}</th><th>${tr('finds.col.where')}</th><th class="n">${tr('finds.col.scans')}</th><th class="n">${tr('finds.col.rocks')}</th><th>${tr('finds.col.last')}</th></tr>`
    + (rows || `<tr><td class="empty" colspan="5">${tr('finds.empty')}</td></tr>`);
}
/** The People tab: who the log named, how you met, when, in how many sessions, and your mark. */
function paintPeople() {
  const esc = controls.esc, mk = marks();
  const v = peopleView, all = peopleList(merge(hist ? history.people(hist, v.range, Date.now()) : {}, people));
  const pages = Math.max(1, Math.ceil(all.length / PEOPLE_ROWS));
  v.page = Math.min(v.page, pages - 1);
  $('lg-prange').innerHTML = ['week', 'month', 'year'].map(k => `<button data-pr="${k}" class="${k === v.range ? 'cur' : ''}">${tr(`hist.span.${k}`)}</button>`).join('');
  const day = iso => {
    if (!iso) return '';
    const d = new Date(iso), days = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 86_400_000);
    return tr('people.when', { day: days === 0 ? tr('people.today') : days === 1 ? tr('people.yesterday') : d.toLocaleDateString(DATES, { day: 'numeric', month: 'short' }), time: hhmm(iso) });
  };
  $('lg-people-note').innerHTML = (all.length ? `<span>${trn(`people.note.${v.range}`, all.length)}</span>` : '')
    + (pages > 1 ? `<span class="pager hpg"><button class="pg" data-pp="-1" aria-label="${tr('wd.prev')}">‹</button><span><b>${v.page + 1}</b> / ${pages}</span><button class="pg" data-pp="1" aria-label="${tr('wd.next')}">›</button></span>` : '');
  const rows = all.slice(v.page * PEOPLE_ROWS, (v.page + 1) * PEOPLE_ROWS).map(p => {
    const m = mk[p.name] || null;
    return `<tr><td>${esc(p.name)}</td><td>${esc(howText(p))}<small>${esc(lastText(p.last, shipLabel))}</small></td><td>${esc(day(p.last?.ts))}<small class="pp-n">${esc(trn('people.sessions', p.sessions.length || 1))}</small></td><td>${p.sessions.length || 1}</td>`
      + `<td><button class="mk${m ? ' ' + m : ''}" data-who="${esc(p.name)}">${m === 'hostile' ? tr('people.mark.hostile') : m === 'friendly' ? tr('people.mark.friendly') : tr('people.mark.none')}</button></td></tr>`;
  }).join('');
  $('lg-people').innerHTML = `<tr><th>${tr('people.col.player')}</th><th>${tr('people.col.how')}</th><th>${tr('people.col.last')}</th><th>${tr('people.col.sessions')}</th><th>${tr('people.col.mark')}</th></tr>`
    + (rows || `<tr><td class="empty" colspan="5">${tr('people.empty')}</td></tr>`);
  $('lg-people').querySelectorAll('.mk').forEach(b => controls.pressable(b, { up: () => {
    const all = marks(), m = nextMark(all[b.dataset.who] || null);
    if (m) all[b.dataset.who] = m; else delete all[b.dataset.who];
    store.set('people-marks', all);
    tick('toggle');
    paintPeople();
  }, cancel: () => {} }));
}
function paintLog() {
  if (current !== 'log' || !$('lg-list')) return;
  paintPast();
  const tabs = $('lg-tabs');
  if (!tabs.dataset.wired) {
    tabs.dataset.wired = '1';
    tabs.querySelectorAll('button').forEach(b => controls.pressable(b, { up: () => { if (logTab !== b.dataset.lgtab) { logTab = b.dataset.lgtab; tick('page'); paintLog(); } }, cancel: () => {} }));
  }
  tabs.querySelectorAll('button').forEach(b => b.classList.toggle('cur', b.dataset.lgtab === logTab));
  const onPeople = logTab === 'people', onFinds = logTab === 'finds', side = onPeople || onFinds;
  $('lg-list').hidden = side; $('lg-people').hidden = !onPeople; $('lg-finds').hidden = !onFinds; $('lg-people-note').hidden = !side; $('lg-prange').hidden = !side;
  if (onPeople) paintPeople();
  if (onFinds) paintFinds();
  const esc = controls.esc, set = (id, t = '', p = '', q = '', b = '') => {
    $(id + '-t').textContent = t; $(id + '-b').textContent = b; $(id + '-p').innerHTML = p; $(id + '-q').innerHTML = q;
    $(id + '-b').closest('.card').classList.toggle('none', !b);
  };
  const d = game.downedBy;
  const by = d && culprit(d.by, game.me);
  set('lg-down', hhmm(lastRow('down')?.ts), d ? [d.weapon && esc(weaponName(d.weapon)), d.damage && tr('log.hit', { damage: esc(d.damage.toLowerCase()) })].filter(Boolean).join(' · ') : tr('log.nothing'),
    d?.hospital ? tr('log.respawnAt', { place: `<em>${esc(placeName(d.hospital) || d.hospital)}</em>` }) : '', d ? (by ? tr('log.by', { who: by }) : tr('log.downedBy')) : '');
  const s = shardName(game.shard), at = game.location ? placeName(game.location) : null;
  set('lg-where', '', s ? tr('log.shard', { region: `<em>${esc(s.region || '?')}</em>`, n: `<em>${esc(s.n)}</em>` }) : tr('log.noShard'),
    game.jump ? tr(lastRow('jump') ? 'log.lastJumpAt' : 'log.lastJump', { route: `<em>${esc(game.jump.from || '?')} → ${esc(game.jump.to)}</em>`, at: lastRow('jump') && hhmm(lastRow('jump').ts) }) : '',
    [at, game.system].filter(Boolean).join(' · ') || (s ? tr('status.inVerse') : ''));
  const r = game.refinery;
  set('lg-ref', hhmm(lastRow('refinery')?.ts), r ? esc(r.place) : tr('log.noJob'), r ? tr('log.pickUp') : '', r ? tr('log.jobDone') : '');
  const st = game.stored, last = game.lastShip, ej = d?.ejected;
  set('lg-ships', '', st ? (lastRow('stored') ? tr('log.storedAt', { at: hhmm(lastRow('stored').ts) }) : tr('log.stored')) : last ? (game.seated ? tr('log.flying') : tr('log.lastFlown')) : tr('log.noShip'),
    ej ? tr('log.thrownClear', { ship: `<em>${esc(shipLabel(ej.replace(/_\d+$/, '')))}</em>` }) : '', st ? shipLabel(st.ship) : last ? shipLabel(last.ship) : '');
  // This session's totals, as the recap counts them.
  const mins = minutes(session);
  $('lg-time').textContent = played(mins);
  // The game stopped logging kills in 2026, so injuries show unless a session does log one.
  $('lg-kills').textContent = session.kills || session.injuries;
  $('lg-kills').nextElementSibling.textContent = session.kills ? tr('recap.kills') : trn('recap.injuries', session.injuries);
  $('lg-deaths').textContent = session.deaths;
  $('lg-missions').textContent = session.missions;
  $('lg-ships-n').textContent = session.ships.length;
  // Your balance, while the game link is live and sends it.
  const bal = balance();
  $('lg-bal').textContent = bal == null ? '' : aUEC(bal);
  $('lg-bal').parentElement.hidden = bal == null;
  $('lg-bal').closest('.stats').classList.toggle('six', bal != null);
  $('lg-list').innerHTML = logRows.length
    // Newest first, as many rows as the list holds whole.
    ? logRows.slice(0, 9).map(e => `<li><time>${hhmm(e.ts)}</time><i class="${e.tone}"></i><span>${esc(e.text)}</span></li>`).join('')
    : `<li class="empty"><span>${tr('log.empty')}</span></li>`;
}
// ---------- the system you are in, as a line of its planets from the star out ----------
// Drawn here, not fetched: planets in order, belts as dotted marks, where you are ringed.
const SYSTEMS_MAP = {
  Stanton: [['Hurston'], ['Crusader'], ['ArcCorp'], ['microTech']],
  Pyro: [['Pyro I'], ['Monox'], ['Bloom'], ['Pyro IV'], ['Pyro V'], ['Terminus']],
  Nyx: [['Nyx I'], ['Nyx II'], ['Glaciem', 'belt'], ['Nyx III'], ['Keeger', 'belt']],
};
let orreryFor = null;
// A mission marker's nav point, MISSION_QT_Kaboos_928004668243, reads as Kaboos.
const navName = n => n.replace(/^MISSION_(QT_)?/, '').replace(/_\d{6,}$/, '').replace(/_/g, ' ');
function paintOrrery(at) {
  const svg = $('orrery'), sys = at?.system && SYSTEMS_MAP[at.system];
  svg.toggleAttribute('hidden', !sys || game.menu);
  if (!sys) { orreryFor = null; return; }
  const name = at.name.toLowerCase();
  let here = sys.findIndex(([n, kind]) => kind === 'belt' && name.startsWith(n.toLowerCase()));
  if (here < 0 && at.body) here = sys.map((b, i) => b[1] === 'belt' ? -1 : i).filter(i => i >= 0)[at.body - 1] ?? -1;
  const key = `${at.system}:${here}`;
  if (key === orreryFor) return;
  orreryFor = key;
  const x0 = 34, x1 = 290, step = (x1 - x0) / Math.max(1, sys.length - 1), y = 22;
  const parts = [`<circle cx="10" cy="${y}" r="7" class="star"/><line x1="18" y1="${y}" x2="${x1}" y2="${y}" class="track"/>`,
    `<text x="0" y="50" class="sys">${controls.esc(at.system.toUpperCase())}</text>`];
  sys.forEach(([n, kind], i) => {
    const x = x0 + i * step, cur = i === here;
    parts.push(kind === 'belt'
      ? `<line x1="${x}" y1="${y - 9}" x2="${x}" y2="${y + 9}" class="belt${cur ? ' cur' : ''}"/>`
      : `<circle cx="${x}" cy="${y}" r="${cur ? 5 : 3.5}" class="body${cur ? ' cur' : ''}"/>`);
    if (cur) parts.push(`<circle cx="${x}" cy="${y}" r="10" class="ring"/><text x="${Math.min(x, x1 - 2)}" y="50" text-anchor="${x > x1 - 40 ? 'end' : 'middle'}" class="here">${controls.esc(n)}</text>`);
  });
  svg.innerHTML = parts.join('');
}
function paintQuantum() {
  const ready = !game.menu && game.seated && !!game.qtTarget;
  document.querySelectorAll('#console .quantum').forEach(q => { q.classList.toggle('ready', ready); q.querySelector('.st').textContent = ready ? tr('keys.readyHold') : tr('keys.hold'); });
}

/** Opens the page for the moment when that changes, unless you turned auto pages off. */
// Switches show what the console last set. A different ship, or none, starts unknown again,
// except what the game reports.
let stateShip = null;
function forgetStates() {
  const ship = game.seated ? game.ship : null;
  if (ship === stateShip) return;
  stateShip = ship;
  // What the game reports stays: it is about the ship you're in now, not the last one.
  const kept = Object.fromEntries([...teleKeys].filter(k => k in states).map(k => [k, states[k]]));
  for (const key of Object.keys(states)) delete states[key];
  Object.assign(states, kept);
  repaint();
  bridge.share({ st: null });
  if (Object.keys(kept).length) bridge.share({ st: kept });
}
function follow(force) {
  forgetStates();
  ship = game.seated ? lookup(shipsDb.ships, overrides.ships, game.ship) : null;
  let id = shownPage(pageFor(layout, game, shipsDb.ships, overrides.ships).id);
  // A page of yours linked to this ship takes the place of its role page.
  const mine = game.seated && !game.down && !game.menu ? pageForShip([...CUSTOM.values()], game.ship) : null;
  if (mine) id = mine.id;
  rolePage = moduleOf(id) && id !== 'flight' ? id : null;
  if (opts.auto && (force || id !== lastAuto)) show(id);
  lastAuto = id;
}

// ---------- patch watch: the log lines the console needs, still there after a patch ----------
const newWatch = () => ({ kinds: new Set(), loadedAt: 0, shipKeys: 0 });
let watch = newWatch();
function paintPatch() {
  const miss = liveLog && !game.menu ? missingLines(watch, Date.now()) : [];
  $('patch').hidden = !miss.length;
  $('patch').querySelector('span').textContent = miss.length ? tr('chips.patch') : '';
  $('patch').dataset.miss = miss.join(', ');
}
// A tap clears what the log can't clear by itself: a med pen heals without a log line, a tank
// refuels without one, and the reason the game dropped you is read once.
for (const [id, clear] of [['injury', { injuries: [] }], ['fuel', { lowFuel: false }], ['dropped', { dropped: null }]]) {
  controls.pressable($(id), { up: () => { tick('tap'); game = { ...game, ...clear }; paintStatus(); } });
}
controls.pressable($('patch'), { up: () => {
  tick('tap');
  const what = $('patch').dataset.miss, build = game.build?.branch ? version(game.build.branch) : null;
  toast(tr('patch.nothing', { build: build || tr('patch.thisBuild'), what }), { label: tr('patch.report'), run: () => reportProblem(`Patch watch: no log line for ${what} on ${build || 'this build'}`) });
} });

// The last Game.log lines the console read, for Report a problem.
const RECENT_MAX = 300;
let recent = [];
function onLog({ lines, live, reset }) {
  if (reset) recent = [];
  recent = recent.concat(lines).slice(-RECENT_MAX);
  // A new Game.log means a new channel or a restart: its binds may differ too.
  if (reset) { flushHistory(); histKey = ''; hist = null; histGen++; placeSeen = { at: 0, moved: false }; chartFix = null; game = { ...EMPTY }; session = { ...NEW_TALLY }; lastSeq = 0; logRows = []; people = {}; peopleSid = null; watch = newWatch(); if (bridge.inApp) { reloadBinds(); loadUserShips(); } }
  for (const line of lines) {
    const ev = parseLine(line);
    const was = game;
    if (ev && (ev.type === 'qt-arrived' || ev.type === 'jump') && placeSeen.at) placeSeen.moved = true;
    if (ev) { game = reduce(game, ev);
      chartFix = fixFor(chartFix, ev, was, game, line);
      if (ev.type === 'lift' && ev.place) placeSeen = { at: Date.parse(stamp(line) || '') || Date.now(), moved: false, id: ev.place, sys: game.system };
      if (ev.type === 'location' && game.location === ev.place && (!game.me || ev.who === game.me.name)) placeSeen = { at: Date.parse(stamp(line) || '') || Date.now(), moved: false, id: ev.place, sys: game.system }; watch.kinds.add(ev.type); if (ev.type === 'loaded') watch.loadedAt = (live ? 0 : Date.parse(stamp(line) || '')) || Date.now(); }
    session = tally(session, was, game, stamp(line));
    if (ev) for (const e of logFor(was, game)) logRows.unshift({ ...e, ts: stamp(line) });
    if (live && !was.menu && game.menu) showRecap();
    if (live && ev) for (const a of alertsFor(was, game)) raise(a);
    // After the alerts, so that a hostile's banner is the one left showing.
    if (ev) {
      // A session is named by its Join PU time, as peopleOf() names those in the backups.
      if (ev.type === 'session') peopleSid = stamp(line);
      const found = met(was, game, ev);
      if (found.length) {
        people = meet(people, found, stamp(line), peopleSid || stamp(line));
        // A player you marked hostile, named again.
        const mk = live ? marks() : {};
        for (const f of found) if (mk[f.who] === 'hostile') raise({ text: tr('people.hostileAlert', { who: f.who, what: lastText(f, shipLabel) }), tone: 'bad' });
      }
    }
    if (live && was.seated && !game.seated) seatLeftAt = performance.now();
    if (!game.menu) $('recap').hidden = true;
  }
  if (logRows.length > LOG_MAX) logRows.length = LOG_MAX;
  liveLog = live;
  if (!live) lagSeen = game.lag?.n ?? null;
  follow(!live);
  paintStatus();
  paintChannel();
  world.onLog();
  chart.onLog();
}
bridge.onGameLog(onLog);

/** The system chart's marker: the last place Game.log named in this system, how, when, and the route there. */
function fixFor(fix, ev, was, now, line) {
  const at = Date.parse(stamp(line) || '') || Date.now(), sys = now.system;
  // A route stays with the place it led to.
  if (ev.type === 'qt-route' && now.qtRoute) return { ...(fix || {}), pending: { from: now.qtRoute.from, to: now.qtRoute.to } };
  if (ev.type === 'qt-arrived' && now.qtArrived && now !== was)
    return { id: now.qtArrived, how: 'arrived', at, sys, route: fix?.pending?.to === now.qtArrived ? fix.pending : null };
  if (ev.type === 'location' && now.location === ev.place && (!now.me || ev.who === now.me.name)) return { id: ev.place, how: 'inventory', at, sys };
  // Only the lift of your own hangar call: lifts in other hangars log too.
  if (ev.type === 'lift' && ev.place && now !== was) return { id: ev.place, how: 'hangar', at, sys };
  // Another system, or back at the menu: nothing known about where you are in it.
  if ((ev.type === 'jump' || ev.type === 'session') && fix) return null;
  return fix;
}

let info = { running: false, focused: false, elevated: false, channel: null };
function paintChannel() {
  // OFFLINE with no game; the game's channel and version (LIVE 4.10.3, PTU 4.11) while it runs.
  const on = info.running && info.channel;
  const ch = on ? info.channel.split(/[\\/]/).pop().toUpperCase() : tr('status.offline');
  const chText = on && game.build?.branch ? `${ch} ${version(game.build.branch)}` : ch;
  if ($('channel').textContent !== chText) {
    $('channel').textContent = chText;
    // A long channel name (TECH-PREVIEW 4.10.3) needs the room: the ? gives way, and the legend stays in Settings > General.
    $('help').hidden = false;
    $('help').hidden = $('link').offsetHeight > 26;
  }
}
async function poll() {
  const was = JSON.stringify(info);
  info = await bridge.gameInfo().catch(() => info);
  if (JSON.stringify(info) === was) return;
  const link = $('link');
  link.classList.toggle('running', info.running);
  link.classList.toggle('focused', info.focused);
  paintChannel();
  // Turned on or off outside the console: read it again when the game starts.
  if (info.running && !JSON.parse(was).running && !onPhone) setupSeen = await bridge.telemetrySetup().catch(() => setupSeen);
  $('act-admin').hidden = info.elevated;
  if (!info.running && !game.menu) { game = { ...EMPTY, me: game.me, dropped: game.dropped }; follow(false); showRecap(); }
  paintPrompt();
  paintStatus();
  paintSetup();
  welcome?.refresh();
}

// ---------- phones: Settings > Phones on the PC ----------
const PLATES = ['swipe', 'tablet', 'status', 'power', 'role', 'flight', 'gear', 'signature'].map(k => [k, tr(`phones.plate.${k}`)]);
const PLATE_NAMES = Object.fromEntries(PLATES);
let phonesState = null;
async function paintPhones() {
  const v = phonesState = await bridge.phonesView().catch(() => null);
  if (!v) return;
  $('ph-enable').classList.toggle('on', v.enabled);
  $('phones-dot').hidden = !v.list.some(p => p.online);
  const qr = $('ph-qr');
  qr.classList.toggle('off', !v.qr);
  if (v.qr) qr.innerHTML = v.qr; else qr.textContent = v.enabled ? tr('phones.noNetwork') : tr('phones.off');
  $('ph-code').textContent = v.code ? `${v.code.slice(0, 3)} ${v.code.slice(3)}` : '––– –––';
  $('ph-addr').textContent = v.url || '';
  $('ph-ca').hidden = !v.ca_url;
  $('ph-ca-url').textContent = v.ca_url || '';
  const esc = controls.esc;
  const seg = (cls, list, val, na) => `<span class="seg ${cls}${na ? ' na' : ''}">${list.map(([k, l]) => `<button data-v="${k}" class="${(cls === 'which' ? phone.platesOf(val).includes(k) : k === val) ? 'cur' : ''}">${l}</button>`).join('')}</span>`;
  const ago = s => { const m = Math.round((Date.now() / 1000 - s) / 60); return m < 2 ? tr('phones.justNow') : m < 120 ? tr('phones.minsAgo', { n: m }) : m < 2880 ? tr('phones.hoursAgo', { n: Math.round(m / 60) }) : trn('phones.daysAgo', Math.round(m / 1440)); };
  const here = ['status', 'power', 'role', 'flight', 'gear'];
  const gone = new Set(v.moved);
  const rows = v.list.map(p => `<div class="opt choice${p.online ? '' : ' off'}" data-id="${esc(p.id)}">${controls.icon('phone', 34).replace('class="i"', 'class="i ico"')}
    <span class="txt">${esc(p.name)}<small><i class="live"></i>${p.online ? tr('phones.connected') : tr('phones.seen', { ago: ago(p.seen) })}</small></span>
    ${seg('which', PLATES, p.plate)}${seg('mode', [['copy', tr('phones.copy')], ['move', tr('phones.move')]], p.mode, !phone.canMove(p.plate))}
    <button class="forget">${tr('phones.forget')}</button></div>`).join('');
  $('ph-list').innerHTML = (v.list.length ? `<div class="here"><small>${tr('phones.here')}</small>${here.map(k => `<span class="${gone.has(k) ? 'gone' : ''}">${PLATE_NAMES[k]}</span>`).join('')}${gone.size ? `<em>${tr('phones.movedBack')}</em>` : ''}</div>` : '')
    + rows + `<p class="hint">${v.list.length ? tr('phones.hint') : tr('phones.none')}</p>`;
  $('ph-list').querySelectorAll('.opt[data-id]').forEach(row => {
    const id = row.dataset.id;
    // A tap on a plate adds it to the phone's group or takes it out (see phone.pickPlate).
    const now = v.list.find(p => p.id === id)?.plate;
    row.querySelectorAll('.seg.which button').forEach(b => controls.pressable(b, { up: () => { tick('toggle'); bridge.phonesSet(id, phone.pickPlate(now, b.dataset.v), null).then(paintPhones); } }));
    row.querySelectorAll('.seg.mode button').forEach(b => controls.pressable(b, { up: () => { tick('toggle'); bridge.phonesSet(id, null, b.dataset.v).then(paintPhones); } }));
    controls.pressable(row.querySelector('.forget'), { up: () => { tick('tap'); bridge.phonesForget(id).then(paintPhones); } });
  });
  const m = new Set(v.moved);
  if ([...m].join() !== [...moved].join()) { moved = m; render(); }
}
function startPhones() {
  // On a small window the code is tiny: a tap shows it across the whole screen.
  controls.pressable($('ph-qr'), { up: () => {
    if (!phonesState?.qr) return;
    const big = document.createElement('div');
    big.className = 'qr-big';
    big.innerHTML = phonesState.qr;
    big.addEventListener('pointerup', () => big.remove());
    document.body.appendChild(big);
  } });
  controls.pressable($('ph-enable'), { up: () => { tick('toggle'); bridge.phonesEnable(!phonesState?.enabled).then(paintPhones); } });
  bridge.onPhones?.(paintPhones);
  paintPhones();
  // The pairing code changes every two minutes: keep it current while it shows.
  // While pairing, the console stays up without a game (it would hide after two minutes).
  let ticks = 0;
  setInterval(() => {
    if ($('sheet').hidden || document.querySelector('.pane[data-sec=phones]').hidden) return;
    paintPhones();
    if (++ticks % 12 === 0) bridge.wakeScreen();
  }, 5000);
}

// ---------- on a phone ----------
function startPhone() {
  const link = window.__EC_PHONE__;
  phone.init({ stage, tick, fit, current: () => current, onSettings: () => openSheet(true) });
  // Toasts and alerts sit over the phone's screen, not on the stage.
  document.body.append($('toast'), $('banner'));
  opts.recap = false;
  link.onState(st => phone.paintTop({ state: st, rtt: link.rtt }));
  bridge.onPhoneConfig?.(c => phone.configure(c));
  if (link.me) phone.configure(link.me);
  setInterval(() => phone.paintTop({ state: link.state, rtt: link.rtt }), 5000);
  // Keep the screen on while the console shows.
  addEventListener('pointerdown', keepAwake, { passive: true });
  document.addEventListener('visibilitychange', keepAwake);
  // The ship's name in the top bar, and where you are under a short plate, follow the status display.
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; phone.paintTop({ state: link.state, rtt: link.rtt, ship: $('ship-name').textContent }); phone.refresh(); });
  }).observe($('status'), { subtree: true, childList: true, characterData: true });
}

// ---------- clock and scale ----------
function clock() {
  $('clock').textContent = new Date().toLocaleTimeString(DATES, { hour: '2-digit', minute: '2-digit', hour12: false });
  if (opts.night === 'auto') paintNight();
  paintPatch();
  world.paint();
}
// On a screen that isn't ultra-wide (16:10, 4:3, portrait, a tablet) the console stacks in two
// rows when that makes the keys bigger: the status display and first plates on top, the rest below.
const ROW_W = 1662;
let stacked = false;
let fitScale = null;
const oneRow = () => fitScale ?? Math.min(innerWidth / 2560, innerHeight / 720);
// Actual size: never larger than designed (1 stage pixel to 1 CSS pixel), centred on a bigger screen.
const sized = s => ((CUSTOM.get(current)?.size || opts.size) === 'actual' && !onPhone ? Math.min(s, 1) : s);
const twoRows = () => Math.min(innerWidth / ROW_W, innerHeight / 1440);
function stack() {
  const status = $('status');
  const plates = [...$('console').querySelectorAll(':scope > .plate:not(.moved)')].sort((a, b) => a.offsetLeft - b.offsetLeft);
  for (const p of [status, ...plates]) p.style.translate = '';
  if (!stacked || !plates.length) return;
  // Split where the longer row is shortest, then centre both rows.
  const right = plates.at(-1).offsetLeft + plates.at(-1).offsetWidth;
  let best = null;
  for (let i = 1; i < plates.length; i++) {
    const a = plates[i - 1].offsetLeft + plates[i - 1].offsetWidth + 6, b = right - plates[i].offsetLeft + 12;
    if (!best || Math.max(a, b) < best.w) best = { i, w: Math.max(a, b), a, b };
  }
  if (!best) return;
  const top = Math.max(0, Math.round((ROW_W - best.a) / 2));
  const bottom = Math.round((ROW_W - best.b) / 2) + 6 - plates[best.i].offsetLeft;
  [status, ...plates.slice(0, best.i)].forEach(p => { if (top) p.style.translate = `${top}px 0`; });
  plates.slice(best.i).forEach(p => { p.style.translate = `${bottom}px 720px`; });
}
// Plates moved to a phone leave the PC's console; the rest close up and grow to fill the screen.
let moved = new Set();
function contentWidth() {
  if (!$('console').querySelector(':scope > .plate.moved')) return 2560;
  const plates = [...$('console').querySelectorAll(':scope > .plate:not(.moved)')];
  return Math.max(382, ...plates.map(p => p.offsetLeft + p.offsetWidth)) + 6;
}
const BIG = 0.5;
function fit() {
  if (onPhone) {
    whole = phone.allPlates() && Math.max(Math.min(innerWidth / 2560, innerHeight / 720), twoRows()) >= BIG;
    document.body.classList.toggle('ph-whole', whole);
    if (!whole) {
      if (stacked) { stacked = false; stage.classList.remove('stacked'); stage.style.width = stage.style.height = ''; stack(); }
      phone.layout();
      return;
    }
    phone.clear();
  }
  const was = stacked;
  const cw = contentWidth();
  const rows2 = $('console').querySelectorAll(':scope > .plate:not(.moved)').length > 1;
  stacked = (opts.stack || onPhone) && rows2 && twoRows() > Math.min(innerWidth / cw, innerHeight / 720) * 1.08;
  stage.classList.toggle('stacked', stacked);
  stage.style.width = stacked ? `${ROW_W}px` : '';
  stage.style.height = stacked ? '1440px' : '';
  if (stacked !== was || stacked) stack();
  // The stage closes up with the moved plates, so the settings sheet and banners stay on screen.
  if (!stacked) stage.style.width = cw < 2560 ? `${cw}px` : '';
  const s = stacked ? K.scale() : sized(Math.min(innerWidth / cw, innerHeight / 720));
  fitScale = s;
  stage.style.transform = `translate(${Math.max(0, (innerWidth - (stacked ? ROW_W : cw) * s) / 2)}px, ${Math.max(0, (innerHeight - (stacked ? 1440 : 720) * s) / 2)}px) scale(${s})`;
}
addEventListener('resize', fit);
// Lifting a finger outside the panel, or the panel hiding, must never leave a key down.
addEventListener('blur', () => bridge.releaseKeys());
document.addEventListener('visibilitychange', () => document.hidden && bridge.releaseKeys());

const demo = new URLSearchParams(location.search).get('page');
fit(); clock();
// Wake once a minute, on the minute, and not more.
setTimeout(() => { clock(); setInterval(clock, 60_000); }, 60_000 - Date.now() % 60_000 + 50);
buildSoftkeys();
const ROLE_NAMES = Object.fromEntries(['fighter', 'crew', 'mining', 'salvage', 'cargo', 'medical', 'ground', 'systems'].map(r => [r, tr(`arrange.role.${r}`)]));
arrange.init($('console'), {
  store, tick, scale: K.scale, role: () => moduleOf(current), roleName: () => ROLE_NAMES[moduleOf(current)] || tr('arrange.role.ship'),
  canArrange: () => !CUSTOM.has(current),
  onEdit: () => { if (!onPhone || whole) editor.openEditor(current, CUSTOM.get(current)); },
  onImport: () => importPages(),
  onNew: () => newPage(blankPage(tr('pages.newName', { n: CUSTOM.size + 1 }), newId())),
  onDuplicate: () => newPage(duplicate(current, tr('pages.copyName', { name: (ship?.name || pageById(layout, current)?.name || tr('pages.page')).slice(0, 20) }), moduleOf(current), newId())),
  modules: MODULE_NAMES, module: () => K.moduleFor(current) || moduleOf(current), stockModule: () => moduleOf(current),
  onDone: (role, mod, quiet) => {
    const was = K.moduleFor(current) || role;
    if (mod && mod !== was) {
      store.set(`module:${role}`, mod === role ? null : mod);
      for (const id of cache.keys()) if (moduleOf(id) === role) cache.delete(id);
      render();
    }
    if (!quiet) toast(tr('arrange.saved'));
  },
});
// Ships by the curated page they get, for the editor's Use for.
let shipGroups = null;
function groupShips() {
  const by = new Map();
  for (const cls of Object.keys(shipsDb.ships)) {
    const { id } = pageFor(layout, { seated: true, ship: cls }, shipsDb.ships, overrides.ships);
    if (!moduleOf(id)) continue;
    if (!by.has(id)) by.set(id, []);
    by.get(id).push({ cls, name: shipLabel(cls) });
  }
  // Pages that share a name (a role with and without some kit) make one group.
  const named = new Map();
  for (const [id, list] of by) {
    const name = pageById(layout, id)?.name || id;
    if (!named.has(name)) named.set(name, { id, name, ships: [] });
    named.get(name).ships.push(...list);
  }
  return [...named.values()].map(g => ({ ...g, ships: g.ships.sort((a, b) => a.name.localeCompare(b.name)) })).sort((a, b) => a.name.localeCompare(b.name));
}
/** The class a Game.log model belongs to (AEGS_Gladius_1234 -> AEGS_Gladius), so a page follows every one of it. */
function lookupClass(model) {
  if (shipsDb.ships[model]) return model;
  let best = null;
  for (const cls of Object.keys(shipsDb.ships)) if (model.startsWith(cls + '_') && (!best || cls.length > best.length)) best = cls;
  return best || model;
}
/** Page files in Documents\Edge Cockpit\Pages, offered in the key picker's sheet to import. */
async function importPages() {
  if (onPhone) { toast(tr('pages.importOnPc')); return; }
  const files = await bridge.pageFiles().catch(() => []);
  const pages = files.map(([file, text]) => { try { const f = JSON.parse(text); return f?.app === 'edge-cockpit' && f.kind === 'page' ? { file, page: f.page } : null; } catch { return null; } })
    .filter(x => x && cleanPage(x.page));
  if (!pages.length) { toast(tr('pages.noFiles')); return; }
  openEditorPicker({
    title: tr('pages.import'), now: null, base: false, refuse: () => '',
    list: pages.map(({ file, page }) => ({ label: page.name || file.replace(/\.json$/i, ''), note: trn('pages.fileNote', page.plates?.length || 0, { file }) })),
    onPick: label => {
      const hit = pages.find(({ file, page }) => (page.name || file.replace(/\.json$/i, '')) === label);
      // Always a new page: an import never replaces one of yours.
      if (hit) newPage({ ...hit.page, id: newId(), ships: [] });
    },
  });
}
/** The welcome screen (welcome.js), loaded only when it shows. */
function openWelcome() {
  import('./welcome.js').then(w => (welcome = w).open({
    parent: stage, esc: controls.esc, icon: controls.icon, pressable: controls.pressable, tick, toast, store,
    swipe: SWIPE, shipPages: () => opts.shipPages, pageName: shipPageName,
    displays: bridge.displays, setDisplay: bridge.setDisplay,
    phonesView: bridge.phonesView, phonesEnable: on => bridge.phonesEnable(on).then(paintPhones),
    // The game link as Settings › Game link words it; off is not a warning here, just not yet.
    tele: () => {
      const live = link.link === 'live', linked = link.link === 'linked', set = teleSet(), port = link.port;
      return { set, cls: live ? 'ok' : linked || set ? 'info' : '', chip: live ? tr('link.live') : linked ? tr('link.linked') : tr(set ? 'common.on' : 'common.off'),
        note: live ? tr(link.actions.length ? 'link.liveSends' : 'link.liveReads', { port }) : linked ? tr('link.linkedNote', { port })
          : set ? (info.running ? tr('link.noAnswer', { port }) : tr('welcome.teleWaiting')) : tr('settings.link.offNote') };
    },
    teleOn: () => (teleAll() ? Promise.resolve() : toggleTelemetry()),
    apply: ({ pages }) => {
      // A blank start: one page of yours, open in the page builder, before the ship pages go.
      if (!pages.length && !CUSTOM.size) newPage(blankPage(tr('pages.newName', { n: 1 }), newId()));
      if (pages.join() !== opts.shipPages.join()) setOpt('shipPages', pages);
    },
    closed: () => { if (!store.get('setup-done', false)) showSetup(); },
  }));
}
/** A new page of yours: saved, shown, and open in the editor. */
function newPage(spec) {
  const saved = spec && window.xfd.savePage(spec);
  if (!saved) return;
  show(saved.id);
  editor.openEditor(saved.id, CUSTOM.get(saved.id));
}
editor.init({
  K, keys: KEYS, store, tick, toast, scale: K.scale, size: () => opts.size,
  pageName: id => pageById(layout, id)?.name,
  bound: (label, base) => (base ? reach(KEYS.get(`${label} on`)) && reach(KEYS.get(`${label} off`)) : reach(KEYS.get(label))),
  openPicker: openEditorPicker,
  ships: () => {
    shipGroups ||= groupShips();
    return { groups: shipGroups, current: game.seated && game.ship ? { cls: lookupClass(game.ship), name: shipLabel(game.ship) } : null, name: shipLabel };
  },
  // The draft is drawn as if saved; null draws the saved page again.
  preview: (spec, id = spec?.id) => {
    bridge.share({ preview: spec });
    if (spec) { CUSTOM.set(spec.id, spec); const pg = mainPages.find(p => p.id === spec.id); if (pg) pg.name = spec.name; } else loadPages();
    cache.delete(id);
    if (current === id) render();
  },
  save: spec => window.xfd.savePage(spec),
  share: async spec => {
    if (onPhone) { toast(tr('pages.shareOnPc')); return; }
    const file = { app: 'edge-cockpit', kind: 'page', format: 1, saved: new Date().toISOString(), page: spec };
    try { toast(tr('pages.shared', { file: await bridge.savePageFile(spec.name, JSON.stringify(file, null, 2)) })); }
    catch (e) { toast(tr('pages.notSaved', { why: e?.message || e })); }
  },
  remove: id => window.xfd.deletePage(id),
});
chart.init({ game: () => game, fix: () => chartFix, bridge, current: () => current });
// Decode signature: the fits that make sense depend on where you are (a salvage ship reads debris,
// on foot or in a ground vehicle such as the ROC reads deposits, whatever page shows, else ship minerals).
sig.init({
  kind: () => { const base = moduleOf(current), m = (base && store.get(`module:${base}`, null)) || base; return m === 'salvage' ? 'salvage' : m === 'ground' || !game.seated || ship?.role === 'ground' || /(^|_)ROC(_|$)/i.test(game.ship || '') ? 'ground' : 'ship'; },
  place: () => (game.location ? placeName(game.location) : null),
  system: () => game.system || null,
  market: () => bridge.worldPrices(),
  tick, keepFinds: !onPhone,
});
world.init({ showOnChart: name => { chart.show(name); show('chart'); }, fire, ship: () => (game.ship ? shipLabel(game.ship) : null), balance, keyHint: k => bindOf(k), game: () => game, location: () => ({ id: placeSeen.id || game.location, ...placeSeen }), store, bridge, raise, tick, hhmm, current: () => current, painted: els => { if (onPhone) phone.repainted(els); } });
perf.init({ hold: document.querySelector('#mfd .brand'), parent: $('mfd'), perf: bridge.perf, tick });
bridge.onKeySent(perf.keySent);
const prefs = await bridge.getPrefs().catch(() => ({ autostart: false, screen_off: false, backlight: null, version: '' }));
opts.autostart = prefs.autostart; opts.screen_off = prefs.screen_off; opts.phones_only = !!prefs.phones_only;
$('version').textContent = prefs.version;
if (prefs.backlight === false) $('screen-note').textContent = tr('settings.screen.noBacklight');
const fresh = store.get('whats-new', null);
if (fresh?.fresh && fresh.version === prefs.version) {
  store.set('whats-new', { ...fresh, fresh: false });
  setTimeout(() => toast(tr('update.updatedTo', { version: prefs.version }), { label: tr('update.whatsNewButton'), run: () => openSheet(true, 'about') }), 1500);
}
paintUpdate();
paintDisplays();
setTimeout(() => { checkUpdate(); setInterval(checkUpdate, 6 * 3600_000); }, 20_000);
// The tray menu: Settings, Setup check, Check for updates and the Start with Windows tick.
bridge.onTray?.(what => {
  if (what === 'settings') { $('setup').hidden = true; setupOpen = false; openSheet(true, 'general'); }
  else if (what === 'setup') { openSheet(false); showSetup(); }
  else if (what === 'update') bridge.checkUpdate().then(u => { update = u; paintUpdate(); toast(u ? tr('update.readyToInstall', { version: u.version }) : tr('update.isUpToDate', { version: prefs.version })); }, e => toast(tr('update.checkFailed', { why: e?.message || e })));
});
bridge.onAutostart?.(on => { opts.autostart = on; document.querySelectorAll('.opt[data-opt="autostart"]').forEach(o => o.classList.toggle('on', on)); });
setOpt('night', opts.night);
bridge.onShared?.(shared);
if (!onPhone) { bridge.onTelemetry?.(applyTelemetry); bridge.telemetryNow().then(u => u && applyTelemetry(u)).catch(() => {});
  bridge.telemetrySetup().then(s => { setupSeen = s; paintTeleChip(); }).catch(() => {}); }
// The PC holds the pages of yours: every Device gets them, and no stale edit from a closed one.
if (!onPhone) bridge.share({ pages: Object.fromEntries(storedPages().filter(p => p?.id).map(p => [p.id, p])), preview: null, sp: opts.shipPages });
if (onPhone) startPhone(); else startPhones();
render();
await reloadBinds();
poll(); setInterval(poll, 2000);
paintStatus();
if (demo) { opts.auto = false; show(demo); }
// The welcome screen: a new install sees it on every start until "Don't show this again"; an install
// from before it never does (in the browser preview only with ?welcome). The setup check shows once,
// on the first start, after the welcome screen (in the browser preview only with ?setup).
if (!onPhone && bridge.inApp && !store.get('setup-done', false) && store.get('welcome', null) === null) store.set('welcome', true);
if (!onPhone && (bridge.inApp ? store.get('welcome', false) === true : new URLSearchParams(location.search).has('welcome'))) openWelcome();
else if (!onPhone && (bridge.inApp ? !store.get('setup-done', false) : new URLSearchParams(location.search).has('setup'))) showSetup();
stage.classList.remove('booting');
window.xfd = {
  myPages: () => [...CUSTOM.values()],
  edit: id => { show(id); editor.openEditor(id, CUSTOM.get(id)); },
  shared,
  editing: editor.isOpen,
  /** Saves a page of yours (adds or replaces by id); returns the cleaned page, or null. */
  savePage: raw => {
    const spec = cleanPage(raw);
    if (!spec) return null;
    putPage(spec.id, spec);
    loadPages(); cache.delete(spec.id); if (current === spec.id) render();
    return CUSTOM.get(spec.id) || null;
  },
  deletePage: id => { putPage(id, null); pageGone(id); },
  telemetry: applyTelemetry,
  /** Presses a key by label, as a touch would (UI tests). */
  press: l => fire(K.key(l)),
  show, current: () => current, raise, setup: showSetup, legend: showLegend, welcome: openWelcome, feed: (lines, live = true) => onLog({ lines, live }), recap: t => { session = { ...NEW_TALLY, ...t }; showRecap(); }, perf: perf.toggle, showSection, bindHealth, reloadBinds, bindsProfile, reportProblem, backupProfile, paintBackups, pages: () => layout.decks.find(d => d.id === 'main').pages.map(p => p.id), chart: chart.state, chartGoods: name => { chart.show(name); show('chart'); }, scan: sig.testReceive, phonePlate: plate => phone.configure({ plate }) };
document.body.dataset.ready = '1';
