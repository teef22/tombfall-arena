import './style.css';
import { io } from 'socket.io-client';
import { WORLD_W, WORLD_H, walls, trees, spawns, pickups as pickupDefs, torches, paths, zones,
         moveCircle, MAP_LIST, mapMeta, loadMap, getMapData } from '../shared/map.js';
import { WEAPONS, WEAPON_ORDER } from '../shared/weapons.js';
import { getPlayerSprite, getFlashSprite, getWeaponSprite, getTreeSprite, torchFrames, herbSprite,
         stoneTile, PLAYER_COLORS, shade, mulberry, weaponIconURL } from './sprites.js';
import { initAudio, setMuted, isMuted, sfx } from './audio.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function angLerp(a, b, t) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; }
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

const canvas = $('game'), ctx = canvas.getContext('2d', { alpha: false });
ctx.imageSmoothingEnabled = false;
const lightCanvas = document.createElement('canvas'), lctx = lightCanvas.getContext('2d');
let cssW = 0, cssH = 0, zoom = 1;
let RES = 0.62; // internal render scale; adaptively lowered on slow devices (see frame loop)
const RES_BASE = 0.62, RES_MIN = 0.42;
function applyCanvasSize() {
  canvas.width = Math.max(320, Math.floor(cssW * RES));
  canvas.height = Math.max(240, Math.floor(cssH * RES));
  lightCanvas.width = canvas.width; lightCanvas.height = canvas.height;
}
function resize() {
  cssW = window.innerWidth; cssH = window.innerHeight;
  applyCanvasSize();
  zoom = clamp(Math.min(cssW / 1150, cssH / 780) * 1.35, 0.62, 1.25);
}
// Reallocating the backing store on every resize event (window drags fire
// dozens/sec) hitches hard; coalesce to at most once per frame.
let resizePending = false;
window.addEventListener('resize', () => { resizePending = true; });
resize();

// ---------- Glow sprites (for additive pass) ----------
const glowCache = new Map();
function glowSprite(color) {
  if (glowCache.has(color)) return glowCache.get(color);
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  gr.addColorStop(0, color); gr.addColorStop(0.35, color + '55'); gr.addColorStop(1, color + '00');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  glowCache.set(color, c); return c;
}
const GLOW_ORANGE = glowSprite('#ff8a2a'), GLOW_EXPLOSION = glowSprite('#ff9d3c');
const GLOW_WARM = glowSprite('#ffb35c'), GLOW_GREEN = glowSprite('#57e389');
// Precomputed sprite tables (no Map/string-key lookups in the draw loop)
const playerSprites = PLAYER_COLORS.map(c => [getPlayerSprite(c, 0), getPlayerSprite(c, 1), getPlayerSprite(c, 2)]);
const flashSprites = PLAYER_COLORS.map(c => [getFlashSprite(c, 0), getFlashSprite(c, 1), getFlashSprite(c, 2)]);
const weaponSpriteInfo = {};
for (const id of WEAPON_ORDER) {
  const spr = getWeaponSprite(id);
  const ww = id === 'machete' ? 46 : (id === 'blunderbuss' || id === 'sunrifle' ? 56 : 50);
  weaponSpriteInfo[id] = { spr, ww, wh: ww * spr.height / spr.width, aspect: spr.height / spr.width };
}
const treeSpriteTable = {};
for (const theme of ['jungle', 'volcano', 'frost', 'sand']) treeSpriteTable[theme] = [0, 1, 2].map(v => getTreeSprite(v, theme));
const nameWidthCache = new Map();
function cachedTextWidth(label, prefix = '') {
  const key = prefix + label;
  let w = nameWidthCache.get(key);
  if (w === undefined) {
    w = ctx.measureText(label).width;
    if (nameWidthCache.size > 256) nameWidthCache.clear();
    nameWidthCache.set(key, w);
  }
  return w;
}
if (document.fonts?.ready) document.fonts.ready.then(() => nameWidthCache.clear());

// ---------- Ground pre-render (per-map theme) ----------
const ground = document.createElement('canvas');
const THEMES = {
  jungle: { base: '#2a5a31', patches: ['rgba(0,0,0,0.10)', 'rgba(255,255,180,0.05)', 'rgba(20,70,25,0.20)', 'rgba(90,140,60,0.16)'],
    speckles: ['#24502c', '#2f6538', '#3a7a41', '#1f4626', '#478a4c', '#356e3a'],
    pathOuter: 'rgba(96,74,45,0.40)', pathMid: 'rgba(138,111,74,0.75)', pathInner: 'rgba(156,129,88,0.65)', clearing: '178,150,102' },
  volcano: { base: '#3d2c26', patches: ['rgba(0,0,0,0.22)', 'rgba(255,140,60,0.05)', 'rgba(90,70,60,0.20)', 'rgba(160,120,90,0.10)'],
    speckles: ['#33241e', '#4a3830', '#5d4a3d', '#2a1c16', '#6b5546'],
    pathOuter: 'rgba(30,20,16,0.45)', pathMid: 'rgba(110,90,75,0.65)', pathInner: 'rgba(140,115,95,0.55)', clearing: '140,105,80' },
  frost: { base: '#aebfd0', patches: ['rgba(255,255,255,0.20)', 'rgba(120,150,180,0.18)', 'rgba(90,120,160,0.16)', 'rgba(255,255,255,0.10)'],
    speckles: ['#9db4c8', '#c3d4e2', '#8aa6c0', '#d6e4ef', '#a9bfd2'],
    pathOuter: 'rgba(110,140,170,0.40)', pathMid: 'rgba(140,170,200,0.60)', pathInner: 'rgba(170,200,225,0.55)', clearing: '160,180,200' },
  sand: { base: '#c49a58', patches: ['rgba(90,60,20,0.14)', 'rgba(255,230,160,0.14)', 'rgba(160,110,50,0.18)', 'rgba(255,255,220,0.08)'],
    speckles: ['#b28a4a', '#d6b06a', '#a37c3e', '#e3c37e', '#96703a'],
    pathOuter: 'rgba(120,85,35,0.40)', pathMid: 'rgba(150,110,55,0.70)', pathInner: 'rgba(175,135,70,0.60)', clearing: '160,120,65' },
};
function paintGround() {
  const data = getMapData();
  const th = THEMES[data.theme] || THEMES.jungle;
  ground.width = data.width; ground.height = data.height;
  const g = ground.getContext('2d', { alpha: false });
  const rng = mulberry(20240 + data.width);
  const areaScale = (data.width * data.height) / (3200 * 2400);
  g.fillStyle = th.base; g.fillRect(0, 0, data.width, data.height);
  for (let i = 0; i < Math.round(260 * areaScale); i++) {
    g.fillStyle = th.patches[i % th.patches.length];
    g.beginPath(); g.ellipse(rng() * data.width, rng() * data.height, 40 + rng() * 130, 25 + rng() * 70, rng() * 3, 0, 7); g.fill();
  }
  for (let i = 0; i < Math.round(15000 * areaScale); i++) {
    g.fillStyle = th.speckles[(rng() * th.speckles.length) | 0];
    g.fillRect((rng() * data.width) | 0, (rng() * data.height) | 0, 3 + rng() * 5, 2 + rng() * 4);
  }
  // paths first (worn tracks) — stone zones paint over them, so roads end at gates
  for (const path of paths) {
    for (const [w, col] of [[72, th.pathOuter], [48, th.pathMid], [26, th.pathInner]]) {
      g.strokeStyle = col; g.lineWidth = w; g.lineJoin = 'round'; g.lineCap = 'round';
      g.beginPath(); g.moveTo(path[0].x, path[0].y);
      for (let i = 1; i < path.length; i++) g.lineTo(path[i].x, path[i].y);
      g.stroke();
    }
  }
  // stone zones
  const pat = g.createPattern(stoneTile, 'repeat');
  for (const z of zones) {
    if (z.kind === 'dais') continue;
    g.save(); g.beginPath(); g.rect(z.x, z.y, z.w, z.h); g.clip();
    g.fillStyle = pat; g.fillRect(z.x, z.y, z.w, z.h);
    const tint = { tomb: 'rgba(38,32,24,0.34)', basalt: 'rgba(18,10,8,0.42)', sandstone: 'rgba(150,110,50,0.16)', froststone: 'rgba(165,195,225,0.22)' }[z.kind];
    if (tint) { g.fillStyle = tint; g.fillRect(z.x, z.y, z.w, z.h); }
    // tile tint variation
    for (let i = 0; i < z.w * z.h / 9000; i++) {
      g.fillStyle = rng() > 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.05)';
      g.fillRect(z.x + rng() * z.w, z.y + rng() * z.h, 40, 40);
    }
    g.restore();
    g.strokeStyle = z.kind === 'temple' ? 'rgba(232,201,106,0.5)' : 'rgba(0,0,0,0.35)';
    g.lineWidth = z.kind === 'temple' ? 5 : 3; g.strokeRect(z.x, z.y, z.w, z.h);
  }
  for (let i = 0; i < Math.round(1200 * areaScale); i++) { // sparse track speckle
    g.fillStyle = rng() > 0.5 ? 'rgba(70,52,30,0.18)' : 'rgba(200,170,120,0.12)';
    g.fillRect(rng() * data.width, rng() * data.height, 3, 3);
  }
  // terrain features: ponds, lava pools, ice sheets (all shallow/decorative)
  for (const f of (data.features || [])) {
    const { x: px, y: py, rx, ry } = f;
    if (f.kind === 'lava') {
      g.fillStyle = '#241612'; g.beginPath(); g.ellipse(px, py, rx + 18, ry + 14, 0, 0, 7); g.fill();
      const grad = g.createLinearGradient(px - rx, py - ry, px + rx, py + ry);
      grad.addColorStop(0, '#8a2008'); grad.addColorStop(0.45, '#e85d16'); grad.addColorStop(0.75, '#ff9d3c'); grad.addColorStop(1, '#7a1a08');
      g.fillStyle = grad; g.beginPath(); g.ellipse(px, py, rx, ry, 0, 0, 7); g.fill();
      g.fillStyle = 'rgba(36,22,18,0.75)';
      for (let i = 0; i < 7; i++) { g.beginPath(); g.ellipse(px + (rng() - 0.5) * rx * 1.3, py + (rng() - 0.5) * ry * 1.2, 12 + rng() * 26, 6 + rng() * 12, rng() * 3, 0, 7); g.fill(); }
      g.fillStyle = '#ffd166';
      for (let i = 0; i < 12; i++) g.fillRect(px + (rng() - 0.5) * rx * 1.5, py + (rng() - 0.5) * ry * 1.3, 3, 3);
    } else if (f.kind === 'ice') {
      g.fillStyle = '#dfeaf2'; g.beginPath(); g.ellipse(px, py, rx + 14, ry + 12, 0, 0, 7); g.fill();
      const grad = g.createLinearGradient(px - rx, py - ry, px + rx, py + ry);
      grad.addColorStop(0, '#9fc4de'); grad.addColorStop(0.5, '#cfe6f5'); grad.addColorStop(1, '#8fb8d4');
      g.fillStyle = grad; g.beginPath(); g.ellipse(px, py, rx, ry, 0, 0, 7); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        g.beginPath(); let cxx = px - rx * 0.6 + rng() * rx * 0.5, cyy = py - ry * 0.4 + rng() * ry * 0.4;
        g.moveTo(cxx, cyy);
        for (let sIdx = 0; sIdx < 4; sIdx++) { cxx += rx * 0.22; cyy += (rng() - 0.5) * ry * 0.5; g.lineTo(cxx, cyy); }
        g.stroke();
      }
    } else { // pond
      g.fillStyle = '#6b5636'; g.beginPath(); g.ellipse(px, py, rx + 14, ry + 12, 0, 0, 7); g.fill();
      const grad = g.createLinearGradient(px - rx, py - ry, px + rx, py + ry);
      grad.addColorStop(0, '#3d7ea6'); grad.addColorStop(0.5, '#55a3c7'); grad.addColorStop(1, '#2f6b94');
      g.fillStyle = grad; g.beginPath(); g.ellipse(px, py, rx, ry, 0, 0, 7); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2;
      g.beginPath(); g.ellipse(px - rx * 0.2, py - ry * 0.25, rx * 0.45, ry * 0.4, 0, Math.PI * 1.1, Math.PI * 1.7); g.stroke();
    }
  }
  // spawn clearings
  for (const s of spawns) {
    g.fillStyle = `rgba(${th.clearing},0.5)`; g.beginPath(); g.ellipse(s.x, s.y, 62, 46, 0, 0, 7); g.fill();
    g.fillStyle = `rgba(${th.clearing},0.32)`; g.beginPath(); g.ellipse(s.x, s.y, 40, 28, 0, 0, 7); g.fill();
  }
  // dais rug + sun motif (centred on this map's dais)
  const daisZ = zones.find(z => z.kind === 'dais');
  const dcx = daisZ ? daisZ.x + daisZ.w / 2 : data.width / 2;
  const dcy = daisZ ? daisZ.y + daisZ.h / 2 : data.height / 2;
  g.save(); g.translate(dcx, dcy);
  g.fillStyle = '#7a2330'; g.fillRect(-270, -190, 540, 380);
  g.strokeStyle = '#c9a24d'; g.lineWidth = 6; g.strokeRect(-270, -190, 540, 380);
  g.strokeStyle = 'rgba(201,162,77,0.6)'; g.lineWidth = 3; g.strokeRect(-240, -162, 480, 324);
  g.fillStyle = '#5d1a24';
  for (let x = -240; x <= 240; x += 48) for (let y = -162; y <= 162; y += 48) {
    g.beginPath(); g.moveTo(x, y - 10); g.lineTo(x + 10, y); g.lineTo(x, y + 10); g.lineTo(x - 10, y); g.closePath(); g.fill();
  }
  g.restore();
  const cx = dcx, cy = dcy;
  g.fillStyle = '#a8894e'; g.beginPath(); g.arc(cx, cy, 74, 0, 7); g.fill();
  g.fillStyle = '#c9a24d'; g.beginPath(); g.arc(cx, cy, 64, 0, 7); g.fill();
  g.fillStyle = '#8a6a30'; g.beginPath(); g.arc(cx, cy, 50, 0, 7); g.fill();
  g.strokeStyle = '#ffe08a'; g.lineWidth = 4;
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * 52, cy + Math.sin(a) * 52); g.lineTo(cx + Math.cos(a) * 68, cy + Math.sin(a) * 68); g.stroke();
  }
  g.fillStyle = '#ffdf8a'; g.beginPath(); g.arc(cx, cy, 16, 0, 7); g.fill();
  // treasure glints in vault floors
  for (const z of zones) {
    if (!['tomb', 'basalt', 'sandstone', 'froststone'].includes(z.kind)) continue;
    for (let i = 0; i < 90; i++) {
      g.fillStyle = rng() > 0.6 ? '#e8c96a' : '#b57d1e';
      g.fillRect(z.x + 50 + rng() * (z.w - 100), z.y + 50 + rng() * (z.h - 100), 3, 3);
    }
  }
  // border shadow under perimeter
  g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 26; g.strokeRect(48, 48, data.width - 96, data.height - 96);
}
paintGround();

