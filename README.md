# Cuppa

Open source, white-label body doubling app.

## Try it locally

```sh
npm install
npm run dev
```

Open http://localhost:8787/host. Enter a name and press **Go live**, then allow the camera and microphone. Copy the link and open it in a second tab or window, enter another name and press **Join**. The joiner sees and hears the host and can turn their own camera on and off (video only, never a microphone). **End session** ends it for everyone.

Other commands:

- `npm test` runs the unit tests for the room state machine and message parsing.
- `npm run happy-path` drives the whole flow in Chromium (a desktop host and a phone-sized joiner, with fake camera and microphone), prints each assertion and saves screenshots to `artifacts/`. It starts `wrangler dev` if nothing is listening on port 8787.
- `npm run landing` checks the landing page at `/` on desktop and phone sizes.
- `npm run schedule` drives a scheduled session the same way: the host schedules it, an early joiner waits, a stranger without the host key is refused, and the host goes live.
- `npm run typecheck` checks the Worker and the client.

Phones need HTTPS for the camera, so `localhost` will not work from a phone. Use a tunnel such as `cloudflared tunnel --url http://localhost:8787` and open the `https://` address it prints.

## How it works

One Cloudflare Durable Object per session holds the room as a state machine (`waiting`, `live`, `ended`) and relays WebSocket signaling. Media goes peer to peer over WebRTC. Everything is plain TypeScript and DOM, so the stack choice in issue #6 stays open.

- A mesh means every participant connects to every other one. It only works for small rooms. An SFU is the follow-up.
- Sign-in is a stub (`StubIdentity`). A display name and a random id stand in for accounts, with no authentication. The name is kept in `localStorage` and the id in `sessionStorage`, so two tabs of one browser count as two people. Anyone who knows a session link can claim to be its host before anyone else does.
- Bans and a TURN server are not built. Peers behind strict NATs may fail to connect.
