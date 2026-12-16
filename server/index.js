// Tombfall Arena — authoritative game server (Node + Socket.IO).
// Server owns movement, shooting, pickups, scoring and bot AI. Clients predict locally.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { WORLD_W, WORLD_H, walls, trees, spawns, pickups as pickupDefs, torches,
         moveCircle, collidesCircle, hasLOS, pointBlocked, pointInSolid, MAP_LIST, mapMeta, loadMap, getMapData } from '../shared/map.js';
import { WEAPONS, WEAPON_ORDER } from '../shared/weapons.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 8, TICK = 1000 / 30, SNAP = 50;
const PLAYER_R = 16, SPEED = 242, ROLL_SPEED = 560;

export const COLORS = ['#ff5d5d','#ffb02e','#ffe14d','#57e389','#38c6ff','#b78bff','#ff7ad9','#3ee6c4','#f2f2f2','#ff8a5c'];
const BOT_NAMES = ['Zara Vex','Kano','Mira Sol','Old Tom','Ika','Bantu','Nova','Captain Cleo','Rook','Sable','Yara','Pacha','Drex','Luna','Kito'];

// Static dist files are served from an in-memory cache (validated by mtime),
// with ETag revalidation, gzip for text assets, and immutable caching for
// Vite-hashed /assets/* files — repeat loads skip re-reading/re-downloading.
const fileCache = new Map();
async function serveFile(req, res, file, urlPath) {
  const st = await stat(file);
  if (!st.isFile()) throw new Error('not a file');
  let entry = fileCache.get(file);
  if (!entry || entry.mtimeMs !== st.mtimeMs || entry.size !== st.size) {
    const buf = await readFile(file);
    const ext0 = path.extname(file);
    const compressible = ['.html', '.js', '.css', '.json', '.svg'].includes(ext0) && buf.length > 512;
    entry = { buf, gz: compressible ? gzipSync(buf) : null, mtimeMs: st.mtimeMs, size: st.size, etag: `"${st.size}-${st.mtimeMs}"` };
    fileCache.set(file, entry);
  }
  const ext = path.extname(file);
  const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.woff2':'font/woff2' }[ext] || 'application/octet-stream';
  const wantGz = !!entry.gz && (req.headers['accept-encoding'] || '').includes('gzip');
  const etag = wantGz ? entry.etag + '-gz' : entry.etag;
  const cacheControl = urlPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
  if ((req.headers['if-none-match'] || '').trim() === etag) {
    res.writeHead(304, { 'ETag': etag, 'Cache-Control': cacheControl });
    return res.end();
  }
  const body = wantGz ? entry.gz : entry.buf;
  const headers = { 'Content-Type': mime, 'ETag': etag, 'Cache-Control': cacheControl, 'Content-Length': body.length };
  if (entry.gz) headers['Vary'] = 'Accept-Encoding';
  if (wantGz) headers['Content-Encoding'] = 'gzip';
  res.writeHead(200, headers);
  res.end(body);
}
const httpServer = createServer(async (req, res) => {
  try {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, players: players.size, phase, mapId: currentMapId, timeLeft: Math.max(0, Math.round((phaseEndsAt - Date.now()) / 1000)) }));
    }
    let urlPath = decodeURIComponent(req.url.split('?')[0]);
    if (urlPath === '/') urlPath = '/index.html';
    const file = path.join(ROOT, 'dist', urlPath);
    const distDir = path.join(ROOT, 'dist');
    if (!(file === distDir || file.startsWith(distDir + path.sep)) || !existsSync(file)) {
      // Missing asset (has a file extension) → real 404; extensionless paths → SPA fallback
      if (path.extname(urlPath)) { res.writeHead(404); return res.end('not found'); }
      const idx = path.join(ROOT, 'dist', 'index.html');
      if (existsSync(idx)) return serveFile(req, res, idx, '/index.html');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<h1>Tombfall Arena</h1><p>Run <code>npm run dev</code> for the dev client, or <code>npm run build</code> then restart.</p>');
    }
    return serveFile(req, res, file, urlPath);
  } catch { res.writeHead(404); res.end('not found'); }
});
const io = new Server(httpServer, { cors: { origin: '*' } });

// ---------------- State ----------------
const players = new Map();       // id -> player (humans + bots)
let projectiles = [];
let projId = 0;
let phase = 'lobby';             // lobby | countdown | playing | ended
let phaseEndsAt = Date.now() + 10000;
let matchDuration = (() => { const v = Number(process.env.MATCH_DURATION); return Number.isFinite(v) && v >= 15 ? Math.min(3600, Math.trunc(v)) : 300; })(); // seconds (env override for demos/tests)
let matchStartAt = 0;
const pickups = [];
function resetPickupState() { pickups.length = 0; for (const p of pickupDefs) pickups.push({ ...p, active: true, respawnAt: 0 }); }
resetPickupState();
let currentMapId = mapMeta(process.env.MAP_ID || 'jungle').id; // MAP_ID env: map to start on
let mapIndex = 0;
let mapMode = 'rotation';        // 'rotation' | specific map id
let pendingMapSelection = null;  // queued during play, applied at next lobby
const globalEvents = [];         // drained each snapshot
const aliveList = [];            // scratch reused by tick's separation pass

