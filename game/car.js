// car.js — one racing car: arcade physics with real drift.
// Every car (player and AI alike) is a Car. The driver (keyboard or AI) only
// supplies { throttle: -1..1, steer: -1..1, handbrake: bool } each step.
// The car keeps a true velocity vector: steering rotates the heading, and the
// velocity lags behind it — that lag IS the slide. Grip bleeds the slide
// away; the handbrake cuts the grip, so the rear steps out and the car
// drifts. Steering alone never invents slide, so the car follows its nose
// instead of fishtailing.

import { HALF_W, SAMPLE_COUNT, TRACK_LENGTH, gridSlot, nearestSample } from './track.js';

export const CAR_RADIUS = 17; // collision circle, roughly half the car length
const MAX_SPEED = 545;        // px/s on tarmac (~335 km/h on the HUD scale)
const ENGINE = 330;           // px/s^2
const BRAKE = 660;
const REVERSE_MAX = 150;
const STEER_RATE = 3.4;       // rad/s at full lock, low speed
const OFFTRACK_MAX = 205;     // px/s cap once the car leaves the asphalt
const GRIP = 9.0;             // lateral slide decay per second on tarmac
const GRIP_HANDBRAKE = 2.2;   // ... and with the handbrake pulled

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function makeCar(opts) {
  return {
    name: opts.name,
    color: opts.color,
    accent: opts.accent,
    number: opts.number,
    isPlayer: !!opts.isPlayer,
    skill: opts.skill ?? 1,       // AI pace factor 0.92..1.0
    latOffset: opts.latOffset ?? 0,
    x: opts.x, y: opts.y, angle: opts.angle,
    vx: 0, vy: 0, speed: 0, latSpeed: 0,
    steerVis: 0,                  // smoothed steering, for the drawn front wheels
    input: { throttle: 0, steer: 0, handbrake: false }, // set each step by the driver
    sampleIndex: 0,
    distAlong: 0,                 // metres-along-track, negative while behind the line
    lap: 1,                       // laps are 1-based while racing
    totalProgress: 0,             // completed laps * length + distAlong, for ranking
    lapsDone: 0,
    lapStart: 0,
    lapTimes: [],
    bestLap: null,
    finished: false,
    finishTime: null,
    offTrack: false,
    drifting: false,
    driftScore: 0,
    scraping: false,              // grinding the edge wall
    wrongWay: false,
    armed: false,                 // true once the car first crosses the start line
    _prevIdx: 0,
    _prevCum: 0,
  };
}

// Split the velocity vector into forward / lateral parts relative to a heading.
function decompose(car, angle) {
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  return {
    fwd: car.vx * fx + car.vy * fy,
    lat: -car.vx * fy + car.vy * fx,
    fx, fy,
  };
}

