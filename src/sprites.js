// Procedural pixel-art sprites. All art is generated at runtime (no external
// assets) on tiny canvases and drawn scaled-up with smoothing off — crisp pixels.
export const PLAYER_COLORS = ['#ff5d5d','#ffb02e','#ffe14d','#57e389','#38c6ff','#b78bff','#ff7ad9','#3ee6c4','#f2f2f2','#ff8a5c'];

export function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = Math.max(0, Math.min(255, Math.round(r * f)));
  g = Math.max(0, Math.min(255, Math.round(g * f)));
  b = Math.max(0, Math.min(255, Math.round(b * f)));
  return `rgb(${r},${g},${b})`;
}
function cnv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function rect(ctx, x, y, w, h, col) { ctx.fillStyle = col; ctx.fillRect(x, y, w, h); }
function mulberry(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
export { mulberry };

// ---- Explorer character (faces right; client flips by aim) — 20x24 px ----
const playerCache = new Map();
export function getPlayerSprite(colorHex, frame) {
  const key = colorHex + '|' + frame;
  if (playerCache.has(key)) return playerCache.get(key);
  const c = cnv(20, 24), x = c.getContext('2d');
  const shirt = colorHex, dark = shade(colorHex, 0.68), darker = shade(colorHex, 0.45);
  const skin = '#eeb98d', skinD = '#cf9464', hat = '#d9b374', hatD = '#a87f45', pack = '#7a5230', packD = '#5d3d24';
  const pants = '#4b4258', pantsD = '#38303f', boot = '#3a2a1c';
  // backpack (behind, on the left)
  rect(x, 1, 11, 4, 7, pack); rect(x, 1, 11, 4, 2, packD); rect(x, 2, 14, 2, 2, '#c9a86a');
  // legs — frame: 0 idle, 1 stride A, 2 stride B
  if (frame === 0) {
    rect(x, 6, 18, 3, 4, pants); rect(x, 11, 18, 3, 4, pantsD);
    rect(x, 5, 22, 4, 2, boot); rect(x, 11, 22, 4, 2, boot);
  } else if (frame === 1) {
    rect(x, 4, 18, 3, 3, pants); rect(x, 7, 21, 4, 1, pants);       // back leg trailing
    rect(x, 3, 21, 4, 2, boot);
    rect(x, 12, 18, 3, 4, pantsD); rect(x, 13, 22, 4, 2, boot);      // front leg planted
  } else {
    rect(x, 6, 18, 3, 4, pants); rect(x, 5, 22, 4, 2, boot);
    rect(x, 12, 18, 3, 3, pantsD); rect(x, 10, 21, 4, 1, pantsD);   // front leg trailing
    rect(x, 14, 21, 4, 2, boot);
  }
  // torso
  rect(x, 5, 11, 10, 6, shirt);
  rect(x, 5, 15, 10, 2, dark);
  rect(x, 9, 11, 2, 6, darker); // centre strap
  rect(x, 5, 17, 10, 1, '#2e2118'); // belt
  rect(x, 12, 17, 2, 1, '#e8c96a'); // buckle
  // rear arm
  rect(x, 4, 12, 3, 4, dark); rect(x, 4, 16, 2, 2, skinD);
  // front arm reaching to weapon
  rect(x, 13, 12, 4, 3, shirt); rect(x, 16, 13, 3, 2, skin);
  // head + pith helmet
  rect(x, 6, 6, 8, 5, skin);
  rect(x, 6, 9, 8, 2, skinD);
  rect(x, 11, 8, 2, 1, '#241a12'); // eye (front)
  rect(x, 12, 10, 2, 1, skinD);    // jaw shade
  rect(x, 5, 5, 10, 2, hatD);      // brim shadow
  rect(x, 3, 4, 14, 2, hat);       // wide brim
  rect(x, 6, 1, 8, 3, hat);        // crown
  rect(x, 6, 3, 8, 1, '#8a5a34');  // hat band
  rect(x, 8, 1, 2, 1, hatD);
  // neckerchief of team colour
  rect(x, 7, 11, 5, 1, darker);
  playerCache.set(key, c);
  return c;
}
export function getFlashSprite(colorHex, frame) {
  const key = 'F|' + colorHex + '|' + frame;
  if (playerCache.has(key)) return playerCache.get(key);
  const src = getPlayerSprite(colorHex, frame);
  const c = cnv(src.width, src.height), x = c.getContext('2d');
  x.drawImage(src, 0, 0);
  x.globalCompositeOperation = 'source-in';
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height);
  playerCache.set(key, c);
  return c;
}

