// World definitions — four maps, one builder system.
//  - jungle : Sunken Jungle Temple  3200×2400  rotationally symmetric (original)
//  - ember  : Ember Caldera         4096×2816  asymmetric volcano, bigger
//  - frost  : Frostfall Tomb        3840×2560  mirror-X symmetric frozen vaults, bigger
//  - oasis  : Shifting Oasis        4608×3072  asymmetric desert, biggest
// The module-level arrays below always describe the *currently loaded* map and are
// mutated in place by loadMap(), so server physics and client rendering (which import
// the same arrays) switch maps without rewiring. WORLD_W/WORLD_H are live bindings.

export let WORLD_W = 3200;
export let WORLD_H = 2400;

export const walls = [];
export const trees = [];
export const spawns = [];
export const pickups = [];
export const torches = [];
export const paths = [];
export const zones = [];

export const MAP_LIST = [
  { id: 'jungle', name: 'Sunken Jungle Temple', sub: 'Jungle temple & tombs', width: 3200, height: 2400, symmetry: 'Symmetrical · rotational', symmetryKind: 'rotational', theme: 'jungle' },
  { id: 'ember', name: 'Ember Caldera', sub: 'Volcanic caldera · off-centre altar', width: 4096, height: 2816, symmetry: 'Asymmetric', symmetryKind: 'asymmetric', theme: 'volcano' },
  { id: 'frost', name: 'Frostfall Tomb', sub: 'Frozen vaults · mirrored wings', width: 3840, height: 2560, symmetry: 'Symmetrical · mirror', symmetryKind: 'mirror-x', theme: 'frost' },
  { id: 'oasis', name: 'Shifting Oasis', sub: 'Vast dunes · three springs', width: 4608, height: 3072, symmetry: 'Asymmetric', symmetryKind: 'asymmetric', theme: 'sand' },
];
export const mapMeta = (id) => MAP_LIST.find(m => m.id === id) || MAP_LIST[0];

let current = null;
export function getMapData() { return current; }
export function loadMap(id) {
  const meta = mapMeta(id);
  const data = BUILDERS[meta.id](createBuilder(meta));
  current = data;
  WORLD_W = meta.width; WORLD_H = meta.height;
  const put = (arr, next) => { arr.length = 0; for (const v of next) arr.push(v); };
  put(walls, data.walls); put(trees, data.trees); put(spawns, data.spawns);
  put(pickups, data.pickups); put(torches, data.torches); put(paths, data.paths); put(zones, data.zones);
  buildSpatialIndex();
  return data;
}

// ---------- Spatial index ----------
// Uniform grid over walls/trees so collision, LOS and point queries only test
// nearby geometry instead of scanning every wall/tree on the map (the hot path
// for server ticks, bot perception and client prediction). Rebuilt in loadMap.
const CELL = 256;
const wallGrid = new Map();   // cell key -> wall indices (walls span every cell they overlap)
const treeGrid = new Map();   // cell key -> tree indices (trees live in their centre cell)
let wallStamp = new Int32Array(0);
let stampCounter = 0;
let maxTreeR = 0;
const cellKey = (cx, cy) => cx * 4096 + cy;
function nextStamp() {
  if (++stampCounter >= 2147483000) { wallStamp.fill(0); stampCounter = 1; }
  return stampCounter;
}
function buildSpatialIndex() {
  wallGrid.clear(); treeGrid.clear();
  wallStamp = new Int32Array(walls.length);
  stampCounter = 0;
  maxTreeR = 0;
  const insert = (grid, idx, x0, y0, x1, y1) => {
    const cx0 = Math.floor(x0 / CELL), cx1 = Math.floor(x1 / CELL);
    const cy0 = Math.floor(y0 / CELL), cy1 = Math.floor(y1 / CELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
      const k = cellKey(cx, cy);
      let arr = grid.get(k); if (!arr) { arr = []; grid.set(k, arr); }
      arr.push(idx);
    }
  };
  walls.forEach((w, i) => insert(wallGrid, i, w.x, w.y, w.x + w.w, w.y + w.h));
  trees.forEach((t, i) => {
    if (t.r > maxTreeR) maxTreeR = t.r;
    const k = cellKey(Math.floor(t.x / CELL), Math.floor(t.y / CELL));
    let arr = treeGrid.get(k); if (!arr) { arr = []; treeGrid.set(k, arr); }
    arr.push(i);
  });
}
// Visit indices stored in grid cells overlapped by AABB [x0..x1]x[y0..y1].
function eachCell(grid, x0, y0, x1, y1, fn) {
  const cx0 = Math.floor(x0 / CELL), cx1 = Math.floor(x1 / CELL);
  const cy0 = Math.floor(y0 / CELL), cy1 = Math.floor(y1 / CELL);
  for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
    const arr = grid.get(cellKey(cx, cy));
    if (arr) for (let n = 0; n < arr.length; n++) fn(arr[n]);
  }
}

