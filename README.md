# Operation Beachhead — 2.5D

A 2.5D browser remake of **Beach-Head** (Access Software, Commodore 64, 1983), built with vanilla HTML5 canvas — no frameworks, no build step, no assets. Every sprite is drawn procedurally and every sound is synthesized with WebAudio.

## Play

**Play it online: https://robertorenz.github.io/beach-head/**

Or open `index.html` locally in any modern browser. No build step required.

## The campaign — five stages

| # | Stage | Objective |
|---|-------|-----------|
| 1 | **The Passage** | Thread the convoy through the hidden channel between the headlands — drifting mines, submarine periscopes and running torpedoes. The deck gun clears what you can't dodge. |
| 2 | **Air Raid** | Man the fleet's anti-aircraft battery. Dive-bombers approach from the horizon and grow as they close — splash them before they complete their run. |
| 3 | **Naval Duel** | Sink the six-ship blockade line with the main battery. Shells take time to arrive, so lead moving targets. The enemy shoots back. |
| 4 | **Beach Run** | Drive your tank up the beach in pseudo-3D through mines, hedgehogs and machine-gun nests to reach the fortress wall. |
| 5 | **The Fortress** | The guns of Kuhn-Lin open one port at a time. A port is only vulnerable while its hatch is open — time your shot, then dodge the return fire. |

## Controls

- **Mouse / arrow keys / WASD** — aim (stages 2–3), steer and move (stages 1, 4–5)
- **Space / left click** — fire
- **↑ ↓** — throttle (stages 1 and 4)
- **P / Esc** — pause
- **SND** button in the top bar — sound on/off (persisted)

## The 2.5D

All four stages use a single pseudo-3D projection — `scale = focal / (focal + z)` — to place and size objects against a horizon: planes scale up as they dive at the camera, ships sit at different depths on the sea plane, and the beach scrolls under the tank in perspective bands, with the fortress rising as you close the distance.

## Tech

- Single `js/game.js` — projection, SID-flavoured WebAudio synth, particles, input, four stage modules, and a state machine (menu → briefing → play → clear/over)
- Mission briefings, pause, game-over and victory screens are all modal dossiers — no browser alerts
- High score and sound preference persist in `localStorage`
- Fully responsive frame with a subtle CRT scanline overlay

## Credits

Homage to *Beach-Head* by Bruce Carver / Access Software (1983). This is an original fan reimplementation — no original code or assets are used.