// ---- Weapons (pointing right, origin at grip ~(7,6)) — 26x13 px ----
const weaponCache = new Map();
export function getWeaponSprite(id) {
  if (weaponCache.has(id)) return weaponCache.get(id);
  const c = cnv(28, 14), x = c.getContext('2d');
  const wood = '#7a4a26', woodD = '#54331a', steel = '#c8ccd4', steelD = '#8d939e', brass = '#e0a83c', gold = '#f2c14e';
  if (id === 'machete') {
    rect(x, 2, 6, 6, 3, woodD); rect(x, 2, 6, 6, 1, wood);          // grip
    rect(x, 7, 5, 13, 4, steel); rect(x, 7, 5, 13, 1, '#eef1f6');  // blade
    rect(x, 19, 6, 5, 2, steelD); rect(x, 23, 6, 2, 1, '#eef1f6'); // tip
    rect(x, 8, 8, 10, 1, steelD);
  } else if (id === 'blowgun') {
    rect(x, 1, 6, 24, 2, '#8a6a3b'); rect(x, 1, 6, 24, 1, '#a9834f');
    rect(x, 6, 5, 2, 4, '#4f7a3a'); rect(x, 14, 5, 2, 4, '#4f7a3a'); rect(x, 22, 5, 2, 4, '#6abe30'); // leaf bands
    rect(x, 0, 6, 2, 2, woodD);
  } else if (id === 'flintlock') {
    rect(x, 2, 7, 9, 4, wood); rect(x, 2, 10, 7, 2, woodD);           // stock
    rect(x, 9, 6, 15, 2, steelD); rect(x, 9, 6, 15, 1, steel);       // barrel
    rect(x, 10, 5, 3, 3, brass); rect(x, 5, 5, 2, 3, steelD);        // lock + hammer
  } else if (id === 'blunderbuss') {
    rect(x, 1, 7, 10, 4, wood);
    rect(x, 10, 6, 9, 3, steelD);
    rect(x, 18, 4, 7, 7, brass); rect(x, 22, 3, 4, 9, gold);          // flared muzzle
    rect(x, 24, 5, 2, 5, '#2a2a2a');
  } else if (id === 'crossbow') {
    rect(x, 2, 7, 14, 3, wood); rect(x, 15, 6, 8, 3, woodD);          // body + rail
    rect(x, 20, 2, 2, 3, woodD); rect(x, 20, 10, 2, 3, woodD);        // limb mounts
    rect(x, 21, 0, 3, 4, '#54331a'); rect(x, 21, 11, 3, 4, '#54331a'); // limbs (vertical)
    rect(x, 22, 6, 5, 1, steel); rect(x, 5, 9, 2, 4, steelD);         // bolt + trigger guard
    rect(x, 10, 5, 3, 2, '#3f8f4f');                                  // serpent inlay
  } else if (id === 'smg') {
    rect(x, 2, 6, 8, 4, gold); rect(x, 4, 5, 5, 2, '#d99a2b');       // golden body
    rect(x, 9, 4, 4, 3, '#8d939e'); rect(x, 12, 5, 10, 2, steelD);   // receiver + barrel
    rect(x, 20, 6, 3, 1, steel); rect(x, 7, 10, 3, 4, '#b57d1e');    // drum mag below
    rect(x, 3, 7, 2, 2, '#54331a');
  } else if (id === 'sunrifle') {
    rect(x, 1, 7, 10, 4, '#8a5a20');
    rect(x, 10, 5, 13, 3, gold); rect(x, 10, 5, 13, 1, '#ffe08a');   // golden barrel
    rect(x, 21, 4, 5, 5, '#ff9d3c'); rect(x, 23, 3, 2, 7, '#ffb35c'); // sun muzzle
    rect(x, 12, 3, 4, 3, '#ff6b35'); rect(x, 14, 2, 2, 2, '#ffd166'); // flame sight gem
    rect(x, 6, 10, 3, 3, '#54331a');
  }
  weaponCache.set(id, c);
  return c;
}
export function weaponIconURL(id) {
  const c = getWeaponSprite(id);
  const out = cnv(c.width * 3, c.height * 3), x = out.getContext('2d');
  x.imageSmoothingEnabled = false;
  x.drawImage(c, 0, 0, out.width, out.height);
  return out.toDataURL();
}