// ground decorations (bushes / rocks / flowers / logs)
const decors = [];
let decorSprites = []; // lazy per-decor baked sprites, parallel to decors[]
function genDecors() {
  decors.length = 0;
  decorSprites = [];
  const rng = mulberry(555 + WORLD_W);
  const target = Math.min(430, Math.round(240 * (WORLD_W * WORLD_H) / (3200 * 2400)));
  const inWall = (x, y, pad) => walls.some(w => x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad);
  const inZone = (x, y, pad) => zones.some(z => z.kind !== 'dais' && x > z.x - pad && x < z.x + z.w + pad && y > z.y - pad && y < z.y + z.h + pad);
  const nearPath = (x, y) => paths.some(p => p.some(pt => Math.hypot(pt.x - x, pt.y - y) < 70));
  const feats = getMapData()?.features || [];
  const inFeature = (x, y) => feats.some(f => ((x - f.x) / (f.rx + 24)) ** 2 + ((y - f.y) / (f.ry + 24)) ** 2 < 1);
  let tries = 0;
  while (decors.length < target && tries++ < target * 18) {
    const x = 90 + rng() * (WORLD_W - 180), y = 90 + rng() * (WORLD_H - 180);
    if (inWall(x, y, 30) || inZone(x, y, 26) || nearPath(x, y) || inFeature(x, y)) continue;
    if (spawns.some(s => Math.hypot(s.x - x, s.y - y) < 80) || pickupDefs.some(s => Math.hypot(s.x - x, s.y - y) < 64)) continue;
    if (trees.some(t => Math.hypot(t.x - x, t.y - y) < 40)) continue;
    const r = rng();
    decors.push({ x, y, type: r < 0.42 ? 'bush' : r < 0.68 ? 'rock' : r < 0.9 ? 'flower' : 'log', seed: rng() * 100, s: 0.8 + rng() * 0.5 });
  }
}
genDecors();
// per-wall speckle (stable as camera moves; regenerated per map)
let wallSpeck = [];
function regenWallSpeck() {
  wallSpeck = walls.map((w, i) => {
    const rng = mulberry(3000 + i * 17); const pts = [];
    for (let k = 0; k < 5; k++) pts.push({ x: rng() * w.w, y: rng() * Math.max(6, w.h - 14) });
    return pts;
  });
}
regenWallSpeck();

// ---------- Game state ----------
let joined = false, myId = null;
let socket = null;
const snapshots = [];            // {recv, snap}
let latestSnap = null;
let predicted = { x: 1600, y: 1200 };
let predictedInit = false;
let wasAlive = false;
let cam = { x: 1600, y: 1200 };
let shakeAmt = 0;
let phase = 'lobby', prevPhase = 'lobby';
let matchDurationShown = 300;
let menuShown = true;
let podiumShown = false;
let boardForced = false;
let pendingDuration = null;
let clientMapId = 'jungle';
let clientTheme = 'jungle';
let minimapDirty = true;

const keys = new Set();
const mouse = { x: cssW / 2, y: cssH / 2 - 100, down: false };
let pendingSlot = 0, pendingRoll = false;
let aimAngle = 0;
let predictedWeapon = null, predictedWeaponUntil = 0;
let localRollUntil = 0, localRollReadyAt = 0, rollDirX = 1, rollDirY = 0;
let localNextShotAt = 0, recoilT = 0, stepAcc = 0;
let autoFire = false; // X toggle — touchpad-friendly hands-free firing
let announcedBeepSec = -1;
let lastBoardRender = 0;
let mouseSeen = false; // becomes true on first real mousemove (touch laptops / phones aim handling)
let respawnShownState = null, respawnShownSec = -1; // HUD write caches (avoid DOM writes at snapshot rate)
let announceVisible = false, dmgDirVisible = false;

const particles = [], floaters = [], slashes = [], flashes = [], explosionsFx = [], rings = [];
// Reused per-frame scratch (avoids allocating objects/arrays/closures in the render loop)
const renderPool = new Map(), renderList = [];          // interpolated player objects
const lightSpots = [], lightPool = [];                  // lighting-pass spots
const drawList = [], drawPool = [];                     // y-sorted draw items {y,kind,ref,idx}
const visibleTrees = [], visibleTreeSprites = [];       // trees culled into view this frame
function addLight(x, y, r, color, flags = 0) {          // flags: 1=pulse, 2=flicker
  let o = lightPool[lightSpots.length];
  if (!o) { o = {}; lightPool[lightSpots.length] = o; }
  o.x = x; o.y = y; o.r = r; o.color = color;
  o.pulse = !!(flags & 1); o.flicker = !!(flags & 2);
  lightSpots.push(o);
}
function pushDraw(y, kind, ref, idx) {
  let o = drawPool[drawList.length];
  if (!o) { o = {}; drawPool[drawList.length] = o; }
  o.y = y; o.kind = kind; o.ref = ref; o.idx = idx;
  drawList.push(o);
}
function swapRemove(arr, i) { arr[i] = arr[arr.length - 1]; arr.pop(); }
let frameWeapon = null;
const shotAnim = new Map();      // id -> {time, weapon}
const prevShotSeq = new Map();
const hpAnim = new Map();        // id -> time of last hp drop
const prevHp = new Map();
const rollStart = new Map();
const chatBubble = new Map();    // id -> {text, until}
const myInvCache = { str: '' };

// Switch the shared (client-side) map: rebuild ground/decor/textures and drop stale
// interpolation/FX state. Triggered by the server's snapshot mapId (lobby transitions
// and explicit lobby picks), so every client swaps maps in sync.
function applyClientMap(id) {
  const meta = mapMeta(id);
  if (meta.id === clientMapId) return;
  loadMap(meta.id);
  clientMapId = meta.id; clientTheme = meta.theme;
  paintGround(); genDecors(); regenWallSpeck();
  snapshots.length = 0; latestSnap = null;
  particles.length = 0; floaters.length = 0; slashes.length = 0; flashes.length = 0; explosionsFx.length = 0; rings.length = 0;
  shotAnim.clear(); prevShotSeq.clear(); hpAnim.clear(); prevHp.clear(); rollStart.clear(); chatBubble.clear();
  predictedInit = false; wasAlive = false;
  predicted.x = cam.x = meta.width / 2; predicted.y = cam.y = meta.height / 2;
  minimapDirty = true;
  boardForced = false; el.boardOverlay?.classList.add('hidden');
}

function myColorIdx() {
  const p = latestSnap?.players.find(x => x.id === myId);
  return p ? p.color : 0;
}
function myEntry() { return latestSnap?.players.find(x => x.id === myId) || null; }
function effectiveWeapon() {
  const t = performance.now();
  const inv = latestSnap?.you?.inv;
  if (predictedWeapon && t < predictedWeaponUntil && inv && (predictedWeapon === 'machete' || inv[predictedWeapon] > 0)) return predictedWeapon;
  return latestSnap?.you?.weapon || 'machete';
}
function smoothstep(a, b, t) { return t <= a ? 0 : t >= b ? 1 : (t - a) / (b - a); }

// ---------- Particles ----------
function spawn(p) { if (particles.length < 650) particles.push(p); }
function burst(x, y, n, colors, speed = 220, life = 0.5, size = 4, grav = 0, drag = 2) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, s = rand(speed * 0.25, speed);
    spawn({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(life * 0.5, life), max: life,
      size: rand(size * 0.5, size), color: colors[(Math.random() * colors.length) | 0], grav, drag, type: 'spark', rot: rand(0, 6), vr: rand(-8, 8) });
  }
}
function explosionFx(x, y) {
  burst(x, y, 34, ['#fff3b0', '#ffb35c', '#ff7a2a', '#ff5d3c'], 420, 0.65, 7, 300, 2.4);
  burst(x, y, 16, ['#8d8578', '#5d564c', '#3a362f'], 150, 1.1, 9, -120, 1.6);
  explosionsFx.push({ x, y, t: performance.now() });
  rings.push({ x, y, t: performance.now(), r: 130, color: '#ffb35c' });
}
function soulFx(x, y, colorHex) {
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2, s = rand(30, 170);
    spawn({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 90, life: rand(0.5, 1.1), max: 1.1,
      size: rand(3, 7), color: i % 3 ? colorHex : '#fff3d6', grav: -160, drag: 1.4, type: 'spark', rot: 0, vr: 0 });
  }
  rings.push({ x, y, t: performance.now(), r: 90, color: colorHex });
}
function floater(x, y, text, color = '#fff', size = 17) {
  floaters.push({ x: x + rand(-12, 12), y: y - 18, text, color, size, t: performance.now() });
  if (floaters.length > 40) floaters.shift();
}

// ---------- DOM / HUD ----------
const el = {};
['hud','menu','timer','phase-label','timer-bar-fill','killfeed','live-board','announce','announce-main','announce-sub',
 'hitmarker','dmg-dir','pickup-toast','pc-name','pc-dot','pc-kd','hp-fill','hp-text','roll-pip','weapon-bar','controls-hint',
 'respawn','respawn-sub','respawn-bar','respawn-count','board-overlay','board-table','podium','podium-cards','podium-table',
 'podium-count','toast','chat-log','chat-input','chat-wrap','menu-status','play-btn','name-input','dmg-vignette','lowhp','touch-ui']
 .forEach(id => { const key = id.replace(/-([a-z])/g, (_, c) => c.toUpperCase()); el[key] = $(id); el[id] = $(id); });
el.timerBarFill = $('timer-bar-fill'); el.phaseLabel = $('phase-label'); el.pcName = $('pc-name'); el.pcDot = $('pc-dot'); el.pcKd = $('pc-kd'); el.startBtn = $('start-btn');
el.hpFill = $('hp-fill'); el.hpText = $('hp-text'); el.rollPip = $('roll-fill'); el.weaponBar = $('weapon-bar');
el.respawnSub = $('respawn-sub'); el.respawnBar = $('respawn-bar'); el.respawnCount = $('respawn-count');
el.boardTable = $('board-table'); el.podiumCards = $('podium-cards'); el.podiumTable = $('podium-table'); el.podiumCount = $('podium-count');
el.chatLog = $('chat-log'); el.chatInput = $('chat-input'); el.chatWrap = $('chat-wrap'); el.menuStatus = $('menu-status');
el.playBtn = $('play-btn'); el.nameInput = $('name-input'); el.dmgVignette = $('dmg-vignette'); el.lowhp = $('lowhp');
el.announceMain = $('announce-main'); el.announceSub = $('announce-sub');

