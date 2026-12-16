# 🏺 Tombfall Arena — Jungle Deathmatch

A 2D multiplayer pixel-art arena shooter for the browser. Explorers drop into a
jungle-and-tomb battleground, loot 6 weapons scattered through the ruins, and
fight a timed deathmatch. When the timer ends, the **top 3 take the podium**.

Everything is procedural — pixel sprites, ground texture, lighting and sound
are all generated at runtime in code. There are no art or audio assets to load.

## Run it

```bash
npm install
npm run dev        # Vite client on :5173 + game server on :3000 (hot reload)
```

Open <http://localhost:5173> in your browser (a second tab = a second player).

Production build (the game server then serves the client itself):

```bash
npm run build
npm run server     # http://localhost:3000
```

Useful env vars for the server: `PORT` (default 3000), `MATCH_DURATION`
(seconds, e.g. `MATCH_DURATION=60` for short demos; default 300), `MAP_ID`
(map to start on: `jungle`, `ember`, `frost`, `oasis`; default `jungle`).

Bots automatically fill the arena up to 8 explorers, so the game is fully
playable solo — and bots step aside as real players join.

## Play with friends

One person hosts the server (the `npm run build && npm run server` steps
above); everyone else just opens the link in a browser — nothing to install.
Matches start automatically and lobby → fight → podium loops forever, and
friends can drop in mid-match.

- **Same Wi-Fi:** share `http://<your-lan-ip>:3000` (e.g. `192.168.1.42`),
  or run `npm run dev:lan` and share `http://<your-lan-ip>:5173`.