// ---- Trees / vegetation (3 variants × theme, 36x36) ----
const treeCache = new Map();
export function getTreeSprite(seed, theme = 'jungle') {
  const v = Math.abs(Math.floor(seed)) % 3;
  const key = theme + '|' + v;
  if (treeCache.has(key)) return treeCache.get(key);
  const rng = mulberry(9000 + v * 777 + theme.length * 131);
  const c = cnv(36, 36), x = c.getContext('2d');
  if (theme === 'volcano') {
    // charred trunk + bare branches + sparse ash canopy with embers
    rect(x, 16, 22, 4, 12, '#241612'); rect(x, 17, 22, 2, 12, '#3a241a');
    rect(x, 11, 18, 6, 2, '#2e1c14'); rect(x, 20, 16, 6, 2, '#2e1c14'); rect(x, 17, 12, 2, 7, '#2e1c14');
    const ashes = ['#4a4038', '#5d4f42', '#6b5a4a', '#3a332c'];
    const blobs = [[12, 13, 7], [24, 12, 7], [18, 8, 6], [18, 17, 8]];
    for (const [bx, by, br] of blobs) {
      for (let i = 0; i < 20; i++) {
        const a = rng() * Math.PI * 2, r = rng() * br;
        x.fillStyle = ashes[Math.floor(rng() * ashes.length)];
        x.fillRect(Math.round(bx + Math.cos(a) * r), Math.round(by + Math.sin(a) * r * 0.8), 3, 3);
      }
    }
    for (let i = 0; i < 6; i++) { x.fillStyle = rng() > 0.5 ? '#ff8a2a' : '#ffb35c'; x.fillRect(8 + rng() * 22, 8 + rng() * 14, 2, 2); }
  } else if (theme === 'frost') {
    // snow pine: layered triangles with white tips
    rect(x, 16, 28, 4, 6, '#4a3421');
    const layers = [[4, 24, 28], [7, 18, 22], [10, 12, 16], [13, 6, 10], [15, 1, 6]];
    const greens = ['#1f4d3a', '#2c6b4f', '#3a8560'];
    layers.forEach(([lx, ly, lw], i) => {
      x.fillStyle = greens[i % greens.length]; x.fillRect(lx, ly, lw, 5);
      x.fillRect(lx + 2, ly - 2, Math.max(2, lw - 4), 3);
      x.fillStyle = '#eef6fb'; x.fillRect(lx + 2, ly - 3, Math.max(2, lw - 6), 2);
      x.fillRect(lx + lw - 7, ly + 1, 4, 2);
    });
    rect(x, 17, 0, 2, 3, '#ffffff');
    for (let i = 0; i < 7; i++) { x.fillStyle = '#ffffff'; x.fillRect(6 + rng() * 24, 12 + rng() * 16, 2, 2); }
  } else if (theme === 'sand') {
    // palm: leaning segmented trunk + fronds + dates
    const lean = (v - 1) * 2;
    for (let i = 0; i < 8; i++) { rect(x, 16 + Math.round(lean * i / 8), 32 - i * 3, 4, 3, i % 2 ? '#8a6238' : '#a87c48'); }
    const topX = 18 + lean, topY = 9;
    const frondCols = ['#3f9455', '#57bc6a', '#2c7a40'];
    for (let f = 0; f < 8; f++) {
      const a = f / 8 * Math.PI * 2 + v * 0.4;
      for (let sIdx = 1; sIdx <= 6; sIdx++) {
        const fx = topX + Math.cos(a) * sIdx * 2.1, fy = topY + Math.sin(a) * sIdx * 1.5 + sIdx * sIdx * 0.16;
        x.fillStyle = frondCols[(f + sIdx) % 3]; x.fillRect(Math.round(fx), Math.round(fy), 3, 2);
      }
    }
    rect(x, topX - 3, topY + 2, 3, 3, '#7a4a26'); rect(x, topX + 2, topY + 3, 3, 3, '#7a4a26');
    for (let i = 0; i < 4; i++) { x.fillStyle = '#ffb02e'; x.fillRect(topX - 4 + rng() * 9, topY + 4 + rng() * 3, 2, 2); }
  } else {
    rect(x, 16, 26, 4, 8, '#5d3d24'); rect(x, 17, 26, 2, 8, '#7a5230'); // trunk
    const greens = ['#1f6b34', '#2c8a3e', '#3aa655', '#57bc6a', '#79d488'];
    const blobs = [[18, 13, 11], [10, 17, 8], [26, 17, 8], [12, 9, 7], [24, 9, 7], [18, 21, 9]];
    for (const [bx, by, br] of blobs) {
      for (let i = 0; i < 26; i++) {
        const a = rng() * Math.PI * 2, r = rng() * br;
        const px = Math.round(bx + Math.cos(a) * r), py = Math.round(by + Math.sin(a) * r * 0.8);
        x.fillStyle = greens[Math.floor(rng() * greens.length)];
        x.fillRect(px, py, 3, 3);
      }
    }
    for (let i = 0; i < 6; i++) { x.fillStyle = '#2c8a3e'; x.fillRect(8 + rng() * 22, 16 + rng() * 8, 1, 4 + rng() * 4); }
    for (let i = 0; i < 5; i++) { x.fillStyle = '#ffb02e'; x.fillRect(10 + rng() * 18, 8 + rng() * 12, 2, 2); }
  }
  treeCache.set(key, c);
  return c;
}