const now = () => Date.now();
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function angDiff(a, b) {
  // modulo form (not a subtract loop): safe for arbitrarily large inputs — a while loop
  // on 1e308 never progresses in floating point and would freeze the event loop.
  let d = (a - b) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
  return Number.isFinite(d) ? d : 0;
}
function normAngle(a) {
  if (typeof a !== 'number' || !Number.isFinite(a)) return null;
  a = a % (2 * Math.PI);
  if (a > Math.PI) a -= 2 * Math.PI; else if (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

// ---------------- Nav graph (bots) ----------------
const nav = { nodes: [], index: new Map() };
function buildNavGraph() {
  nav.nodes.length = 0; nav.index.clear();
  const step = 120, key = (i, j) => i + ',' + j;
  const free = (x, y) => !collidesCircle(x, y, PLAYER_R + 2);
  for (let j = 0; j * step + 150 < WORLD_H; j++) for (let i = 0; i * step + 150 < WORLD_W; i++) {
    const x = 150 + i * step, y = 150 + j * step;
    if (pointBlocked(x, y, 20)) continue;
    const idx = nav.nodes.length;
    nav.nodes.push({ x, y, i, j, adj: [] });
    nav.index.set(key(i, j), idx);
  }
  for (const n of [...nav.nodes]) {
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      if (!di && !dj) continue;
      const m = nav.index.get(key(n.i + di, n.j + dj)); if (m === undefined) continue;
      const t = nav.nodes[m]; let ok = true;
      for (let s = 1; s <= 4; s++) { const f = s / 5; if (!free(n.x + (t.x - n.x) * f, n.y + (t.y - n.y) * f)) { ok = false; break; } }
      if (ok) n.adj.push(m);
    }
  }
  // Extra nodes: every pickup, spawn and gate portal. Grid-only graphs miss narrow
  // (90px) tomb gates, leaving interiors in disconnected components; explicit
  // portal/pickup nodes with sampled connections fix that.
  const segFree = (ax, ay, bx, by) => {
    const d = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(d / 20));
    for (let s = 1; s < n; s++) { const f = s / n; if (!free(ax + (bx - ax) * f, ay + (by - ay) * f)) return false; }
    return true;
  };
  const extras = [];
  const addExtra = (x, y) => {
    if (collidesCircle(x, y, PLAYER_R)) return;
    if (extras.some(e => Math.hypot(e.x - x, e.y - y) < 30)) return;
    extras.push({ x, y, i: -1, j: -1, adj: [] });
  };
  for (const p of pickupDefs) addExtra(p.x, p.y);
  for (const s of spawns) addExtra(s.x, s.y);
  for (const p of (getMapData()?.portals || [])) addExtra(p.x, p.y);
  const extraStart = nav.nodes.length;
  for (const e of extras) nav.nodes.push(e);
  for (let ei = 0; ei < extras.length; ei++) {
    const e = extras[ei], eIdx = extraStart + ei;
    for (let ni = 0; ni < nav.nodes.length; ni++) {
      if (ni === eIdx) continue;
      const nd = nav.nodes[ni];
      if (Math.hypot(nd.x - e.x, nd.y - e.y) > 360) continue;
      if (segFree(e.x, e.y, nd.x, nd.y)) { e.adj.push(ni); nd.adj.push(eIdx); }
    }
  }
  // drop isolated nodes (degree 0) and remap adjacency indices
  const remap = new Map();
  const kept = [];
  nav.nodes.forEach((n, i) => { if (n.adj.length) { remap.set(i, kept.length); kept.push(n); } });
  for (const n of kept) n.adj = n.adj.filter(a => remap.has(a)).map(a => remap.get(a));
  nav.nodes.length = 0; nav.nodes.push(...kept);
  nav.index.clear();
  kept.forEach((n, i) => { if (n.i >= 0) nav.index.set(key(n.i, n.j), i); });
  // precompute edge weights once (used by every findPath A* search)
  for (const n of nav.nodes) n.aw = n.adj.map(a => { const dx = nav.nodes[a].x - n.x, dy = nav.nodes[a].y - n.y; return Math.sqrt(dx * dx + dy * dy); });
}
buildNavGraph();
if (currentMapId !== 'jungle') loadMapGame(currentMapId); // startup map override (no players yet)
function nearestNode(x, y) {
  let best = 0, bd = 1e18;
  nav.nodes.forEach((n, i) => { const d = (n.x - x) ** 2 + (n.y - y) ** 2; if (d < bd) { bd = d; best = i; } });
  return best;
}
// A* over the nav graph with a binary heap. Same optimal paths as the old
// O(N^2) linear-scan Dijkstra, but ~N log N — bot retargets no longer spike
// the tick loop for milliseconds at a time.
function findPath(sx, sy, tx, ty) {
  const nodes = nav.nodes;
  const s = nearestNode(sx, sy), t = nearestNode(tx, ty);
  if (s === t) return [{ x: tx, y: ty }];
  const tn = nodes[t];
  const heur = (i) => { const dx = nodes[i].x - tn.x, dy = nodes[i].y - tn.y; return Math.sqrt(dx * dx + dy * dy); };
  const dist = new Float64Array(nodes.length).fill(Infinity);
  const prev = new Int32Array(nodes.length).fill(-1);
  dist[s] = 0;
  const heapN = [s], heapF = [heur(s)];
  const heapPush = (n, f) => {
    heapN.push(n); heapF.push(f);
    let i = heapN.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      const tn2 = heapN[p]; heapN[p] = heapN[i]; heapN[i] = tn2;
      const tf2 = heapF[p]; heapF[p] = heapF[i]; heapF[i] = tf2;
      i = p;
    }
  };
  const heapPop = () => {
    const topN = heapN[0], topF = heapF[0];
    const lastN = heapN.pop(), lastF = heapF.pop();
    if (heapN.length) {
      heapN[0] = lastN; heapF[0] = lastF;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < heapN.length && heapF[l] < heapF[m]) m = l;
        if (r < heapN.length && heapF[r] < heapF[m]) m = r;
        if (m === i) break;
        const tn2 = heapN[m]; heapN[m] = heapN[i]; heapN[i] = tn2;
        const tf2 = heapF[m]; heapF[m] = heapF[i]; heapF[i] = tf2;
        i = m;
      }
    }
    return [topN, topF];
  };
  while (heapN.length) {
    const [u, fu] = heapPop();
    if (fu > dist[u] + heur(u) + 1e-9) continue; // stale heap entry
    if (u === t) break;
    const un = nodes[u], gu = dist[u];
    for (let k = 0; k < un.adj.length; k++) {
      const v = un.adj[k];
      const nd = gu + un.aw[k];
      if (nd < dist[v] - 1e-9) { dist[v] = nd; prev[v] = u; heapPush(v, nd + heur(v)); }
    }
  }
  if (prev[t] < 0 && t !== s) return [{ x: tx, y: ty }];
  const path = []; let c = t;
  while (c !== -1) { path.push({ x: nodes[c].x, y: nodes[c].y }); c = prev[c]; }
  path.reverse(); path.push({ x: tx, y: ty });
  return path;
}