let announceUntil = 0;
function showAnnounce(main, sub = '', dur = 2200) {
  if (!main) return;
  el.announceMain.textContent = main; el.announceSub.textContent = sub;
  el.announce.classList.remove('hidden');
  announceVisible = true;
  announceUntil = performance.now() + dur;
}
function toast(msg, ms = 2600) {
  const t = el.toast; t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._h); toast._h = setTimeout(() => t.classList.add('hidden'), ms);
}
let dmgDirUntil = 0, hitmarkUntil = 0, hitmarkKill = false;
function showHitmarker(kill) {
  hitmarkUntil = performance.now() + (kill ? 260 : 140); hitmarkKill = kill;
  el.hitmarker.className = 'show' + (kill ? ' kill' : '');
}
function addKillfeed(ev) {
  const kc = ev.killerColor >= 0 ? PLAYER_COLORS[ev.killerColor] : '#e8c96a';
  const vc = PLAYER_COLORS[ev.victimColor] || '#fff';
  const div = document.createElement('div'); div.className = 'kf-item';
  div.innerHTML = `<span style="color:${kc};font-weight:800">${esc(ev.killer)}</span><span class="wname">${esc(WEAPONS[ev.weapon]?.short || ev.weapon)}</span><span style="color:${vc};font-weight:800">${esc(ev.victim)}</span> 💀`;
  el.killfeed.prepend(div);
  while (el.killfeed.children.length > 5) el.killfeed.lastChild.remove();
  setTimeout(() => { div.classList.add('out'); setTimeout(() => div.remove(), 450); }, 4200);
}
function addChat(name, colorIdx, text) {
  const col = colorIdx >= 0 ? PLAYER_COLORS[colorIdx] : '#e8c96a';
  const div = document.createElement('div'); div.className = 'chat-msg';
  div.innerHTML = `<b style="color:${col}">${esc(name)}</b>${esc(text)}`;
  el.chatLog.appendChild(div);
  while (el.chatLog.children.length > 6) el.chatLog.firstChild.remove();
  setTimeout(() => { div.style.opacity = '0.55'; }, 6000);
  setTimeout(() => div.remove(), 14000);
}
function renderBoardTable(tableEl, board) {
  let html = '<tr><th>#</th><th>EXPLORER</th><th class="num">K</th><th class="num">D</th><th class="num">DMG</th><th class="num">ACC</th></tr>';
  board.forEach((r, i) => {
    const medal = i === 0 ? '👑' : i === 1 ? '🥈' : i === 2 ? '🥉' : (i + 1);
    html += `<tr class="${r.id === myId ? 'me' : ''} ${i === 0 ? 'top1' : ''}"><td>${medal}</td><td><span class="dot" style="background:${PLAYER_COLORS[r.color]}"></span>${esc(r.name)}${r.isBot ? ' <span style="opacity:.5;font-size:11px">BOT</span>' : ''}</td><td class="num">${r.kills}</td><td class="num">${r.deaths}</td><td class="num">${r.dmg}</td><td class="num">${r.accuracy ? r.accuracy + '%' : '—'}</td></tr>`;
  });
  tableEl.innerHTML = html;
}
function boardFromSnap() {
  if (!latestSnap) return [];
  return [...latestSnap.players].map(p => ({ ...p, dmg: p.dmg ?? 0, accuracy: p.shots ? Math.min(100, Math.round((p.hits || 0) / p.shots * 100)) : 0 }))
    .sort((a, b) => b.kills - a.kills || (b.dmg || 0) - (a.dmg || 0) || a.deaths - b.deaths);
}
function showPodium(board) {
  podiumShown = true;
  const top = board.slice(0, 3);
  const order = [top[1], top[0], top[2]].filter(Boolean);
  const ranks = { 0: '🥇 1ST', 1: '🥈 2ND', 2: '🥉 3RD' };
  el.podiumCards.innerHTML = order.map(r => {
    const idx = board.indexOf(r);
    return `<div class="pod-card ${idx === 0 ? 'first' : idx === 2 ? 'third' : ''}">
      <div class="crown">${idx === 0 ? '👑' : ''}</div>
      <div class="pod-rank">${ranks[idx]}</div>
      <div class="pname"><span class="dot" style="background:${PLAYER_COLORS[r.color]}"></span>${esc(r.name)}</div>
      <div class="pscore">${r.kills} ${r.kills === 1 ? 'KILL' : 'KILLS'}</div>
      <div class="pstats">${r.deaths} ${r.deaths === 1 ? 'death' : 'deaths'} · ${r.dmg} dmg${r.accuracy ? ' · ' + r.accuracy + '%' : ''}</div></div>`;
  }).join('');
  renderBoardTable(el.podiumTable, board);
  $('podium').classList.remove('hidden');
  const mine = board.findIndex(b => b.id === myId);
  if (mine === 0) sfx.combo(4); else if (mine >= 0 && mine < 3) sfx.kill();
}
function hidePodium() { podiumShown = false; $('podium').classList.add('hidden'); }

// weapon bar
const slotEls = [];
WEAPON_ORDER.forEach((id, i) => {
  const d = document.createElement('div'); d.className = 'wslot' + (i === 0 ? ' owned' : '');
  d.innerHTML = `<div class="wkey">${i + 1}</div><img src="${weaponIconURL(id)}" alt=""><div class="wname">${WEAPONS[id].short}</div><div class="wammo">${id === 'machete' ? '∞' : '—'}</div>`;
  d.title = WEAPONS[id].name + ' — ' + WEAPONS[id].desc;
  el.weaponBar.appendChild(d); slotEls.push(d);
});
let weaponBarCache = '';
let wbSnapSeen = null, wbWeaponSeen = null;
function updateWeaponBar() {
  const inv = latestSnap?.you?.inv; if (!inv) return;
  const cur = effectiveWeapon();
  if (latestSnap === wbSnapSeen && cur === wbWeaponSeen) return; // unchanged since last frame
  wbSnapSeen = latestSnap; wbWeaponSeen = cur;
  const key = WEAPON_ORDER.map(id => inv[id]).join(',') + '|' + cur;
  if (key === weaponBarCache) return; weaponBarCache = key;
  WEAPON_ORDER.forEach((id, i) => {
    const owned = id === 'machete' || inv[id] > 0;
    const s = slotEls[i];
    s.classList.toggle('owned', owned);
    s.classList.toggle('active', cur === id);
    s.classList.toggle('empty', owned && id !== 'machete' && inv[id] <= 0);
    s.querySelector('.wammo').textContent = id === 'machete' ? '∞' : (owned ? inv[id] : '—');
  });
}
let liveBoardCache = '';
let liveBoardSnapSeen = null;
function updateLiveBoard() {
  if (!latestSnap || latestSnap === liveBoardSnapSeen) return; // board can only change on a new snapshot
  liveBoardSnapSeen = latestSnap;
  const b = boardFromSnap().slice(0, 5);
  const key = b.map(r => r.id + r.kills + r.deaths).join(',');
  if (key === liveBoardCache) return; liveBoardCache = key;
  el.liveBoard.innerHTML = b.map((r, i) => `<div class="lb-row ${r.id === myId ? 'me' : ''}"><span class="lb-pos">${i + 1}</span><span class="lb-dot" style="background:${PLAYER_COLORS[r.color]}"></span><span class="lb-name">${esc(r.name)}</span><span class="lb-k">${r.kills}⚔</span></div>`).join('');
}

// ---------- Menu wiring ----------
const savedName = localStorage.getItem('tombfall_name') || '';
const savedColor = Number(localStorage.getItem('tombfall_color') ?? 4);
const savedDur = Number(localStorage.getItem('tombfall_dur') || 300);
el.nameInput.value = savedName || ('Explorer' + Math.floor(rand(100, 999)));
let chosenColor = Number.isFinite(savedColor) ? clamp(savedColor, 0, PLAYER_COLORS.length - 1) : 4;
let chosenDur = [180, 300, 480].includes(savedDur) ? savedDur : 300;
const colorRow = $('color-row');
PLAYER_COLORS.forEach((c, i) => {
  const b = document.createElement('button'); b.className = 'swatch' + (i === chosenColor ? ' sel' : '');
  b.style.background = c; b.title = 'Colour ' + (i + 1);
  b.onclick = () => { chosenColor = i; colorRow.querySelectorAll('.swatch').forEach((s, j) => s.classList.toggle('sel', j === i)); sfx.ui(); };
  colorRow.appendChild(b);
});
let durationTouched = false;
document.querySelectorAll('#duration-row button').forEach(b => {
  const d = Number(b.dataset.dur);
  b.classList.toggle('sel', d === chosenDur);
  b.onclick = () => {
    durationTouched = true;
    chosenDur = d; localStorage.setItem('tombfall_dur', String(d));
    document.querySelectorAll('#duration-row button').forEach(x => x.classList.toggle('sel', Number(x.dataset.dur) === d));
    sfx.ui();
    if (socket && joined) {
      if (phase === 'lobby' || phase === 'ended') socket.emit('lobbyConfig', { duration: d });
      else { pendingDuration = d; toast('Match length applies next round (' + (d / 60) + ' min)'); }
    }
  };
});
// ---- Map picker (Rotation = a new map from the lobby queue every match) ----
const savedMap = localStorage.getItem('tombfall_map') || 'rotation';
let chosenMap = (savedMap === 'rotation' || MAP_LIST.some(m => m.id === savedMap)) ? savedMap : 'rotation';
let mapTouched = false;
const mapRow = $('map-row'), mapInfo = $('map-info');
const MAP_EMOJI = { jungle: '🌴', volcano: '🌋', frost: '❄️', sand: '🏜️' };
function mapDetail(id) {
  if (id === 'rotation') return '🔄 New map every match — jungle temple, volcano, frost, oasis…';
  const m = mapMeta(id);
  return `${MAP_EMOJI[m.theme] || '🗺️'} ${m.name} · ${m.width}×${m.height} · ${m.symmetry}`;
}
function syncMapButtons() {
  mapRow.querySelectorAll('button').forEach(b => b.classList.toggle('sel', b.dataset.map === chosenMap));
  if (mapInfo) mapInfo.textContent = mapDetail(chosenMap);
}
['rotation', ...MAP_LIST.map(m => m.id)].forEach(id => {
  const b = document.createElement('button');
  b.dataset.map = id;
  b.textContent = id === 'rotation' ? '🔄 Rotation' : mapMeta(id).name;
  b.title = mapDetail(id);
  b.onclick = () => {
    mapTouched = true; chosenMap = id;
    localStorage.setItem('tombfall_map', id);
    syncMapButtons(); sfx.ui();
    if (socket && joined) socket.emit('lobbyConfig', { mapId: id });
  };
  mapRow.appendChild(b);
});
syncMapButtons();
el.menuStatus.textContent = 'The tomb is calling… bots are already fighting inside.';
el.playBtn.addEventListener('click', enterGame);
el.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') enterGame(); });
$('again-btn').addEventListener('click', () => { hidePodium(); sfx.ui(); if (socket && joined) socket.emit('startMatch'); });
el.startBtn.addEventListener('click', () => { initAudio(); sfx.ui(); if (socket && joined) socket.emit('startMatch'); });
$('mute-btn').addEventListener('click', toggleMute);
$('scores-btn').addEventListener('click', () => { boardForced = !boardForced; el.boardOverlay.classList.toggle('hidden', !(boardForced)); if (boardForced && latestSnap) renderBoardTable(el.boardTable, boardFromSnap()); });
el.boardOverlay.addEventListener('click', () => { boardForced = false; el.boardOverlay.classList.add('hidden'); });
$('menu-btn').addEventListener('click', () => { menuShown = true; $('menu').classList.remove('hidden'); el.playBtn.textContent = '▶  BACK TO THE FRAY'; });
function toggleMute() { initAudio(); setMuted(!isMuted()); $('mute-btn').textContent = isMuted() ? '🔇' : '🔊'; }
function setAutoFire(on, silent = false) {
  autoFire = on;
  $('autofire-chip')?.classList.toggle('hidden', !on);
  if (!silent) { toast(on ? '🎯 Auto-fire ON — press X to stop' : 'Auto-fire OFF'); sfx.ui(); }
}
let connecting = false;
function enterGame() {
  if (connecting) return;
  initAudio(); sfx.ui();
  const name = el.nameInput.value.trim().slice(0, 16) || 'Explorer';
  localStorage.setItem('tombfall_name', name);
  localStorage.setItem('tombfall_color', String(chosenColor));
  localStorage.setItem('tombfall_dur', String(chosenDur));
  localStorage.setItem('tombfall_map', chosenMap);
  if (socket && joined) { menuShown = false; $('menu').classList.add('hidden'); return; }
  connecting = true;
  el.playBtn.disabled = true; el.playBtn.textContent = 'ENTERING…';
  const url = import.meta.env.DEV ? `http://${location.hostname}:3000` : location.origin;
  if (socket) { socket.disconnect(); socket = null; } // drop any zombie socket from a failed attempt
  socket = io(url, { auth: { name, color: chosenColor } });
  socket.on('connect', () => { el.menuStatus.textContent = 'Connected — welcome, ' + name + '!'; });
  socket.on('connect_error', () => {
    connecting = false;
    el.menuStatus.textContent = '⚠️ Could not reach the server. Is it running on port 3000?';
    el.playBtn.disabled = false; el.playBtn.textContent = '▶  ENTER THE TOMB';
  });
  socket.on('welcome', (w) => {
    connecting = false;
    myId = w.id; joined = true; menuShown = false;
    $('menu').classList.add('hidden'); el.hud.classList.remove('hidden');
    el.playBtn.disabled = false; el.playBtn.textContent = '▶  ENTER THE TOMB';
    if ('ontouchstart' in window) el.touchUi.classList.remove('hidden');
    if (durationTouched && w.matchDuration !== chosenDur) pendingDuration = chosenDur;
    if (w.mapId) applyClientMap(w.mapId);
    if (mapTouched && w.mapMode !== chosenMap) socket.emit('lobbyConfig', { mapId: chosenMap });
    else if (!mapTouched && w.mapMode) { chosenMap = w.mapMode; syncMapButtons(); }
    predictedInit = false;
    toast('Welcome to the tomb, ' + name + '! Grab a weapon, drop a rival.');
    if (!w.isBot) sfx.respawn();
  });
  socket.on('snapshot', onSnapshot);
  socket.on('announce', (a) => {
    if (a.text) showAnnounce(a.text, a.sub || '', 2600);
    if (a.join) addChat('Tombfall', -1, a.join);
    if (a.text === 'FIGHT!') sfx.count(true);
  });
  socket.on('matchEnd', (m) => { showPodium(m.leaderboard); });
  socket.on('mapChange', (m) => { applyClientMap(m.mapId); });
  socket.on('phase', (p) => { matchDurationShown = p.matchDuration || matchDurationShown; });
  socket.on('lobbyInfo', (info) => {
    matchDurationShown = info.matchDuration || matchDurationShown;
    if (!mapTouched && info.mapMode) { chosenMap = info.mapMode; syncMapButtons(); }
    if (menuShown) el.menuStatus.textContent = `${info.humans} explorer${info.humans === 1 ? '' : 's'} + bots inside · ${info.mapId ? mapMeta(info.mapId).name + ' · ' : ''}next match ${Math.round(info.matchDuration / 60)} min`;
    if (pendingDuration && pendingDuration !== info.matchDuration && (info.phase === 'lobby')) {
      socket.emit('lobbyConfig', { duration: pendingDuration });
    }
  });
  socket.on('chat', (m) => {
    addChat(m.name, m.color, m.text);
    chatBubble.set(m.id, { text: m.text, until: performance.now() + 3400 });
  });
  socket.on('toast', (m) => toast(String(m)));
  socket.on('disconnect', () => {
    if (joined) { showAnnounce('DISCONNECTED', 'The tomb awaits your return — refresh the page', 4000); }
    else if (connecting) { // e.g. rejected because the server is full — restore the menu button
      connecting = false;
      el.playBtn.disabled = false; el.playBtn.textContent = '▶  ENTER THE TOMB';
      el.menuStatus.textContent = 'Could not join — the tomb may be full. Try again in a moment.';
    }
  });
}