// ---- Torch flame frames (12x18) ----
export const torchFrames = (() => {
  const frames = [];
  for (let f = 0; f < 3; f++) {
    const c = cnv(12, 18), x = c.getContext('2d');
    const rng = mulberry(400 + f);
    rect(x, 5, 10, 2, 7, '#5d3d24'); rect(x, 4, 8, 4, 3, '#7a5230'); // pole + cup
    const flame = [[6, 1], [5, 3], [7, 3], [4, 5], [6, 5], [8, 5], [5, 7], [7, 7]];
    for (const [fx, fy] of flame) { rect(x, fx + (rng() > 0.7 ? 1 : 0), fy, 2, 2, '#ff8a2a'); }
    rect(x, 5, 4, 2, 3, '#ffd166'); rect(x, 6, 2, 1, 2, '#fff3b0');
    frames.push(c);
  }
  return frames;
})();

// ---- Healing herb (14x14) ----
export const herbSprite = (() => {
  const c = cnv(14, 14), x = c.getContext('2d');
  rect(x, 6, 8, 2, 5, '#2c6b34');
  rect(x, 1, 5, 5, 3, '#3aa655'); rect(x, 8, 5, 5, 3, '#57bc6a');
  rect(x, 3, 2, 4, 4, '#57bc6a'); rect(x, 8, 2, 4, 4, '#3aa655');
  rect(x, 5, 4, 4, 4, '#79d488');
  rect(x, 2, 8, 2, 2, '#ff5d5d'); rect(x, 10, 8, 2, 2, '#ff5d5d'); rect(x, 6, 1, 2, 2, '#ffd166');
  return c;
})();

// ---- Stone tile pattern (48x48) ----
export const stoneTile = (() => {
  const c = cnv(48, 48), x = c.getContext('2d');
  const rng = mulberry(42);
  x.fillStyle = '#8d8578'; x.fillRect(0, 0, 48, 48);
  for (let i = 0; i < 700; i++) {
    const v = 110 + Math.floor(rng() * 50);
    x.fillStyle = `rgb(${v},${v - 6},${v - 18})`;
    x.fillRect(Math.floor(rng() * 48), Math.floor(rng() * 48), 2, 2);
  }
  x.fillStyle = '#6f675c'; x.fillRect(0, 0, 48, 2); x.fillRect(0, 0, 2, 48);
  x.fillStyle = '#a39a8c'; x.fillRect(0, 2, 48, 1); x.fillRect(2, 0, 1, 48);
  // cracks
  x.fillStyle = '#5d564c';
  let cx = 10, cy = 30; for (let i = 0; i < 6; i++) { x.fillRect(cx, cy, 2, 1); cx += 3; cy += (rng() > 0.5 ? 2 : -1); }
  // moss in corners
  for (let i = 0; i < 26; i++) { x.fillStyle = '#4f8a44'; x.fillRect(Math.floor(rng() * 48), Math.floor(rng() * 48), 2, 2); }
  return c;
})();