// ---------------- Players ----------------
let botSeq = 0;
function pickColor(prefer) {
  const used = new Set([...players.values()].map(p => p.color));
  if (prefer !== undefined && !used.has(prefer)) return prefer;
  for (let i = 0; i < COLORS.length; i++) if (!used.has(i)) return i;
  return Math.floor(rand(0, COLORS.length));
}
function resetInventory(p) {
  p.ammo = {}; for (const id of WEAPON_ORDER) p.ammo[id] = id === 'machete' ? Infinity : 0;
  p.current = 'machete'; p.equipAt = 0; p.nextShotAt = 0;
}
function spawnPlayer(p) {
  // pick the spawn farthest from living enemies (fair respawns)
  let best = spawns[0], bs = -1;
  for (const s of spawns) {
    let mind2 = Infinity;
    for (const o of players.values()) if (o !== p && o.alive) { const dx = o.x - s.x, dy = o.y - s.y; mind2 = Math.min(mind2, dx * dx + dy * dy); }
    const score = (mind2 === Infinity ? 1e6 : Math.sqrt(mind2)) + rand(0, 300);
    if (score > bs) { bs = score; best = s; }
  }
  p.x = best.x + rand(-24, 24); p.y = best.y + rand(-24, 24);
  p.hp = 100; p.alive = true; p.respawnAt = 0; p.invulnUntil = now() + 1500;
  p.kx = p.ky = 0; p.rollEndAt = 0; p.rollReadyAt = 0; p.shotSeq = 0; p.prevFiring = false;
  p.streak = 0; p.combo = 0; p.lastKillAt = 0; p.lastDamagedAt = 0;
  resetInventory(p);
  p.input = null; p.inputAt = 0; p.wantFire = false; p.wantRoll = false;
  p.aiPath = null; p.aiTarget = null; p.aiLastSeen = null; p.aiLastSeenAt = 0; p.aiNextThink = 0;
  p.aiBurstUntil = 0; p.aiPauseUntil = 0; p.aiStrafeUntil = 0;
}
function makePlayer(id, name, colorIdx, isBot) {
  const p = {
    id, name, color: colorIdx, isBot, socket: null,
    x: 0, y: 0, angle: 0, hp: 100, alive: false,
    kills: 0, deaths: 0, dmg: 0, shots: 0, hits: 0,
    input: null, moveVec: { x: 0, y: 0 }, wantFire: false, wantRoll: false,
    kx: 0, ky: 0, rollEndAt: 0, rollReadyAt: 0, invulnUntil: 0,
    shotSeq: 0, lastShotAt: 0, events: [], walkPhase: 0, speedNow: 0,
    aiPath: null, aiPathI: 0, aiTarget: null, aiNextThink: 0, aiStrafe: 1, aiStrafeUntil: 0,
    aiBurstUntil: 0, aiPauseUntil: 0, aiAimErr: 0, aiAimUntil: 0, aiLastSeen: null, aiLastSeenAt: 0,
    aiStuckAt: 0, aiStuckX: 0, aiStuckY: 0, lastMsgAt: 0, lastEmptyClick: 0, inputAt: 0, lastLobbyCfgAt: 0, lastStartAt: 0,
    skill: rand(0.5, 1),
  };
  spawnPlayer(p);
  players.set(id, p);
  return p;
}
function removeBot() {
  const bots = [...players.values()].filter(p => p.isBot);
  if (!bots.length) return false;
  const b = bots[bots.length - 1];
  players.delete(b.id);
  return true;
}
function ensureBots() {
  const humans = [...players.values()].filter(p => !p.isBot).length;
  const want = Math.max(0, MAX_PLAYERS - humans);
  const have = [...players.values()].filter(p => p.isBot).length;
  for (let i = have; i < want; i++) {
    const name = BOT_NAMES.find(n => ![...players.values()].some(p => p.name === n)) || ('Bot ' + (++botSeq));
    makePlayer('bot' + (++botSeq) + '_' + Math.floor(rand(0, 1e6)), name, pickColor(), true);
  }
}
function setWeapon(p, id) {
  if (!WEAPONS[id] || p.current === id) return;
  if (id !== 'machete' && !(p.ammo[id] > 0)) return;
  p.current = id;
  p.equipAt = now() + 160;
  p.nextShotAt = Math.max(p.nextShotAt, p.equipAt);
}
function event(p, e) { if (p && !p.isBot) p.events.push(e); }