- **Over the internet (recommended):** put everyone on a private VPN such as
  [Tailscale](https://tailscale.com) and share `http://<host-vpn-ip>:3000` —
  no router settings needed, works behind CGNAT.
- **No VPN:** port-forward TCP 3000 on your router and share
  `http://<public-ip>:3000`, run a tunnel (`cloudflared tunnel --url
  http://localhost:3000` or `ngrok http 3000`), or put the production server
  on a VPS. Always share the production server (port 3000), never the Vite
  dev URL (port 5173).

Full step-by-step instructions, firewall notes, and troubleshooting:
[`docs/HOSTING.md`](docs/HOSTING.md).

## How to play

| Input | Action |
|---|---|
| `WASD` / arrows | Move |
| Mouse | Aim · hold click to fire |
| `F` or hold `Shift` | Fire — LMB alternative (touchpads) |
| `X` | Toggle auto-fire on/off (aim freely with a touchpad) |
| `1–7`, wheel, `Q` | Switch weapon (wheel/Q cycle only through owned weapons) |
| `Space` | Dodge roll (brief invulnerability, ~1.7 s cooldown) |
| `T` / `Enter` | Chat |
| `Tab` | Standings |
| `M` | Mute |

Touchpad tip: tap `X` once and your weapon keeps firing while you aim with the
pad hand (semi-auto weapons pulse per shot); tap `X` again to stop. Auto-fire
also switches itself off when you die.

**Death costs you everything but your machete.** Weapons you looted are gone,
so the loop is: loot → hunt → don't die. Matches last 3, 5 or 8 minutes
(pickable in the lobby between rounds); at the end everyone sees the podium —
1st, 2nd, 3rd — plus the full leaderboard with kills, deaths, damage and
accuracy. The next match starts automatically.

## Maps

Four maps, each with its own theme, lighting mood and layout. By default the
arena **rotates**: every match plays on the next map in the queue. From the
menu (or during the lobby) anyone can pick the next map — a specific one or
🔄 Rotation — and it applies from the next lobby. Every map follows the same
loot logic: centre fortress holds the explosive **Sunfire Rifle**, vaults/tombs
hold the Crossbow and Blunderbuss, edge structures hold the SMG and Flintlock,
and Blowguns + healing herbs sit in the open. Low walls block movement but not
bullets; solid walls block both; vegetation trunks block movement only.

| Map | Size | Symmetry | Character |
|---|---|---|---|
| 🌴 Sunken Jungle Temple | 3200×2400 | Rotational (180°) | The original: central Sun Temple, 4 corner tombs, ponds and groves. Every power spot has an exact rotated twin. |
| 🌋 Ember Caldera | 4096×2816 | Asymmetric | Volcanic ash fields, glowing lava pools, charred trees. Off-centre caldera fort (Sunfire), NE crystal vault (Crossbow), SW ash vault (Blunderbuss), forge + bazaar rings. |
| ❄️ Frostfall Tomb | 3840×2560 | Mirror (left↔right) | Snowy vaults with frozen ponds and snow pines. Central ice temple with only N/S gates, mirrored tomb wings (Crossbows), shrines north (SMG) / south (Flintlock). |
| 🏜️ Shifting Oasis | 4608×3072 | Asymmetric | Biggest map: dunes, three oasis springs, palms. Central market fort (Sunfire), NW tomb (Crossbow), SE tomb (Blunderbuss), caravan forge/caravanserai rings. |

The two symmetric maps mirror every power position, so neither side of the
map is favoured; the asymmetric maps instead spread equal-tier prizes across
different terrain so no route strictly dominates.

## Weapons

| Slot | Weapon | Role | Pickup ammo |
|---|---|---|---|
| 1 | Rusty Machete | Default melee, infinite | — |
| 2 | Poison Blowgun | Fast, quiet, accurate harassment | 90 |
| 3 | Flintlock Pistol | Heavy slug, long range | 16 |
| 4 | Blunderbuss | 7-pellet burst, devastating indoors | 22 |
| 5 | Serpent Crossbow | Piercing bolt through whole lines | 12 |
| 6 | Golden SMG | Full-auto spray, melts up close | 110 |
| 7 | Sunfire Rifle | Explosive rounds, temple prize | 20 |

Ammo from repeat pickups stacks (up to 3× the pickup amount). Picking up a new
weapon auto-equips it.

## Feel & presentation

- Twin-stick controls with client-side prediction + server reconciliation,
  interpolated remote players, dodge-roll i-frames, knockback, screen shake,
  hitmarkers, damage numbers and directional damage indicators.
- Dusk lighting pass: torch pools flicker and cut holes in a blue-darkness
  overlay, muzzle flashes and explosions light the scene, fireflies and falling
  leaves drift through the jungle.
- Procedural pixel art: explorers with walk/roll/hit-flash animation, per-weapon
  sprites, animated torches, y-sorted walls/trees for depth.
- Kill feed, combo announcements (Double Kill → Unstoppable), live top-5,
  minimap with loot markers, chat bubbles over heads.
- Fully synthesized sound (WebAudio): per-weapon gunfire, hits, pickups,
  explosions, UI — plus a looping jungle ambience with cicadas and birdsong.

## Architecture

- `shared/map.js` — all four map definitions (walls, trees, spawns, pickups,
  torches, terrain features) with a `loadMap()` switch, plus physics helpers.
  Used by **both** sides so prediction matches the server; the server rebuilds
  its bot nav-graph and pickup state on every map change.
- `shared/weapons.js` — weapon balance table, shared client/server.
- `server/index.js` — authoritative Node + Socket.IO server: movement,
  projectiles, pickups, scoring, match phases, and the bot AI
  (nav-graph pathfinding, LOS perception, weapon/range preferences,
  strafing, burst fire, dodge rolls).
- `src/main.js` — client: input, prediction, canvas renderer (pre-rendered
  ground, y-sorted entities, dusk lighting), HUD and screens.
- `src/sprites.js` — runtime-generated pixel art (characters, weapons, trees).
- `src/audio.js` — procedural WebAudio SFX and ambience.

The server is authoritative over damage, ammo and scoring, validates movement
speeds implicitly via its own simulation, and rate-limits fire per weapon.
