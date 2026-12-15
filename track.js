// Deterministic daily track: same date -> same track for everyone.

export function rng(seed) { // mulberry32
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedFor(dateStr) { // FNV-1a
  let h = 2166136261;
  for (const c of dateStr) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

// Closed loop of centerline points in a size x size world.
export function makeTrack(seed, size = 1000, n = 10, sub = 24) {
  const r = rng(seed), c = size / 2, R = size * 0.42;
  // angles stay in order (jitter < half a slot), so the loop never crosses itself
  const ctrl = Array.from({ length: n }, (_, i) => {
    const a = ((i + (r() - 0.5) * 0.6) / n) * 2 * Math.PI, d = R * (0.5 + 0.5 * r());
    return [c + Math.cos(a) * d, c + Math.sin(a) * d];
  });
  const pts = [];
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [-1, 0, 1, 2].map((k) => ctrl[(i + k + n) % n]);
    for (let s = 0; s < sub; s++) { // Catmull-Rom spline
      const t = s / sub, t2 = t * t, t3 = t2 * t;
      pts.push([0, 1].map((j) => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t +
        (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t3)));
    }
  }
  return pts;
}

// Roadside trees/bushes, plus chevron signs on the outside of sharp bends.
// Separate rng stream, so adding scenery never changes the track itself.
export function makeScenery(seed, pts, w = 60, size = 1000) {
  const r = rng(seed ^ 0x9e3779b9), n = pts.length, out = [];
  const clearOf = (x, y, c) => pts.every(([px, py]) => (px - x) ** 2 + (py - y) ** 2 > c * c);
  const side = (i, d) => { // point d to the right of pts[i]
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n], len = Math.hypot(x1 - x0, y1 - y0);
    return [x0 - ((y1 - y0) / len) * d, y0 + ((x1 - x0) / len) * d];
  };
  const inside = (x, y) => x > 0 && x < size && y > 0 && y < size;
  for (let k = 0; k < 600 && out.length < 150; k++) {
    const d = (w / 2 + 20 + r() * 60) * (r() < 0.5 ? -1 : 1), [x, y] = side(Math.floor(r() * n), d);
    if (inside(x, y) && clearOf(x, y, w / 2 + 18)) out.push({ x, y, kind: r() < 0.7 ? "tree" : "bush" });
  }
  const heading = (i, j) => Math.atan2(pts[j % n][1] - pts[i % n][1], pts[j % n][0] - pts[i % n][0]);
  for (let i = 0; i < n; i += 5) {
    const t = heading(i, i + 6) - heading(i + n - 6, i), turn = Math.atan2(Math.sin(t), Math.cos(t));
    if (Math.abs(turn) < 0.45) continue;
    const dir = Math.sign(turn), [x, y] = side(i, -dir * (w / 2 + 14)); // outside of the bend
    if (inside(x, y) && clearOf(x, y, w / 2 + 10)) out.push({ x, y, kind: "sign", dir });
  }
  return out;
}
