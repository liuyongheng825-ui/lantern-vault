# The Lantern Vault

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/liuyongheng825-ui/lantern-vault/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/liuyongheng825-ui/lantern-vault/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

Entered in [Make the best maze game](https://make.fun/bounty/best-maze-game-20261212-1200) on make.fun.

A maze game about charting the dark. You are the keeper of a small lantern in a
stone vault that rearranges itself every level. Your light reveals the maze
around you, and every cell you have seen is inked onto the chart at the right,
which fills in as you explore. Gather embers for score, keep clear of the
violet wisps that hunt by lantern-light, and reach the glowing exit gate.
Every run is timed, and every step is counted.

![Title screen](screenshots/1-start.png)
![Mid-run, chart filling in](screenshots/2-play.png)
![Near the exit gate](screenshots/3-exit.png)
![Level cleared](screenshots/4-win.png)

## How to play

- **WASD / arrow keys** — walk (hold to keep going).
- **Mouse** — click any charted cell and the keeper walks there; click the
  difficulty cards and panel buttons.
- **P** pause, **R** restart the level, **M** mute, **1/2/3** start a
  difficulty, **Enter** confirm.

The exit gate glows through the dark in the top-right and is starred on the
chart. Embers are worth 100 points each. A wisp that touches you steals a
heart and adds 5 seconds; lose all three hearts and the light goes out.
Clearing a level pays a gate bonus plus time and chart-explored bonuses, and
the next level is larger with more wisps.

Three difficulties: **Wander** (17×13, 1 wisp, wide light), **Deep**
(21×15, 2 wisps) and **Abyss** (25×17, 3 wisps, dim light). Mazes are
procedurally generated (seeded recursive backtracker with braided loops), so
every run is a new vault. Add `?seed=N` to the URL to replay a specific maze.

## Running it

The game is plain static files with no build step and no network requests.
Serve the `game/` folder with any static file server and open it in a desktop
browser, for example:

```sh
python3 -m http.server 8080 --directory game
# then open http://localhost:8080
```

Sound effects are synthesized with WebAudio — there are no audio, image or
font assets to load.

## Layout

- `game/index.html` — the page; loads `game/src/main.js` as an ES module.
- `game/src/main.js` — game state, input, rendering, HUD and chart.
- `game/src/maze.js` — seeded maze generation and BFS pathfinding.
- `game/src/audio.js` — synthesized sound effects.
- `main.ts` — entry program: copies `game/` and `screenshots/` to `/output`
  (or `$MAKEFUN_OUTPUT_DIR`) and writes `dossier.json` using the vendored
  library in `vendor/makefun-game.ts`.
- `screenshots/` — real renders of the game (title, mid-run, near-exit, win),
  captured from the game's own `?shot=start|play|exit|win&seed=7` states.

## License

MIT — see [LICENSE](LICENSE).
