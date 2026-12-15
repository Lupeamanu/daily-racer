// Chase-camera math: the track lies on a flat ground plane, projected in perspective.

// Shift every centerline point sideways by d (along the local normal).
export function offset(pts, d) {
  const n = pts.length;
  return pts.map(([x, y], i) => {
    const [ax, ay] = pts[(i - 1 + n) % n], [bx, by] = pts[(i + 1) % n];
    const tx = bx - ax, ty = by - ay, len = Math.hypot(tx, ty) || 1;
    return [x - (ty / len) * d, y + (tx / len) * d];
  });
}

// World point -> camera space: z forward, x to the driver's right.
export function toCam([x, y], cam) {
  const dx = x - cam.x, dy = y - cam.y, c = Math.cos(cam.a), s = Math.sin(cam.a);
  return { x: -dx * s + dy * c, z: dx * c + dy * s };
}

// Keep only the part of a camera-space polygon at z >= near.
export function clipNear(poly, near) {
  const out = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    if (p.z >= near) out.push(p);
    if ((p.z >= near) !== (q.z >= near)) {
      const t = (near - p.z) / (q.z - p.z);
      out.push({ x: p.x + (q.x - p.x) * t, z: near });
    }
  });
  return out;
}

// Camera-space ground point -> screen pixel.
export function project(p, cam) {
  return [cam.cx + (p.x * cam.f) / p.z, cam.hy + (cam.h * cam.f) / p.z];
}