// ---------------- Combat ----------------
function damage(victim, attacker, dmg, fromAngle, weaponId) {
  if (!victim.alive || victim.hp <= 0) return 0;
  if (now() < victim.invulnUntil) return 0;
  if (now() < victim.rollEndAt) return 0;               // dodge-roll i-frames
  const dealt = Math.min(dmg, victim.hp);
  victim.hp -= dealt;
  victim.lastDamagedAt = now();
  victim.kx += Math.cos(fromAngle) * (WEAPONS[weaponId]?.knock || 100) * 0.55;
  victim.ky += Math.sin(fromAngle) * (WEAPONS[weaponId]?.knock || 100) * 0.55;
  if (attacker && attacker !== victim) {
    attacker.dmg += dealt;
    if (attacker.hits < attacker.shots) attacker.hits++; // keep raw accuracy ≤100% (pierce/splash multi-hits)
    event(attacker, { type: 'hitmarker', dmg: Math.round(dealt), killed: victim.hp <= 0, weapon: weaponId });
  }
  event(victim, { type: 'damaged', dmg: Math.round(dealt), fromAngle, weapon: weaponId, attacker: attacker ? attacker.name : null });
  if (victim.hp <= 0) killPlayer(victim, attacker, weaponId);
  return dealt;
}
function killPlayer(victim, attacker, weaponId) {
  victim.alive = false; victim.hp = 0; victim.deaths++;
  victim.respawnAt = now() + 2500; victim.streak = 0;
  const t = now();
  let combo = 0, streakEnd = false;
  if (attacker && attacker !== victim) {
    attacker.kills++; attacker.streak++;
    combo = (t - attacker.lastKillAt < 4000) ? attacker.combo + 1 : 1;
    attacker.combo = combo; attacker.lastKillAt = t;
    event(attacker, { type: 'kill', weapon: weaponId, combo, victim: victim.name, streak: attacker.streak });
  }
  globalEvents.push({ type: 'kill', killer: attacker ? attacker.name : 'World', killerColor: attacker ? attacker.color : -1,
    victim: victim.name, victimColor: victim.color, weapon: weaponId, x: victim.x, y: victim.y });
  event(victim, { type: 'death', killer: attacker ? attacker.name : null, weapon: weaponId });
  void victim; void combo; void streakEnd;
}
function explode(x, y, owner, weaponId) {
  const wp = WEAPONS[weaponId];
  globalEvents.push({ type: 'explosion', x, y, r: wp.splash });
  for (const p of players.values()) {
    if (!p.alive) continue;
    const dx = p.x - x, dy = p.y - y, d2 = dx * dx + dy * dy, lim = wp.splash + PLAYER_R;
    if (d2 > lim * lim) continue;
    const d = Math.sqrt(d2);
    if (!hasLOS(x, y, p.x, p.y) && d > 60) continue;
    const fall = Math.max(0.25, 1 - (d / (wp.splash + PLAYER_R)) * 0.75);
    const isOwner = p === owner;
    const dmg = wp.splashDmg * fall * (isOwner ? 0.5 : 1);
    damage(p, isOwner ? null : owner, dmg, Math.atan2(p.y - y, p.x - x), weaponId);
  }
}
function tryFire(p) {
  const t = now();
  if (phase !== 'playing' || !p.alive || t < p.nextShotAt || t < p.equipAt || t < p.rollEndAt) return; // no firing mid-roll
  const wp = WEAPONS[p.current];
  if (wp.id !== 'machete') {
    if (!(p.ammo[wp.id] > 0)) {
      if (t - p.lastEmptyClick > 280) { p.lastEmptyClick = t; event(p, { type: 'empty' }); }
      if (p.current !== 'machete') setWeapon(p, 'machete');
      return;
    }
    p.ammo[wp.id]--;
  }
  p.nextShotAt = t + 1000 / wp.fireRate;
  p.lastShotAt = t;
  p.shotSeq++;
  p.invulnUntil = 0; // shooting drops spawn protection
  p.shots += wp.pellets;

  if (wp.melee) {
    globalEvents.push({ type: 'swing', id: p.id, x: p.x, y: p.y, angle: p.angle, weapon: wp.id });
    for (const o of players.values()) {
      if (o === p || !o.alive) continue;
      const mdx = o.x - p.x, mdy = o.y - p.y, mr = wp.range + PLAYER_R + 10;
      if (mdx * mdx + mdy * mdy > mr * mr) continue;
      const ang = Math.atan2(o.y - p.y, o.x - p.x);
      if (Math.abs(angDiff(ang, p.angle)) > wp.arc / 2 + 0.35) continue;
      if (!hasLOS(p.x, p.y, o.x, o.y)) continue; // solid walls block melee too (low walls don't, matching bullets)
      damage(o, p, wp.dmg, ang, wp.id);
    }
    return;
  }
  for (let i = 0; i < wp.pellets; i++) {
    const a = p.angle + (Math.random() + Math.random() - 1) * wp.spread * (wp.pellets > 1 ? 2 : 1);
    projectiles.push({
      id: ++projId, owner: p.id, weapon: wp.id,
      x: p.x + Math.cos(p.angle) * 26, y: p.y + Math.sin(p.angle) * 26,
      vx: Math.cos(a) * wp.speed, vy: Math.sin(a) * wp.speed, speed: wp.speed,
      travelled: 0, range: wp.range, dmg: wp.dmg, born: t,
      pierce: !!wp.pierce, explosive: !!wp.explosive, hitIds: new Set([p.id]),
    });
  }
  if (wp.id !== 'machete' && p.ammo[wp.id] <= 0 && p.current !== 'machete') {
    // auto-fallback after the shot that empties the weapon
    setTimeout(() => { if (p.alive && p.current === wp.id && !(p.ammo[wp.id] > 0)) setWeapon(p, 'machete'); }, 60);
  }
}
function stepProjectiles(dt) {
  const subs = 3, sdt = dt / subs;
  for (let s = 0; s < subs; s++) {
    for (const pr of projectiles) {
      if (pr.dead) continue;
      pr.x += pr.vx * sdt; pr.y += pr.vy * sdt;
      pr.travelled += pr.speed * sdt;
      if (pr.travelled >= pr.range) { pr.dead = true; if (pr.explosive) explode(pr.x, pr.y, players.get(pr.owner), pr.weapon); continue; }
      if (pointInSolid(pr.x, pr.y)) {
        pr.dead = true;
        globalEvents.push({ type: 'impact', x: pr.x, y: pr.y, weapon: pr.weapon });
        if (pr.explosive) explode(pr.x, pr.y, players.get(pr.owner), pr.weapon);
        continue;
      }
      const owner = players.get(pr.owner);
      for (const p of players.values()) {
        if (!p.alive || pr.hitIds.has(p.id)) continue;
        const pdx = p.x - pr.x, pdy = p.y - pr.y;
        if (pdx * pdx + pdy * pdy > (PLAYER_R + 3) * (PLAYER_R + 3)) continue;
        pr.hitIds.add(p.id);
        const wp = WEAPONS[pr.weapon];
        let dmg = pr.dmg;
        if (wp.falloff) dmg *= (1 - (pr.travelled / pr.range) * (1 - wp.falloff));
        if (pr.explosive) { explode(pr.x, pr.y, owner, pr.weapon); pr.dead = true; break; }
        damage(p, owner, dmg, Math.atan2(pr.vy, pr.vx), pr.weapon);
        if (!pr.pierce) { pr.dead = true; break; }
      }
    }
  }
  projectiles = projectiles.filter(p => !p.dead);
}