// ---------- Snapshot handling ----------
function onSnapshot(snap) {
  if (snap.mapId) applyClientMap(snap.mapId); // clears stale buffer/ground before this snap is stored
  const recv = performance.now();
  snapshots.push({ recv, snap });
  while (snapshots.length > 12) snapshots.shift();
  latestSnap = snap;
  phase = snap.phase;
  matchDurationShown = snap.matchDuration || matchDurationShown;

  // phase transitions
  if (phase !== prevPhase) {
    if (phase === 'playing') { announcedBeepSec = -1; hidePodium(); }
    if (phase === 'lobby') { hidePodium(); if (pendingDuration && socket) socket.emit('lobbyConfig', { duration: pendingDuration }); }
    if (phase === 'countdown') hidePodium();
    prevPhase = phase;
  }
  if (phase === 'countdown' && snap.timeLeft !== announcedBeepSec && snap.timeLeft <= 3 && snap.timeLeft >= 1) {
    announcedBeepSec = snap.timeLeft; sfx.count(false);
  }

  // own player bookkeeping / reconciliation
  const me = snap.players.find(p => p.id === myId);
  if (me) {
    if (!predictedInit || (me.alive && !wasAlive)) { predicted.x = me.x; predicted.y = me.y; predictedInit = true; }
    else if (me.alive) {
      const dx = me.x - predicted.x, dy = me.y - predicted.y, d2 = dx * dx + dy * dy;
      if (d2 > 110 * 110) { predicted.x = me.x; predicted.y = me.y; }
      else if (d2 > 16) { const d = Math.sqrt(d2); const f = d > 30 ? 0.45 : 0.16; predicted.x = lerp(predicted.x, me.x, f); predicted.y = lerp(predicted.y, me.y, f); }
    }
    if (me.alive && !wasAlive && joined) { /* respawn */ if (snap.you?.events?.length === 0) sfx.respawn(); burst(predicted.x, predicted.y, 18, ['#7ee0ff', '#ffffff'], 160, 0.5, 4); rings.push({ x: predicted.x, y: predicted.y, t: recv, r: 80, color: '#7ee0ff' }); }
    if (!me.alive && wasAlive) { /* death handled by personal event */ }
    wasAlive = me.alive;
    const showRespawn = !me.alive && !podiumShown;
    if (showRespawn !== respawnShownState) { respawnShownState = showRespawn; el.respawn.classList.toggle('hidden', !showRespawn); }
    if (!me.alive && me.respawnIn !== respawnShownSec) {
      respawnShownSec = me.respawnIn;
      el.respawnCount.textContent = me.respawnIn;
      el.respawnBar.style.width = clamp(me.respawnIn / 3 * 100, 0, 100) + '%';
    }
  }

  // per-player anim detection from authoritative snapshot
  for (const p of snap.players) {
    const prevSeq = prevShotSeq.get(p.id);
    if (prevSeq !== undefined && p.shotSeq > prevSeq && p.id !== myId && p.alive) {
      shotAnim.set(p.id, { time: recv, weapon: p.weapon, x: p.x, y: p.y, angle: p.angle });
      const dx = p.x - predicted.x, dy = p.y - predicted.y, d2 = dx * dx + dy * dy;
      if (d2 < 850 * 850 && WEAPONS[p.weapon]) sfx.shoot(p.weapon, Math.sqrt(d2));
      if (WEAPONS[p.weapon] && !WEAPONS[p.weapon].melee) flashes.push({ x: p.x + Math.cos(p.angle) * 36, y: p.y + Math.sin(p.angle) * 36, angle: p.angle, t: recv, weapon: p.weapon });
    }
    prevShotSeq.set(p.id, p.shotSeq);
    const ph = prevHp.get(p.id);
    if (ph !== undefined && p.hp < ph) hpAnim.set(p.id, recv);
    if (ph !== undefined && p.hp > ph) { /* healed */ }
    prevHp.set(p.id, p.hp);
    if (p.rolling && !rollStart.has(p.id)) rollStart.set(p.id, recv);
    if (!p.rolling) rollStart.delete(p.id);
  }

  // prune per-player FX state for departed ids; cap FX arrays (they only drain in rAF,
  // so a hidden tab with live snapshots could otherwise grow them without bound)
  {
    const ids = new Set(snap.players.map(p => p.id));
    for (const m of [shotAnim, prevShotSeq, hpAnim, prevHp, rollStart, renderPool]) for (const k of m.keys()) if (!ids.has(k)) m.delete(k);
    for (const [k, v] of chatBubble) if (!ids.has(k) || v.until < recv) chatBubble.delete(k);
    if (flashes.length > 240) flashes.splice(0, flashes.length - 240);
    if (slashes.length > 60) slashes.splice(0, slashes.length - 60);
    if (rings.length > 120) rings.splice(0, rings.length - 120);
    if (explosionsFx.length > 40) explosionsFx.splice(0, explosionsFx.length - 40);
  }

  // global events
  for (const ev of snap.events || []) handleGlobalEvent(ev, recv);
  // personal events
  for (const ev of snap.you?.events || []) handlePersonalEvent(ev, snap, me);
}
function handleGlobalEvent(ev, recv) {
  const distOwn = () => Math.hypot(ev.x - predicted.x, ev.y - predicted.y);
  switch (ev.type) {
    case 'kill': {
      addKillfeed(ev);
      soulFx(ev.x, ev.y, PLAYER_COLORS[ev.victimColor] || '#fff');
      burst(ev.x, ev.y, 16, ['#ffb35c', '#fff3d6'], 260, 0.6, 5);
      if (distOwn() < 500) shakeAmt = Math.min(0.5, shakeAmt + 0.12);
      break;
    }
    case 'explosion': {
      explosionFx(ev.x, ev.y);
      const d = distOwn();
      sfx.explosion(d);
      if (d < 600) shakeAmt = Math.min(0.9, shakeAmt + (1 - d / 600) * 0.55);
      break;
    }
    case 'impact': burst(ev.x, ev.y, 5, ['#d9c9a3', '#9a8d76'], 160, 0.3, 3); if (distOwn() < 450) sfx.impact(); break;
    case 'swing': {
      slashes.push({ x: ev.x, y: ev.y, angle: ev.angle, t: recv, weapon: ev.weapon });
      const d = distOwn();
      if (d < 520) sfx.shoot('machete', d);
      break;
    }
    case 'pickupFx': {
      const col = ev.kind === 'herb' ? '#7df0a0' : '#e8c96a';
      burst(ev.x, ev.y, 14, [col, '#ffffff'], 170, 0.55, 4, -140, 2);
      rings.push({ x: ev.x, y: ev.y, t: recv, r: 64, color: col });
      break;
    }
    case 'pickupSpawn': burst(ev.x, ev.y, 10, SR_PAIR(ev), 120, 0.5, 3, -80, 2); break;
    case 'roll': break;
  }
}
function SR_PAIR(ev) { return ev.kind === 'herb' ? ['#7df0a0'] : ['#e8c96a', '#fff3d6']; }
const COMBO_NAMES = ['', '', 'DOUBLE KILL', 'TRIPLE KILL', 'QUAD KILL', 'RAMPAGE!', 'UNSTOPPABLE!'];
function handlePersonalEvent(ev, snap, me) {
  switch (ev.type) {
    case 'hitmarker': {
      showHitmarker(ev.killed);
      sfx.hit();
      if (me) {
        const wx = predicted.x + Math.cos(aimAngle) * 150, wy = predicted.y + Math.sin(aimAngle) * 150;
        floater(wx, wy, String(ev.dmg), ev.killed ? '#ff5d5d' : '#ffffff', ev.killed ? 22 : 17);
      }
      break;
    }
    case 'damaged': {
      sfx.hurt();
      el.dmgVignette.style.opacity = '1';
      setTimeout(() => el.dmgVignette.style.opacity = '0', 180);
      const dd = el.dmgDir;
      dd.style.transform = `rotate(${ev.fromAngle * 180 / Math.PI + 90}deg)`;
      dd.style.opacity = '1'; dmgDirVisible = true; dmgDirUntil = performance.now() + 650;
      break;
    }
    case 'kill': {
      sfx.kill();
      if (ev.combo >= 2) {
        showAnnounce(COMBO_NAMES[Math.min(ev.combo, 6)], WEAPONS[ev.weapon]?.name + ' · ' + ev.victim + ' down', 1600);
        sfx.combo(ev.combo);
      } else shotAnim.set(myId, { time: performance.now(), weapon: ev.weapon, x: predicted.x, y: predicted.y, angle: aimAngle });
      break;
    }
    case 'death': {
      sfx.death();
      soulFx(predicted.x, predicted.y, PLAYER_COLORS[myColorIdx()] || '#fff');
      el.respawnSub.textContent = ev.killer ? ('Taken by ' + ev.killer + ' · ' + (WEAPONS[ev.weapon]?.name || '')) : 'The jungle claims another explorer';
      localRollUntil = 0;
      if (autoFire) setAutoFire(false, true); // don't respawn mid-swing
      break;
    }
    case 'pickup': {
      if (ev.kind === 'herb') { sfx.heal(); toast('🌿 +40 HP'); burst(predicted.x, predicted.y, 12, ['#7df0a0', '#fff'], 120, 0.6, 4, -160, 2); }
      else {
        sfx.pickup();
        const w = WEAPONS[ev.weapon];
        if (!w) break;
        const t = el.pickupToast || $('pickup-toast');
        t.textContent = (ev.fresh ? '★ NEW WEAPON — ' : '+AMMO — ') + w.name.toUpperCase() + '  +' + w.perPickup;
        t.style.opacity = '1'; clearTimeout(toast._p); toast._p = setTimeout(() => t.style.opacity = '0', 1800);
        burst(predicted.x, predicted.y, 16, ['#e8c96a', '#fff3d6'], 150, 0.5, 4, -120, 2);
      }
      break;
    }
    case 'empty': sfx.empty(); break;
  }
}