// ---------------- Builder ----------------
function mulberry(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function createBuilder(meta) {
  const W = meta.width, H = meta.height;
  const data = { ...meta, walls: [], trees: [], spawns: [], pickups: [], torches: [], paths: [], zones: [], features: [], portals: [] };
  const { walls: Wl, trees: Tl, spawns: Sp, pickups: Pk, torches: To, paths: Pa, zones: Zo, features: Fe, portals: Po } = data;

  function wall(x, y, w, h, kind = 'solid', style = 'stone') { Wl.push({ x, y, w, h, kind, style }); }
  // 180° rotational mirror pair
  function symRot(x, y, w, h, kind = 'solid', style = 'stone') { wall(x, y, w, h, kind, style); wall(W - x - w, H - y - h, w, h, kind, style); }
  // left↔right mirror pair (across the vertical centre axis)
  function symX(x, y, w, h, kind = 'solid', style = 'stone') { wall(x, y, w, h, kind, style); wall(W - x - w, y, w, h, kind, style); }
  function border() {
    wall(0, 0, W, 48, 'solid', 'border'); wall(0, H - 48, W, 48, 'solid', 'border');
    wall(0, 0, 48, H, 'solid', 'border'); wall(W - 48, 0, 48, H, 'solid', 'border');
  }
  function zone(x, y, w, h, kind) { Zo.push({ x, y, w, h, kind }); }
  function dais(cx, cy) { Zo.push({ x: cx - 52, y: cy - 52, w: 104, h: 104, kind: 'dais' }); }
  function pillar(x, y, s = 64, style = 'pillar') { wall(x, y, s, s, 'solid', style); }
  function torch(x, y) { To.push({ x, y }); }
  function spawn(x, y) { Sp.push({ x, y }); }
  function path(pts) { Pa.push(pts.map(([x, y]) => ({ x, y }))); }
  function feature(x, y, rx, ry, kind) { Fe.push({ x, y, rx, ry, kind }); }

  // Walled fort: stone floor zone + ring walls with centre gates on chosen sides.
  function ring(x, y, w, h, { t = 36, gates = 'NSEW', gateW = 300, kind = 'temple', style = 'stone' } = {}) {
    Zo.push({ x, y, w, h, kind });
    const gx = x + w / 2, gy = y + h / 2;
    // clamp gate widths so an oversized gateW can never emit negative-width segments
    const gwX = Math.min(gateW / 2, Math.max(0, (w - 2 * t) / 2));
    const gwY = Math.min(gateW / 2, Math.max(0, (h - 2 * t) / 2));
    // north / south
    for (const [wy, hasGate, side] of [[y, gates.includes('N'), 'N'], [y + h - t, gates.includes('S'), 'S']]) {
      if (hasGate) { wall(x, wy, gx - gwX - x, t, 'solid', style); wall(gx + gwX, wy, x + w - gx - gwX, t, 'solid', style); Po.push({ x: gx, y: wy + t / 2, side }); }
      else wall(x, wy, w, t, 'solid', style);
    }
    // west / east
    for (const [wx, hasGate, side] of [[x, gates.includes('W'), 'W'], [x + w - t, gates.includes('E'), 'E']]) {
      if (hasGate) { wall(wx, y, t, gy - gwY - y, 'solid', style); wall(wx, gy + gwY, t, y + h - gy - gwY, 'solid', style); Po.push({ x: wx + t / 2, y: gy, side }); }
      else wall(wx, y, t, h, 'solid', style);
    }
  }
  // Tomb chamber: ring with 2 offset gates + inner divider loop.
  // flip=true mirrors left↔right; rotate=true turns it 180° (for rotationally paired tombs).
  function tomb(x, y, w, h, { flip = false, rotate = false, floor = 'tomb' } = {}) {
    Zo.push({ x, y, w, h, kind: floor });
    const t = 32;
    // transforms compose sequentially: flip (mirror X) then rotate (180°) — both together = mirror Y
    const T = (lx, ly, lw, lh, kind = 'solid', style = 'stone') => {
      let gx = lx, gy = ly;
      if (flip) gx = w - gx - lw;
      if (rotate) { gx = w - gx - lw; gy = h - gy - lh; }
      wall(x + gx, y + gy, lw, lh, kind, style);
    };
    const xformPt = (lx, ly) => {
      let px = lx, py = ly;
      if (flip) px = w - px;
      if (rotate) { px = w - px; py = h - py; }
      return [x + px, y + py];
    };
    const TP = (lx, ly) => { const [px, py] = xformPt(lx, ly); To.push({ x: px, y: py }); };
    T(0, 0, w * 0.38, t); T(w * 0.38 + 90, 0, w * 0.62 - 90, t);          // north + gate
    T(0, h - t, w * 0.62 - 90, t); T(w * 0.62, h - t, w * 0.38, t);        // south + gate
    T(0, 0, t, h); T(w - t, 0, t, h);                                      // sides
    T(90, h * 0.48, w * 0.55, 24);                                         // divider (loop gap on one side)
    T(130, 90, 24, Math.max(40, h * 0.48 + 20 - 90), 'low', 'block');      // low cover stub (always overlaps divider by 20px)
    T(w - 150, h - 110, 60, 60, 'solid', 'pillar');                        // corner pillar
    TP(w * 0.38 - 14, 52); TP(w * 0.62 + 14, h - 52);
    // gate centres as nav portals (90px gates are too narrow for grid-only pathing)
    for (const [glx, gly] of [[w * 0.38 + 45, t / 2], [w * 0.62 - 45, h - t / 2]]) {
      const [px, py] = xformPt(glx, gly); Po.push({ x: px, y: py });
    }
  }

  function weapon(x, y, id, respawn) { Pk.push({ kind: 'weapon', weapon: id, x, y, respawn, id: Pk.length }); }
  function weaponRotPair(x, y, id, respawn) { weapon(x, y, id, respawn); weapon(W - x, H - y, id, respawn); }
  function weaponXPair(x, y, id, respawn) { weapon(x, y, id, respawn); weapon(W - x, y, id, respawn); }
  function herb(x, y) { Pk.push({ kind: 'herb', weapon: null, x, y, respawn: 18, id: Pk.length }); }
  function herbRotPair(x, y) { herb(x, y); herb(W - x, H - y); }
  function herbXPair(x, y) { herb(x, y); herb(W - x, y); }

  function distToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
    let t = ((px - ax) * dx + (py - ay) * dy) / L; t = Math.max(0, Math.min(1, t));
    return Math.hypot(ax + t * dx - px, ay + t * dy - py);
  }
  // Vegetation / rock spires (theme drawn client-side): block movement, not bullets.
  // Rejection-sampled away from structures, gates, paths, spawns, pickups, torches, features.
  function generateTrees(count, seed) {
    const rng = mulberry(seed);
    const clearOf = (x, y, pad) => {
      for (const z of Zo) {
        if (z.kind === 'dais') continue;
        const zp = pad + 30; // keep trees out of gate mouths/corridor entrances so nav stays connected
        if (x > z.x - zp && x < z.x + z.w + zp && y > z.y - zp && y < z.y + z.h + zp) return false;
      }
      for (const wl of Wl) if (x > wl.x - pad && x < wl.x + wl.w + pad && y > wl.y - pad && y < wl.y + wl.h + pad) return false;
      for (const f of Fe) { const dx = (x - f.x) / (f.rx + pad), dy = (y - f.y) / (f.ry + pad); if (dx * dx + dy * dy < 1) return false; }
      for (const s of Sp) if (Math.hypot(x - s.x, y - s.y) < 110) return false;
      for (const p of Pk) if (Math.hypot(x - p.x, y - p.y) < 100) return false;
      for (const t of To) if (Math.hypot(x - t.x, y - t.y) < 80) return false;
      for (const pth of Pa) for (let i = 0; i < pth.length - 1; i++)
        if (distToSeg(x, y, pth[i].x, pth[i].y, pth[i + 1].x, pth[i + 1].y) < 95) return false;
      return true;
    };
    // On symmetric maps trees are planted in mirrored pairs so vegetation
    // (which blocks movement) preserves the map's symmetry too.
    const mirrorPt = meta.symmetryKind === 'rotational' ? (x, y) => [W - x, H - y]
      : meta.symmetryKind === 'mirror-x' ? (x, y) => [W - x, y] : null;
    let tries = 0;
    while (Tl.length < count && tries++ < count * 60) {
      const x = 100 + rng() * (W - 200), y = 100 + rng() * (H - 200);
      if (!clearOf(x, y, 60)) continue;
      if (Tl.some(t => Math.hypot(t.x - x, t.y - y) < 84)) continue;
      const scale = 0.85 + rng() * 0.5, seed = rng() * 1000;
      if (mirrorPt) {
        const [mxp, myp] = mirrorPt(x, y);
        if (Math.hypot(mxp - x, myp - y) < 84) continue;              // too close to the axis — pair would overlap itself
        if (!clearOf(mxp, myp, 60)) continue;
        if (Tl.some(t => Math.hypot(t.x - mxp, t.y - myp) < 84)) continue;
        Tl.push({ x, y, r: 17, scale, seed });
        Tl.push({ x: mxp, y: myp, r: 17, scale, seed });
      } else {
        Tl.push({ x, y, r: 17, scale, seed });
      }
    }
  }

  return {
    data, walls: Wl, trees: Tl, spawns: Sp, pickups: Pk, torches: To, paths: Pa, zones: Zo, features: Fe, portals: Po,
    W, H, wall, symRot, symX, border, zone, dais, pillar, torch, spawn, path, feature,
    ring, tomb, weapon, weaponRotPair, weaponXPair, herb, herbRotPair, herbXPair, generateTrees,
  };
}

