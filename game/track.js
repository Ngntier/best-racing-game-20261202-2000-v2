// track.js — Solar Flare Circuit: the track itself.
// A closed Catmull-Rom spline through hand-placed control points, sampled into a
// dense centreline. Every other system (physics, AI, rendering, minimap) reads the
// centreline through the helpers exported here. Nothing in this file knows about cars.

// World size in pixels. The camera shows a 1280x800 window of it.
export const WORLD_W = 2600;
export const WORLD_H = 1800;
// Half the asphalt width (road is 128 px wide).
export const HALF_W = 64;

// Control points for the circuit. Shape, clockwise from the start straight:
// long main straight -> sweeping Turn 1 -> fast right-hander -> tight hairpin
// at the top-right -> an S-curve across the top -> a chicane on the left ->
// back down to the start. Deliberately NOT an oval.
// The points trace each corner as a short arc (no vertex turns more than
// ~40 degrees) so the centreline stays drivable at racing speed.
// The loop starts mid-straight on purpose: the start line and the grid sit
// on the straight, so cars launch straight ahead instead of into a bend.
const CONTROL = [
  [1000, 1480], [1700, 1460], [2010, 1460], [2135, 1427], [2227, 1335],
  [2260, 1210], [2260, 950], [2250, 800], [2220, 650], [2190, 480],
  [2100, 340], [1960, 260], [1780, 250], [1500, 290], [1240, 410],
  [1010, 370], [860, 520], [750, 650], [610, 730], [520, 860],
  [470, 1010], [360, 1140], [340, 1300], [400, 1440],
];

const SUBDIVISIONS = 42; // samples per spline segment

function lerp2(a, b, f) {
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

function dist2(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return Math.sqrt(dx * dx + dy * dy);
}

// Centripetal Catmull-Rom: parameterised by sqrt(distance), so unevenly
// spaced control points never overshoot into cusps the way uniform CR does.
// t in [0, 1] walks from p1 to p2.
function catmullRom(p0, p1, p2, p3, t) {
  const t0 = 0;
  const t1 = Math.pow(dist2(p0, p1), 0.5);
  const t2 = t1 + Math.pow(dist2(p1, p2), 0.5);
  const t3 = t2 + Math.pow(dist2(p2, p3), 0.5);
  const u = t1 + t * (t2 - t1);
  const a1 = lerp2(p0, p1, (u - t0) / (t1 - t0));
  const a2 = lerp2(p1, p2, (u - t1) / (t2 - t1));
  const a3 = lerp2(p2, p3, (u - t2) / (t3 - t2));
  const b1 = lerp2(a1, a2, (u - t0) / (t2 - t0));
  const b2 = lerp2(a2, a3, (u - t1) / (t3 - t1));
  return lerp2(b1, b2, (u - t1) / (t2 - t1));
}

// Build the sampled centreline once. Each sample: x, y, angle (tangent), cum
// (distance along the track from the start line), curve (local curvature 1/px).
function buildCentreline() {
  const pts = [];
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i - 1 + n) % n];
    const p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n];
    const p3 = CONTROL[(i + 2) % n];
    for (let s = 0; s < SUBDIVISIONS; s++) {
      pts.push(catmullRom(p0, p1, p2, p3, s / SUBDIVISIONS));
    }
  }
  const samples = [];
  let cum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const seg = Math.hypot(dx, dy);
    samples.push({ x: a[0], y: a[1], angle: Math.atan2(dy, dx), cum, seg });
    cum += seg;
  }
  const total = cum;
  // Curvature from the turn of the tangent over a small window.
  for (let i = 0; i < samples.length; i++) {
    const a = samples[(i - 3 + samples.length) % samples.length];
    const b = samples[(i + 3) % samples.length];
    let turn = b.angle - a.angle;
    while (turn > Math.PI) turn -= Math.PI * 2;
    while (turn < -Math.PI) turn += Math.PI * 2;
    const span = Math.max(1, b.cum - a.cum + (b.cum < a.cum ? total : 0));
    samples[i].curve = Math.abs(turn) / span;
  }
  return { samples, total };
}

export const TRACK = buildCentreline();
export const TRACK_LENGTH = TRACK.total;
export const SAMPLE_COUNT = TRACK.samples.length;

function wrapIndex(i) {
  const n = SAMPLE_COUNT;
  return ((i % n) + n) % n;
}

function wrapDist(d) {
  return ((d % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH;
}

// Centreline point at a distance along the track (wraps around the loop).
export function pointAtDistance(d) {
  const dist = wrapDist(d);
  const s = TRACK.samples;
  // Binary search on the cumulative distances.
  let lo = 0;
  let hi = s.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s[mid].cum <= dist) lo = mid;
    else hi = mid - 1;
  }
  const a = s[lo];
  const b = s[(lo + 1) % s.length];
  const segLen = a.seg || 1;
  const f = Math.min(1, Math.max(0, (dist - a.cum) / segLen));
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    angle: a.angle,
    index: lo,
    curve: a.curve,
  };
}

// Nearest centreline sample to (x, y). The hint index (last known sample) keeps
// this a small window search; a full scan only runs when the hint is stale.
export function nearestSample(x, y, hint) {
  const s = TRACK.samples;
  const n = s.length;
  let best = hint | 0;
  let bestD2 = Infinity;
  const probe = (i) => {
    const p = s[wrapIndex(i)];
    const dx = p.x - x;
    const dy = p.y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; best = wrapIndex(i); }
  };
  for (let k = -48; k <= 48; k++) probe(hint + k);
  if (bestD2 > 90000) { // hint was wrong (teleport / first frame): scan everything
    for (let i = 0; i < n; i++) probe(i);
  }
  const p = s[best];
  const dx = x - p.x;
  const dy = y - p.y;
  // Signed lateral offset: positive = left of the driving direction.
  const nx = -Math.sin(p.angle);
  const ny = Math.cos(p.angle);
  const offset = dx * nx + dy * ny;
  return { index: best, dist: Math.sqrt(bestD2), offset, x: p.x, y: p.y, angle: p.angle, cum: p.cum };
}

// Largest curvature (sharpest corner) within `ahead` px past distance `d`.
export function maxCurveAhead(d, ahead) {
  const s = TRACK.samples;
  const start = pointAtDistance(d).index;
  const steps = Math.max(4, Math.round(ahead / 12));
  let worst = 0;
  for (let k = 0; k < steps; k++) {
    const c = s[wrapIndex(start + k)].curve;
    if (c > worst) worst = c;
  }
  return worst;
}

// Grid slot for car `slot` (0 = pole): two columns, staggered rows behind the line.
// Also returns the centreline sample index and arc distance there, so the car
// can seed its nearest-sample search exactly (a stale hint makes the physics
// read the wrong piece of track).
export function gridSlot(slot) {
  const row = Math.floor(slot / 2);
  const col = slot % 2;
  const back = 70 + row * 78;
  const dist = TRACK_LENGTH - back;
  const p = pointAtDistance(dist);
  const lat = col === 0 ? -30 : 30;
  const nx = -Math.sin(p.angle);
  const ny = Math.cos(p.angle);
  return { x: p.x + nx * lat, y: p.y + ny * lat, angle: p.angle, index: p.index, dist };
}