// One fixed physics step. `now` is the race clock in seconds.
export function stepCar(car, dt, now) {
  const input = car.input;
  const prevSpeed = car.speed;

  // --- split the velocity along the current heading -------------------------
  let { fwd, lat, fx, fy } = decompose(car, car.angle);

  // --- longitudinal: engine, brakes, reverse, drag --------------------------
  const topSpeed = car.offTrack ? OFFTRACK_MAX : MAX_SPEED * (car.isPlayer ? 1 : car.skill);
  if (input.throttle > 0) {
    const pull = 1 - Math.max(0, fwd / topSpeed); // engine fades near top speed
    fwd += ENGINE * input.throttle * Math.max(0.12, pull) * dt;
  } else if (input.throttle < 0) {
    if (fwd > 12) fwd -= BRAKE * dt;              // braking
    else fwd -= ENGINE * 0.55 * dt;              // reversing
  }
  if (fwd > topSpeed) fwd -= (fwd - topSpeed) * Math.min(1, 2.2 * dt);
  if (fwd < -REVERSE_MAX) fwd = -REVERSE_MAX;
  fwd -= fwd * 0.10 * dt;                        // rolling drag
  fwd -= fwd * Math.abs(fwd) * 0.00012 * dt;     // aero drag
  if (car.offTrack) fwd -= fwd * 0.55 * dt;      // grass and gravel bite
  if (input.handbrake) fwd -= fwd * 0.5 * dt;
  // Rebuild the velocity vector with the new forward speed, old heading.
  car.vx = fx * fwd - fy * lat;
  car.vy = fy * fwd + fx * lat;

  // --- steering: authority falls with speed, handbrake frees the rear ------
  const speedRatio = clamp(Math.abs(fwd) / MAX_SPEED, 0, 1);
  const speedFactor = clamp(Math.abs(fwd) / 170, 0, 1);
  let yaw = input.steer * STEER_RATE * speedFactor * (1 - 0.38 * speedRatio);
  if (input.handbrake) yaw *= 1.25;
  if (fwd < 0) yaw = -yaw; // reversing flips the steering sense
  car.angle += yaw * dt;
  car.steerVis += (input.steer - car.steerVis) * Math.min(1, 10 * dt);

  // --- the slide: the heading turned, the velocity did not -------------------
  // Re-split the (unchanged) velocity along the NEW heading: whatever forward
  // speed now points sideways is the slide. Grip bleeds it away.
  const split = decompose(car, car.angle);
  let fwd2 = split.fwd;
  let lat2 = split.lat;
  const grip = input.handbrake ? GRIP_HANDBRAKE : GRIP;
  lat2 *= Math.exp(-grip * dt);
  lat2 = clamp(lat2, -260, 260);
  car.vx = split.fx * fwd2 - split.fy * lat2;
  car.vy = split.fy * fwd2 + split.fx * lat2;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.speed = fwd2;
  car.latSpeed = lat2;

  // --- drift state: sideways speed that reads on screen ---------------------
  car.drifting = Math.abs(lat2) > 62 && Math.abs(fwd2) > 150;
  if (car.drifting) car.driftScore += Math.abs(lat2) * dt * 0.02;

  // --- track edges: stay inside the asphalt, scrape if you push it ---------
  const near = nearestSample(car.x, car.y, car.sampleIndex);
  car.sampleIndex = near.index;
  const edge = HALF_W - 13;
  car.scraping = false;
  if (Math.abs(near.offset) > edge) {
    const nx = -Math.sin(near.angle);
    const ny = Math.cos(near.angle);
    const over = Math.abs(near.offset) - edge;
    const side = near.offset > 0 ? 1 : -1;
    car.x -= nx * side * over;
    car.y -= ny * side * over;
    // Kill the outward velocity component, keep the along-track part.
    const outV = car.vx * nx * side + car.vy * ny * side;
    if (outV > 0) {
      car.vx -= nx * side * outV;
      car.vy -= ny * side * outV;
      car.speed *= 0.985;
      if (Math.abs(prevSpeed) > 240) car.scraping = true;
    }
  }
  car.offTrack = Math.abs(near.offset) > HALF_W - 4;

  // --- progress along the track, laps, wrong way ----------------------------
  const prevIdx = car._prevIdx;
  let dIdx = near.index - prevIdx;
  if (dIdx > SAMPLE_COUNT / 2) dIdx -= SAMPLE_COUNT;
  if (dIdx < -SAMPLE_COUNT / 2) dIdx += SAMPLE_COUNT;
  car._prevIdx = near.index;
  // Advance along the track by the TRUE arc distance between the samples.
  // Samples are not uniformly spaced (each spline segment gets 42 of them,
  // whatever its length), so index deltas times the average spacing under-
  // counts on the long straights and the car would chase targets behind it.
  let dc = near.cum - car._prevCum;
  if (dc > TRACK_LENGTH / 2) dc -= TRACK_LENGTH;
  if (dc < -TRACK_LENGTH / 2) dc += TRACK_LENGTH;
  car.distAlong += dc;
  car._prevCum = near.cum;
  car.wrongWay = dIdx < 0 && Math.abs(car.speed) > 60 && !car.finished;

  // Lap crossing: the sample index wrapped from the end of the lap to the start.
  // The first crossing only arms the lap timer (the grid sits behind the line);
  // later crossings close a lap. A crossing less than 7 s after the last one is
  // start-line jitter (cars shoving each other across the wrap), not a lap:
  // a real lap cannot be quicker than ~9 s at full speed on this circuit.
  if (prevIdx > SAMPLE_COUNT * 0.8 && near.index < SAMPLE_COUNT * 0.2 && car.speed > 0) {
    if (!car.armed) {
      car.armed = true;
      car.lapStart = now;
    } else {
      const lapTime = now - car.lapStart;
      if (lapTime > 7) {
        car.lapsDone += 1;
        car.lapTimes.push(lapTime);
        if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
        car.lapStart = now;
        car.lap = Math.min(3, car.lapsDone + 1);
        // The index wrap IS the lap boundary: subtract a lap here, whatever
        // distAlong reads (it is a few px short of the length when the wrap
        // fires). This keeps totalProgress continuous across the line.
        car.distAlong -= TRACK_LENGTH;
      }
    }
  }
  car.totalProgress = car.lapsDone * TRACK_LENGTH + car.distAlong;
  return car;
}

// Cheap circle-vs-circle shove between two cars so the field can lean on
// each other without passing through. Returns nothing; mutates both cars.
export function collideCars(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d2 = dx * dx + dy * dy;
  const min = CAR_RADIUS * 2 - 4;
  if (d2 >= min * min || d2 === 0) return;
  const d = Math.sqrt(d2);
  const push = (min - d) / 2;
  const nx = dx / d;
  const ny = dy / d;
  a.x -= nx * push;
  a.y -= ny * push;
  b.x += nx * push;
  b.y += ny * push;
  // Trade a little along-track speed for the bump.
  const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (rel < 0) {
    const kick = -rel * 0.35;
    a.vx -= nx * kick;
    a.vy -= ny * kick;
    b.vx += nx * kick;
    b.vy += ny * kick;
    a.speed *= 0.995;
    b.speed *= 0.995;
  }
}

// Place a car on the grid and zero its race state.
export function resetCarToGrid(car, slot) {
  const g = gridSlot(slot);
  car.x = g.x;
  car.y = g.y;
  car.angle = g.angle;
  car.vx = 0;
  car.vy = 0;
  car.speed = 0;
  car.latSpeed = 0;
  car.steerVis = 0;
  const near = nearestSample(car.x, car.y, g.index);
  car.sampleIndex = near.index;
  car._prevIdx = near.index;
  car._prevCum = near.cum;
  // Behind the line: distAlong is negative until the first crossing.
  car.distAlong = g.dist - TRACK_LENGTH;
  car.lap = 1;
  car.totalProgress = car.distAlong;
  car.lapsDone = 0;
  car.lapStart = 0;
  car.lapTimes = [];
  car.bestLap = null;
  car.finished = false;
  car.finishTime = null;
  car.offTrack = false;
  car.drifting = false;
  car.driftScore = 0;
  car.scraping = false;
  car.wrongWay = false;
  car.armed = false;
}