// ---------------- Map 1: Sunken Jungle Temple (original, rotational) ----------------
function buildJungle(b) {
  const W = b.W, H = b.H;
  const wall = b.wall, sym = b.symRot;
  b.border();
  // Central Sun Temple — ring 1150..2050 × 880..1520 (in local coords below)
  b.zone(1150, 880, 900, 640, 'temple');
  const T = 36;
  wall(1150, 880, 270, T); wall(1780, 880, 270, T);
  wall(1150, 880 + 640 - T, 270, T); wall(1780, 880 + 640 - T, 270, T);
  wall(1150, 916, T, 134); wall(1150, 1350, T, 134);
  wall(2050 - T, 916, T, 134); wall(2050 - T, 1350, T, 134);
  sym(1408, 918, 28, 28, 'solid', 'pillar'); sym(1728, 918, 28, 28, 'solid', 'pillar'); sym(1150 + 36, 1038, 28, 28, 'solid', 'pillar');
  [[1310, 1000], [1826, 1000], [1310, 1336], [1826, 1336]].forEach(([x, y]) => wall(x, y, 64, 64, 'solid', 'pillar'));
  sym(1470, 1040, 120, 28, 'low', 'block'); sym(1470, 1332, 120, 28, 'low', 'block');
  sym(1510, 1160, 28, 80, 'low', 'block');
  b.dais(1600, 1200);
  [[1210, 940], [1990, 940], [1210, 1460], [1990, 1460], [1340, 1200], [1860, 1200], [1600, 950], [1600, 1450]]
    .forEach(([x, y]) => b.torch(x, y));
  // Corner tombs — NW↔SE and NE↔SW are true 180° rotations of each other
  b.tomb(360, 280, 520, 420); b.tomb(2320, 1700, 520, 420, { rotate: true });
  b.tomb(2320, 280, 520, 420, { rotate: true }); b.tomb(360, 1700, 520, 420);
  // Mid-edge ruins — north/south altars are true 180° rotations of each other
  sym(1430, 240, 340, 28, 'low', 'block');
  sym(1450, 392, 32, 120, 'solid', 'pillar');
  sym(1718, 392, 32, 120, 'solid', 'pillar');
  function sideRuins(cx, cy) {
    wall(cx - 14, cy - 170, 28, 340, 'low', 'block');
    wall(cx - 130, cy - 150, 120, 32, 'solid', 'pillar');
    wall(cx + 10, cy + 118, 120, 32, 'solid', 'pillar');
  }
  sideRuins(430, 1200); sideRuins(2770, 1200);
  // Quadrant jungle cover (180° pairs)
  sym(1000, 480, 150, 30, 'low', 'block'); sym(1000, 480, 30, 130, 'solid', 'pillar');
  sym(1070, 700, 30, 130, 'low', 'block'); sym(1000, 800, 150, 30, 'solid', 'pillar');
  sym(2130, 470, 120, 28, 'low', 'block'); sym(2240, 470, 28, 120, 'solid', 'pillar');
  sym(1980, 760, 28, 120, 'solid', 'pillar');
  sym(560, 980, 28, 140, 'low', 'block'); sym(560, 980, 140, 28, 'solid', 'pillar');
  sym(880, 1500, 140, 28, 'low', 'block'); sym(880, 1500, 28, 130, 'solid', 'pillar');
  sym(1200, 560, 96, 96, 'solid', 'pillar');
  sym(1200, 1740, 96, 96, 'solid', 'pillar');
  sym(760, 1320, 44, 44, 'solid', 'pillar');
  sym(1000, 1050, 44, 44, 'solid', 'pillar');
  [[760, 760], [2440, 1640], [760, 1640], [2440, 760], [1600, 620], [1600, 1780],
   [1040, 1200], [2160, 1200], [430, 900], [2770, 1500], [430, 1500], [2770, 900]]
    .forEach(([x, y]) => b.torch(x, y));
  // Paths
  b.path([[1600, 1200], [1600, 330], [1600, 120]]);
  b.path([[1600, 1200], [1600, 2070], [1600, 2280]]);
  b.path([[1600, 1200], [430, 1200], [130, 1200]]);
  b.path([[1600, 1200], [2770, 1200], [3070, 1200]]);
  b.path([[1600, 1200], [880, 780], [640, 740]]);
  b.path([[1600, 1200], [2320, 1620], [2560, 1660]]);
  b.path([[1600, 1200], [2320, 780], [2560, 740]]);
  b.path([[1600, 1200], [880, 1620], [640, 1660]]);
  b.path([[220, 220], [1600, 160], [2980, 220]]);
  b.path([[220, 2180], [1600, 2240], [2980, 2180]]);
  // Spawns
  [[220, 220], [2980, 220], [220, 2180], [2980, 2180], [1600, 170], [1600, 2230], [170, 1200], [3030, 1200]]
    .forEach(([x, y]) => b.spawn(x, y));
  // Pickups (mirrored pairs; Sunfire at centre)
  b.weapon(1600, 1200, 'sunrifle', 26);
  b.weaponRotPair(620, 410, 'crossbow', 20);
  b.weaponRotPair(2580, 410, 'blunderbuss', 16);
  b.weaponRotPair(1600, 330, 'smg', 16);
  b.weaponRotPair(330, 1200, 'flintlock', 14);
  b.weaponRotPair(620, 1120, 'blowgun', 12);
  b.weaponRotPair(980, 1380, 'blowgun', 12);
  b.herb(1600, 640); b.herb(1600, 1760); b.herb(1000, 1240); b.herb(2200, 1160);
  // Ponds (kept clear of temple walls and pickups)
  b.feature(2180, 930, 95, 58, 'pond'); b.feature(1020, 1470, 95, 58, 'pond');
  b.generateTrees(110, 1337);
  return b.data;
}

