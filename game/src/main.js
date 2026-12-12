// The Lantern Vault — a maze game about charting the dark.
// You are the keeper of a small lantern in a stone vault that rearranges itself
// every level. Your light reveals the maze around you; every cell you have seen
// is inked onto the chart at the right, which fills in as you explore. Gather
// embers for score, keep clear of the violet wisps that hunt by lantern-light,
// and reach the glowing exit gate. Runs are timed and every step is counted.
//
// Controls: WASD / arrow keys to walk (hold to keep going), click any charted
// cell to walk there, P pause, R restart level, M mute, 1/2/3 difficulty.

import { generateMaze, bfsPath, bfsDistances, openNeighbours, mulberry32, DIRS } from './maze.js';
import { sfx, unlockAudio, setMuted, isMuted } from './audio.js';

const W = 1280;
const H = 720;
const MAZE_BOX = { x: 28, y: 28, w: 896, h: 664 };
const PANEL_X = 952;

const DIFFICULTIES = [
  { name: 'Wander', cols: 17, rows: 13, wisps: 1, fog: 3.4, wispStep: 0.52 },
  { name: 'Deep', cols: 21, rows: 15, wisps: 2, fog: 3.0, wispStep: 0.44 },
  { name: 'Abyss', cols: 25, rows: 17, wisps: 3, fog: 2.6, wispStep: 0.37 },
];

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

const params = new URLSearchParams(location.search);
const shotMode = params.get('shot'); // start | play | exit | win (screenshot states)
const baseSeed = Number(params.get('seed')) || Math.floor(Math.random() * 1e9);

const game = {
  state: 'title', // title | playing | paused | won | lost
  difficulty: 1,
  level: 1,
  seed: baseSeed,
  maze: null,
  cell: 32,
  originX: 0,
  originY: 0,
  start: { x: 0, y: 0 },
  exit: { x: 0, y: 0 },
  player: null,
  wisps: [],
  embers: [],
  explored: new Set(),
  trail: [],
  particles: [],
  moves: 0,
  time: 0,
  hearts: 3,
  score: 0,
  embersGot: 0,
  invulnerable: 0,
  flash: 0,
  message: '',
  messageUntil: 0,
  hover: null,
  buttons: [],
  finalStats: null,
};

function announce(text) { statusEl.textContent = text; }
function say(text, seconds = 2.6) {
  game.message = text;
  game.messageUntil = performance.now() / 1000 + seconds;
}
function fmtTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- level setup

function newLevel(level, difficulty, seed) {
  const diff = DIFFICULTIES[difficulty];
  const cols = Math.min(31, diff.cols + (level - 1) * 2);
  const rows = Math.min(21, diff.rows + (level - 1));
  const maze = generateMaze(cols, rows, seed);
  const rand = mulberry32(seed ^ 0x9e3779b9);

  game.level = level;
  game.difficulty = difficulty;
  game.seed = seed;
  game.maze = maze;
  game.cell = Math.floor(Math.min(MAZE_BOX.w / cols, MAZE_BOX.h / rows));
  game.originX = MAZE_BOX.x + Math.floor((MAZE_BOX.w - game.cell * cols) / 2);
  game.originY = MAZE_BOX.y + Math.floor((MAZE_BOX.h - game.cell * rows) / 2);
  game.start = { x: 0, y: rows - 1 };
  game.exit = { x: cols - 1, y: 0 };
  game.explored = new Set();
  game.trail = [];
  game.particles = [];
  game.moves = 0;
  game.time = 0;
  game.hearts = 3;
  game.embersGot = 0;
  game.invulnerable = 0;
  game.flash = 0;
  game.finalStats = null;
  game.player = {
    x: game.start.x, y: game.start.y, // grid position (target cell)
    px: game.start.x, py: game.start.y, // smooth position, in cell units
    fromX: game.start.x, fromY: game.start.y,
    moveT: 1, path: [], facing: 1,
  };

  const dist = bfsDistances(maze, game.start.x, game.start.y);
  const distAt = (x, y) => dist[y * cols + x];
  const farCells = maze.cells
    .filter((c) => distAt(c.x, c.y) > cols * 0.55)
    .filter((c) => !(c.x === game.exit.x && c.y === game.exit.y))
    .sort(() => rand() - 0.5);

  // Embers: scattered rewards, kept apart from each other.
  game.embers = [];
  const emberTarget = 5 + Math.min(4, level - 1);
  for (const c of farCells) {
    if (game.embers.length >= emberTarget) break;
    if (game.embers.some((e) => Math.abs(e.x - c.x) + Math.abs(e.y - c.y) < 5)) continue;
    game.embers.push({ x: c.x, y: c.y, got: false, phase: rand() * Math.PI * 2 });
  }

  // Wisps: hunters that spawn deep in the vault.
  game.wisps = [];
  const wispTarget = diff.wisps + Math.floor((level - 1) / 2);
  for (const c of farCells) {
    if (game.wisps.length >= wispTarget) break;
    if (game.wisps.some((w) => Math.abs(w.x - c.x) + Math.abs(w.y - c.y) < 7)) continue;
    if (game.embers.some((e) => e.x === c.x && e.y === c.y)) continue;
    game.wisps.push({
      x: c.x, y: c.y, px: c.x, py: c.y, fromX: c.x, fromY: c.y,
      moveT: 1, wait: rand() * 0.6, phase: rand() * Math.PI * 2,
    });
  }

  revealAround(game.player.x, game.player.y);
  announce(`Level ${level}. Find the glowing exit gate.`);
}

function revealAround(cx, cy) {
  const radius = DIFFICULTIES[game.difficulty].fog + 0.6;
  const r = Math.ceil(radius);
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (!game.maze.at(x, y)) continue;
      if (Math.hypot(x - cx, y - cy) <= radius) game.explored.add(y * game.maze.cols + x);
    }
  }
}

