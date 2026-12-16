# Playing with friends — hosting guide

One person **hosts**: they run the game server, and everyone else just opens a
link in their browser. Guests install nothing — no accounts, no downloads.
The host machine must stay on (and awake) for the whole session: if the host
closes the terminal, the match ends for everyone.

```
┌─────────────────────────────┐        ┌──────────────────┐
│  HOST                       │        │  FRIENDS         │
│  node server/index.js       │  ───▶  │  browser only    │
│  serves game + match server │  link  │  (any OS)        │
└─────────────────────────────┘        └──────────────────┘
```

## 0. Host setup (once, ~2 minutes)

You need [Node.js](https://nodejs.org) 18+ (20 LTS recommended) on the host
machine. Then, in the game folder:

```bash
npm install     # first time only — downloads dependencies
npm run build   # builds the client into dist/
npm run server  # starts the game on http://localhost:3000
```

Open <http://localhost:3000> yourself to confirm it works, then keep that
terminal running (Ctrl+C stops hosting). The production server serves the
game **and** the matchmaking socket on the single port **3000** — this is the
mode to share with friends.

> Developers: `npm run dev` (Vite on :5173 with hot reload) is for working on
> the code on your own machine. It uses two ports and expects the game server
> on the *same machine*, so don't share the Vite URL over the internet —
> always share the production server (port 3000) instead.

Then pick how your friends reach the host. Easiest first:

## Option A — Same Wi-Fi / local network (easiest)

Works when everyone is in the same house/office network. No router settings.

1. On the host, find its local IP address:
   - **Windows:** `ipconfig` → look for the *IPv4 Address* (usually `192.168.x.x`)
   - **macOS:** `ipconfig getifaddr en0`
   - **Linux:** `hostname -I` (or `ip -4 addr show scope global`)
2. If your firewall asks, allow Node / port 3000 on **private** networks
   (Windows: tick “Private”; Linux with ufw: `sudo ufw allow 3000/tcp`).
3. Share the link **`http://<HOST-IP>:3000`** — e.g. `http://192.168.1.42:3000`.

Caveats: guests must be on your main Wi-Fi, not a “Guest” network (many
routers isolate guest clients from your devices). On the dev setup you can
also run `npm run dev:lan` and share `http://<HOST-IP>:5173`, but the
production link above is simpler.

## Option B — Over the internet via VPN (recommended)

A private virtual network (e.g. [Tailscale](https://tailscale.com), free for
personal use; ZeroTier is similar) gives every device a private address that
works *through* NAT and CGNAT. No ports are opened on your router.

1. Install Tailscale on the host and on each friend's device, and put them
   all in the same tailnet (invite your friends to your network).
2. Host the game as usual (`npm run build && npm run server`).
3. Find the host's Tailscale IPv4 address — in the Tailscale app, or run
   `tailscale ip -4` (looks like `100.x.y.z`).
4. Share **`http://100.x.y.z:3000`** (the Tailscale device name works too:
   `http://<device-name>:3000`).

Friends must have Tailscale running to open the link. This is the best option
for a private game with friends in other cities/countries.

## Option C — Over the internet via port forwarding (public link)

Anyone with the link can join — no installs anywhere, but no privacy either.

1. Give the host a stable local address: in your router settings, reserve a
   DHCP lease for the host machine (or set a static IP on the host).
2. In the router's port-forwarding settings, forward **TCP 3000** to the
   host's local IP, port 3000.
3. Allow port 3000 through the host's firewall (see Option A).
4. Find your public IP: check the router's status page, or run
   `curl ifconfig.me`.
5. Share **`http://<PUBLIC-IP>:3000`**.

Gotchas:

- **CGNAT:** if the WAN IP shown in your router doesn't match the public IP
  from step 4, your ISP puts you behind carrier-grade NAT and port forwarding
  cannot work. Use Option B or D instead.
- Your public IP may change when the router reboots. A free DDNS hostname
  fixes that, but it's optional for a one-evening game.
- The link is public: strangers who guess/find it can join the lobby and
  chat. There is no password or kick button (yet) — for a private game use
  Option B.

## Option D — Tunnel (no router access needed)

A tunnel service gives you a public HTTPS URL that forwards to the host's
port 3000 — handy in dorms, hotels, or rentals where you can't touch the
router.

1. Host the game as usual (`npm run server`).
2. In a **second** terminal, start a tunnel to port 3000, e.g.:
   - Cloudflare: `cloudflared tunnel --url http://localhost:3000`
   - ngrok: `ngrok http 3000`
3. Share the `https://…` URL the tool prints.

Quick tunnels get a new address every time you restart them, and add a bit of
latency depending on the tunnel region. Expose **only** the production server
(port 3000) — never tunnel the Vite dev server (port 5173) to the internet.

## Option E — Always-on server (VPS / spare machine)

For a permanent lobby anyone can drop into:

1. On the server, install Node 20, copy this folder over, then
   `npm install && npm run build`.
2. Run it continuously, e.g. with PM2:
   `npx pm2 start server/index.js --name tombfall && npx pm2 save`
3. Open TCP 3000 in the server's firewall / cloud security group.
4. (Optional, recommended) Put [Caddy](https://caddyserver.com) in front for
   automatic HTTPS on your own domain:
   ```
   tombfall.example.com {
       reverse_proxy localhost:3000
   }
   ```
   Point a DNS `A` record for the domain at the server first.
5. Share `http://<server-ip>:3000` or your `https://` domain.

A Raspberry Pi or old laptop on your LAN works just as well for Option A/B
hosting and can stay on all evening.

## Joining a match (guests)

1. Open the host's link in a modern browser (Chrome, Edge, Firefox, Safari).
2. Pick a name and colour, optionally a match length (3/5/8 min — applies
   when the current lobby finishes), and press **ENTER THE TOMB**.
3. You can join mid-match; you'll spawn straight in. Bots fill any empty
   explorer slots (the arena runs 8 explorers) and step aside as friends
   arrive, so even a 1-human game feels alive while people trickle in.
4. Matches loop automatically: lobby → countdown → fight → podium → next
   lobby. Nobody has to restart anything between rounds.
5. Desktop + mouse/keyboard is the intended experience (touch controls exist
   but are basic). Use Discord etc. for voice — the game has text chat (`T`).

## Hosting notes

- **One server = one arena.** All players who connect to the same URL play
  the same match. For a second simultaneous match, run a second server on a
  different port (`PORT=3001 npm run server` on macOS/Linux, or
  `$env:PORT="3001"; npm run server` in PowerShell) and share that link —
  production mode only (the dev client always expects port 3000).
- **Match length:** the host can preset it with the environment, e.g.
  `MATCH_DURATION=60 npm run server` seconds for short demo matches
  (default 300). Players can also change it from the menu during the lobby;
  it takes effect from the next match.
- **Starting map:** maps rotate automatically every match (Jungle Temple →
  Ember Caldera → Frostfall Tomb → Shifting Oasis). To start on a specific
  one: `MAP_ID=oasis npm run server` (`jungle` / `ember` / `frost` / `oasis`).
  Players can also pick the next map from the menu MAP row or during the
  lobby — it applies from the next lobby. Bigger maps (Oasis is 4608×3072)
  reward a wired host a little more, but Wi-Fi is fine for casual play.
- **Resources:** the server is tiny (one Node process); a wired host PC is
  ideal, Wi-Fi is fine for a few players.
- **Keeping the host awake:** disable sleep/screensaver power-saving for the
  session, or matches will freeze when the machine naps.

## Troubleshooting

| Symptom | Likely cause & fix |
|---|---|
| Friends can't open the link (LAN) | Host not running the server, wrong IP, or firewall blocking. Re-check the host terminal is up, use `http://` (not https), allow port 3000 inbound, and avoid Guest Wi-Fi / AP isolation. Test the IP from a friend's browser directly. |
| Page opens but “ENTER THE TOMB” errors / stuck connecting | Someone shared a Vite/vendor URL instead of the game server. The shareable link must be the **production server on port 3000** (or a tunnel/VPN route to it). The dev client tries to reach a server on port 3000 *on the visitor's own machine*, which can't work remotely. |
| Works at home, not over the internet | Port forwarding missing/wrong target, host firewall, or ISP CGNAT (router WAN IP ≠ public IP). Switch to Option B (VPN) or D (tunnel). |
| Laggy / rubber-banding for everyone | Host on Wi-Fi with a weak signal, busy upload (cloud backup, game downloads), or a far-away tunnel/VPN exit. Prefer wired Ethernet for the host and a VPN/tunnel endpoint near the players. |
| `EADDRINUSE :::3000` on startup | Another server (or an old `npm run dev`) is already on port 3000. Stop it, or host with `PORT=3001` (production mode). |
| Node version errors during install | Upgrade to Node 18+ (20 LTS recommended): <https://nodejs.org>. |
| No sound | Audio starts on the “ENTER THE TOMB” click (browser autoplay rules). You may have toggled mute with `M` — press `M` again. |

## Security notes

- There are no accounts or passwords: **anyone who can open the link can
  join and chat**. For a friends-only game, prefer the VPN (Option B) or a
  private/host-only tunnel URL.
- Never expose the Vite dev server (`npm run dev`, port 5173) to the
  internet — share the production build (port 3000) instead.
- If you port-forward, keep the host OS and Node patched, and consider
  stopping the server when the session ends (`Ctrl+C` in its terminal).