// ---------------- Map 2: Ember Caldera (asymmetric volcano, larger) ----------------
function buildEmber(b) {
  const wall = b.wall;
  b.border();
  // Lava pools (decorative, shallow — walkable, drawn glowing)
  b.feature(700, 1450, 210, 95, 'lava');
  b.feature(3350, 1100, 180, 85, 'lava');
  b.feature(2700, 2500, 150, 70, 'lava');
  b.feature(2450, 420, 130, 60, 'lava');
  // Central caldera fort (off-centre altar — the Sunfire shrine)
  b.ring(1350, 800, 1000, 900, { t: 38, gates: 'NSEW', gateW: 300, kind: 'basalt' });
  [[1500, 950], [2150, 950], [1500, 1500], [2150, 1500]].forEach(([x, y]) => b.pillar(x, y, 64));
  wall(1660, 1020, 130, 28, 'low', 'block'); wall(2030, 1350, 130, 28, 'low', 'block');
  wall(1660, 1350, 28, 110, 'low', 'block'); wall(2100, 1020, 28, 110, 'low', 'block');
  b.dais(1850, 1250);
  [[1420, 870], [2280, 870], [1420, 1630], [1850, 880], [1850, 1620], [1430, 1250], [2270, 1250], [2280, 1630]]
    .forEach(([x, y]) => b.torch(x, y));
  // NE crystal vault (Crossbow) and SW ash vault (Blunderbuss)
  b.tomb(2850, 420, 620, 480, { flip: true, floor: 'basalt' });
  b.tomb(650, 1900, 620, 480, { flip: false, floor: 'basalt' });
  // NW ember forge (SMG) — open ring with two entrances
  b.ring(420, 380, 760, 560, { t: 32, gates: 'ES', gateW: 240, kind: 'basalt' });
  b.pillar(560, 520, 56); b.pillar(1000, 760, 56);
  wall(700, 540, 170, 26, 'low', 'block');
  b.torch(1204, 520); b.torch(800, 940);
  // SE ash bazaar (Flintlock)
  b.ring(2920, 1850, 780, 600, { t: 32, gates: 'WN', gateW: 240, kind: 'basalt' });
  b.pillar(3080, 2020, 56); b.pillar(3440, 2220, 56);
  wall(3160, 2160, 26, 150, 'low', 'block');
  b.torch(2920, 2150); b.torch(3310, 1850);
  // Scattered basalt cover (asymmetric clusters)
  const cover = [
    [1150, 1050, 64, 64], [1180, 1650, 150, 28], [2560, 950, 28, 150], [2680, 1500, 130, 28],
    [1420, 1980, 28, 140], [2450, 1980, 64, 64], [1450, 2100, 140, 28], [2620, 640, 28, 130],
    [800, 1100, 120, 26], [3550, 1650, 64, 64], [2150, 2250, 28, 150], [650, 2450, 140, 28],
  ];
  for (const [x, y, w, h] of cover) wall(x, y, w, h, w === 64 ? 'solid' : 'low', w === 64 ? 'pillar' : 'block');
  // Crossroads torches at true map centre
  b.torch(1980, 1340); b.torch(2118, 1476);
  // Paths: spawns → forge/caldera/bazaar/vaults
  b.path([[2048, 170], [1850, 800], [1850, 1250]]);
  b.path([[1850, 1700], [1850, 1900], [960, 1960]]);
  b.path([[170, 1408], [700, 1320], [1350, 1250]]);
  b.path([[3926, 1408], [3350, 1350], [3310, 2050]]);
  b.path([[800, 940], [800, 1150], [700, 1320]]);
  b.path([[3910, 300], [3400, 380], [3160, 450]]);
  b.path([[180, 2630], [700, 2450], [960, 2380]]);
  b.path([[3910, 2630], [3500, 2450], [3310, 2150]]);
  b.path([[2048, 2646], [2400, 2400], [2700, 2450]]);
  b.path([[2048, 1408], [1850, 1250]]);
  // Spawns (8, asymmetric but evenly spread)
  [[180, 180], [3910, 300], [2048, 170], [170, 1408], [3926, 1408], [180, 2630], [3910, 2630], [2048, 2646]]
    .forEach(([x, y]) => b.spawn(x, y));
  // Pickups — one of each prize weapon, placed asymmetrically; Blowguns ×2 in the open
  b.weapon(1850, 1250, 'sunrifle', 26);
  b.weapon(3160, 560, 'crossbow', 20);
  b.weapon(960, 2045, 'blunderbuss', 16);
  b.weapon(800, 660, 'smg', 16);
  b.weapon(3310, 2150, 'flintlock', 14);
  b.weapon(620, 1150, 'blowgun', 12);
  b.weapon(3500, 1580, 'blowgun', 12);
  b.herb(2048, 1408); b.herb(700, 1080); b.herb(3400, 2560); b.herb(1850, 2050);
  b.generateTrees(130, 4242);
  return b.data;
}