function exploredPct() {
  return Math.round((game.explored.size / (game.maze.cols * game.maze.rows)) * 100);
}

// ------------------------------------------------------------------- movement

const held = new Set();
const KEY_DIRS = {
  arrowup: 'n', w: 'n', arrowright: 'e', d: 'e',
  arrowdown: 's', s: 's', arrowleft: 'w', a: 'w',
};
let lastDir = null;

function tryStep(dirName) {
  const p = game.player;
  if (p.moveT < 1) return false;
  const cell = game.maze.at(p.x, p.y);
  const dir = DIRS.find((d) => d.name === dirName);
  if (cell.walls[dirName]) { sfx.bump(); return false; }
  p.fromX = p.x; p.fromY = p.y;
  p.x += dir.dx; p.y += dir.dy;
  p.moveT = 0;
  if (dir.dx !== 0) p.facing = dir.dx;
  game.moves++;
  sfx.step();
  return true;
}

function arriveAtCell() {
  const p = game.player;
  revealAround(p.x, p.y);
  game.trail.push({ x: p.x, y: p.y });
  if (game.trail.length > 400) game.trail.shift();

  const ember = game.embers.find((e) => !e.got && e.x === p.x && e.y === p.y);
  if (ember) {
    ember.got = true;
    game.embersGot++;
    game.score += 100;
    burst(p.x, p.y, '#ffb347', 16);
    sfx.ember();
    say(`Ember gathered  ${game.embersGot} / ${game.embers.length}   (+100)`);
  }
  if (p.x === game.exit.x && p.y === game.exit.y) winLevel();
}

function burst(cx, cy, colour, count) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = 0.6 + Math.random() * 1.8;
    game.particles.push({
      x: cx + 0.5, y: cy + 0.5,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.7,
      life: 0.55 + Math.random() * 0.5, age: 0, colour,
      size: 1.6 + Math.random() * 2.6,
    });
  }
}

function winLevel() {
  const timeBonus = Math.max(0, 600 - Math.floor(game.time) * 2);
  const chartBonus = exploredPct() * 2;
  game.score += 250 + timeBonus + chartBonus;
  game.finalStats = {
    time: game.time, moves: game.moves,
    embers: game.embersGot, emberTotal: game.embers.length,
    chart: exploredPct(), timeBonus, chartBonus,
  };
  game.state = 'won';
  burst(game.exit.x, game.exit.y, '#ffe08a', 42);
  burst(game.exit.x, game.exit.y, '#7fe7c4', 26);
  sfx.win();
  announce(`You escaped level ${game.level} in ${fmtTime(game.time)} with ${game.moves} moves.`);
}

function loseLevel() {
  game.state = 'lost';
  sfx.lose();
  announce('The wisps snuffed your lantern. The vault keeps you... this time.');
}

function updatePlayer(dt) {
  const p = game.player;
  if (p.moveT < 1) {
    p.moveT = Math.min(1, p.moveT + dt * 6.4);
    const t = p.moveT;
    const ease = t * t * (3 - 2 * t);
    p.px = p.fromX + (p.x - p.fromX) * ease;
    p.py = p.fromY + (p.y - p.fromY) * ease;
    if (p.moveT >= 1) {
      p.px = p.x; p.py = p.y;
      arriveAtCell();
    }
    return;
  }
  if (game.state !== 'playing') return;
  // Click-to-walk path first, then held keys.
  if (p.path.length > 0) {
    const next = p.path[0];
    const dir = DIRS.find((d) => p.x + d.dx === next.x && p.y + d.dy === next.y);
    if (dir && tryStep(dir.name)) { p.path.shift(); return; }
    p.path = [];
  }
  const wanted = lastDir && held.has(lastDir) ? lastDir : [...held][held.size - 1];
  if (wanted) tryStep(wanted);
}

// ---------------------------------------------------------------------- wisps

function updateWisps(dt) {
  const diff = DIFFICULTIES[game.difficulty];
  const p = game.player;
  for (const w of game.wisps) {
    if (w.moveT < 1) {
      w.moveT = Math.min(1, w.moveT + dt / diff.wispStep);
      const t = w.moveT;
      w.px = w.fromX + (w.x - w.fromX) * t;
      w.py = w.fromY + (w.y - w.fromY) * t;
      if (w.moveT >= 1) { w.px = w.x; w.py = w.y; }
    } else if (game.state === 'playing') {
      w.wait -= dt;
      if (w.wait <= 0) {
        w.wait = 0.04;
        const distToPlayer = Math.abs(w.x - p.x) + Math.abs(w.y - p.y);
        let next = null;
        if (distToPlayer <= 7) {
          const path = bfsPath(game.maze, w.x, w.y, p.x, p.y);
          if (path && path.length > 1) next = path[1];
        }
        if (!next) {
          const options = openNeighbours(game.maze, w.x, w.y);
          next = options[Math.floor(Math.random() * options.length)];
        }
        if (next) {
          w.fromX = w.x; w.fromY = w.y;
          w.x = next.x; w.y = next.y;
          w.moveT = 0;
        }
      }
    }
    // A wisp that touches the keeper steals a heart and scatters.
    if (game.state === 'playing' && game.invulnerable <= 0) {
      if (Math.hypot(w.px - p.px, w.py - p.py) < 0.45) {
        game.hearts--;
        game.invulnerable = 2.2;
        game.flash = 0.55;
        game.time += 5;
        burst(p.x, p.y, '#c792ff', 22);
        sfx.sting();
        if (game.hearts <= 0) { loseLevel(); return; }
        say(`A wisp snatched at your flame!  ${game.hearts} heart${game.hearts === 1 ? '' : 's'} left  (+5s)`);
        // Scatter the wisp to a far corner so the chase resets fairly.
        const corners = [
          { x: 0, y: 0 }, { x: game.maze.cols - 1, y: game.maze.rows - 1 },
          { x: game.maze.cols - 1, y: 0 }, { x: 0, y: game.maze.rows - 1 },
        ].filter((c) => Math.abs(c.x - p.x) + Math.abs(c.y - p.y) > 9);
        const home = corners[Math.floor(Math.random() * corners.length)] || { x: 0, y: 0 };
        w.x = w.px = w.fromX = home.x;
        w.y = w.py = w.fromY = home.y;
        w.moveT = 1;
        w.wait = 1.2;
      }
    }
  }
}