// ---------------- Pickups ----------------
function applyPickups(p) {
  if (!p.alive) return;
  for (const pk of pickups) {
    if (!pk.active) continue;
    const radius = pk.kind === 'herb' ? 42 : 50;
    const dx = p.x - pk.x, dy = p.y - pk.y;
    if (dx * dx + dy * dy > radius * radius) continue;
    if (pk.kind === 'herb') {
      if (p.hp >= 100) continue;
      p.hp = Math.min(100, p.hp + 40);
      pk.active = false; pk.respawnAt = now() + pk.respawn * 1000;
      event(p, { type: 'pickup', kind: 'herb' });
      globalEvents.push({ type: 'pickupFx', x: pk.x, y: pk.y, kind: 'herb', weapon: null, by: p.color });
    } else {
      const wp = WEAPONS[pk.weapon];
      if ((p.ammo[pk.weapon] || 0) >= wp.maxReserve) continue; // already full — leave the pickup for someone else
      const ownedBefore = p.ammo[pk.weapon] > 0;
      p.ammo[pk.weapon] = Math.min(wp.maxReserve, (p.ammo[pk.weapon] || 0) + wp.perPickup);
      pk.active = false; pk.respawnAt = now() + pk.respawn * 1000;
      event(p, { type: 'pickup', kind: 'weapon', weapon: pk.weapon, fresh: !ownedBefore });
      globalEvents.push({ type: 'pickupFx', x: pk.x, y: pk.y, kind: 'weapon', weapon: pk.weapon, by: p.color });
      if (!ownedBefore || p.current === 'machete' || pk.weapon === 'sunrifle') setWeapon(p, pk.weapon);
    }
  }
}

// ---------------- Bot AI ----------------
function bestWeaponFor(p, dist) {
  const has = (id) => p.ammo[id] > 0;
  if (dist < 200 && has('blunderbuss')) return 'blunderbuss';
  if (dist < 150 && has('smg')) return 'smg';
  if (has('sunrifle')) return 'sunrifle';
  if (has('crossbow')) return 'crossbow';
  if (has('flintlock')) return 'flintlock';
  if (has('smg')) return 'smg';
  if (has('blowgun')) return 'blowgun';
  return 'machete';
}
function botThink(p) {
  const t = now();
  // --- perception
  let enemy = null, ed2 = 820 * 820;
  for (const o of players.values()) {
    if (o === p || !o.alive) continue;
    const dx = o.x - p.x, dy = o.y - p.y, d2 = dx * dx + dy * dy;
    if (d2 < ed2 && hasLOS(p.x, p.y, o.x, o.y)) { enemy = o; ed2 = d2; }
  }
  const ed = enemy ? Math.sqrt(ed2) : Infinity;
  if (enemy) {
    if (p.aiLastSeen) { p.aiLastSeen.x = enemy.x; p.aiLastSeen.y = enemy.y; }
    else p.aiLastSeen = { x: enemy.x, y: enemy.y };
    p.aiLastSeenAt = t;
  }

  // stuck detection
  if (t - p.aiStuckAt > 900) {
    const sdx = p.x - p.aiStuckX, sdy = p.y - p.aiStuckY;
    if (sdx * sdx + sdy * sdy < 26 * 26 && (p.moveVec.x || p.moveVec.y)) {
      p.aiPath = null; p.aiTarget = null;
      p.aiStrafe *= -1; p.aiStrafeUntil = t + 900; // combat: reverse strafe to slide around whatever blocks us (low wall/tree)
    }
    p.aiStuckAt = t; p.aiStuckX = p.x; p.aiStuckY = p.y;
  }

  if (enemy) {
    p.aiTarget = null;
    const wid = bestWeaponFor(p, ed);
    if (p.current !== wid) setWeapon(p, wid);
    const wp = WEAPONS[p.current];
    const ideal = wp.melee ? 46 : p.current === 'blunderbuss' ? 170 : p.current === 'smg' ? 250
      : p.current === 'sunrifle' ? 400 : p.current === 'crossbow' ? 480 : p.current === 'flintlock' ? 430 : 330;
    const ang = Math.atan2(enemy.y - p.y, enemy.x - p.x);
    let mx = 0, my = 0;
    if (ed > ideal + 40) { mx += Math.cos(ang); my += Math.sin(ang); }
    else if (ed < ideal - 40) { mx -= Math.cos(ang) * 0.8; my -= Math.sin(ang) * 0.8; }
    if (t > p.aiStrafeUntil) { p.aiStrafe = Math.random() < 0.5 ? -1 : 1; p.aiStrafeUntil = t + rand(600, 1600); }
    mx += -Math.sin(ang) * p.aiStrafe * 0.9; my += Math.cos(ang) * p.aiStrafe * 0.9;
    const L = Math.sqrt(mx * mx + my * my) || 1;
    p.moveVec.x = mx / L; p.moveVec.y = my / L;
    // aim with skill-based error, refreshed periodically; lead a little
    if (t > p.aiAimUntil) { p.aiAimErr = (Math.random() + Math.random() - 1) * (0.16 - p.skill * 0.1); p.aiAimUntil = t + rand(250, 550); }
    const lead = ed / 900 * 0.45 * p.skill;
    const tx = enemy.x + (enemy.moveVec?.x || 0) * lead * 60, ty = enemy.y + (enemy.moveVec?.y || 0) * lead * 60;
    p.angle = Math.atan2(ty - p.y, tx - p.x) + p.aiAimErr;
    // burst fire discipline
    if (t > p.aiPauseUntil && t > p.aiBurstUntil) { p.aiBurstUntil = t + rand(350, 1100); p.aiPauseUntil = p.aiBurstUntil + rand(150, 600); }
    p.wantFire = phase === 'playing' && t < p.aiBurstUntil;
    // panic roll when recently hurt
    if (t - p.lastDamagedAt < 350 && Math.random() < 0.012) p.wantRoll = true;
    return;
  }
  p.wantFire = false;

  // --- pick a destination (retarget ~0.8s or on arrival)
  const ndx = p.aiTarget ? p.x - p.aiTarget.x : 0, ndy = p.aiTarget ? p.y - p.aiTarget.y : 0;
  const needPath = !p.aiPath || !p.aiTarget || (ndx * ndx + ndy * ndy < 44 * 44);
  if (needPath && t > p.aiNextThink) {
    p.aiNextThink = t + 700;
    let target = null;
    const distTo = (x, y) => { const dx = p.x - x, dy = p.y - y; return Math.sqrt(dx * dx + dy * dy); };
    if (p.hp < 45) {
      const herbs = pickups.filter(k => k.kind === 'herb' && k.active).sort((a, b) => distTo(a.x, a.y) - distTo(b.x, b.y));
      if (herbs[0]) target = herbs[0];
    }
    if (!target) {
      const act = pickups.filter(k => k.kind === 'weapon' && k.active).map(k => {
        let score = distTo(k.x, k.y);
        if (!(p.ammo[k.weapon] > 0)) score *= 0.45;                    // prefer new weapons
        if (k.weapon === 'sunrifle') score *= 0.75;
        if ((p.ammo[k.weapon] || 0) < WEAPONS[k.weapon].perPickup * 0.6) score *= 0.7;
        return { k, score };
      }).sort((a, b) => a.score - b.score);
      if (act[0] && (Math.random() < 0.8 || !(p.ammo[p.current] > 0))) target = act[0].k;
    }
    if (!target) {
      // wander: map centre, spawns, weapon spots, or a random point (all map-relative)
      const spots = [
        { x: WORLD_W / 2, y: WORLD_H / 2 },
        ...spawns,
        ...pickupDefs.filter(k => k.kind === 'weapon').map(k => ({ x: k.x, y: k.y })),
        { x: rand(220, WORLD_W - 220), y: rand(220, WORLD_H - 220) },
      ];
      target = spots[Math.floor(rand(0, spots.length))];
    }
    p.aiTarget = target;
    p.aiPath = findPath(p.x, p.y, target.x, target.y);
    p.aiPathI = 0;
  }
  // follow path
  if (p.aiPath && p.aiPath.length) {
    while (p.aiPathI < p.aiPath.length - 1) {
      const wn = p.aiPath[p.aiPathI], wdx = p.x - wn.x, wdy = p.y - wn.y;
      if (wdx * wdx + wdy * wdy >= 30 * 30) break;
      p.aiPathI++;
    }
    const node = p.aiPath[Math.min(p.aiPathI, p.aiPath.length - 1)];
    const a = Math.atan2(node.y - p.y, node.x - p.x);
    p.moveVec.x = Math.cos(a); p.moveVec.y = Math.sin(a);
    p.angle = a + Math.sin(t / 700) * 0.35; // scanning
    if (p.aiLastSeen && t - p.aiLastSeenAt < 1500) {
      p.angle = Math.atan2(p.aiLastSeen.y - p.y, p.aiLastSeen.x - p.x);
    }
  } else if (p.aiTarget) {
    const a = Math.atan2(p.aiTarget.y - p.y, p.aiTarget.x - p.x);
    p.moveVec.x = Math.cos(a); p.moveVec.y = Math.sin(a); p.angle = a;
  } else { p.moveVec.x = 0; p.moveVec.y = 0; }
}

