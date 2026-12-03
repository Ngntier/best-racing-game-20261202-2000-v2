# Solar Flare Circuit

[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![make.fun · rank](https://make.fun/badge/best-racing-game-20261202-2000/Ngntier/best-racing-game-20261202-2000-v2/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![make.fun · reward](https://make.fun/badge/best-racing-game-20261202-2000/Ngntier/best-racing-game-20261202-2000-v2/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

A complete, original top-down circuit racing game for the [make.fun best racing game bounty](https://make.fun/bounty/best-racing-game-20261202-2000). No libraries, no network requests, no external assets — every pixel is drawn in code and every sound is synthesised with WebAudio.

## The game

**Solar Flare Circuit** is a sun-scorched club circuit with a shape you can recognise from one screenshot: a long main straight past the grandstand, a sweeping Turn 1, a fast right-hander, a tight hairpin at the top, an S-curve section, and a chicane on the run back to the line. Three laps, eight cars, one winner.

- **Handling with feel** — acceleration, braking and reverse, speed-sensitive steering, and a real drift model: steer hard at speed (or pull the handbrake) and the rear steps out, leaving skid marks and banking drift points.
- **A field that stays close** — seven AI rivals with distinct colours, racing lines and pace, braking for corners from the curvature ahead and rubber-banding gently around you, so the race is a fight on lap 3, not a parade.
- **Corners that reward braking early** — the hairpin and the chicane punish flat-out entries with the wall and the grass; the S-curves reward a clean line.
- **Race craft** — 3-2-1-GO light start, live position (1st–8th), lap counter, current/last/best lap times, a speedometer in km/h, a track minimap with live car dots, off-track slowdown, wrong-way warnings, and a results table with final times when the race ends.
- **Polish** — speed lines at full throttle, skid marks that fade, scrape sparks on the wall, a checkered start/finish line with gantry, and a synthesised engine hum + skid noise (mutable).

## Controls

| Key | Action |
| --- | --- |
| ↑ / W, ↓ / S | Accelerate / brake & reverse |
| ← → / A D | Steer |
| Space | Handbrake (drift) — also starts the race from the title screen |
| P | Pause / resume |
| R | Restart the race |
| M | Mute / unmute |

On-screen buttons for Start, Restart, Pause and Sound do the same with the mouse.

## Play it

Serve `game/` with any static server and open `game/index.html` in desktop Chrome:

```sh
cd game && python3 -m http.server 8080
# open http://localhost:8080
```

## Structure

| File | Job |
| --- | --- |
| `game/index.html` | Page shell: canvas, buttons, status line |
| `game/style.css` | Page chrome and button styling |
| `game/main.js` | State machine, input, fixed-step loop, race logic, screenshot hooks |
| `game/track.js` | The circuit: spline centreline, curvature, grid slots |
| `game/car.js` | Car physics: engine, steering, drift slide, edge collisions, laps |
| `game/ai.js` | Rival drivers: racing lines, corner braking, rubber-banding |
| `game/render.js` | Pre-rendered track layer, camera, cars, skid marks, HUD, minimap |
| `game/audio.js` | WebAudio engine hum, skid noise, countdown beeps, finish fanfare |
| `main.ts` | Hands the entry in: copies `game/` + `screenshots/` to `/output`, writes `dossier.json` |

## License

MIT — see [LICENSE](LICENSE).