function updateParticles(dt) {
  for (const pt of game.particles) {
    pt.age += dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += 2.4 * dt;
  }
  game.particles = game.particles.filter((pt) => pt.age < pt.life);
}

// ---------------------------------------------------------------------- input

function startRun(difficulty) {
  game.score = 0;
  newLevel(1, difficulty, baseSeed + difficulty * 7919);
  game.state = 'playing';
  say('Find the glowing exit gate. Chart the dark as you go.', 3.4);
}

function nextLevel() {
  newLevel(game.level + 1, game.difficulty, game.seed + 104729);
  game.state = 'playing';
  say(`Level ${game.level} — the vault grows deeper.`, 3);
}

function restartLevel() {
  const score = game.score;
  newLevel(game.level, game.difficulty, game.seed);
  game.score = score;
  game.state = 'playing';
}

const ACTIONS = {
  start0: () => startRun(0),
  start1: () => startRun(1),
  start2: () => startRun(2),
  next: nextLevel,
  retry: restartLevel,
  restart: restartLevel,
  title: () => { game.state = 'title'; },
  pause: () => { if (game.state === 'playing') game.state = 'paused'; else if (game.state === 'paused') game.state = 'playing'; },
  mute: () => setMuted(!isMuted()),
};

window.addEventListener('keydown', (ev) => {
  const key = ev.key.toLowerCase();
  unlockAudio();
  if (KEY_DIRS[key]) {
    ev.preventDefault();
    held.add(KEY_DIRS[key]);
    lastDir = KEY_DIRS[key];
    if (game.state === 'playing') game.player.path = [];
    return;
  }
  if (key === 'p' || key === 'escape') ACTIONS.pause();
  else if (key === 'r' && game.state !== 'title') restartLevel();
  else if (key === 'm') ACTIONS.mute();
  else if (key === '1') startRun(0);
  else if (key === '2') startRun(1);
  else if (key === '3') startRun(2);
  else if (key === 'enter' || key === ' ') {
    ev.preventDefault();
    if (game.state === 'title') startRun(game.difficulty);
    else if (game.state === 'won') nextLevel();
    else if (game.state === 'lost') restartLevel();
    else if (game.state === 'paused') game.state = 'playing';
  }
});
window.addEventListener('keyup', (ev) => {
  const key = ev.key.toLowerCase();
  if (KEY_DIRS[key]) held.delete(KEY_DIRS[key]);
});

function toLogical(ev) {
  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / W, rect.height / H);
  const ox = (rect.width - W * scale) / 2;
  const oy = (rect.height - H * scale) / 2;
  return { x: (ev.clientX - rect.left - ox) / scale, y: (ev.clientY - rect.top - oy) / scale };
}

canvas.addEventListener('pointermove', (ev) => {
  const pt = toLogical(ev);
  const cx = Math.floor((pt.x - game.originX) / game.cell);
  const cy = Math.floor((pt.y - game.originY) / game.cell);
  game.hover = game.maze && game.maze.at(cx, cy) ? { x: cx, y: cy } : null;
});

canvas.addEventListener('pointerdown', (ev) => {
  unlockAudio();
  const pt = toLogical(ev);
  for (const b of game.buttons) {
    if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) {
      sfx.click();
      ACTIONS[b.action]();
      return;
    }
  }
  if (game.state !== 'playing' || !game.hover) return;
  const { x, y } = game.hover;
  // Click-to-walk only over charted ground: the chart is what you know.
  if (!game.explored.has(y * game.maze.cols + x)) {
    say('That ground is still uncharted — walk your lantern closer first.');
    return;
  }
  const p = game.player;
  const path = bfsPath(game.maze, p.x, p.y, x, y,
    (cx, cy) => game.explored.has(cy * game.maze.cols + cx));
  if (path && path.length > 1) p.path = path.slice(1);
});

// ------------------------------------------------------------------ rendering

