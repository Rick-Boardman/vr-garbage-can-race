# Garbage Can Race — give the hill a finish line

Design proposal · 11 December 2026 · [Play the current build](https://www.gamesinbloom.com/garbage-can-race/)

The best moment is the split-second choice to risk a shortcut in a rolling trash can. Give riders a finish line, a story about how they got there and a quick way to challenge the same hill again.

## Starting point

[Driving](src/drive.js) already tracks crashes, near misses and bonuses. [The game](src/main.js) shows distance and a session best. The town has traffic, changing districts and routes that split and converge. Riders can customize their appearance and join others through [party play](src/party.js).

In a signed-out desktop visit, Ride alone worked, but the first screen was a lobby access warning and disabled multiplayer controls. During the run the open Status and Help windows occupied much of the left side of the street.

## First release — Downhill Dash

1. **Start.** Lead with Race Now, Endless Hill, Multiplayer, Customize and Records over a moving street preview. Keep solo available without an account. Explain sign-in inside Multiplayer and keep private room actions there.
2. **Learn by riding.** Put steering and braking cues on a forgiving opening stretch. Dismiss them on demonstrated use. Keep full instructions available on demand.
3. **Choose a route.** Build a short seeded course with a countdown, a marked split, a merge, checkpoints and a finish. Signpost the easier road and riskier shortcut before the decision. Give both branches a valid checkpoint path.
4. **Recover.** After a spill, show where the can is and offer a return to the last safe checkpoint. Preserve elapsed time. Define a valid finish as crossing forward in the can after required checkpoints. Walking, reversing or respawning across the line cannot award a win.
5. **Finish.** Show elapsed time, place when racing others, crashes, best split and improvement. Separate style points from elapsed time. Put Same Hill and New Hill one action away.

Keep speed, position, distance to finish and the next turn in a compact display. Show brief bonus callouts near the action without masking hazards. Move frame rate into diagnostics.

## Modes and replay

| Mode | What decides the result |
| --- | --- |
| Downhill Dash | First valid finish, with comparable times for solo runs |
| Endless Hill | Distance on the existing open-ended ride |
| Time Trial | Beat a personal ghost on the same course and rules |
| Stunt Run | Chain near misses, jumps and clean landings before the finish |
| Elimination | Last active rider at each designated gate drops out |
| Daily Challenge | One shared seed and ruleset for the day |

Start with solo Dash and Endless. Save personal records across browser restarts, grouped by mode, seed and rules version. Make storage failure visible. Keep old results when a changed course invalidates a ghost. Add multiplayer results after agreeing on synchronized starts, checkpoint validation, ties, disconnects and rematches with the lobby and relay owners. Use the existing real-time channel.

## Make the comedy playable

Prototype a market shortcut through fruit crates against a wide street with traffic. A ramp saves time only if the landing is clean. Add alley exits, breakable fences, sewer routes and rooftop detours one at a time. Check sight lines at racing speed before adding decoration.

Give riders readable reactions, cheering crowds, a pursuing dog and a burst of rubbish after a spill. Try recycling bins, shopping carts and homemade vehicles with visible tradeoffs in handling and stability. Keep an equal-equipment race option. In VR keep the horizon stable through crashes and show the joke on the rider and scenery.

## Acceptance

- A signed-out player can start, finish and retry the same course without entering the lobby. Both branches finish correctly. Skipping a gate, walking across the line and crossing twice cannot produce a valid extra result.
- Retry preserves seed and obstacle layout. New Hill changes the course. Reopening the browser retains eligible records. A ghost never collides with a rider.
- Race two clients through opposite paths and verify consistent finish order, disconnect handling and rematch. Keep the original endless ride available.
- Verify the first bend stays visible with keyboard, touch, tilt and physical headset controls. Halo owns generic input, cameras and HUD. Evaluate reusable course and replay work in Arcade when a second game needs it.