// ---------- Interpolation ----------
function pooledRenderPlayer(p) {
  let o = renderPool.get(p.id);
  if (!o) { o = {}; renderPool.set(p.id, o); }
  Object.assign(o, p);
  return o;
}
function interpolatedPlayers() {
  renderList.length = 0;
  if (!snapshots.length) return renderList;
  const renderT = performance.now() - 105;
  let a = snapshots[0], b = null;
  for (let i = snapshots.length - 1; i >= 0; i--) {
    if (snapshots[i].recv <= renderT) { a = snapshots[i]; b = snapshots[i + 1] || null; break; }
  }
  if (!b || b === a) {
    for (const p of a.snap.players) { const o = pooledRenderPlayer(p); o.rx = p.x; o.ry = p.y; renderList.push(o); }
    return renderList;
  }
  const f = clamp((renderT - a.recv) / Math.max(1, b.recv - a.recv), 0, 1);
  for (const pa of a.snap.players) {
    let pb = null; // ≤8 players: linear search beats building a Map every frame
    for (const cand of b.snap.players) if (cand.id === pa.id) { pb = cand; break; }
    if (!pb) continue;
    const o = pooledRenderPlayer(pb);
    o.rx = lerp(pa.x, pb.x, f); o.ry = lerp(pa.y, pb.y, f);
    o.angle = angLerp(pa.angle, pb.angle, f); o.walkPhase = lerp(pa.walkPhase, pb.walkPhase, f);
    renderList.push(o);
  }
  return renderList;
}

// ---------- Input ----------
window.addEventListener('keydown', (e) => {
  const typing = document.activeElement === el.chatInput;
  if (e.code === 'Tab') {
    if (!joined || menuShown || typing) return; // let the menu keep native Tab navigation
    e.preventDefault();
    if (boardForced) { boardForced = false; el.boardOverlay.classList.add('hidden'); return; }
    el.boardOverlay.classList.remove('hidden');
    if (latestSnap) renderBoardTable(el.boardTable, boardFromSnap());
    return;
  }
  if (typing) {
    if (e.key === 'Enter') { sendChat(); }
    if (e.key === 'Escape') closeChat();
    return;
  }
  if (!joined || menuShown) {
    if (e.key === 'Enter' && menuShown) enterGame();
    return;
  }
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { pendingRoll = true; startLocalRoll(); } }
  if (e.key === 't' || e.key === 'T' || e.key === 'Enter') { e.preventDefault(); openChat(); return; }
  if (e.key === 'm' || e.key === 'M') { toggleMute(); return; }
  if ((e.key === 'x' || e.key === 'X') && !e.repeat) { setAutoFire(!autoFire); return; }
  if (e.key >= '1' && e.key <= '7') requestSlot(Number(e.key));
  if (e.key === 'q' || e.key === 'Q') cycleWeapon(1);
  keys.add(e.code);
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'Tab') { e.preventDefault(); if (!boardForced) el.boardOverlay.classList.add('hidden'); }
});
// Focus loss must not leave keys/mouse/board stuck (Alt-Tab while holding WASD/F/Tab)
function clearStuckInputs() {
  keys.clear(); mouse.down = false;
  if (!boardForced) el.boardOverlay.classList.add('hidden');
}
window.addEventListener('blur', clearStuckInputs);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearStuckInputs(); });
canvas.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouseSeen = true; });
canvas.addEventListener('mousedown', (e) => { initAudio(); if (e.button === 0) mouse.down = true; });
window.addEventListener('mouseup', () => mouse.down = false);
canvas.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('wheel', (e) => {
  if (!joined || menuShown || document.activeElement === el.chatInput) return;
  cycleWeapon(e.deltaY > 0 ? 1 : -1);
}, { passive: true });

const moveScratch = { x: 0, y: 0 }; // reused; callers consume it synchronously
function moveInputVector() {
  if (document.activeElement === el.chatInput || menuShown || !joined) { moveScratch.x = 0; moveScratch.y = 0; return moveScratch; }
  let x = 0, y = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) y += 1;
  if (touchMove.active && (touchMove.x * touchMove.x + touchMove.y * touchMove.y) > 0.0144) { x = touchMove.x; y = touchMove.y; }
  const L2 = x * x + y * y;
  if (L2 > 1) { const L = Math.sqrt(L2); x /= L; y /= L; }
  moveScratch.x = x; moveScratch.y = y;
  return moveScratch;
}
function requestSlot(n) {
  const id = WEAPON_ORDER[n - 1]; if (!id) return;
  const inv = latestSnap?.you?.inv;
  if (inv && (id === 'machete' || inv[id] > 0)) {
    predictedWeapon = id; predictedWeaponUntil = performance.now() + 450;
    pendingSlot = n;
  } else sfx.empty();
}
function cycleWeapon(dir) {
  const inv = latestSnap?.you?.inv; if (!inv) return;
  const cur = WEAPON_ORDER.indexOf(effectiveWeapon());
  for (let step = 1; step <= 7; step++) {
    const idx = ((cur + dir * step) % 7 + 7) % 7;
    const id = WEAPON_ORDER[idx];
    if (id === 'machete' || inv[id] > 0) { requestSlot(idx + 1); return; }
  }
}
function startLocalRoll() {
  const mv = moveInputVector();
  const L = Math.hypot(mv.x, mv.y);
  if (L > 0.1) { rollDirX = mv.x / L; rollDirY = mv.y / L; }
  else { rollDirX = Math.cos(aimAngle); rollDirY = Math.sin(aimAngle); }
  const t = performance.now();
  if (t >= localRollReadyAt) { localRollUntil = t + 280; localRollReadyAt = t + 1700; sfx.roll(); }
}
function openChat() { el.chatWrap.classList.add('open'); el.chatInput.focus(); }
function closeChat() { el.chatWrap.classList.remove('open'); el.chatInput.blur(); mouse.down = false; }
function sendChat() {
  const text = el.chatInput.value.trim();
  if (text && socket) socket.emit('chat', text);
  el.chatInput.value = ''; closeChat();
}
// NOTE: no stopPropagation here — the window keydown handler owns chat keys
// (its `typing` branch sends on Enter / closes on Escape and ignores game keys).

// touch joysticks
const touchMove = { x: 0, y: 0, active: false, id: null };
const touchAim = { x: 0, y: 0, active: false, id: null };
function bindJoy(elId, state) {
  const joy = $(elId), knob = joy.querySelector('.joy-knob');
  const handle = (t) => {
    const r = joy.getBoundingClientRect();
    let dx = (t.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let dy = (t.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const L = Math.hypot(dx, dy); if (L > 1) { dx /= L; dy /= L; }
    state.x = dx; state.y = dy; state.active = true;
    knob.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
  };
  joy.addEventListener('touchstart', e => { e.preventDefault(); initAudio(); state.id = e.changedTouches[0].identifier; handle(e.changedTouches[0]); }, { passive: false });
  joy.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === state.id) handle(t); }, { passive: false });
  const end = e => { for (const t of e.changedTouches) if (t.identifier === state.id) { state.id = null; state.active = false; state.x = state.y = 0; knob.style.transform = ''; } };
  joy.addEventListener('touchend', end); joy.addEventListener('touchcancel', end);
}
bindJoy('joy-move', touchMove); bindJoy('joy-aim', touchAim);
$('touch-roll').addEventListener('touchstart', e => { e.preventDefault(); pendingRoll = true; startLocalRoll(); }, { passive: false });

