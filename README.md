# 🏺 Tombfall Arena

> [!NOTE]
> This game was built with AI-assisted coding (Muse Ember 1.1), then reviewed,
> tested and iterated on by hand.

2D multiplayer pixel-art deathmatch in the browser. Up to 8 explorers (bots fill
empty slots) loot 6 weapons across 4 rotating jungle / volcano / frost / desert
maps; when the timer ends, the **top 3 take the podium**. All art, lighting and
sound are generated in code — no assets to load.

## Quick start

```bash
npm install
npm run dev        # dev client :5173 + game server :3000 (hot reload)
```

Production (shareable): `npm run build && npm run server` → <http://localhost:3000>

## How to play

| Input | Action |
|---|---|
| `WASD` / arrows | Move |
| Mouse | Aim |
| Click / `F` / hold `Shift` | Fire (`X` toggles auto-fire — ideal on touchpads) |
| `1–7`, wheel, `Q` | Switch weapon |
| `Space` | Dodge roll (i-frames) |
| `T` · `Tab` · `M` | Chat · standings · mute |
| ▶ button (top centre) | Start match now / jump to next map (skips lobby & podium waits) |

Loop: **loot → hunt → don't die.** Death costs everything but your machete.
Matches last 3/5/8 min (chosen in the menu/lobby), then podium + leaderboard,
next map auto-starts. The lobby waits for the first explorer, then counts down
— or press **▶ START MATCH NOW** to begin instantly.

Weapons: Machete · Blowgun · Flintlock · Blunderbuss · Crossbow · Golden SMG ·
Sunfire Rifle (explosive centre-fortress prize). Maps, balance and design
details: [`docs/GAMEPLAY.md`](docs/GAMEPLAY.md).

## Play with friends

One person hosts; everyone else just opens the link — nothing to install.
Host runs `npm run build && npm run server` and keeps the terminal open.

- **Same Wi-Fi:** share `http://<host-lan-ip>:3000`
- **Over the internet (recommended):** [Tailscale](https://tailscale.com) VPN,
  share `http://<host-vpn-ip>:3000` — no router changes
- **Public link:** port-forward TCP 3000, or a tunnel (`ngrok http 3000`)

Full steps, firewall notes and troubleshooting: [`docs/HOSTING.md`](docs/HOSTING.md).
