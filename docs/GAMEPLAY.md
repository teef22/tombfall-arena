# Gameplay, maps & design notes

Details behind the short version in [`../README.md`](../README.md).
Hosting a game for friends: [`HOSTING.md`](HOSTING.md).

## Core loop

Drop in → loot a gun → hunt rivals → don't die. **Death drops everything but
your machete**, so a loaded run is precious. Matches last 3, 5 or 8 minutes
(pickable in the menu or lobby; applies from the next match). When the timer
ends everyone sees the podium (1st/2nd/3rd) plus the full leaderboard
(kills, deaths, damage, accuracy), then the next map loads automatically.
Friends can join mid-match; bots fill empty explorer slots (8 total) and step
aside as humans arrive.

## Controls

| Input | Action |
|---|---|
| `WASD` / arrows | Move |
| Mouse | Aim |
| Click / hold `F` / hold `Shift` | Fire (touchpad-friendly LMB alternatives) |
| `X` | Toggle auto-fire — aim freely with a touchpad; semi-auto weapons pulse per shot; switches off on death |
| `1–7`, wheel, `Q` | Switch weapon (wheel/Q cycle owned weapons only) |
| `Space` | Dodge roll — brief invulnerability, ~1.7 s cooldown |
| `T` / `Enter` | Chat |
| `Tab` | Standings |
| `M` | Mute |
| ▶ button (top centre, lobby/podium) | Start match now / skip straight to the next map — no waiting for timers (also the podium's "Back to the fray" button) |

## Weapons

| Slot | Weapon | Role | Pickup ammo |
|---|---|---|---|
| 1 | Rusty Machete | Default melee, infinite | — |
| 2 | Poison Blowgun | Fast, quiet, accurate harassment | 90 |
| 3 | Flintlock Pistol | Heavy slug, long range | 16 |
| 4 | Blunderbuss | 7-pellet burst, devastating indoors | 22 |
| 5 | Serpent Crossbow | Piercing bolt through whole lines | 12 |
| 6 | Golden SMG | Full-auto spray, melts up close | 110 |
| 7 | Sunfire Rifle | Explosive rounds, splash damage | 20 |

Ammo from repeat pickups stacks up to 3× the pickup amount; picking up a new
weapon auto-equips it. Pickups left at full reserve stay for someone else.

## Maps

Four maps rotate automatically (pick the next one from the menu or lobby).
Every map follows the same loot logic — centre fortress holds the Sunfire
Rifle, vaults/tombs hold Crossbow and Blunderbuss, edge structures hold the
SMG and Flintlock, Blowguns and healing herbs sit in the open. Low walls block
movement but not bullets; solid walls block both; vegetation blocks movement
only (canopies drawn overhead).

| Map | Size | Symmetry | Character |
|---|---|---|---|
| 🌴 Sunken Jungle Temple | 3200×2400 | Rotational 180° | Central Sun Temple, 4 corner tombs, ponds and groves. Every power spot has an exact rotated twin. |
| 🌋 Ember Caldera | 4096×2816 | Asymmetric | Ash fields, glowing lava pools, charred trees. Off-centre caldera fort (Sunfire), crystal vault (Crossbow), ash vault (Blunderbuss), forge + bazaar rings. |
| ❄️ Frostfall Tomb | 3840×2560 | Mirror left↔right | Snowy vaults, frozen ponds, snow pines. Central ice temple with only N/S gates, mirrored tomb wings, shrines north (SMG) / south (Flintlock). |
| 🏜️ Shifting Oasis | 4608×3072 | Asymmetric | Biggest map: dunes, three springs, palms. Central market fort (Sunfire), NW tomb (Crossbow), SE tomb (Blunderbuss), caravanserai rings. |

The symmetric maps mirror every power position so neither side is favoured;
the asymmetric maps spread equal-tier prizes across different terrain.

## Feel & presentation

- Twin-stick controls with client prediction + server reconciliation,
  interpolated remote players, dodge-roll i-frames, knockback, screen shake,
  hitmarkers, damage numbers, directional damage indicators.
- Dusk lighting: flickering torch pools cut holes in a blue-darkness overlay,
  muzzle flashes/explosions light the scene, lava glows, fireflies and falling
  leaves drift by.
- Procedural pixel art: animated explorers (walk/roll/hit-flash), per-weapon
  sprites, animated torches, y-sorted walls/trees for depth.
- Kill feed, combo announcements (Double Kill → Unstoppable), live top-5,
  minimap with loot markers, chat bubbles over heads.
- Fully synthesized sound (WebAudio): per-weapon gunfire, hits, pickups,
  explosions, UI — over a looping jungle ambience with cicadas and birdsong.

## Architecture

- `shared/map.js` — all four map definitions (walls, trees, spawns, pickups,
  torches, terrain features, nav portals) with `loadMap()`, plus physics
  helpers. Used by **both** sides so prediction matches the server.
- `shared/weapons.js` — weapon balance table, shared client/server.
- `server/index.js` — authoritative Node + Socket.IO server: simulation,
  projectiles, pickups, scoring, match phases, map rotation, and bot AI
  (nav-graph pathfinding incl. gate portals, LOS perception, strafing,
  burst fire, dodge rolls).
- `src/main.js` — client: input, prediction, canvas renderer (pre-rendered
  themed ground, y-sorted entities, dusk lighting), HUD and screens.
- `src/sprites.js` — runtime-generated pixel art (characters, weapons,
  themed vegetation).
- `src/audio.js` — procedural WebAudio SFX and ambience.

The server is authoritative over damage, ammo and scoring, rate-limits fire
per weapon, and validates client aim/movement inputs.

## Server env vars

| Var | Meaning | Default |
|---|---|---|
| `PORT` | Listen port | `3000` |
| `MATCH_DURATION` | Match length in seconds (e.g. `60` for demos) | `300` |
| `MAP_ID` | Map to start on: `jungle` / `ember` / `frost` / `oasis` | `jungle` |