// ---------------- Map 3: Frostfall Tomb (mirror-X symmetric, larger) ----------------
function buildFrost(b) {
  const wall = b.wall, symX = b.symX;
  b.border();
  // Frozen ponds (mirrored pairs)
  b.feature(760, 430, 150, 80, 'ice'); b.feature(3080, 430, 150, 80, 'ice');
  b.feature(900, 2150, 120, 65, 'ice'); b.feature(2940, 2150, 120, 65, 'ice');
  // Central ice temple — N/S gates only (mirror-X symmetry)
  b.ring(1420, 820, 1000, 920, { t: 36, gates: 'NS', gateW: 340, kind: 'froststone' });
  [[1560, 960], [2216, 960], [1560, 1536], [2216, 1536]].forEach(([x, y]) => b.pillar(x, y, 64));
  symX(1690, 1040, 110, 26, 'low', 'block'); symX(1690, 1354, 110, 26, 'low', 'block');
  b.dais(1920, 1280);
  [[1500, 900], [2340, 900], [1500, 1660], [2340, 1660], [1920, 900], [1920, 1660]]
    .forEach(([x, y]) => b.torch(x, y));
  // West/East tomb wings (exact mirrors; Crossbows inside)
  b.tomb(360, 560, 560, 560, { flip: false, floor: 'froststone' });
  b.tomb(2920, 560, 560, 560, { flip: true, floor: 'froststone' });
  // North shrine (SMG, on the mirror axis) and South shrine (Flintlock)
  b.ring(1620, 240, 600, 360, { t: 32, gates: 'S', gateW: 260, kind: 'froststone' });
  b.pillar(1740, 330, 48); b.pillar(2052, 330, 48);
  b.ring(1620, 1960, 600, 360, { t: 32, gates: 'N', gateW: 260, kind: 'froststone' });
  b.pillar(1740, 2182, 48); b.pillar(2052, 2182, 48);
  b.torch(1920, 600); b.torch(1920, 1960);
  // West/East blunderbuss enclosures (mirrored single-gate rings facing centre)
  b.ring(380, 1240, 320, 400, { t: 30, gates: 'E', gateW: 200, kind: 'froststone' });
  b.ring(3140, 1240, 320, 400, { t: 30, gates: 'W', gateW: 200, kind: 'froststone' });
  // Mirrored cover clusters
  symX(1260, 1080, 120, 26, 'low', 'block'); symX(1260, 1450, 26, 120, 'solid', 'pillar');
  symX(1100, 1180, 130, 26, 'low', 'block'); symX(1100, 1900, 64, 64, 'solid', 'pillar');
  symX(760, 1920, 64, 64, 'solid', 'pillar'); symX(700, 1900, 120, 26, 'low', 'block');
  symX(1100, 640, 26, 120, 'solid', 'pillar');
  // Paths
  b.path([[1920, 170], [1920, 820], [1920, 1280]]);
  b.path([[1920, 2390], [1920, 1740], [1920, 1280]]);
  b.path([[170, 1280], [760, 1440], [540, 1440]]);
  b.path([[3670, 1280], [3080, 1440], [3300, 1440]]);
  b.path([[220, 220], [618, 560], [640, 700]]);
  b.path([[3620, 220], [3222, 560], [3200, 700]]);
  b.path([[220, 2340], [560, 1980]]);
  b.path([[3620, 2340], [3280, 1980]]);
  // Spawns (mirror pairs + N/S axis)
  [[220, 220], [3620, 220], [220, 2340], [3620, 2340], [1920, 170], [1920, 2390], [170, 1280], [3670, 1280]]
    .forEach(([x, y]) => b.spawn(x, y));
  // Pickups
  b.weapon(1920, 1280, 'sunrifle', 26);
  b.weaponXPair(640, 700, 'crossbow', 20);
  b.weapon(1920, 420, 'smg', 16);
  b.weapon(1920, 2140, 'flintlock', 14);
  b.weaponXPair(540, 1440, 'blunderbuss', 16);
  b.weaponXPair(560, 1980, 'blowgun', 12);
  b.herbXPair(1080, 1280); b.herb(1920, 700); b.herb(1920, 1860);
  b.generateTrees(145, 777);
  return b.data;
}