// ---------------- Match flow ----------------
function leaderboard() {
  return [...players.values()]
    .map(p => ({ id: p.id, name: p.name, color: p.color, isBot: p.isBot, kills: p.kills, deaths: p.deaths,
                 dmg: Math.round(p.dmg), accuracy: p.shots ? Math.min(100, Math.round(p.hits / p.shots * 100)) : 0 }))
    .sort((a, b) => b.kills - a.kills || b.dmg - a.dmg || a.deaths - b.deaths);
}
function loadMapGame(id) {
  const meta = mapMeta(id);
  loadMap(meta.id);
  currentMapId = meta.id;
  mapIndex = MAP_LIST.findIndex(m => m.id === meta.id);
  resetPickupState();
  buildNavGraph();
  projectiles = [];
  for (const p of players.values()) { p.kills = p.deaths = p.dmg = p.shots = p.hits = 0; spawnPlayer(p); }
  io.emit('mapChange', { mapId: meta.id, name: meta.name, sub: meta.sub, symmetry: meta.symmetry, width: meta.width, height: meta.height });
  io.emit('announce', { text: meta.name.toUpperCase(), sub: `${meta.width}×${meta.height} · ${meta.symmetry}` });
}
function emitLobbyInfo() {
  io.emit('lobbyInfo', { players: players.size, humans: [...players.values()].filter(x => !x.isBot).length,
    phase, matchDuration, mapId: currentMapId, mapMode, pendingMap: pendingMapSelection });
}
function resetMatch() {
  projectiles = [];
  resetPickupState();
  for (const p of players.values()) { p.kills = p.deaths = p.dmg = p.shots = p.hits = 0; spawnPlayer(p); }
}
// Advance to the next map: explicit queued pick wins, otherwise rotation advances.
function advanceMap() {
  let nextId;
  const queued = pendingMapSelection; pendingMapSelection = null;
  if (queued && queued !== 'rotation') nextId = queued;
  else if (queued === 'rotation' || mapMode === 'rotation') nextId = MAP_LIST[(mapIndex + 1) % MAP_LIST.length].id;
  else nextId = mapMode;
  if (queued) mapMode = queued; // queued pick becomes the mode, so mapMode/mapId stay consistent next cycle
  loadMapGame(nextId);
}
function setPhase(next, ms) {
  phase = next; phaseEndsAt = now() + ms;
  io.emit('phase', { phase, timeLeft: Math.round(ms / 1000), matchDuration });
}
setInterval(() => {
  const t = now();
  if (phase === 'lobby' && t >= phaseEndsAt) {
    // Hold in the lobby while nobody is here — a fresh server must not auto-start
    // before the first explorer arrives. The timer (re)arms when a human joins.
    if ([...players.values()].some(p => !p.isBot)) { resetMatch(); setPhase('countdown', 3000); }
  }
  else if (phase === 'countdown' && t >= phaseEndsAt) { matchStartAt = t; setPhase('playing', matchDuration * 1000); io.emit('announce', { text: 'FIGHT!', sub: 'First blood wins glory — top 3 take the crown' }); }
  else if (phase === 'playing' && t >= phaseEndsAt) {
    projectiles = [];
    const board = leaderboard();
    io.emit('matchEnd', { leaderboard: board, duration: matchDuration });
    setPhase('ended', 18000);
  }
  else if (phase === 'ended' && t >= phaseEndsAt) {
    advanceMap();
    setPhase('lobby', 14000);
    emitLobbyInfo();
  }
}, 250);

