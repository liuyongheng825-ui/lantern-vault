// Maze generation and pathfinding for The Lantern Vault.
// A maze is a grid of cells; each cell records which of its four walls stand.
// Generation is a seeded recursive-backtracker walk, then a few extra walls are
// knocked through ("braiding") so the maze has loops and more than one route.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DIRS = [
  { name: 'n', dx: 0, dy: -1, opposite: 's' },
  { name: 'e', dx: 1, dy: 0, opposite: 'w' },
  { name: 's', dx: 0, dy: 1, opposite: 'n' },
  { name: 'w', dx: -1, dy: 0, opposite: 'e' },
];

export function generateMaze(cols, rows, seed, braidChance = 0.09) {
  const rand = mulberry32(seed);
  const cells = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      cells.push({ x, y, walls: { n: true, e: true, s: true, w: true }, seen: false });
    }
  }
  const at = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows ? null : cells[y * cols + x]);

  // Iterative depth-first carving from a random start cell.
  const start = at(Math.floor(rand() * cols), Math.floor(rand() * rows));
  const stack = [start];
  start.seen = true;
  while (stack.length > 0) {
    const cur = stack[stack.length - 1];
    const options = [];
    for (const d of DIRS) {
      const next = at(cur.x + d.dx, cur.y + d.dy);
      if (next && !next.seen) options.push({ d, next });
    }
    if (options.length === 0) { stack.pop(); continue; }
    const { d, next } = options[Math.floor(rand() * options.length)];
    cur.walls[d.name] = false;
    next.walls[d.opposite] = false;
    next.seen = true;
    stack.push(next);
  }

  // Braid: knock through some remaining internal walls to create loops,
  // favouring dead ends so escapes exist when a wisp corners you.
  for (const cell of cells) {
    const open = DIRS.filter((d) => !cell.walls[d.name]).length;
    const chance = open <= 1 ? braidChance * 2.2 : braidChance;
    if (rand() > chance) continue;
    const closed = DIRS.filter((d) => cell.walls[d.name] && at(cell.x + d.dx, cell.y + d.dy));
    if (closed.length === 0) continue;
    const d = closed[Math.floor(rand() * closed.length)];
    cell.walls[d.name] = false;
    at(cell.x + d.dx, cell.y + d.dy).walls[d.opposite] = false;
  }

  return { cols, rows, cells, at };
}

// Open neighbours of a cell, as {x, y, dir} entries.
export function openNeighbours(maze, x, y) {
  const cell = maze.at(x, y);
  const out = [];
  for (const d of DIRS) {
    if (!cell.walls[d.name]) out.push({ x: x + d.dx, y: y + d.dy, dir: d.name });
  }
  return out;
}

// Breadth-first shortest path from (sx,sy) to (tx,ty), inclusive of both ends,
// or null when unreachable. `passable(x,y)` may veto cells (used to keep
// click-to-walk inside charted ground).
export function bfsPath(maze, sx, sy, tx, ty, passable = null) {
  if (sx === tx && sy === ty) return [{ x: sx, y: sy }];
  const key = (x, y) => y * maze.cols + x;
  const prev = new Map([[key(sx, sy), null]]);
  const queue = [{ x: sx, y: sy }];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    for (const n of openNeighbours(maze, cur.x, cur.y)) {
      if (prev.has(key(n.x, n.y))) continue;
      if (passable && !passable(n.x, n.y) && !(n.x === tx && n.y === ty)) continue;
      prev.set(key(n.x, n.y), cur);
      if (n.x === tx && n.y === ty) {
        const path = [n];
        let p = cur;
        while (p) { path.push(p); p = prev.get(key(p.x, p.y)); }
        return path.reverse();
      }
      queue.push(n);
    }
  }
  return null;
}

// Breadth-first distance (in steps) from (sx,sy) to every reachable cell.
export function bfsDistances(maze, sx, sy) {
  const dist = new Array(maze.cols * maze.rows).fill(Infinity);
  dist[sy * maze.cols + sx] = 0;
  const queue = [{ x: sx, y: sy }];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const d = dist[cur.y * maze.cols + cur.x];
    for (const n of openNeighbours(maze, cur.x, cur.y)) {
      if (dist[n.y * maze.cols + n.x] === Infinity) {
        dist[n.y * maze.cols + n.x] = d + 1;
        queue.push(n);
      }
    }
  }
  return dist;
}