// ---------- World drawing helpers ----------
function drawWall(w, idx, c = ctx) {
  const isLow = w.kind === 'low';
  const frontH = isLow ? 12 : (w.style === 'pillar' ? 22 : 18);
  // shadow
  c.fillStyle = 'rgba(0,0,0,0.32)';
  c.fillRect(w.x + 7, w.y + 9, w.w, w.h);
  // front face (south side)
  c.fillStyle = isLow ? '#6d6152' : '#756a5c';
  c.fillRect(w.x, w.y + w.h - frontH, w.w, frontH);
  c.fillStyle = 'rgba(0,0,0,0.25)';
  c.fillRect(w.x, w.y + w.h - frontH, w.w, 3);
  c.fillStyle = 'rgba(255,255,255,0.10)';
  c.fillRect(w.x, w.y + w.h - 4, w.w, 2);
  // top face
  c.fillStyle = w.style === 'pillar' ? '#9d9484' : '#948b7a';
  c.fillRect(w.x, w.y, w.w, w.h - frontH);
  c.fillStyle = 'rgba(255,255,255,0.16)';
  c.fillRect(w.x, w.y, w.w, 4);
  c.fillStyle = 'rgba(0,0,0,0.18)';
  c.fillRect(w.x, w.y + w.h - frontH - 2, w.w, 2);
  // stone courses
  c.strokeStyle = 'rgba(40,36,28,0.35)'; c.lineWidth = 1.6;
  c.beginPath();
  for (let x = Math.ceil(w.x / 40) * 40; x < w.x + w.w; x += 40) { c.moveTo(x, w.y); c.lineTo(x, w.y + w.h - frontH); }
  for (let y = Math.ceil(w.y / 40) * 40 + 40; y < w.y + w.h - frontH; y += 40) { c.moveTo(w.x, y); c.lineTo(w.x + w.w, y); }
  c.stroke();
  // speckles / moss
  const pts = wallSpeck[idx] || [];
  c.fillStyle = 'rgba(70,64,52,0.5)';
  for (const p of pts) c.fillRect(w.x + p.x, w.y + p.y, 3, 3);
  if (isLow) { c.fillStyle = '#4f8a44'; c.fillRect(w.x, w.y, w.w, 5); c.fillStyle = '#6fbf5a'; c.fillRect(w.x, w.y, w.w, 2); }
  if (w.style === 'pillar') {
    const ih = Math.max(6, w.h - frontH - 8);
    c.fillStyle = 'rgba(90,82,68,0.55)';
    c.fillRect(w.x + 9, w.y + 9, Math.max(4, w.w - 18), Math.max(4, ih - 10));
    c.strokeStyle = 'rgba(232,201,106,0.55)'; c.lineWidth = 2.5;
    c.strokeRect(w.x + 4, w.y + 4, w.w - 8, ih);
  }
}
// (Walls are drawn vector-direct each frame: with the AABB culling in the main
// loop only on-screen walls are drawn, and solid fillRect spans rasterize
// cheaper than scaled sprite blits on software canvas — measured locally.)
const BUSH_COLORS = {
  jungle: ['#2c6b34', '#3f9455', '#57bc6a'], volcano: ['#3a2a22', '#54402f', '#6b4a3a'],
  frost: ['#5d7d8c', '#7d99a8', '#e8f2f8'], sand: ['#7d7f4a', '#9a9a58', '#b5ad6d'],
};
const FLOWER_COLS = ['#ff8ab0', '#ffd166', '#b78bff', '#ff7a5c'];
function drawDeco(d, t, c = ctx) {
  const sway = Math.sin(t / 900 + d.seed) * 1.5;
  if (d.type === 'bush') {
    const bc = BUSH_COLORS[clientTheme] || BUSH_COLORS.jungle;
    c.fillStyle = 'rgba(0,0,0,0.22)'; c.beginPath(); c.ellipse(d.x + 3, d.y + 8, 20 * d.s, 7, 0, 0, 7); c.fill();
    c.fillStyle = bc[0]; c.beginPath(); c.arc(d.x - 8 * d.s, d.y, 11 * d.s, 0, 7); c.arc(d.x + 8 * d.s, d.y, 12 * d.s, 0, 7); c.arc(d.x + sway, d.y - 7 * d.s, 13 * d.s, 0, 7); c.fill();
    c.fillStyle = bc[1]; c.beginPath(); c.arc(d.x - 4 + sway, d.y - 6 * d.s, 8 * d.s, 0, 7); c.fill();
    c.fillStyle = bc[2]; c.fillRect(d.x - 6 + sway, d.y - 11 * d.s, 4, 3); c.fillRect(d.x + 6 + sway, d.y - 7 * d.s, 3, 3);
  } else if (d.type === 'rock') {
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.beginPath(); c.ellipse(d.x + 3, d.y + 7, 15 * d.s, 5, 0, 0, 7); c.fill();
    c.fillStyle = '#8d8578'; c.fillRect(d.x - 12 * d.s, d.y - 5, 24 * d.s, 11);
    c.fillStyle = '#a89f90'; c.fillRect(d.x - 12 * d.s, d.y - 5, 24 * d.s, 3);
    c.fillStyle = '#6f675c'; c.fillRect(d.x - 2 * d.s, d.y - 5, 3, 11);
  } else if (d.type === 'flower') {
    for (let i = 0; i < 5; i++) {
      const fx = d.x + Math.cos(d.seed + i * 2.2) * 9 * d.s + sway, fy = d.y + Math.sin(d.seed * 2 + i * 1.7) * 5;
      c.fillStyle = '#2c6b34'; c.fillRect(fx - 1, fy, 2, 5);
      c.fillStyle = FLOWER_COLS[(i + ((d.seed * 10) | 0)) % 4]; c.fillRect(fx - 2, fy - 3, 5, 4);
      c.fillStyle = '#fff3d6'; c.fillRect(fx, fy - 2, 2, 2);
    }
  } else { // log
    c.fillStyle = 'rgba(0,0,0,0.25)'; c.beginPath(); c.ellipse(d.x + 3, d.y + 5, 24 * d.s, 6, 0, 0, 7); c.fill();
    c.fillStyle = '#7a5230'; c.fillRect(d.x - 22 * d.s, d.y - 6, 44 * d.s, 12);
    c.fillStyle = '#9a6f42'; c.fillRect(d.x - 22 * d.s, d.y - 6, 44 * d.s, 4);
    c.fillStyle = '#c9a86a'; c.beginPath(); c.arc(d.x - 22 * d.s, d.y, 6, 0, 7); c.fill();
    c.fillStyle = '#4f8a44'; c.fillRect(d.x - 6, d.y - 9, 16, 4);
  }
}
// Decorations are static per map: bake each to a small sprite on first sight
// (sway is re-applied as a whole-sprite offset for bushes/flowers).
function getDecorSprite(d, idx) {
  let sp = decorSprites[idx];
  if (sp) return sp;
  const W = Math.ceil(76 * d.s), H = Math.ceil(58 * d.s);
  const ox = Math.floor(W / 2), oy = Math.floor(26 * d.s);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  drawDeco({ x: ox, y: oy, type: d.type, seed: d.seed, s: d.s }, -d.seed * 900, g); // t chosen so sway = 0
  sp = { c, ox, oy };
  decorSprites[idx] = sp;
  return sp;
}
function drawPickup(pk, t, def) {
  const bob = Math.sin(t / 420 + pk.id * 1.7) * 4;
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(pk.x, pk.y + 14, 24, 8, 0, 0, 7); ctx.fill();
  // stone pedestal
  ctx.fillStyle = '#857c6d'; ctx.fillRect(pk.x - 17, pk.y + 6, 34, 12);
  ctx.fillStyle = '#a39a8c'; ctx.fillRect(pk.x - 17, pk.y + 6, 34, 4);
  if (!pk.active) {
    ctx.globalAlpha = 0.28;
    const spr = pk.kind === 'herb' ? herbSprite : getWeaponSprite(pk.weapon);
    const sw = pk.kind === 'herb' ? 30 : 52;
    const sh0 = pk.kind === 'herb' ? sw * spr.height / spr.width : sw * (weaponSpriteInfo[pk.weapon]?.aspect ?? spr.height / spr.width);
    ctx.drawImage(spr, pk.x - sw / 2, pk.y - sh0 / 2 - 8 + bob * 0.2, sw, sh0);
    ctx.globalAlpha = 1;
    if (def) {
      const prog = 1 - clamp((pk.respawnIn || 0) / def.respawn, 0, 1);
      ctx.strokeStyle = 'rgba(232,201,106,0.85)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(pk.x, pk.y - 8, 30, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2); ctx.stroke();
    }
    return;
  }
  // glow ring — sunrifle gets a beacon
  const pulse = 0.75 + Math.sin(t / 300 + pk.id) * 0.25;
  if (pk.weapon === 'sunrifle') {
    const grd = ctx.createLinearGradient(pk.x, pk.y - 190, pk.x, pk.y);
    grd.addColorStop(0, 'rgba(255,179,92,0)'); grd.addColorStop(1, 'rgba(255,179,92,0.35)');
    ctx.fillStyle = grd; ctx.fillRect(pk.x - 16, pk.y - 190, 32, 190);
    ctx.strokeStyle = `rgba(255,209,102,${0.8 * pulse})`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(pk.x, pk.y - 10 + bob, 40, 0, 7); ctx.stroke();
  }
  ctx.strokeStyle = pk.kind === 'herb' ? `rgba(125,240,160,${0.7 * pulse})` : `rgba(232,201,106,${0.75 * pulse})`;
  ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.ellipse(pk.x, pk.y + 12, 26 + Math.sin(t / 300 + pk.id) * 3, 9, 0, 0, 7); ctx.stroke();
  const spr = pk.kind === 'herb' ? herbSprite : getWeaponSprite(pk.weapon);
  const sw = pk.kind === 'herb' ? 34 : (pk.weapon === 'sunrifle' ? 64 : 56);
  const sh = pk.kind === 'herb' ? sw * spr.height / spr.width : sw * (weaponSpriteInfo[pk.weapon]?.aspect ?? spr.height / spr.width);
  const rot = Math.sin(t / 700 + pk.id * 2) * 0.12;
  // (No shadowBlur glow here — it forces a software blur per pickup per frame;
  // the pulsing ring + lighting pass already sell the glow.)
  ctx.save(); ctx.translate(pk.x, pk.y - 10 + bob); ctx.rotate(rot);
  ctx.drawImage(spr, -sw / 2, -sh / 2, sw, sh);
  ctx.restore();
}
function drawPlayer(rp, t) {
  const isMe = rp.id === myId;
  const col = PLAYER_COLORS[rp.color] || '#ffffff';
  const mvx = rp.moveVec?.x || 0, mvy = rp.moveVec?.y || 0;
  const moving = (mvx * mvx + mvy * mvy) > 0.0025 || (rp.speedNow || 0) > 25;
  const frame = moving && !rp.rolling ? (Math.floor(rp.walkPhase * 1.4) % 2 === 0 ? 1 : 2) : 0;
  const bobY = moving && !rp.rolling ? Math.abs(Math.sin(rp.walkPhase * 1.4)) * -2.5 : Math.sin(t / 600 + rp.x) * 0.8;
  const flash = t - (hpAnim.get(rp.id) || -9999) < 130;
  const spr = flash ? (flashSprites[rp.color]?.[frame] || getFlashSprite(col, frame)) : (playerSprites[rp.color]?.[frame] || getPlayerSprite(col, frame));
  const W = 58, H = 70;
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  ctx.beginPath(); ctx.ellipse(rp.rx + 3, rp.ry + 24, 19, 8, 0, 0, 7); ctx.fill();
  ctx.save();
  ctx.translate(rp.rx, rp.ry + bobY);
  if (rp.rolling) {
    const st = rollStart.get(rp.id) || t;
    const prog = clamp((t - st) / 280, 0, 1);
    ctx.rotate(prog * Math.PI * 2 * (Math.cos(rp.angle) < 0 ? -1 : 1));
    ctx.globalAlpha = 0.92;
  }
  const flip = Math.cos(rp.angle) < 0 ? -1 : 1;
  ctx.scale(flip, 1);
  ctx.drawImage(spr, -W / 2, -H / 2 - 6, W, H);
  ctx.restore();

  // spawn-protection shimmer
  if (rp.invuln && rp.alive) {
    ctx.strokeStyle = `rgba(126,224,255,${0.5 + Math.sin(t / 120) * 0.25})`; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(rp.rx, rp.ry - 4, 34 + Math.sin(t / 200) * 3, 0, 7); ctx.stroke();
  }

  // weapon (drawn pointing along aim; hidden while rolling)
  if (!rp.rolling && rp.alive) {
    const wid = isMe ? (frameWeapon || effectiveWeapon()) : rp.weapon;
    const wi = weaponSpriteInfo[wid];
    const wspr = wi ? wi.spr : getWeaponSprite(wid);
    const shot = shotAnim.get(rp.id);
    const sinceShot = shot ? t - shot.time : 9999;
    const meShotAge = t - recoilT;
    const isMeShot = isMe && meShotAge < 9999 ? meShotAge : sinceShot;
    let kick = 0, swingRot = 0;
    const wp = WEAPONS[wid];
    if (wp?.melee && isMeShot < 200) { const p = isMeShot / 200; swingRot = lerp(-1.15, 1.0, p); kick = Math.sin(p * Math.PI) * 8; }
    else if (sinceShot < 120 || (isMe && isMeShot < 120)) kick = 5 * (1 - Math.min(sinceShot, isMeShot) / 120);
    const ww = wi ? wi.ww : 50;
    const wh = wi ? wi.wh : ww * wspr.height / wspr.width;
    ctx.save();
    ctx.translate(rp.rx + Math.cos(rp.angle) * 6, rp.ry - 4 + bobY * 0.4);
    ctx.rotate(rp.angle + swingRot);
    ctx.translate(-kick, 0);
    ctx.drawImage(wspr, -ww * 0.28, -wh / 2, ww, wh);
    ctx.restore();
  }

  // nameplate + hp (not for self)
  if (!isMe && rp.alive) {
    const ndx = rp.rx - predicted.x, ndy = rp.ry - predicted.y;
    if ((ndx * ndx + ndy * ndy) < 780 * 780 || !joined) {
      ctx.font = '700 12px Outfit, sans-serif'; ctx.textAlign = 'center';
      const label = rp.name;
      const wdt = cachedTextWidth(label) + 12;
      ctx.fillStyle = 'rgba(8,14,10,0.62)';
      ctx.fillRect(rp.rx - wdt / 2, rp.ry - 52, wdt, 17);
      ctx.fillStyle = col; ctx.fillRect(rp.rx - wdt / 2, rp.ry - 52, 3, 17);
      ctx.fillStyle = '#f3ead2'; ctx.fillText(label, rp.rx, rp.ry - 39);
      if (rp.hp < 100) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(rp.rx - 21, rp.ry - 33, 42, 6);
        ctx.fillStyle = rp.hp > 45 ? '#57e389' : rp.hp > 22 ? '#ffb02e' : '#ff5d5d';
        ctx.fillRect(rp.rx - 20, rp.ry - 32, 40 * clamp(rp.hp / 100, 0, 1), 4);
      }
      if (rp.streak >= 3) { ctx.font = '800 12px Outfit'; ctx.fillStyle = '#ffb35c'; ctx.fillText('🔥' + rp.streak, rp.rx + wdt / 2 + 12, rp.ry - 39); }
    }
  }
  // chat bubble
  const bub = chatBubble.get(rp.id);
  if (bub && t < bub.until) {
    ctx.font = '600 12px Outfit, sans-serif'; ctx.textAlign = 'center';
    const wdt = Math.min(190, cachedTextWidth(bub.text, 'c:') + 16);
    const bx = clamp(rp.rx, wdt / 2 + 4, WORLD_W - wdt / 2 - 4);
    ctx.fillStyle = 'rgba(250,246,230,0.96)';
    ctx.fillRect(bx - wdt / 2, rp.ry - 92, wdt, 22);
    ctx.beginPath(); ctx.moveTo(rp.rx - 5, rp.ry - 70); ctx.lineTo(rp.rx + 5, rp.ry - 70); ctx.lineTo(rp.rx, rp.ry - 62); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#233018'; ctx.fillText(bub.text.slice(0, 34), bx, rp.ry - 77, wdt - 10);
  }
}

// ---------- Main loop ----------
let lastT = performance.now(), inputAcc = 0, minimapAcc = 0, ambientAcc = 0;
let frameEmaMs = 16.7, adaptiveCooldown = 0;
const menuPickups = { mapId: null, list: [] };
const hudCache = { timer: '', phase: '', warn: null, startHidden: null, startText: '', timerPct: -1,
  pcName: '', pcColor: -1, pcKd: '', hp: -1, hpClass: null, lowhp: null, rollPct: -1, rollReady: null, podiumSec: -1 };