// ---------------- Simulation tick ----------------
function tick(dt) {
  const t = now();
  for (const pk of pickups) if (!pk.active && t >= pk.respawnAt) { pk.active = true; globalEvents.push({ type: 'pickupSpawn', x: pk.x, y: pk.y, kind: pk.kind, weapon: pk.weapon }); }

  for (const p of players.values()) {
    if (!p.alive) {
      if (t >= p.respawnAt && (phase === 'playing' || phase === 'countdown')) spawnPlayer(p);
      continue;
    }
    if (p.isBot) botThink(p);
    else if (p.input && t - p.inputAt < 300) { // stale input (>300ms silent) is ignored: frozen clients stop moving/firing
      const inp = p.input;
      let { x: mx, y: my } = inp;
      const L = Math.sqrt(mx * mx + my * my); if (L > 1) { mx /= L; my /= L; }
      p.moveVec.x = mx; p.moveVec.y = my;
      if (typeof inp.aim === 'number') p.angle = inp.aim;
      p.wantFire = !!inp.firing;
      if (inp.roll) { p.wantRoll = true; inp.roll = false; } // consume: stored input must not re-trigger next tick
      if (inp.slot) { const id = WEAPON_ORDER[inp.slot - 1]; if (id) setWeapon(p, id); inp.slot = 0; }
    } else if (!p.isBot) {
      p.moveVec.x = 0; p.moveVec.y = 0; p.wantFire = false;
    }
    // roll
    if (p.wantRoll && t >= p.rollReadyAt && !(t < p.rollEndAt)) {
      const mv = p.moveVec, L = Math.sqrt(mv.x * mv.x + mv.y * mv.y);
      if (L > 0.1) { p.rollDx = mv.x / L; p.rollDy = mv.y / L; }
      else { p.rollDx = Math.cos(p.angle); p.rollDy = Math.sin(p.angle); }
      p.rollEndAt = t + 280; p.rollReadyAt = t + 1700;
      globalEvents.push({ type: 'roll', id: p.id });
    }
    p.wantRoll = false;
    // movement (+knockback decay)
    let vx, vy;
    if (t < p.rollEndAt) { vx = p.rollDx * ROLL_SPEED; vy = p.rollDy * ROLL_SPEED; p.speedNow = ROLL_SPEED; }
    else {
      const slow = p.wantFire && !WEAPONS[p.current].melee ? 0.88 : 1;
      vx = p.moveVec.x * SPEED * slow; vy = p.moveVec.y * SPEED * slow;
      p.speedNow = Math.sqrt(vx * vx + vy * vy);
    }
    const ox = p.x, oy = p.y;
    moveCircle(p, vx * dt + p.kx * dt, vy * dt + p.ky * dt, PLAYER_R);
    const kdecay = Math.max(0, 1 - 7 * dt); p.kx *= kdecay; p.ky *= kdecay;
    const mdx = p.x - ox, mdy = p.y - oy;
    p.walkPhase += Math.sqrt(mdx * mdx + mdy * mdy) * 0.09;
    // firing handles semi-auto edge
    const wp = WEAPONS[p.current];
    const fireHeld = p.wantFire;
    // humans: semi-auto needs a fresh click; bots: fire on cooldown during bursts
    const trigger = (wp.auto || p.isBot) ? fireHeld : (fireHeld && !p.prevFiring);
    if (trigger) tryFire(p);
    else if (fireHeld && !wp.auto && !p.isBot && t >= p.nextShotAt && !(p.ammo[p.current] > 0)) tryFire(p); // empty click feedback
    p.prevFiring = fireHeld;
    applyPickups(p);
  }
  // soft player separation
  const list = aliveList;
  list.length = 0;
  for (const p of players.values()) if (p.alive) list.push(p);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
    if (d2 > 0.0001 && d2 < 32 * 32) {
      const d = Math.sqrt(d2);
      const push = (32 - d) / 2, ux = dx / d, uy = dy / d;
      if (!collidesCircle(a.x - ux * push, a.y - uy * push, PLAYER_R)) { a.x -= ux * push; a.y -= uy * push; }
      if (!collidesCircle(b.x + ux * push, b.y + uy * push, PLAYER_R)) { b.x += ux * push; b.y += uy * push; }
    }
  }
  if (phase === 'playing') stepProjectiles(dt);
}
setInterval(() => tick(TICK / 1000), TICK);
// bot semi-auto fix: bots toggle wantFire by burst; ensure trigger re-arms by clearing prevFiring when burst pauses happen in botThink via wantFire=false ticks.

// ---------------- Snapshots ----------------
function buildSnapshot() {
  const t = now();
  const snapPlayers = [];
  for (const p of players.values()) snapPlayers.push({
      id: p.id, name: p.name, color: p.color, isBot: p.isBot,
      x: Math.round(p.x), y: Math.round(p.y), angle: Math.round(p.angle * 1000) / 1000,
      hp: Math.max(0, Math.round(p.hp)), alive: p.alive,
      weapon: p.current, shotSeq: p.shotSeq, firing: p.wantFire && p.alive,
      rolling: t < p.rollEndAt, invuln: t < p.invulnUntil && p.alive,
      walkPhase: Math.round(p.walkPhase * 100) / 100, speedNow: Math.round(p.speedNow),
      kills: p.kills, deaths: p.deaths, respawnIn: p.alive ? 0 : Math.max(0, Math.ceil((p.respawnAt - t) / 1000)),
      streak: p.streak, dmg: Math.round(p.dmg), shots: p.shots, hits: p.hits,
    });
  return {
    t, phase, timeLeft: Math.max(0, Math.round((phaseEndsAt - t) / 1000)), matchDuration, mapId: currentMapId,
    players: snapPlayers,
    projectiles: projectiles.map(pr => ({ id: pr.id, x: Math.round(pr.x), y: Math.round(pr.y), weapon: pr.weapon, owner: pr.owner, explosive: pr.explosive, vx: Math.round(pr.vx), vy: Math.round(pr.vy) })),
    pickups: pickups.map(pk => ({ id: pk.id, x: pk.x, y: pk.y, kind: pk.kind, weapon: pk.weapon, active: pk.active, respawnIn: pk.active ? 0 : Math.max(0, Math.round((pk.respawnAt - t) / 1000)) })),
    events: globalEvents.splice(0, globalEvents.length),
  };
}
setInterval(() => {
  const snap = buildSnapshot();
  for (const p of players.values()) {
    if (!p.socket) { p.events.length = 0; continue; }
    const inv = {};
    for (const id of WEAPON_ORDER) inv[id] = id === 'machete' ? -1 : Math.max(0, Math.min(9999, p.ammo[id] || 0));
    p.socket.emit('snapshot', { ...snap, you: { id: p.id, inv, weapon: p.current, events: p.events.splice(0, p.events.length) } });
  }
}, SNAP);