// ---------------- Map 4: Shifting Oasis (asymmetric desert, biggest) ----------------
function buildOasis(b) {
  const wall = b.wall;
  b.border();
  // Oasis springs (decorative ponds, walkable shallows)
  b.feature(950, 1150, 260, 140, 'pond');
  b.feature(3650, 800, 210, 115, 'pond');
  b.feature(1700, 2450, 230, 120, 'pond');
  // Central marketplace fort (Sunfire at its heart)
  b.ring(2050, 1020, 950, 760, { t: 36, gates: 'NSEW', gateW: 280, kind: 'sandstone' });
  [[2200, 1160], [2790, 1160], [2200, 1500], [2790, 1500]].forEach(([x, y]) => b.pillar(x, y, 60));
  wall(2320, 1210, 150, 26, 'low', 'block'); wall(2580, 1460, 26, 130, 'low', 'block');
  wall(2320, 1460, 130, 26, 'low', 'block'); wall(2620, 1210, 26, 130, 'low', 'block');
  b.dais(2525, 1400);
  [[2130, 1100], [2920, 1100], [2130, 1700], [2920, 1700], [2525, 1040], [2525, 1760]]
    .forEach(([x, y]) => b.torch(x, y));
  // NW sandstone tomb (Crossbow), SE tomb (Blunderbuss)
  b.tomb(520, 520, 680, 520, { flip: false, floor: 'sandstone' });
  b.tomb(3400, 2050, 700, 540, { flip: true, floor: 'sandstone' });
  // NE forge ring (SMG) and SW caravanserai ring (Flintlock)
  b.ring(3200, 420, 760, 520, { t: 32, gates: 'SW', gateW: 240, kind: 'sandstone' });
  b.pillar(3360, 560, 56); wall(3440, 600, 160, 26, 'low', 'block');
  b.torch(3200, 680); b.torch(3580, 940);
  b.ring(620, 2250, 820, 560, { t: 32, gates: 'NE', gateW: 240, kind: 'sandstone' });
  b.pillar(760, 2400, 56); wall(1120, 2440, 26, 150, 'low', 'block');
  b.torch(1466, 2400); b.torch(1030, 2250);
  // Ruined cover scattered across the dunes (asymmetric)
  const ruins = [
    [1500, 700, 64, 64], [2050, 750, 150, 28], [2900, 650, 28, 140], [1400, 1700, 28, 150],
    [3300, 1400, 140, 28], [2100, 2050, 64, 64], [3600, 1900, 28, 140], [800, 1750, 150, 28],
    [2700, 2300, 64, 64], [1750, 2750, 150, 28], [3950, 1200, 64, 64], [1250, 1050, 120, 26],
  ];
  for (const [x, y, w, h] of ruins) wall(x, y, w, h, w === 64 ? 'solid' : 'low', w === 64 ? 'pillar' : 'block');
  // Caravan-crossroads torches
  b.torch(1000, 1500); b.torch(3400, 1100); b.torch(1950, 2700);
  // Paths: caravan routes spawn → oasis → market
  b.path([[2304, 180], [2525, 980], [2525, 1400]]);
  b.path([[2304, 2890], [2400, 2100], [2525, 1780]]);
  b.path([[190, 950], [950, 1050], [2050, 1300]]);
  b.path([[4420, 2200], [3750, 2300], [3000, 1400]]);
  b.path([[420, 2870], [1030, 2530], [1700, 2450]]);
  b.path([[4200, 2850], [3750, 2450], [3000, 1780]]);
  b.path([[4400, 260], [3650, 700], [3580, 940]]);
  b.path([[3580, 940], [3000, 1200], [2525, 1400]]);
  b.path([[860, 1040], [1400, 1500], [2050, 1400]]);
  b.path([[2304, 1536], [2525, 1400]]);
  // Spawns (10, spread asymmetric)
  [[200, 200], [4400, 260], [2304, 180], [190, 950], [4420, 2200], [420, 2870], [4200, 2850], [2304, 2890], [200, 1700], [4408, 1500]]
    .forEach(([x, y]) => b.spawn(x, y));
  // Pickups
  b.weapon(2525, 1400, 'sunrifle', 26);
  b.weapon(860, 690, 'crossbow', 20);
  b.weapon(3750, 2445, 'blunderbuss', 16);
  b.weapon(3580, 680, 'smg', 16);
  b.weapon(1030, 2530, 'flintlock', 14);
  b.weapon(1150, 1500, 'blowgun', 12);
  b.weapon(3450, 1050, 'blowgun', 12);
  b.weapon(1990, 2660, 'blowgun', 12);
  b.herb(2304, 1536); b.herb(650, 1650); b.herb(3900, 1500); b.herb(2500, 600); b.herb(1500, 900);
  b.generateTrees(150, 9001);
  return b.data;
}

