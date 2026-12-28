# Garbage Can Race

Drag to glance around while riding. Release to hold that angle for
three quarters of a second, then ease back along the course. Drag again
to interrupt. W tucks, S brakes and A/D lean. On-foot recovery, tumbles
and tracked headset views keep their own rules.

Metal cans have a galvanized finish with a stripe in the selected color. Rubber keeps a solid body color. The sun casts nearby shadows on desktop. Touch-first devices and headset sessions use contact shadows to keep frame costs down.

The rider, townspeople and animals in `assets/life` are original Meshy generations optimized for this game. The race binds people to its pose and tumble controls and uses Arcade’s connected leg weights for animals. Blender generates the vehicle bodies from `scripts/build_props.py`. The game fits the glass, wheels, trim and lights before batching traffic. Roadside trees use Arcade’s seeded branch and foliage meshes.

[Game design and proposed progression](GAME-DIRECTION.md)

Work on the game continues in this repository. The sealed one-prompt example remains at [vr-garbage-can-race-sealed](https://github.com/Rick-Boardman/vr-garbage-can-race-sealed) commit `fa35c1f`.

A person stands in a garbage can and rolls an endless hill through a low-poly town. Parked cars, moving cars, people, potholes, and oil slicks get in the way. The road runs through downtown blocks, house rows, a market street, pastures, forest, and the shore, at dawn, day, dusk, or night.

![Garbage Can Race. A rider hangs out of a metal can racing a taxi downhill through a low-poly town at sunset.](docs/hero.png)

The sealed repository is a capability demo of two pieces that stay in their own lanes:

- **Grok 4.7** took one prompt and built the game on a library it had to read first.
- **[vr-halo](https://github.com/Rick-Boardman/vr-halo)** (`@rb/halo` 0.2.0) already owned the scene rig, desktop navigation, WebXR session, controllers, and the in-canvas HUD.

![Chase view on Maple Bend at dusk. The rider sits in the can, cars share the hill, and Halo's HUD shows speed, district, and the hotbar.](docs/chase.png)

![Far view on Orchard Lane at dusk. Houses, people, lamps, and the crosswalk sit on the same downhill frame.](docs/town.png)

## What Grok 4.7 did

The prompt arrived on 2026-11-05 at 07:14 EST. The playable game was reported at 08:10 EST, in the same session.

The prompt asked for a person in a garbage can, rolling downhill through a town like the attached low-poly street references, avoiding obstacles. Desktop play had to use the navigation Halo already ships. VR steering had to come from controller height: the lower hand turns that way, both hands down go faster, both hands up lean back and slow down. Phone tilt had to steer and throttle when the browser exposes it. The hill needed random scenes and slopes, three cameras, parked cars, moving cars, people doing ordinary things, potholes, and different times of day.

Grok 4.7 then:

- Read the installed Halo 0.2.0 sources before writing the race: scene bootstrap, the rig, desktop navigation, controller parenting, and the HUD. Desktop look is Halo's scheme: mouse drag, Q/E yaw, R/F pitch, plus the WASD, Shift, and X keys Halo already records.
- Set Halo locomotion speed to zero. Those keys and the VR sticks still update Halo's input state, and the ride reads that state. The rig stays on the hill because the game writes its position every frame.
- Mapped the ride onto that input. A and D steer. W tucks to go faster. S brakes. V or 1, 2, and 3 switch the camera. N starts a new hill.
- Built the endless course, three district types, traffic, pedestrians, potholes, the rider, and dawn-to-night lighting. The opening district stays day or dawn so the first stretch is readable. Later districts include dusk and night. Night stays lit enough to play. Buildings, cars, people, and the can are procedural meshes and canvas textures.
- Fed VR from Halo's controller poses. The lower hand steers to that side. Dropping both controllers speeds up. Raising them slows down. The headset still looks around. Phone tilt uses `DeviceOrientation` after a user gesture, including the iOS permission request. If tilt is denied on a coarse pointer, look offset steers and look pitch throttles.
- Drew the race readout in Halo's WebGL HUD: a HILL window and a hotbar with CAM and NEW. The debug and help slots are not reserved. Phone tilt is the phone itself, after the browser allows motion.
- Checked the desktop build in a browser. The can rolled downhill, A pulled it left, and all three cameras rendered with an empty console. `npm test` covers the downhill frame, the hand and tilt signs, and collisions.

A physical headset and a physical phone were not part of that check. The VR and tilt paths are implemented and unit-tested. They have not been run on a Quest or a handset.

## What vr-halo provides

The game imports the runtime and leaves the session, the rig, and the HUD inside it:

```js
import { createSceneHudBootstrap, renderHudFrame, startAnimationLoop } from "@rb/halo";
```

| Halo | What this game uses it for |
| --- | --- |
| `createSceneHudBootstrap` | Renderer, scene, camera, rig, look, controllers, HUD, and desktop navigation in one call |
| Rig | `player → yaw → pitch → roll → head → camera`. The ride moves `player`. Chase and first-person offsets are local camera offsets when a headset is absent |
| Desktop navigation | Mouse-look and the recorded keys. `baseSpeed` and `vrMoveSpeed` are 0 so free fly stays off |
| WebXR | Enter and exit hooks, controller rays parented with the rig, grip height compared in world Y |
| WebGL HUD | HILL window, help text, and the hotbar. No DOM overlay |
| `renderHudFrame` / `startAnimationLoop` | Canonical frame order. Navigation updates after the render, so hand poses are read after the frame |

Halo's contract is that the application owns the world, the rules, and the persistence. This repo is that application: the hill, the town, the can, and the score. The best distance for the browser session is stored in `sessionStorage`.

Peer versions match Halo: `three` 0.185.1 and `troika-three-text` 0.52.4. The page loads them through an import map so there is one Three.js instance.

## Shared library pins

`package.json` pins `@rb/halo` at `v0.8.7` and `@rb/arcade` at `v0.66.3`. Arcade v0.66.3
declares an optional `@rb/halo` peer of `>=0.3.18`. Halo v0.8.7 already meets that peer.
`three` stays `0.185.1` and `troika-three-text` stays `0.52.4`.
Halo still carries the settings window, the path-camera HUD, device input and the
edge-pair ribbon `buildRibbonSurfaceGeometry`. In 0.185 `BatchedMesh.addGeometry` returns a geometry id, so
`src/props.js` takes each instance id from `addInstance`. `index.html`'s import map names each subpath
(`@rb/halo/hud`, `/input`, `/ui`, `/curve-surface`, and `@rb/arcade/audio`, `/presentation`,
`/course`, `/racing`, `/entry`) inside `node_modules`.

With this pin, footer `actionButtonText` labels are centred, a narrow viewer reanchors
windows (a hotbar that no longer fits grows rows), and a dock status string that does
not fit is truncated with an ellipsis. `renderHudFrame` ticks quality calibration, and
that calibration pauses while a headset is presenting. The headset HUD stays on its
own sphere: materials do not test scene depth and write none, so a nearer hill does
not hide a panel. A controller ray that hits a panel takes the trigger.
`setXrSceneRayTest` is accepted and ignored. Hand-height steering reads controller
positions. The seven slots keep `iconTexture` and `showNumber: false`.
`hudSystem.syncHotbarWindowSize()` still runs after `renderHudFrame`.
`src/town.js` still calls `buildRibbonSurfaceGeometry(edgePairs, { closed })`.

| Module | What it replaced here |
| --- | --- |
| `@rb/halo/hud` path-camera mount and panels | `src/vr-chrome.js`: the VR HUD mount and the side columns |
| `@rb/halo/ui` settings window | the controls and painting in `src/graphics-panel.js`, which now holds only the palette, the Extreme crashes row and the top-right placement |
| `@rb/halo/input` | the stick, button, hands and orientation readers in `src/input.js`, and `src/tilt.js`. The ride's scales, deadzones, wording and precedence stay in `src/input.js` |
| `@rb/arcade/course` | the travel frame and nose yaw in `src/course.js`. The endless hill, districts and forks stay |
| `@rb/arcade/presentation` | `src/name-tag.js`, the remote-rider lifecycle in `src/remotes.js`, and the look key in `src/looks.js`. Wardrobe data stays |
| `@rb/arcade/audio` | the unlock, master gain and voice lifecycle in `src/audio.js`. Clips, the cue plan and the crossfading loop bed stay |
| `@rb/arcade/entry` | the chat watch, table reads, arrival and RIDERS chat adapter in `src/party.js`. The stick/pose relay socket stays |
| `@rb/arcade/racing` | `separatePack` in `src/party.js`. The endless hill still has no laps or finish to rank |

Road strips: the town samples the course and picks each strip's width, offset and lift in
`src/town.js` (`crossSectionsAlong`), then Halo's `buildRibbonSurfaceGeometry` stitches the open
strip.

## Run

Install Node.js 24, then:

```sh
npm install
npm start
```

Open http://127.0.0.1:8090. The server binds `127.0.0.1`. `PORT` chooses another port. An empty `PORT` stays on 8090 so it does not collide with Halo's own example on 8080.

`?seed=4` repeats a hill. `?view=first`, `?view=close`, or `?view=far` picks the camera. The default view is just behind the can.

### Usage

The top-level standalone game on Games in Bloom sends anonymous app-open and active-time
updates to Magna Usage on the same origin. An open is separate from play. Lobby,
arrival, countdown, hidden tabs and hidden or unfocused immersive XR sessions do
not count as play. The timer starts with Ride alone (including a direct solo
launch) or the multiplayer release and pauses on return to the lobby. A visit
playing both solo and multiplayer is marked mixed. Embedded games, localhost and
other hosts do not report. Do not publish this version to an environment until
that environment's Magna Usage collector has been verified. After publication,
`node scripts/verify-usage.mjs https://dev.netciv.com` checks the live game and
collector using one anonymous browser session. It requires the optional
Playwright installation used by `npm run look`. For an authorized production
check, pass the production origin and `--prod`. The fixture ID stays under the
local ignored `.scratchpad/` directory for scoped cleanup if needed.

### Multiplayer

The front room is Magna's Play lobby, pinned to release `12b2dc14c74f` as
unmodified bytes under `src/vendor/magna-play/`. It owns names, invitations, tables,
lobby chat and private game-room history. The game supplies its slug, artwork
and the rider/can dresser. It keeps the hill simulation, the stick/pose relay and Halo's
RIDERS chat panel.

Players stay in the lobby until their table starts. Then everyone loads the same
hill and waits in a start lane. Desktop reports arrival once the scene and relay
are ready. A headset must click Enter VR on the hill; arrival waits for the
renderer to attach the immersive session. Magna publishes one `startsAt` only
after all remaining seats report in. The HUD shows seated names and countdown;
the same authorized table chat appears on desktop and in VR. On a screen too narrow
to show it beside the rider, such as a phone, it starts closed. The CHAT slot, which stands in for NEW at a table, opens and closes it. `@rb/arcade/entry`
watches the table, reports arrival once and runs the countdown. A failed arrival
is terminal: the rider gives up the seat and returns to the lobby with the reason.
A table the server does not run refuses entry.

Magna's room server runs the race, so it goes on whoever leaves, and any device can
open a table. `src/server.js` is the race without a page: the same driving, traffic and
collision code as the browser's. Every rider's browser sends its stick, draws the server's
snapshots and rides ahead of them locally, so steering answers at once. The server keeps
the race every second and goes on with it after a restart. A rider whose tab sleeps for 8
seconds waits where they are, out of the others' way.

After a change to anything the server runs, `node scripts/build-server.mjs <Core checkout>`
writes the server's file into Core and its name into `src/server-version.js`; `npm test`
fails until it has been run. Release Core's room server first (its docs/15 §11), then this
game. A page with another build than the server's is told to reload.

Each browser guesses its own rider's crashes, hops out and climbs back in, so they show at
once. When the server still disagrees after 0.7 seconds, its word is taken (`matchFooting` in
`src/party.js`).

A rider whose connection drops, or goes dead without closing, is reconnected by the game.
A short gap goes unnoticed. After 1.5 seconds without news their screen says it is
reconnecting and holds still, because anything drawn would be a guess. The server keeps
their place, so they can be away for 45 seconds, not counting time the phone sleeps. After
that they return to the lobby. `scripts/look-network.mjs` races four browsers over bad
connections to check this.

`config/play-game.json` is the game registration to apply through Magna's
`POST /api/play/admin/games` on each target site before publishing this version.
It allows guests, caps tables at six, requires two to start, has the
server run the race, and gives loading players 120 seconds to arrive. Magna owns
enforcement and expiration. On gamesinbloom.com the client sends the `gamesinbloom` site;
loopback uses the default Play site. No game code names a transport topic.

`npm start` proxies `/api/play/*` to the separate Magna local API on port 4339
(`PLAY_API_PORT` overrides it). `PLAY_API_URL` selects an existing HTTP(S) API
origin instead, including dev. Without an API, the lobby reports the failure;
close its message and choose Ride alone. `?solo=1` opens the hill directly
without connecting to the lobby. Returning to the lobby mounts it on demand.

The agent proof is `pwsh -NoProfile -File scripts/Verify-MagnaLobby.ps1`.
It needs the existing Magna checkout and AWS dev credentials, plus optional
Playwright/Chrome tooling. It mints and revokes a dev machine token, applies the
canonical game policy on dev (retained), and runs two isolated Chrome contexts
against the actual dev API through a local proxy. It verifies invite, seating,
start, delayed arrival, shared countdown, HUD chat, racing and a dropped connection
on each side, then leaves its own table. Screenshots/results go to `.scratchpad/magna-lobby-proof/`.
The proof adds read-only HUD instrumentation and delays one arrival request;
it does not mock server responses. It neither deploys nor writes production.
Physical Quest entry and VR chat have not been exercised on hardware.

The independent reviewer merges and publishes the static tree through the
existing Magna tree workflow (its `src/` copy includes the pinned module), and applies the policy on
the target Play site. This integration adds no infrastructure or recurring
baseline charge; it uses existing static, API and WebSocket traffic.

### Today's leaderboard

Everyone who rides alone gets the same hill until midnight UTC. A signed-in member's best 1000 metres that day is on the board at the entry, through Magna Play's `play-core.js` in `src/vendor/magna-play`. The board is declared in `config/play-game.json`. A time is what the game reports; Play refuses one faster than the can can roll.

### Controls

| Input | Effect |
| --- | --- |
| Mouse drag, Q/E, R/F | Look, through Halo |
| A / D | Steer left / right |
| W | Tuck. Hold Shift with movement keys for full input. X toggles auto-tuck while riding or auto-walk on foot |
| S | Brake |
| V, or 1 / 2 / 3 | First person, just behind, way back |
| N, or the NEW slot when riding alone | New hill. The session best remains |
| VR controllers | Lower hand steers that way. Both low is faster. Both high leans back and slows down |
| Phone tilt | Tilt the phone to steer: the right edge down turns right, held flat or upright, portrait or landscape. Tip the top away to go faster, toward you to slow down. Level is straight ahead; the lean you hold at the first reading of each hill is neutral. Tap once to allow motion (iOS asks). Needs https; a refused or missing sensor says so in STATUS and logs `[gcr:tilt]` to the console |

WebXR needs HTTPS off localhost, and a browser that can start an immersive session.

## Checks

```sh
npm run check
npm test
```

`npm run check` (`scripts/check-imports.mjs`) fails if a source imports a `node_modules` path or a sibling checkout, or if Halo or Arcade is not a pinned release tag reached through the import map.

Tests in `tests/` cover the hill, controls, collisions, VR rig, HUD chat and
Magna handoff/arrival lifecycle through `@rb/arcade/entry`, terminal arrival failure and the relay.

`npm run look` is an optional headless pass. It needs the `playwright` package and Chromium (`npx playwright install chromium`). It is not installed by `npm install`.

`npm run look:headset` is an optional emulated-headset pass (Meta's Immersive Web Emulator through `@rb/halo/testing/emulated-headset.mjs`). It needs `playwright`, `iwer`, and Chromium. It is not a physical headset. It checks that HUD materials do not test depth and write none, that the hotbar stays visible and the CAM slot still takes the trigger when a nearer world hit is reported, and that lowering one controller still steers.

## Layout

| Path | Role |
| --- | --- |
| `src/main.js` | Halo bootstrap, cameras, HUD, frame loop |
| `src/course.js` | Seeded hill, districts, times of day |
| `src/town.js` | Chunks, buildings, cars, people, potholes |
| `src/drive.js` | Speed, steering, crashes, near misses |
| `src/input.js` | The ride's mapping of keys, sticks, controller height and phone tilt (devices read through Halo) |
| `src/game-ui.js` | Pinned Magna lobby integration, solo entry and game chrome |
| `src/dresser.js` | Game-owned rider/can styling and preview |
| `src/party.js` | Stick/pose relay, rider contact and pose easing |
| `src/server.js` | The race as Magna's room server runs it |
| `src/frame.js` | One downhill basis for the can, cars, and people |
| `scripts/serve.mjs` | Loopback static server |

## License

Apache-2.0. Copyright 2026 Richard Boardman. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

`@rb/halo` is Apache-2.0, Copyright 2026 Richard Boardman. three and troika-three-text keep the licenses in their own packages.