// ---------------- Networking ----------------
const sanitize = (s, n) => String(s || '').replace(/[<>\n\r]/g, '').trim().slice(0, n);
io.on('connection', (socket) => {
  const name = sanitize(socket.handshake.auth?.name || socket.handshake.query?.name, 16) || ('Explorer' + Math.floor(rand(100, 999)));
  const prefRaw = Number(socket.handshake.auth?.color);
  const prefColor = Number.isInteger(prefRaw) && prefRaw >= 0 && prefRaw < COLORS.length ? prefRaw : undefined;
  // humans take priority over bots
  while (players.size >= MAX_PLAYERS && !removeBot()) break;
  if (players.size >= MAX_PLAYERS) {
    socket.emit('toast', '🏺 The tomb is full (8 explorers) — try again in a moment');
    socket.disconnect(true);
    return;
  }
  // if a bot holds the human's preferred colour, hand the bot a different one
  if (Number.isFinite(prefColor)) {
    const holder = [...players.values()].find(p => p.isBot && p.color === prefColor);
    if (holder) {
      const used = new Set([...players.values()].map(p => p.color));
      for (let i = 0; i < COLORS.length; i++) if (!used.has(i) || i === prefColor) { if (!used.has(i)) { holder.color = i; break; } }
    }
  }
  const p = makePlayer(socket.id, name, pickColor(prefColor), false);
  p.socket = socket;
  // First explorer in a held lobby arms the short auto-start grace timer (manual start still instant).
  if (phase === 'lobby' && phaseEndsAt < now()) phaseEndsAt = now() + 10000;
  socket.emit('welcome', { id: p.id, color: p.color, phase, timeLeft: Math.max(0, Math.round((phaseEndsAt - now()) / 1000)), matchDuration, colors: COLORS.length, mapId: currentMapId, mapMode, pendingMap: pendingMapSelection });
  io.emit('announce', { text: '', sub: '', join: name + ' entered the tomb' });
  emitLobbyInfo();

  socket.on('input', (inp) => {
    if (!inp || typeof inp !== 'object') return;
    // slot 0 = "no switch requested" (sent on almost every packet). Only 1..7 is a real switch —
    // clamping 0 into 1..7 made every packet force-switch to slot 1 (the machete).
    const slotRaw = Math.trunc(Number(inp.slot) || 0);
    const aimNorm = normAngle(inp.aim); // normalized to [-π, π]; rejects NaN/huge values that could freeze angDiff
    p.input = {
      x: clamp(Number(inp.x) || 0, -1, 1), y: clamp(Number(inp.y) || 0, -1, 1),
      aim: aimNorm !== null ? aimNorm : p.angle,
      firing: !!inp.firing, roll: !!inp.roll,
      slot: slotRaw >= 1 && slotRaw <= 7 ? slotRaw : 0,
    };
    p.inputAt = now();
  });
  // Manual start: skip the lobby wait, or skip the podium wait straight to the next map.
  socket.on('startMatch', () => {
    const t = now();
    if (t - p.lastStartAt < 900) return;
    p.lastStartAt = t;
    if (phase === 'lobby') {
      resetMatch();
      setPhase('countdown', 3000);
      socket.emit('toast', '▶ Match starting…');
    } else if (phase === 'ended') {
      advanceMap();
      resetMatch();
      setPhase('countdown', 3000);
      emitLobbyInfo();
    }
  });
  socket.on('chat', (text) => {
    const t = now();
    if (t - p.lastMsgAt < 900) return;
    const msg = sanitize(text, 120); if (!msg) return;
    p.lastMsgAt = t;
    io.emit('chat', { id: p.id, name: p.name, color: p.color, text: msg });
  });
  socket.on('lobbyConfig', (cfg) => {
    const t = now();
    if (t - p.lastLobbyCfgAt < 900) return; // rate-limit: map flips rebuild nav graph + respawn everyone
    p.lastLobbyCfgAt = t;
    const d = Number(cfg?.duration);
    if ([180, 300, 480].includes(d) && (phase === 'lobby' || phase === 'ended')) {
      matchDuration = d;
      emitLobbyInfo();
      socket.emit('toast', 'Match length set to ' + (d / 60) + ' min');
    }
    if (cfg?.mapId !== undefined) {
      const val = String(cfg.mapId);
      if (val === 'rotation' || MAP_LIST.some(m => m.id === val)) {
        if (phase === 'lobby') {
          mapMode = val; pendingMapSelection = null;
          if (val !== 'rotation' && val !== currentMapId) {
            loadMapGame(val);
            socket.emit('toast', '🗺️ New map loaded: ' + mapMeta(val).name);
          } else {
            socket.emit('toast', val === 'rotation' ? '🗺️ Map rotation on — next map at the next lobby' : '🗺️ Map set: ' + mapMeta(val).name);
          }
          emitLobbyInfo();
        } else {
          pendingMapSelection = val;
          socket.emit('toast', val === 'rotation' ? '🗺️ Map rotation applies from the next lobby' : '🗺️ ' + mapMeta(val).name + ' applies from the next lobby');
          emitLobbyInfo();
        }
      }
    }
  });
  socket.on('disconnect', () => {
    players.delete(p.id);
    setTimeout(ensureBots, 800);
    io.emit('chat', { id: null, name: 'Tombfall', color: -1, text: p.name + ' left the expedition' });
  });
});

ensureBots();
httpServer.listen(PORT, () => {
  console.log(`🏺 Tombfall Arena server on http://localhost:${PORT}  (phase=${phase}, map=${mapMeta(currentMapId).name} ${WORLD_W}×${WORLD_H}, bots=${[...players.values()].filter(p=>p.isBot).length})`);
});
