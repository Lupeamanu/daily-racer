// Deterministic race simulation, shared by the browser, the leaderboard Worker and tests.
// A run is just its per-frame inputs; replaying them always gives the same race.

export const DT = 1 / 60, LAPS = 3, W = 60, WORLD = 1000, GATE_EVERY = 4, MAX_FRAMES = 3 * 60 * 60;

// 16 evenly spaced checkpoints, passed in order; the last (0) is the finish line.
// Spacing (15 pts) > trigger window (8 pts), so you can't skip any without driving the track.
export const checkpoints = (n) => Array.from({ length: 16 }, (_, k) => ((k + 1) * n) / 16 % n);

export function newRace(pts) {
  const [x, y] = pts[0], [x1, y1] = pts[1];
  return { car: { x, y, a: Math.atan2(y1 - y, x1 - x), v: 0 }, idx: 0, frame: 0, lap: 1, next: 0,
    finished: false, splits: [], cps: checkpoints(pts.length) };
}

// Nearest centerline point, searched near the last one; full scan if it ran off the window edge.
function nearest(pts, car, from) {
  const n = pts.length, d2 = (i) => (pts[i][0] - car.x) ** 2 + (pts[i][1] - car.y) ** 2;
  let bi = from, bd = d2(from), bk = 0;
  for (let k = -12; k <= 12; k++) {
    const i = (from + k + n) % n, dd = d2(i);
    if (dd < bd) { bd = dd; bi = i; bk = k; }
  }
  if (Math.abs(bk) === 12) for (let i = 0; i < n; i++) { const dd = d2(i); if (dd < bd) { bd = dd; bi = i; } }
  return [bi, Math.sqrt(bd)];
}

// Advance exactly one frame.
export function step(r, pts, inp) {
  if (r.finished) return;
  const n = pts.length, car = r.car, dt = DT;
  const [i, dist] = nearest(pts, car, r.idx), on = dist < W / 2;
  r.idx = i;
  car.v += (inp.gas ? 600 : 0) * dt - (inp.brake ? 900 : 0) * dt;
  car.v -= car.v * (on ? 0.8 : 3) * dt;
  car.v = Math.max(-150, Math.min(on ? 520 : 180, car.v));
  car.a += inp.steer * 3.2 * dt * Math.max(-1, Math.min(1, car.v / 200));
  car.x = Math.max(0, Math.min(WORLD, car.x + Math.cos(car.a) * car.v * dt));
  car.y = Math.max(0, Math.min(WORLD, car.y + Math.sin(car.a) * car.v * dt));
  r.frame++;
  // a checkpoint counts only once you're past it
  const ahead = (i - r.cps[r.next] + n) % n;
  if (ahead >= 1 && ahead <= 8) {
    if ((r.next + 1) % GATE_EVERY === 0) r.splits.push(r.frame);
    r.next = (r.next + 1) % r.cps.length;
    if (r.next === 0 && ++r.lap > LAPS) { r.finished = true; r.lap = LAPS; }
  }
}

// Inputs <-> 0..11 code <-> run-length string like "e12f40n3" (URL-safe).
export const code = (inp) => (inp.gas ? 1 : 0) | (inp.brake ? 2 : 0) | ((inp.steer + 1) << 2);
export const toInput = (c) => ({ gas: !!(c & 1), brake: !!(c & 2), steer: (c >> 2) - 1 });

export function encodeInputs(codes) {
  let s = "";
  for (let i = 0; i < codes.length; ) {
    let j = i;
    while (j < codes.length && codes[j] === codes[i]) j++;
    s += String.fromCharCode(97 + codes[i]) + (j - i);
    i = j;
  }
  return s;
}

export function decodeInputs(s) {
  if (typeof s !== "string" || !/^([a-l][1-9]\d{0,5})*$/.test(s)) return null;
  const out = [];
  for (const [, c, n] of s.matchAll(/([a-l])(\d+)/g)) {
    if (out.length + +n > MAX_FRAMES) return null;
    for (let k = 0; k < +n; k++) out.push(c.charCodeAt(0) - 97);
  }
  return out;
}

// Replay a recorded run; states[f] is the car at frame f (for drawing ghosts).
export function replay(pts, s, keepStates = true) {
  const codes = decodeInputs(s);
  if (!codes) return null;
  const r = newRace(pts), states = [];
  const snap = () => keepStates && states.push({ x: r.car.x, y: r.car.y, a: r.car.a });
  for (const c of codes) { if (r.finished) break; snap(); step(r, pts, toInput(c)); }
  snap();
  return { states, splits: r.splits, frames: r.frame, finished: r.finished };
}

// Greedy autopilot: full gas, steer toward the point 4 ahead. Used to set medal times.
export function bot(pts) {
  const r = newRace(pts), codes = [];
  while (!r.finished && r.frame < MAX_FRAMES) {
    const [tx, ty] = pts[(r.idx + 4) % pts.length];
    let w = Math.atan2(ty - r.car.y, tx - r.car.x) - r.car.a;
    w = Math.atan2(Math.sin(w), Math.cos(w));
    const inp = { gas: true, brake: false, steer: w > 0.05 ? 1 : w < -0.05 ? -1 : 0 };
    codes.push(code(inp)); step(r, pts, inp);
  }
  return encodeInputs(codes);
}

// shortcut: multipliers are guesses, recalibrate from real leaderboard times after launch
export const medals = (botFrames) => ({
  gold: Math.round(botFrames * 0.92), silver: botFrames, bronze: Math.round(botFrames * 1.15),
});