function cellPx(x, y) {
  return { x: game.originX + x * game.cell, y: game.originY + y * game.cell };
}
function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
  h = Math.imul(h ^ (h >> 13), 1274126177);
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function brightnessAt(x, y) {
  const p = game.player;
  const d = Math.hypot(x - p.px, y - p.py);
  const fog = DIFFICULTIES[game.difficulty].fog;
  const lit = Math.max(0, 1 - Math.max(0, d - fog * 0.45) / (fog * 0.85));
  const remembered = game.explored.has(y * game.maze.cols + x) ? 0.64 : 0.34;
  return Math.max(remembered, 0.34 + 0.66 * lit);
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawMaze(now) {
  const { maze, cell } = game;
  // Backdrop slab.
  ctx.fillStyle = '#0b161d';
  roundRect(MAZE_BOX.x - 10, MAZE_BOX.y - 10, MAZE_BOX.w + 20, MAZE_BOX.h + 20, 18);
  ctx.fill();
  ctx.strokeStyle = 'rgba(127,231,196,0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Floors with a per-cell stone tint.
  for (const c of maze.cells) {
    const { x, y } = cellPx(c.x, c.y);
    const v = hash2(c.x, c.y);
    const base = 34 + Math.floor(v * 12);
    ctx.fillStyle = `rgb(${base - 6},${base + 14},${base + 20})`;
    ctx.fillRect(x, y, cell, cell);
    if (v > 0.72) { // mossy fleck
      ctx.fillStyle = 'rgba(90,160,110,0.20)';
      ctx.beginPath();
      ctx.arc(x + cell * (0.25 + v * 0.5), y + cell * 0.7, cell * 0.13, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Trail of footprints through charted ground.
  ctx.fillStyle = 'rgba(255,209,138,0.28)';
  for (const t of game.trail) {
    const { x, y } = cellPx(t.x, t.y);
    ctx.beginPath();
    ctx.arc(x + cell / 2, y + cell / 2, Math.max(1.6, cell * 0.06), 0, Math.PI * 2);
    ctx.fill();
  }

  // Start pad.
  {
    const { x, y } = cellPx(game.start.x, game.start.y);
    ctx.strokeStyle = 'rgba(255,209,138,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x + cell / 2, y + cell / 2, cell * 0.34, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Exit gate (drawn again brighter after the darkness pass).
  drawExitGate(now, 1);

  // Embers on charted ground.
  for (const e of game.embers) {
    if (e.got || !game.explored.has(e.y * maze.cols + e.x)) continue;
    const { x, y } = cellPx(e.x, e.y);
    const flick = 0.85 + 0.15 * Math.sin(now * 6 + e.phase);
    ctx.save();
    ctx.translate(x + cell / 2, y + cell / 2);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#ffb347';
    const s = cell * 0.17 * flick;
    ctx.fillRect(-s, -s, s * 2, s * 2);
    ctx.fillStyle = '#ffe6b0';
    ctx.fillRect(-s / 2, -s / 2, s, s);
    ctx.restore();
  }

  // Walls: thick stone with a pale top edge.
  ctx.lineCap = 'round';
  for (const c of maze.cells) {
    const { x, y } = cellPx(c.x, c.y);
    const segs = [];
    if (c.walls.n) segs.push([x, y, x + cell, y]);
    if (c.walls.s) segs.push([x, y + cell, x + cell, y + cell]);
    if (c.walls.w) segs.push([x, y, x, y + cell]);
    if (c.walls.e) segs.push([x + cell, y, x + cell, y + cell]);
    for (const [x1, y1, x2, y2] of segs) {
      ctx.strokeStyle = '#406a82';
      ctx.lineWidth = Math.max(3, cell * 0.2);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = 'rgba(168,216,234,0.5)';
      ctx.lineWidth = Math.max(1, cell * 0.055);
      ctx.beginPath(); ctx.moveTo(x1, y1 - cell * 0.05); ctx.lineTo(x2, y2 - cell * 0.05); ctx.stroke();
    }
  }

  // Darkness: uncharted cells are silhouettes, charted cells are remembered
  // dimly, and the lantern burns a warm hole around the keeper.
  for (const c of maze.cells) {
    const b = brightnessAt(c.x, c.y);
    if (b >= 0.99) continue;
    const { x, y } = cellPx(c.x, c.y);
    ctx.fillStyle = `rgba(3,8,13,${(1 - b).toFixed(3)})`;
    ctx.fillRect(x, y, cell, cell);
  }
  const p = game.player;
  const pc = cellPx(p.px, p.py);
  const flicker = 1 + 0.045 * Math.sin(now * 11) + 0.03 * Math.sin(now * 23 + 1.7);
  const glowR = cell * DIFFICULTIES[game.difficulty].fog * 1.05 * flicker;
  const glow = ctx.createRadialGradient(pc.x + cell / 2, pc.y + cell / 2, cell * 0.2,
    pc.x + cell / 2, pc.y + cell / 2, glowR);
  glow.addColorStop(0, 'rgba(255,196,96,0.34)');
  glow.addColorStop(0.55, 'rgba(255,170,70,0.13)');
  glow.addColorStop(1, 'rgba(255,170,70,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(pc.x + cell / 2 - glowR, pc.y + cell / 2 - glowR, glowR * 2, glowR * 2);

  // The exit beacon shines through the dark so the way out is always marked.
  drawExitGate(now, 0.92);
  drawExitLabel(now);

  // Hover highlight for click-to-walk.
  if (game.state === 'playing' && game.hover) {
    const { x, y } = cellPx(game.hover.x, game.hover.y);
    const known = game.explored.has(game.hover.y * maze.cols + game.hover.x);
    ctx.strokeStyle = known ? 'rgba(255,209,138,0.85)' : 'rgba(150,170,190,0.4)';
    ctx.lineWidth = 2;
    roundRect(x + 3, y + 3, cell - 6, cell - 6, 6);
    ctx.stroke();
  }
  // Planned click-to-walk route.
  if (p.path.length > 0) {
    ctx.fillStyle = 'rgba(255,209,138,0.75)';
    for (const step of p.path) {
      const { x, y } = cellPx(step.x, step.y);
      ctx.beginPath();
      ctx.arc(x + cell / 2, y + cell / 2, Math.max(2, cell * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  for (const w of game.wisps) drawWisp(w, now);
  drawKeeper(now);

  // Particles.
  for (const pt of game.particles) {
    const { x, y } = cellPx(pt.x - 0.5, pt.y - 0.5);
    ctx.globalAlpha = Math.max(0, 1 - pt.age / pt.life);
    ctx.fillStyle = pt.colour;
    ctx.beginPath();
    ctx.arc(x + cell / 2, y + cell / 2, pt.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (game.flash > 0) {
    ctx.fillStyle = `rgba(150,90,255,${(game.flash * 0.35).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
  }
}

function drawExitGate(now, alpha) {
  const { cell } = game;
  const { x, y } = cellPx(game.exit.x, game.exit.y);
  const cx = x + cell / 2;
  const pulse = 0.75 + 0.25 * Math.sin(now * 3.2);
  ctx.save();
  ctx.globalAlpha = alpha;
  // Beacon column.
  const beam = ctx.createLinearGradient(0, y - cell * 2.6, 0, y + cell);
  beam.addColorStop(0, 'rgba(127,231,196,0)');
  beam.addColorStop(1, `rgba(127,231,196,${0.30 * pulse})`);
  ctx.fillStyle = beam;
  ctx.fillRect(cx - cell * 0.3, y - cell * 2.6, cell * 0.6, cell * 3.6);
  // Gate arch and glowing door.
  ctx.fillStyle = '#123c33';
  roundRect(x + cell * 0.14, y + cell * 0.08, cell * 0.72, cell * 0.9, cell * 0.3);
  ctx.fill();
  const door = ctx.createLinearGradient(0, y, 0, y + cell);
  door.addColorStop(0, '#b8ffe2');
  door.addColorStop(1, '#2fbf8f');
  ctx.fillStyle = door;
  roundRect(x + cell * 0.24, y + cell * 0.18, cell * 0.52, cell * 0.8, cell * 0.22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(cx, y + cell * 0.2);
  ctx.lineTo(cx, y + cell * 0.98);
  ctx.stroke();
  // Pulsing ring on the floor.
  ctx.strokeStyle = `rgba(127,231,196,${0.55 * pulse})`;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(cx, y + cell / 2, cell * (0.42 + 0.08 * Math.sin(now * 3.2)), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawExitLabel(now) {
  const { cell } = game;
  const { x, y } = cellPx(game.exit.x, game.exit.y);
  const label = 'EXIT';
  ctx.font = `700 ${Math.max(11, cell * 0.34)}px system-ui, sans-serif`;
  const w = ctx.measureText(label).width + 14;
  const lx = Math.min(x + cell / 2 - w / 2, MAZE_BOX.x + MAZE_BOX.w - w);
  const ly = (game.exit.y === 0 ? y + cell + 5 : y - cell * 0.62) + Math.sin(now * 3.2) * 2;
  ctx.fillStyle = 'rgba(6,32,26,0.88)';
  roundRect(lx, ly, w, 22, 11);
  ctx.fill();
  ctx.strokeStyle = 'rgba(127,231,196,0.8)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = '#a9f5d8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, lx + w / 2, ly + 11.5);
}

function drawKeeper(now) {
  const { cell } = game;
  const p = game.player;
  const { x, y } = cellPx(p.px, p.py);
  const cx = x + cell / 2;
  const moving = p.moveT < 1;
  const bob = moving ? Math.abs(Math.sin(now * 16)) * cell * 0.06 : Math.sin(now * 2.4) * cell * 0.02;
  const cy = y + cell / 2 - bob;
  if (game.invulnerable > 0 && Math.floor(now * 10) % 2 === 0) ctx.globalAlpha = 0.45;
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(cx, y + cell * 0.86, cell * 0.3, cell * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cloak: a rounded hood-and-shoulders silhouette.
  ctx.fillStyle = '#e8a13c';
  ctx.beginPath();
  ctx.ellipse(cx, cy + cell * 0.02, cell * 0.31, cell * 0.42, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#c47b24';
  ctx.beginPath();
  ctx.ellipse(cx + cell * 0.13, cy + cell * 0.08, cell * 0.19, cell * 0.34, 0, 0, Math.PI * 2);
  ctx.fill();
  // Trim at the hem.
  ctx.strokeStyle = '#ffe1a8';
  ctx.lineWidth = Math.max(1.6, cell * 0.05);
  ctx.beginPath();
  ctx.ellipse(cx, cy + cell * 0.02, cell * 0.31, cell * 0.42, 0, Math.PI * 0.25, Math.PI * 0.75);
  ctx.stroke();
  // Face in the hood.
  ctx.fillStyle = '#2b1d12';
  ctx.beginPath();
  ctx.arc(cx, cy - cell * 0.16, cell * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd98f';
  const look = p.facing * cell * 0.05;
  ctx.beginPath();
  ctx.arc(cx - cell * 0.075 + look, cy - cell * 0.17, cell * 0.042, 0, Math.PI * 2);
  ctx.arc(cx + cell * 0.075 + look, cy - cell * 0.17, cell * 0.042, 0, Math.PI * 2);
  ctx.fill();
  // Lantern in hand.
  const lx = cx + p.facing * cell * 0.38;
  const ly = cy + cell * 0.16 + Math.sin(now * 5) * cell * 0.03;
  const lg = ctx.createRadialGradient(lx, ly, 1, lx, ly, cell * 0.55);
  lg.addColorStop(0, 'rgba(255,220,150,0.95)');
  lg.addColorStop(0.35, 'rgba(255,190,90,0.45)');
  lg.addColorStop(1, 'rgba(255,190,90,0)');
  ctx.fillStyle = lg;
  ctx.beginPath();
  ctx.arc(lx, ly, cell * 0.55, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5a3d16';
  ctx.lineWidth = 2;
  roundRect(lx - cell * 0.09, ly - cell * 0.13, cell * 0.18, cell * 0.26, 3);
  ctx.stroke();
  ctx.fillStyle = '#fff3cf';
  ctx.beginPath();
  ctx.arc(lx, ly, cell * 0.055, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawWisp(w, now) {
  const { cell } = game;
  const { x, y } = cellPx(w.px, w.py);
  const cx = x + cell / 2;
  const cy = y + cell / 2 + Math.sin(now * 3.4 + w.phase) * cell * 0.07;
  const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, cell * 0.62);
  glow.addColorStop(0, 'rgba(199,146,255,0.55)');
  glow.addColorStop(1, 'rgba(199,146,255,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, cell * 0.62, 0, Math.PI * 2);
  ctx.fill();
  // Teardrop body with a wavy tail.
  ctx.fillStyle = '#8b5cf6';
  ctx.beginPath();
  ctx.moveTo(cx, cy - cell * 0.4);
  ctx.quadraticCurveTo(cx + cell * 0.34, cy - cell * 0.05, cx + cell * 0.24, cy + cell * 0.28);
  for (let i = 0; i < 3; i++) {
    const tx = cx + cell * 0.24 - (i + 0.5) * cell * 0.16;
    ctx.quadraticCurveTo(tx, cy + cell * (0.42 + 0.08 * Math.sin(now * 9 + w.phase + i)),
      tx - cell * 0.08, cy + cell * 0.28);
  }
  ctx.quadraticCurveTo(cx - cell * 0.34, cy - cell * 0.05, cx, cy - cell * 0.4);
  ctx.fill();
  ctx.fillStyle = '#e9dcff';
  ctx.beginPath();
  ctx.arc(cx - cell * 0.11, cy - cell * 0.08, cell * 0.06, 0, Math.PI * 2);
  ctx.arc(cx + cell * 0.11, cy - cell * 0.08, cell * 0.06, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2a1450';
  const p = game.player;
  const lookX = Math.sign(p.px - w.px) * cell * 0.025;
  ctx.beginPath();
  ctx.arc(cx - cell * 0.11 + lookX, cy - cell * 0.08, cell * 0.028, 0, Math.PI * 2);
  ctx.arc(cx + cell * 0.11 + lookX, cy - cell * 0.08, cell * 0.028, 0, Math.PI * 2);
  ctx.fill();
}

// ----------------------------------------------------------------- HUD / chart

function text(str, x, y, { size = 16, colour = '#dcebf2', weight = 400, align = 'left' } = {}) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.fillStyle = colour;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(str, x, y);
}

function drawButton(x, y, w, h, label, action, { primary = false, sub = '' } = {}) {
  game.buttons.push({ x, y, w, h, action });
  ctx.fillStyle = primary ? '#e8a13c' : 'rgba(38,66,84,0.92)';
  roundRect(x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = primary ? '#ffd98f' : 'rgba(168,216,234,0.45)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  text(label, x + w / 2, y + h / 2 + (sub ? -2 : 6),
    { size: 17, weight: 700, align: 'center', colour: primary ? '#2b1d12' : '#eaf4f9' });
  if (sub) {
    text(sub, x + w / 2, y + h / 2 + 17,
      { size: 12.5, align: 'center', colour: primary ? '#5a3d16' : '#9fc3d4' });
  }
}

function drawChart(x, y, w) {
  const { maze } = game;
  const mc = Math.min(w / maze.cols, 190 / maze.rows);
  const mw = mc * maze.cols;
  const mh = mc * maze.rows;
  const ox = x + (w - mw) / 2;
  text(`CHART  ·  ${exploredPct()}% EXPLORED`, x, y - 8,
    { size: 13, weight: 700, colour: '#9fc3d4' });
  ctx.fillStyle = '#08131a';
  roundRect(ox - 6, y - 2, mw + 12, mh + 12, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(127,231,196,0.25)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  for (const c of maze.cells) {
    const px = ox + c.x * mc;
    const py = y + 4 + c.y * mc;
    if (!game.explored.has(c.y * maze.cols + c.x)) {
      ctx.fillStyle = 'rgba(70,100,120,0.16)';
      ctx.fillRect(px + 0.5, py + 0.5, mc - 1, mc - 1);
      continue;
    }
    ctx.fillStyle = '#2c5a68';
    ctx.fillRect(px, py, mc, mc);
    ctx.strokeStyle = '#0d212c';
    ctx.lineWidth = Math.max(1, mc * 0.22);
    ctx.beginPath();
    if (c.walls.n) { ctx.moveTo(px, py); ctx.lineTo(px + mc, py); }
    if (c.walls.s) { ctx.moveTo(px, py + mc); ctx.lineTo(px + mc, py + mc); }
    if (c.walls.w) { ctx.moveTo(px, py); ctx.lineTo(px, py + mc); }
    if (c.walls.e) { ctx.moveTo(px + mc, py); ctx.lineTo(px + mc, py + mc); }
    ctx.stroke();
  }
  // Embers already charted, the exit star, and the keeper.
  for (const e of game.embers) {
    if (e.got || !game.explored.has(e.y * maze.cols + e.x)) continue;
    ctx.fillStyle = '#ffb347';
    ctx.beginPath();
    ctx.arc(ox + (e.x + 0.5) * mc, y + 4 + (e.y + 0.5) * mc, Math.max(2, mc * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }
  const ex = ox + (game.exit.x + 0.5) * mc;
  const ey = y + 4 + (game.exit.y + 0.5) * mc;
  ctx.fillStyle = '#7fe7c4';
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? mc * 0.52 : mc * 0.24;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = ex + Math.cos(a) * r;
    const py = ey + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  const p = game.player;
  ctx.fillStyle = '#ffd98f';
  ctx.strokeStyle = '#2b1d12';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(ox + (p.px + 0.5) * mc, y + 4 + (p.py + 0.5) * mc, Math.max(3, mc * 0.34), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  return mh + 16;
}

function drawPanel(now) {
  const x = PANEL_X;
  const w = W - PANEL_X - 28;
  ctx.fillStyle = 'rgba(11,24,32,0.92)';
  roundRect(x - 12, 18, w + 24, H - 36, 18);
  ctx.fill();
  ctx.strokeStyle = 'rgba(127,231,196,0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  text('THE LANTERN VAULT', x, 52, { size: 19, weight: 800, colour: '#ffd98f' });
  text(`Level ${game.level}  ·  ${DIFFICULTIES[game.difficulty].name}`, x, 76,
    { size: 14.5, colour: '#9fc3d4' });

  // The run, timed and counted.
  text('TIME', x, 116, { size: 12.5, weight: 700, colour: '#7fa6ba' });
  text(fmtTime(game.time), x, 152, { size: 40, weight: 800, colour: '#ffffff' });
  text('MOVES', x + 150, 116, { size: 12.5, weight: 700, colour: '#7fa6ba' });
  text(String(game.moves), x + 150, 152, { size: 40, weight: 800, colour: '#ffffff' });

  text('SCORE', x, 188, { size: 12.5, weight: 700, colour: '#7fa6ba' });
  text(String(game.score), x, 214, { size: 24, weight: 700, colour: '#ffd98f' });
  text('EMBERS', x + 150, 188, { size: 12.5, weight: 700, colour: '#7fa6ba' });
  text(`${game.embersGot} / ${game.embers.length}`, x + 150, 214,
    { size: 24, weight: 700, colour: '#ffb347' });

  // Hearts.
  for (let i = 0; i < 3; i++) {
    const hx = x + 16 + i * 34;
    const hy = 244;
    ctx.fillStyle = i < game.hearts ? '#ff6b81' : 'rgba(120,140,155,0.35)';
    ctx.beginPath();
    ctx.moveTo(hx, hy + 10);
    ctx.bezierCurveTo(hx - 13, hy - 4, hx - 5, hy - 14, hx, hy - 6);
    ctx.bezierCurveTo(hx + 5, hy - 14, hx + 13, hy - 4, hx, hy + 10);
    ctx.fill();
  }
  text(game.state === 'paused' ? 'PAUSED' : 'wisps steal hearts', x + 118, 250,
    { size: 13, colour: '#9fc3d4' });

  const chartH = drawChart(x, 292, w);
  const legendY = 292 + chartH + 22;
  ctx.fillStyle = '#ffd98f';
  ctx.beginPath(); ctx.arc(x + 7, legendY - 5, 5, 0, Math.PI * 2); ctx.fill();
  text('you', x + 20, legendY, { size: 13.5, colour: '#cfe3ec' });
  ctx.fillStyle = '#7fe7c4';
  ctx.beginPath(); ctx.arc(x + 78, legendY - 5, 5, 0, Math.PI * 2); ctx.fill();
  text('exit gate', x + 91, legendY, { size: 13.5, colour: '#cfe3ec' });
  ctx.fillStyle = '#ffb347';
  ctx.beginPath(); ctx.arc(x + 182, legendY - 5, 5, 0, Math.PI * 2); ctx.fill();
  text('ember', x + 195, legendY, { size: 13.5, colour: '#cfe3ec' });

  text('WASD / arrows — walk', x, legendY + 34, { size: 13.5, colour: '#8fb2c4' });
  text('Click charted ground — walk there', x, legendY + 56, { size: 13.5, colour: '#8fb2c4' });
  text('P pause · R restart · M mute', x, legendY + 78, { size: 13.5, colour: '#8fb2c4' });

  drawButton(x, H - 92, 86, 42, game.state === 'paused' ? 'Resume' : 'Pause', 'pause');
  drawButton(x + 96, H - 92, 96, 42, 'Restart', 'restart');
  drawButton(x + 202, H - 92, 86, 42, isMuted() ? 'Unmute' : 'Mute', 'mute');
}

// -------------------------------------------------------------------- overlays

function overlayPanel(w, h) {
  const x = MAZE_BOX.x + (MAZE_BOX.w - w) / 2;
  const y = MAZE_BOX.y + (MAZE_BOX.h - h) / 2;
  ctx.fillStyle = 'rgba(7,17,24,0.87)';
  roundRect(x, y, w, h, 22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,209,138,0.5)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  return { x, y };
}

function drawTitle() {
  const { x, y } = overlayPanel(600, 500);
  const cx = x + 300;
  text('THE LANTERN VAULT', cx, y + 78, { size: 44, weight: 800, align: 'center', colour: '#ffd98f' });
  text('Chart the dark. Dodge the wisps. Reach the gate.', cx, y + 112,
    { size: 17, align: 'center', colour: '#b9d6e2' });
  const lines = [
    'Your lantern reveals the maze around you, and every cell',
    'you have seen is inked onto the chart — watch it fill in.',
    'Gather embers for score. The violet wisps hunt your light:',
    'each touch steals a heart and adds 5 seconds.',
    'The exit gate glows through the dark, top-right. Every run',
    'is timed, and every step is counted.',
  ];
  lines.forEach((line, i) => {
    text(line, cx, y + 152 + i * 24, { size: 16, align: 'center', colour: '#dcebf2' });
  });
  const labels = [
    ['Wander', '17×13 · 1 wisp · wide light'],
    ['Deep', '21×15 · 2 wisps'],
    ['Abyss', '25×17 · 3 wisps · dim light'],
  ];
  labels.forEach(([name, sub], i) => {
    drawButton(x + 42 + i * 178, y + 318, 164, 62, name, `start${i}`,
      { primary: i === 1, sub });
  });
  text('WASD / arrow keys to walk · click charted ground to walk there', cx, y + 424,
    { size: 14, align: 'center', colour: '#8fb2c4' });
  text('P pause · R restart · M mute · Enter starts Deep', cx, y + 450,
    { size: 14, align: 'center', colour: '#8fb2c4' });
}

function drawWon() {
  const s = game.finalStats;
  const { x, y } = overlayPanel(520, 440);
  const cx = x + 260;
  text('YOU REACHED THE GATE', cx, y + 72, { size: 34, weight: 800, align: 'center', colour: '#a9f5d8' });
  text(`Level ${game.level} cleared`, cx, y + 104, { size: 16, align: 'center', colour: '#b9d6e2' });
  const rows = [
    ['Time', fmtTime(s.time)],
    ['Moves', String(s.moves)],
    ['Embers', `${s.embers} / ${s.emberTotal}`],
    ['Chart explored', `${s.chart}%`],
    ['Time bonus', `+${s.timeBonus}`],
    ['Chart bonus', `+${s.chartBonus}`],
    ['Score', String(game.score)],
  ];
  rows.forEach(([k, v], i) => {
    const ry = y + 148 + i * 32;
    text(k, x + 90, ry, { size: 17, colour: '#9fc3d4' });
    text(v, x + 430, ry, { size: 17, weight: 700, align: 'right', colour: '#ffffff' });
  });
  drawButton(x + 70, y + 372, 180, 48, `Level ${game.level + 1}`, 'next', { primary: true });
  drawButton(x + 270, y + 372, 180, 48, 'Title', 'title');
}

function drawLost() {
  const { x, y } = overlayPanel(520, 340);
  const cx = x + 260;
  text('THE LIGHT GOES OUT', cx, y + 80, { size: 36, weight: 800, align: 'center', colour: '#c792ff' });
  text('The wisps snuffed your lantern on level ' + game.level + '.', cx, y + 118,
    { size: 16.5, align: 'center', colour: '#dcebf2' });
  text(`You charted ${exploredPct()}% of the vault in ${fmtTime(game.time)} (${game.moves} moves).`,
    cx, y + 148, { size: 16.5, align: 'center', colour: '#dcebf2' });
  drawButton(x + 70, y + 200, 180, 52, 'Try again', 'retry', { primary: true });
  drawButton(x + 270, y + 200, 180, 52, 'Title', 'title');
  text('Enter retries the same maze', cx, y + 292, { size: 14, align: 'center', colour: '#8fb2c4' });
}

function drawPaused() {
  const { x, y } = overlayPanel(380, 220);
  const cx = x + 190;
  text('PAUSED', cx, y + 80, { size: 38, weight: 800, align: 'center', colour: '#ffd98f' });
  drawButton(x + 40, y + 116, 140, 48, 'Resume', 'pause', { primary: true });
  drawButton(x + 200, y + 116, 140, 48, 'Restart', 'restart');
}

function draw(now) {
  game.buttons = [];
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0a1620');
  bg.addColorStop(1, '#060d13');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  drawMaze(now);
  drawPanel(now);
  if (game.state === 'title') drawTitle();
  else if (game.state === 'won') drawWon();
  else if (game.state === 'lost') drawLost();
  else if (game.state === 'paused') drawPaused();

  if (game.message && now < game.messageUntil && game.state === 'playing') {
    ctx.font = '600 16px system-ui, sans-serif';
    const w = ctx.measureText(game.message).width + 36;
    const x = MAZE_BOX.x + (MAZE_BOX.w - w) / 2;
    const y = MAZE_BOX.y + MAZE_BOX.h - 52;
    ctx.fillStyle = 'rgba(7,17,24,0.88)';
    roundRect(x, y, w, 38, 19);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,209,138,0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    text(game.message, x + w / 2, y + 24, { size: 16, weight: 600, align: 'center', colour: '#ffe9c4' });
  }
}

// ------------------------------------------------------------------------ loop

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
}
window.addEventListener('resize', resize);
resize();

let lastFrame = performance.now();
function frame(nowMs) {
  const now = nowMs / 1000;
  const dt = Math.min(0.05, (nowMs - lastFrame) / 1000);
  lastFrame = nowMs;
  if (game.state === 'playing' && !shotMode) {
    game.time += dt;
    game.invulnerable = Math.max(0, game.invulnerable - dt);
    updatePlayer(dt);
    updateWisps(dt);
  } else if (game.state === 'won' || game.state === 'lost') {
    updatePlayer(dt);
  }
  game.flash = Math.max(0, game.flash - dt);
  updateParticles(dt);

  const rect = canvas.getBoundingClientRect();
  const scale = Math.min(rect.width / W, rect.height / H);
  const dpr = canvas.width / rect.width;
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale,
    dpr * (rect.width - W * scale) / 2, dpr * (rect.height - H * scale) / 2);
  draw(now);
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------- screenshot states
// ?shot=start|play|exit|win&seed=N renders a genuine gameplay state for the
// entry screenshots: the keeper is walked along the real solution path with
// the real step/reveal/ember rules, then the clock is frozen.

function walkSolution(fraction) {
  const path = bfsPath(game.maze, game.start.x, game.start.y, game.exit.x, game.exit.y);
  const steps = Math.floor((path.length - 1) * fraction);
  game.state = 'playing';
  game.time = 4;
  for (let i = 1; i <= steps; i++) {
    const p = game.player;
    p.fromX = p.x; p.fromY = p.y;
    p.x = path[i].x; p.y = path[i].y;
    p.px = p.x; p.py = p.y; p.moveT = 1;
    if (path[i].x !== path[i - 1].x) p.facing = Math.sign(path[i].x - path[i - 1].x);
    game.moves++;
    game.time += 0.62;
    arriveAtCell();
    if (game.state !== 'playing') break;
  }
  game.message = '';
}

function setupShot() {
  newLevel(1, 1, baseSeed + 7919);
  if (shotMode === 'start') {
    game.state = 'title';
  } else if (shotMode === 'play') {
    walkSolution(0.46);
  } else if (shotMode === 'exit') {
    walkSolution(0.93);
    say('The gate is close — mind the wisp.', 9999);
  } else if (shotMode === 'win') {
    walkSolution(1);
  }
  game.particles = shotMode === 'win'
    ? game.particles.filter((pt) => Math.abs(pt.x - game.exit.x) < 2 && Math.abs(pt.y - game.exit.y) < 2)
    : [];
  // Keep one wisp in frame for the action shots, parked on a charted cell
  // near (but not on) the keeper, exactly where a chase would have brought it.
  if ((shotMode === 'play' || shotMode === 'exit') && game.wisps.length > 0) {
    const p = game.player;
    const spots = game.maze.cells
      .filter((c) => game.explored.has(c.y * game.maze.cols + c.x))
      .filter((c) => Math.abs(c.x - p.x) + Math.abs(c.y - p.y) >= 3)
      .filter((c) => Math.abs(c.x - p.x) + Math.abs(c.y - p.y) <= 5)
      .sort((a, b) => (Math.abs(b.x - p.x) + Math.abs(b.y - p.y)) - (Math.abs(a.x - p.x) + Math.abs(a.y - p.y)));
    if (spots.length > 0) {
      const w = game.wisps[0];
      w.x = w.px = w.fromX = spots[0].x;
      w.y = w.py = w.fromY = spots[0].y;
      w.moveT = 1;
    }
  }
}

if (shotMode) setupShot();
else {
  newLevel(1, 1, baseSeed + 7919);
  game.state = 'title';
}
requestAnimationFrame(frame);