function frame(now) {
  requestAnimationFrame(frame);
  const rawMs = now - lastT;
  const dt = clamp(rawMs / 1000, 0, 0.05); lastT = now;
  const t = now;
  if (resizePending) { resizePending = false; resize(); }
  // Adaptive resolution: if the sustained frame time is well below target,
  // step the internal scale down (fewer pixels to shade); recover when fast.
  if (rawMs > 0 && rawMs < 250) frameEmaMs = frameEmaMs * 0.95 + rawMs * 0.05;
  if (--adaptiveCooldown <= 0) {
    if (frameEmaMs > 27 && RES > RES_MIN) { RES = Math.max(RES_MIN, RES - 0.07); applyCanvasSize(); adaptiveCooldown = 120; }
    else if (frameEmaMs < 12 && RES < RES_BASE) { RES = Math.min(RES_BASE, RES + 0.04); applyCanvasSize(); adaptiveCooldown = 180; }
    else adaptiveCooldown = 45;
  }

  // --- local prediction (own player)
  const typing = document.activeElement === el.chatInput;
  const me = myEntry();
  let firing = false;
  if (joined && !menuShown && !typing && predictedInit) {
    // mouse aim -> world
    const mwx = cam.x + (mouse.x - cssW / 2) / zoom;
    const mwy = cam.y + (mouse.y - cssH / 2) / zoom;
    if (touchAim.active && (touchAim.x * touchAim.x + touchAim.y * touchAim.y) > 0.0225) aimAngle = Math.atan2(touchAim.y, touchAim.x);
    else if (mouseSeen) aimAngle = Math.atan2(mwy - predicted.y, mwx - predicted.x); // mouse aim works on touchscreen laptops too; sticks take precedence while held
    const mv = moveInputVector();
    const wid = effectiveWeapon();
    const inv = latestSnap?.you?.inv;
    const hasAmmo = wid === 'machete' || (inv && inv[wid] > 0);
    // Fire inputs: LMB, touch right stick, holding F/Shift (touchpad alternative), or X auto-fire toggle.
    // In toggle mode semi-auto weapons get pulsed so the server sees a fresh trigger edge per shot.
    const holdKeyFire = keys.has('KeyF') || keys.has('ShiftLeft') || keys.has('ShiftRight');
    let toggleFire = false;
    if (autoFire) {
      const wp0 = WEAPONS[wid];
      if (wp0 && (wp0.auto || wp0.melee)) toggleFire = true;
      else { const period = 1000 / (wp0?.fireRate || 2); toggleFire = (t % period) < Math.min(110, period * 0.45); }
    }
    firing = (mouse.down || holdKeyFire || toggleFire || (touchAim.active && (touchAim.x * touchAim.x + touchAim.y * touchAim.y) > 0.2025)) && !typing && me?.alive && phase === 'playing';
    const rolling = t < localRollUntil;
    if (me?.alive && wasAlive !== false) {
      let vx, vy;
      if (rolling) { vx = rollDirX * 560; vy = rollDirY * 560; }
      else {
        const slow = firing && !WEAPONS[wid].melee ? 0.88 : 1;
        vx = mv.x * 242 * slow; vy = mv.y * 242 * slow;
      }
      if (me.alive || phase !== 'playing') {
        moveCircle(predicted, vx * dt, vy * dt, 16);
        stepAcc += Math.sqrt(vx * vx + vy * vy) * dt;
        if (stepAcc > 62 && (mv.x * mv.x + mv.y * mv.y) > 0.01) { stepAcc = 0; sfx.footstep(); }
      }
    }
    // local cosmetic shots (responsive muzzle/recoil/sound) — result still server-authoritative
    if (firing && t >= localNextShotAt && hasAmmo && !rolling) {
      const wp = WEAPONS[wid];
      localNextShotAt = t + 1000 / wp.fireRate;
      recoilT = t;
      if (!wp.melee) {
        const gx = predicted.x + Math.cos(aimAngle) * 38, gy = predicted.y + Math.sin(aimAngle) * 38;
        flashes.push({ x: gx, y: gy, angle: aimAngle, t, weapon: wid });
        sfx.shoot(wid, 0);
        // shell casing
        spawn({ x: predicted.x + Math.cos(aimAngle) * 22, y: predicted.y + Math.sin(aimAngle) * 22,
          vx: -Math.sin(aimAngle) * rand(60, 130) + rand(-30, 30), vy: Math.cos(aimAngle) * -rand(60, 130) - rand(40, 110),
          life: 0.6, max: 0.6, size: 3, color: '#e8c96a', grav: 260, drag: 1, type: 'spark', rot: rand(0, 6), vr: rand(-14, 14) });
      } else sfx.shoot('machete', 0);
    }
    // send input @ ~30Hz
    inputAcc += dt;
    if (inputAcc >= 1 / 30 && socket) {
      inputAcc = 0;
      socket.emit('input', { x: mv.x, y: mv.y, aim: aimAngle, firing, slot: pendingSlot, roll: pendingRoll });
      pendingSlot = 0; pendingRoll = false;
    }
  }

  // --- camera
  let targetX, targetY;
  if (joined && predictedInit) {
    targetX = predicted.x; targetY = predicted.y;
    const k = 1 - Math.exp(-10 * dt);
    cam.x = lerp(cam.x, targetX, k); cam.y = lerp(cam.y, targetY, k);
  } else {
    const a = t / 16000;
    targetX = WORLD_W / 2 + Math.cos(a) * Math.min(520, WORLD_W * 0.16); targetY = WORLD_H / 2 + Math.sin(a * 1.3) * Math.min(330, WORLD_H * 0.14);
    cam.x = lerp(cam.x, targetX, 0.02); cam.y = lerp(cam.y, targetY, 0.02);
  }
  const viewW = cssW / zoom, viewH = cssH / zoom;
  cam.x = viewW >= WORLD_W ? WORLD_W / 2 : clamp(cam.x, viewW / 2, WORLD_W - viewW / 2);
  cam.y = viewH >= WORLD_H ? WORLD_H / 2 : clamp(cam.y, viewH / 2, WORLD_H - viewH / 2);
  shakeAmt *= Math.exp(-3.2 * dt);
  const shX = rand(-1, 1) * shakeAmt * 13, shY = rand(-1, 1) * shakeAmt * 13;

  // --- render snapshot players
  let renderPlayers = [];
  if (joined && snapshots.length) {
    renderPlayers = interpolatedPlayers();
    for (const rp of renderPlayers) if (rp.id === myId) { rp.rx = predicted.x; rp.ry = predicted.y; rp.angle = aimAngle; }
  }
  const scale = zoom * RES;
  const bw = canvas.width, bh = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#16281a'; ctx.fillRect(0, 0, bw, bh);
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(scale, 0, 0, scale, bw / 2 - cam.x * scale + shX * scale, bh / 2 - cam.y * scale + shY * scale);
  const vx0 = cam.x - viewW / 2 - 90, vy0 = cam.y - viewH / 2 - 90, vx1 = cam.x + viewW / 2 + 90, vy1 = cam.y + viewH / 2 + 90;
  const inView = (x, y, pad = 60) => x > vx0 - pad && x < vx1 + pad && y > vy0 - pad && y < vy1 + pad;
  const rectInView = (x, y, w, h, pad = 0) => x + w > vx0 - pad && x < vx1 + pad && y + h > vy0 - pad && y < vy1 + pad;

  // ground (sub-rect blit of the visible portion only)
  {
    const gx0 = clamp(vx0, 0, WORLD_W), gy0 = clamp(vy0, 0, WORLD_H);
    const gw = clamp(vx1, 0, WORLD_W) - gx0, gh = clamp(vy1, 0, WORLD_H) - gy0;
    if (gw > 0 && gh > 0) ctx.drawImage(ground, gx0, gy0, gw, gh, gx0, gy0, gw, gh);
  }

  lightSpots.length = 0;
  // terrain feature life: pond/ice sparkles, lava glow + rising embers
  for (const f of (getMapData()?.features || [])) {
    if (!inView(f.x, f.y, Math.max(f.rx, f.ry) + 60)) continue;
    if (f.kind === 'lava') {
      addLight(f.x, f.y, Math.max(f.rx, f.ry) * 1.25, '#ff7a2a', 2);
      if (Math.random() < 0.4) spawn({ x: f.x + rand(-f.rx, f.rx) * 0.8, y: f.y + rand(-f.ry, f.ry) * 0.6, vx: rand(-8, 8), vy: rand(-70, -30), life: rand(0.7, 1.6), max: 1.6, size: rand(2.5, 5), color: Math.random() < 0.5 ? '#ffb35c' : '#ff8a2a', grav: -30, drag: 0.4, type: 'spark', rot: 0, vr: 0 });
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      for (let i = 0; i < 4; i++) {
        const sx = f.x + Math.sin(t / 700 + i * 2.1 + f.x) * f.rx * 0.55, sy = f.y + Math.cos(t / 900 + i * 1.7) * f.ry * 0.4;
        ctx.globalAlpha = 0.25 + 0.2 * Math.sin(t / 300 + i * 2);
        ctx.fillRect(sx, sy, 12, 2);
      }
      ctx.globalAlpha = 1;
    }
  }

  // pickups (menu demo uses static defs — cache the mapped list per map instead of per frame)
  let snapPickups;
  if (joined && latestSnap) snapPickups = latestSnap.pickups;
  else {
    if (menuPickups.mapId !== clientMapId) {
      menuPickups.mapId = clientMapId;
      menuPickups.list = pickupDefs.map(d => ({ ...d, active: true, respawnIn: 0 }));
    }
    snapPickups = menuPickups.list;
  }
  for (const pk of snapPickups) {
    if (!inView(pk.x, pk.y, 90)) continue;
    drawPickup(pk, t, pickupDefs[pk.id]);
    if (pk.active) addLight(pk.x, pk.y - 6, pk.kind === 'herb' ? 70 : 95, pk.kind === 'herb' ? '#7df0a0' : '#ffb35c', 1);
  }
  // decor (baked sprites; sway re-applied as a whole-sprite offset)
  for (let di = 0; di < decors.length; di++) {
    const d = decors[di];
    if (!inView(d.x, d.y, 50)) continue;
    const sp = getDecorSprite(d, di);
    const sway = (d.type === 'bush' || d.type === 'flower') ? Math.sin(t / 900 + d.seed) * 1.5 : 0;
    ctx.drawImage(sp.c, d.x - sp.ox + sway, d.y - sp.oy);
  }
  // tree shadows + trunks (drawn before entities); remember visible trees for the canopy pass
  visibleTrees.length = 0; visibleTreeSprites.length = 0;
  {
    const table = treeSpriteTable[clientTheme] || treeSpriteTable.jungle;
    for (const tr of trees) {
      if (!inView(tr.x, tr.y, 80)) continue;
      const spr = table[Math.abs(Math.floor(tr.seed)) % 3];
      visibleTrees.push(tr); visibleTreeSprites.push(spr);
      const sw = 108 * tr.scale;
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath(); ctx.ellipse(tr.x + 12, tr.y + 6, 30 * tr.scale, 10, 0, 0, 7); ctx.fill();
      ctx.drawImage(spr, tr.x - sw / 2, tr.y - sw + 14 * tr.scale, sw, sw);
    }
  }

  // y-sorted drawables: walls + players + torches (pooled items, no per-frame closures)
  frameWeapon = joined ? effectiveWeapon() : null;
  drawList.length = 0;
  for (let wi = 0; wi < walls.length; wi++) {
    const w = walls[wi];
    if (rectInView(w.x, w.y, w.w, w.h, 80)) pushDraw(w.y + w.h, 0, w, wi);
  }
  for (const rp of renderPlayers) if (rp.alive) pushDraw(rp.ry + 20, 1, rp, 0);
  for (const tc of torches) {
    if (!inView(tc.x, tc.y, 50)) continue;
    pushDraw(tc.y + 17, 2, tc, 0);
    addLight(tc.x, tc.y - 12, 128 + Math.sin(t / 130 + tc.x) * 14, '#ffb35c', 2);
  }
  // dais flames handled by centre pickup light
  drawList.sort((a, b) => a.y - b.y);
  for (const d of drawList) {
    if (d.kind === 0) drawWall(d.ref, d.idx);
    else if (d.kind === 1) drawPlayer(d.ref, t);
    else {
      const tc = d.ref;
      const spr = torchFrames[Math.floor(t / 160) % 3];
      ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(tc.x, tc.y + 9, 11, 4, 0, 0, 7); ctx.fill();
      ctx.drawImage(spr, tc.x - 15, tc.y - 22, 30, 45);
    }
  }

  // melee slashes
  for (let i = slashes.length - 1; i >= 0; i--) {
    const s = slashes[i], age = t - s.t;
    if (age > 190) { swapRemove(slashes, i); continue; }
    const p = age / 190;
    ctx.strokeStyle = `rgba(255,255,240,${1 - p})`; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.arc(s.x, s.y, 46, s.angle - 0.9 + p * 0.7, s.angle + 0.5 + p * 0.7); ctx.stroke();
    ctx.strokeStyle = `rgba(255,209,102,${(1 - p) * 0.7})`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(s.x, s.y, 52, s.angle - 0.7 + p * 0.7, s.angle + 0.4 + p * 0.7); ctx.stroke();
  }

  // projectiles (extrapolated from latest snapshot)
  if (joined && latestSnap) {
    const age = clamp((t - snapshots[snapshots.length - 1].recv) / 1000, 0, 0.14);
    for (const pr of latestSnap.projectiles) {
      const px = pr.x + pr.vx * age, py = pr.y + pr.vy * age;
      if (!inView(px, py, 40)) continue;
      const wp = WEAPONS[pr.weapon];
      if (pr.explosive) {
        ctx.drawImage(GLOW_ORANGE, px - 30, py - 30, 60, 60);
        ctx.fillStyle = '#fff3b0'; ctx.beginPath(); ctx.arc(px, py, 5.5, 0, 7); ctx.fill();
        ctx.fillStyle = '#ffb35c'; ctx.beginPath(); ctx.arc(px, py, 8.5, 0, 7); ctx.globalAlpha = 0.55; ctx.fill(); ctx.globalAlpha = 1;
        if (Math.random() < 0.5) spawn({ x: px, y: py, vx: rand(-18, 18), vy: rand(-26, -6), life: rand(0.3, 0.6), max: 0.6, size: rand(3, 6), color: 'rgba(160,150,140,0.8)', grav: -60, drag: 1.5, type: 'spark', rot: 0, vr: 0 });
        addLight(px, py, 95, '#ff9d3c', 0);
      } else {
        const a = Math.atan2(pr.vy, pr.vx);
        const tl = clamp(Math.sqrt(pr.vx * pr.vx + pr.vy * pr.vy) * 0.035, 10, 34);
        ctx.strokeStyle = wp.tracer; ctx.lineWidth = pr.weapon === 'crossbow' ? 4 : 3; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(px - Math.cos(a) * tl, py - Math.sin(a) * tl); ctx.lineTo(px, py); ctx.stroke();
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(px, py, pr.weapon === 'crossbow' ? 3.4 : 2.4, 0, 7); ctx.fill();
      }
    }
  }

  // muzzle flashes
  for (let i = flashes.length - 1; i >= 0; i--) {
    const f = flashes[i], age = t - f.t;
    if (age > 70) { swapRemove(flashes, i); continue; }
    const big = f.weapon === 'blunderbuss' ? 30 : f.weapon === 'flintlock' ? 22 : 16;
    ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.angle + rand(-0.2, 0.2));
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(big, 0); ctx.lineTo(0, 4); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ff8a2a';
    ctx.beginPath(); ctx.moveTo(4, -7); ctx.lineTo(big * 0.7, 0); ctx.lineTo(4, 7); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fffbe8'; ctx.beginPath(); ctx.arc(3, 0, 4.5, 0, 7); ctx.fill();
    ctx.restore();
    addLight(f.x, f.y, 80, '#ffd166', 0);
  }

  // particles
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { swapRemove(particles, i); continue; }
    p.vy += (p.grav || 0) * dt;
    const dr = Math.exp(-(p.drag || 0) * dt); p.vx *= dr; p.vy *= dr;
    p.x += p.vx * dt; p.y += p.vy * dt; p.rot += (p.vr || 0) * dt;
    const a = clamp(p.life / p.max, 0, 1);
    ctx.globalAlpha = a;
    if (p.type === 'leaf') {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color; ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    } else {
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }
  // rings (age clamped: frame timestamps can lag event timestamps slightly → negative ages)
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i], age = Math.max(0, (t - r.t) / 420);
    if (age >= 1) { swapRemove(rings, i); continue; }
    ctx.strokeStyle = r.color; ctx.globalAlpha = 1 - age; ctx.lineWidth = 4 * (1 - age) + 1;
    ctx.beginPath(); ctx.arc(r.x, r.y, 12 + age * r.r, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
  }
  for (let i = explosionsFx.length - 1; i >= 0; i--) {
    const e = explosionsFx[i], age = Math.max(0, (t - e.t) / 380);
    if (age >= 1) { swapRemove(explosionsFx, i); continue; }
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 1 - age;
    const s = 120 + age * 220;
    ctx.drawImage(GLOW_EXPLOSION, e.x - s / 2, e.y - s / 2, s, s);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    addLight(e.x, e.y, 240 * (1 - age * 0.4), '#ffb35c', 0);
  }
  // floaters
  ctx.textAlign = 'center';
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i], age = Math.max(0, (t - f.t) / 1000);
    if (age > 1) { swapRemove(floaters, i); continue; }
    ctx.globalAlpha = 1 - age * age;
    ctx.font = `800 ${f.size}px Outfit, sans-serif`;
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(f.text, f.x + 1.5, f.y - age * 46 + 1.5);
    ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y - age * 46);
    ctx.globalAlpha = 1;
  }

  // tree canopies (overlay — jungle depth) — reuse this frame's culled tree list
  for (let ti = 0; ti < visibleTrees.length; ti++) {
    const tr = visibleTrees[ti];
    const sw = 108 * tr.scale;
    const sway = Math.sin(t / 1400 + tr.seed) * 2.5;
    ctx.globalAlpha = 0.88;
    ctx.drawImage(visibleTreeSprites[ti], tr.x - sw / 2 + sway, tr.y - sw + 14 * tr.scale - Math.abs(sway) * 0.4, sw, sw);
    ctx.globalAlpha = 1;
  }

  // player light
  if (joined && predictedInit) addLight(predicted.x, predicted.y, 265, '#ffe9b8', 0);
  // muzzle sunrifle existing flashes already included

  // --- lighting pass (screen space)
  lctx.setTransform(1, 0, 0, 1, 0, 0);
  lctx.globalCompositeOperation = 'source-over';
  lctx.clearRect(0, 0, bw, bh);
  // dusk grading stronger inside tomb zones is approximated by uniform jungle dusk
  lctx.fillStyle = 'rgba(6, 12, 30, 0.44)';
  lctx.fillRect(0, 0, bw, bh);
  lctx.globalCompositeOperation = 'destination-out';
  // Screen positions computed once here and reused by the additive pass below.
  for (const s of lightSpots) {
    const sx = (s.x - cam.x) * scale + bw / 2 + shX * scale;
    const sy = (s.y - cam.y) * scale + bh / 2 + shY * scale;
    const r = Math.max(0.01, s.r * scale);
    s.sx = sx; s.sy = sy; s.sr = r;
    if (sx < -r || sx > bw + r || sy < -r || sy > bh + r) continue;
    const strength = s.pulse ? 0.62 + Math.sin(t / 300 + s.x) * 0.12 : s.flicker ? 0.72 : 0.85;
    const gr = lctx.createRadialGradient(sx, sy, 4, sx, sy, r);
    gr.addColorStop(0, `rgba(255,255,255,${strength})`);
    gr.addColorStop(0.55, `rgba(255,255,255,${strength * 0.45})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    lctx.fillStyle = gr;
    lctx.beginPath(); lctx.arc(sx, sy, r, 0, 7); lctx.fill();
  }
  lctx.globalAlpha = 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(lightCanvas, 0, 0);
  // additive warm glows
  ctx.globalCompositeOperation = 'lighter';
  for (const s of lightSpots) {
    if (s.r < 90 || s.sx === undefined) continue;
    const r = s.sr * 1.15;
    if (s.sx < -r || s.sx > bw + r || s.sy < -r || s.sy > bh + r) continue;
    ctx.globalAlpha = s.flicker ? 0.16 : 0.13;
    ctx.drawImage(s.color === '#7df0a0' ? GLOW_GREEN : GLOW_WARM, s.sx - r / 2, s.sy - r / 2, r, r);
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';

  // ambient fireflies & falling leaves around camera
  ambientAcc += dt;
  if (ambientAcc > 0.14) {
    ambientAcc = 0;
    const fx = cam.x + rand(-viewW / 2, viewW / 2), fy = cam.y + rand(-viewH / 2, viewH / 2);
    if (Math.random() < 0.55) spawn({ x: fx, y: fy, vx: rand(-16, 16), vy: rand(-12, 12), life: rand(1.4, 3), max: 3, size: rand(2.5, 4.5), color: '#ffe98a', grav: 0, drag: 0.2, type: 'spark', rot: 0, vr: 0 });
    else spawn({ x: fx, y: cam.y - viewH / 2 - 10, vx: rand(-22, 6), vy: rand(26, 55), life: rand(2.5, 4.5), max: 4.5, size: rand(6, 11), color: Math.random() < 0.5 ? '#57bc6a' : '#c9a24d', grav: 6, drag: 0.25, type: 'leaf', rot: rand(0, 6), vr: rand(-3, 3) });
  }

  // crosshair warmth at mouse for player light handled in lighting

  // ===== HUD updates =====
  // Every DOM write is change-gated: at 60+ fps, unconditional text/style writes
  // force layout/paint churn even when the displayed value hasn't moved.
  if (joined && latestSnap) {
    // timer
    const tl = latestSnap.timeLeft;
    const timerTxt = Math.floor(tl / 60) + ':' + String(tl % 60).padStart(2, '0');
    if (timerTxt !== hudCache.timer) { hudCache.timer = timerTxt; el.timer.textContent = timerTxt; }
    const warn = phase === 'playing' && tl <= 30;
    if (warn !== hudCache.warn) { hudCache.warn = warn; el.timer.classList.toggle('warn', warn); }
    const phaseTxt = phase === 'playing' ? 'DEATHMATCH' : phase === 'countdown' ? 'GET READY…' : phase === 'ended' ? 'FINISH!' : (tl === 0 ? 'LOBBY · PRESS START' : 'LOBBY');
    if (phaseTxt !== hudCache.phase) { hudCache.phase = phaseTxt; el.phaseLabel.textContent = phaseTxt; }
    let startHidden = true, startText = '';
    if (phase === 'lobby') { startHidden = false; startText = '▶ START MATCH NOW'; }
    else if (phase === 'ended') { startHidden = false; startText = '⏭ NEXT MAP NOW'; }
    if (startHidden !== hudCache.startHidden) { hudCache.startHidden = startHidden; el.startBtn.classList.toggle('hidden', startHidden); }
    if (!startHidden && startText !== hudCache.startText) { hudCache.startText = startText; el.startBtn.textContent = startText; }
    const total = phase === 'playing' ? matchDurationShown : Math.max(tl, 1);
    const timerPct = Math.round(clamp((phase === 'playing' ? tl / total : 1) * 100, 0, 100) * 10) / 10;
    if (timerPct !== hudCache.timerPct) { hudCache.timerPct = timerPct; el.timerBarFill.style.width = timerPct + '%'; }
    // player card
    if (me) {
      if (me.name !== hudCache.pcName) { hudCache.pcName = me.name; el.pcName.textContent = me.name; }
      if (me.color !== hudCache.pcColor) { hudCache.pcColor = me.color; el.pcDot.style.background = PLAYER_COLORS[me.color]; }
      const kdTxt = me.kills + ' / ' + me.deaths;
      if (kdTxt !== hudCache.pcKd) { hudCache.pcKd = kdTxt; el.pcKd.textContent = kdTxt; }
      const hp = clamp(me.hp, 0, 100);
      if (hp !== hudCache.hp) { hudCache.hp = hp; el.hpFill.style.width = hp + '%'; el.hpText.textContent = hp; }
      const hpClass = hp > 50 ? '' : hp > 25 ? 'mid' : 'low';
      if (hpClass !== hudCache.hpClass) { hudCache.hpClass = hpClass; el.hpFill.className = hpClass; }
      const lowhpOn = me.alive && hp <= 32;
      if (lowhpOn !== hudCache.lowhp) { hudCache.lowhp = lowhpOn; el.lowhp.classList.toggle('on', lowhpOn); }
      const rollReady = t >= localRollReadyAt;
      const rollFrac = rollReady ? 1 : clamp(1 - (localRollReadyAt - t) / 1700, 0, 1);
      const rollPct = Math.round(rollFrac * 100);
      if (rollPct !== hudCache.rollPct) { hudCache.rollPct = rollPct; el.rollPip.style.transform = `scaleX(${rollFrac})`; }
      if (rollReady !== hudCache.rollReady) { hudCache.rollReady = rollReady; el.rollPip.style.background = rollReady ? '#38c6ff' : 'rgba(56,198,255,0.4)'; }
    }
    updateWeaponBar();
    updateLiveBoard();
    // keep an open standings overlay fresh (forced board would otherwise go stale)
    if (t - lastBoardRender > 500 && !el.boardOverlay.classList.contains('hidden')) {
      lastBoardRender = t; renderBoardTable(el.boardTable, boardFromSnap());
    }
    if (podiumShown && tl !== hudCache.podiumSec) { hudCache.podiumSec = tl; el.podiumCount.textContent = tl; }
    if (phase === 'ended' && !podiumShown && latestSnap.you) { /* podium comes via matchEnd event */ }
    // announce / hitmarker / damage-direction expiry (one DOM write per event, not per frame)
    if (announceVisible && t > announceUntil) { announceVisible = false; el.announce.classList.add('hidden'); }
    if (hitmarkUntil && t > hitmarkUntil && el.hitmarker.className) el.hitmarker.className = '';
    if (dmgDirVisible && t > dmgDirUntil) { dmgDirVisible = false; el.dmgDir.style.opacity = '0'; }
    // minimap ~12Hz
    minimapAcc += dt;
    if (minimapAcc > 0.08 && latestSnap) { minimapAcc = 0; drawMinimap(); }
  }
}

const mm = $('minimap').getContext('2d', { alpha: false });
const mmBg = document.createElement('canvas'); mmBg.width = 184; mmBg.height = 138;
function drawMinimap() {
  const W = 184, H = 138, sx = W / WORLD_W, sy = H / WORLD_H;
  if (minimapDirty) { // cache the downscaled ground per map (big maps are expensive to shrink every frame)
    const bg = mmBg.getContext('2d', { alpha: false });
    bg.drawImage(ground, 0, 0, W, H);
    bg.fillStyle = 'rgba(4,10,16,0.42)'; bg.fillRect(0, 0, W, H);
    minimapDirty = false;
  }
  mm.drawImage(mmBg, 0, 0);
  const t = performance.now();
  // pickups
  for (const pk of latestSnap.pickups) {
    if (!pk.active) continue;
    mm.fillStyle = pk.weapon === 'sunrifle' ? '#ffb35c' : pk.kind === 'herb' ? '#57e389' : '#e8c96a';
    const r = pk.weapon === 'sunrifle' ? 3.4 + Math.sin(t / 180) * 1 : 2.2;
    mm.beginPath(); mm.arc(pk.x * sx, pk.y * sy, r, 0, 7); mm.fill();
  }
  // viewport rect
  const viewW = cssW / zoom, viewH = cssH / zoom;
  mm.strokeStyle = 'rgba(255,255,255,0.35)'; mm.lineWidth = 1;
  mm.strokeRect((cam.x - viewW / 2) * sx, (cam.y - viewH / 2) * sy, viewW * sx, viewH * sy);
  // players
  for (const p of latestSnap.players) {
    if (!p.alive) continue;
    const isMe = p.id === myId;
    mm.fillStyle = isMe ? '#ffffff' : PLAYER_COLORS[p.color];
    const s = isMe ? 5 : 4;
    mm.fillRect(p.x * sx - s / 2, p.y * sy - s / 2, s, s);
    if (isMe) { mm.strokeStyle = `rgba(255,255,255,${0.5 + Math.sin(t / 160) * 0.3})`; mm.strokeRect(p.x * sx - 5, p.y * sy - 5, 10, 10); }
  }
}

requestAnimationFrame(frame);
