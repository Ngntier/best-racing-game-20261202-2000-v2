// ai.js — the rival drivers.
// Each AI car chases a look-ahead point on the centreline with its own lateral
// offset (a personal racing line that drifts slowly, so the field fans out
// instead of queuing). It brakes for corners by reading the curvature ahead,
// and it rubber-bands gently around the player so the race stays close for
// all three laps: quicker when it falls behind, easing off when it pulls away.

import { TRACK_LENGTH, maxCurveAhead, pointAtDistance } from './track.js';

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function angleDiff(target, current) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Lateral grip the AI trusts: higher = later braking, faster corners.
const LAT_ACCEL = 1050;

// Fill car.input for one AI car this step. `playerProgress` is the player's
// totalProgress, the anchor for the rubber band. `cars` lets the driver lift
// when it is about to rear-end the car ahead.
export function driveAI(car, playerProgress, cars, now) {
  const speed = Math.abs(car.speed);

  // --- where to aim: ahead on the track, on this car's own line ------------
  const lookahead = 80 + speed * 0.65;
  const targetDist = car.distAlong + lookahead;
  const target = pointAtDistance(targetDist);
  // The racing line breathes: a slow sine per car, plus a nudge away from the
  // car directly ahead so rivals don't stack up single-file.
  const breathe = Math.sin(now * 0.25 + car.number * 2.1) * 16;
  let lat = clamp(car.latOffset + breathe, -38, 38);
  for (const other of cars) {
    if (other === car || other.finished) continue;
    const gap = other.totalProgress - car.totalProgress;
    if (gap > 0 && gap < 150) {
      const dx = other.x - car.x;
      const dy = other.y - car.y;
      const d = Math.hypot(dx, dy);
      if (d < 70 && d > 0.01) {
        // Steer to the opposite side of the car ahead.
        const side = (dx * -Math.sin(car.angle) + dy * Math.cos(car.angle)) > 0 ? -1 : 1;
        lat = clamp(lat + side * 26, -40, 40);
      }
    }
  }
  const nx = -Math.sin(target.angle);
  const ny = Math.cos(target.angle);
  const tx = target.x + nx * lat;
  const ty = target.y + ny * lat;

  // --- steering: point the nose at the target (gentle gain: full lock only
  // for a big error, so the car settles onto its line instead of fishtailing)
  const desired = Math.atan2(ty - car.y, tx - car.x);
  const steer = clamp(angleDiff(desired, car.angle) * 1.8, -1, 1);

  // --- corner speed: slowest corner in the next 320 px sets the target -----
  const curve = maxCurveAhead(car.distAlong + 40, 320);
  const cornerSpeed = curve > 0.0004 ? Math.sqrt(LAT_ACCEL / curve) : 9999;
  let targetSpeed = Math.min(545 * car.skill, cornerSpeed);
  // Never crawl on a straight: keep a floor so a misread never parks the car.
  targetSpeed = Math.max(210, targetSpeed);

  // --- rubber band: chase the player when behind, cruise when ahead --------
  const gap = playerProgress - car.totalProgress;
  if (gap > 120) targetSpeed *= 1 + Math.min(0.09, gap * 0.00018);
  else if (gap < -120) targetSpeed *= 1 - Math.min(0.07, -gap * 0.00012);

  // --- pedals ----------------------------------------------------------------
  let throttle = 0;
  if (speed < targetSpeed - 6) throttle = 1;
  else if (speed > targetSpeed + 26) throttle = -0.7;
  // Lift (don't brake) for a car right in front, to avoid constant bumping.
  for (const other of cars) {
    if (other === car) continue;
    const gapAhead = other.totalProgress - car.totalProgress;
    if (gapAhead > 0 && gapAhead < 90) {
      const dx = other.x - car.x;
      const dy = other.y - car.y;
      const d = Math.hypot(dx, dy);
      if (d < 58) throttle = Math.min(throttle, 0.25);
    }
  }

  car.input.throttle = throttle;
  car.input.steer = steer;
  car.input.handbrake = false;
}

// The autopilot that drives the PLAYER car during scripted screenshot runs
// (and only there): the same brain, racing against its own progress so no
// rubber band applies, at full player pace.
export function driveAutopilot(car, cars, now) {
  driveAI(car, car.totalProgress, cars, now);
}