const BUILDERS = { jungle: buildJungle, ember: buildEmber, frost: buildFrost, oasis: buildOasis };
loadMap('jungle');

// ---------- Physics helpers (shared, operate on the loaded map) ----------
export function collidesCircle(x, y, r) {
  if (x < 48 + r || y < 48 + r || x > WORLD_W - 48 - r || y > WORLD_H - 48 - r) return true;
  const r2 = r * r;
  const stamp = nextStamp();
  let hit = false;
  eachCell(wallGrid, x - r, y - r, x + r, y + r, (i) => {
    if (hit || wallStamp[i] === stamp) return;
    wallStamp[i] = stamp;
    const w = walls[i];
    const cx = Math.max(w.x, Math.min(x, w.x + w.w));
    const cy = Math.max(w.y, Math.min(y, w.y + w.h));
    const dx = x - cx, dy = y - cy;
    if (dx * dx + dy * dy < r2) hit = true;
  });
  if (hit) return true;
  const pad = r + maxTreeR;
  eachCell(treeGrid, x - pad, y - pad, x + pad, y + pad, (i) => {
    if (hit) return;
    const t = trees[i];
    const dx = x - t.x, dy = y - t.y, rr = r + t.r;
    if (dx * dx + dy * dy < rr * rr) hit = true;
  });
  return hit;
}
// Move with axis separation + wall sliding. Mutates pos {x,y}.
// Substepped (≤8px) so large steps (roll bursts, knockback, dt spikes) can't tunnel walls.
export function moveCircle(pos, dx, dy, r) {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 8));
  const sx = dx / steps, sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    if (!collidesCircle(pos.x + sx, pos.y, r)) pos.x += sx;
    if (!collidesCircle(pos.x, pos.y + sy, r)) pos.y += sy;
  }
}
// Segment vs solid walls (bullets / sight). Low walls & trees don't block.
function segHitsRect(x1, y1, x2, y2, w) {
  const dx = x2 - x1, dy = y2 - y1;
  let tmin = 0, tmax = 1;
  if (Math.abs(dx) < 1e-9) { if (x1 < w.x || x1 > w.x + w.w) return -1; }
  else {
    let t1 = (w.x - x1) / dx, t2 = (w.x + w.w - x1) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return -1;
  }
  if (Math.abs(dy) < 1e-9) { if (y1 < w.y || y1 > w.y + w.h) return -1; }
  else {
    let t1 = (w.y - y1) / dy, t2 = (w.y + w.h - y1) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return -1;
  }
  return tmin;
}
export function raycastSolid(x1, y1, x2, y2) {
  if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return 0; // invalid → treated as blocked
  let best = -1;
  const stamp = nextStamp();
  eachCell(wallGrid, Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2), (i) => {
    if (best === 0 || wallStamp[i] === stamp) return;
    wallStamp[i] = stamp;
    const w = walls[i];
    if (w.kind !== 'solid') return;
    const t = segHitsRect(x1, y1, x2, y2, w);
    if (t >= 0 && (best < 0 || t < best)) best = t;
  });
  return best;
}
export function hasLOS(x1, y1, x2, y2) { return raycastSolid(x1, y1, x2, y2) < 0; }
export function pointBlocked(x, y, pad = 0) {
  let blocked = false;
  eachCell(wallGrid, x - pad, y - pad, x + pad, y + pad, (i) => {
    if (blocked) return;
    const w = walls[i];
    if (x > w.x - pad && x < w.x + w.w + pad && y > w.y - pad && y < w.y + w.h + pad) blocked = true;
  });
  return blocked || collidesCircle(x, y, 14);
}
// Point inside any solid wall (or outside the playable border)? Projectiles test this per substep.
export function pointInSolid(x, y) {
  if (x < 48 || y < 48 || x > WORLD_W - 48 || y > WORLD_H - 48) return true;
  let hit = false;
  eachCell(wallGrid, x, y, x, y, (i) => {
    if (hit) return;
    const w = walls[i];
    if (w.kind === 'solid' && x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h) hit = true;
  });
  return hit;
}
