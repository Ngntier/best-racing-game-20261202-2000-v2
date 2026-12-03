// render.js — everything the eye sees.
// The track layer (grass, asphalt, kerbs, start line, trees, grandstand) is
// painted once onto an offscreen canvas; each frame draws the visible slice
// of it, then skid marks, then the cars, then the HUD in screen space.
// Bold high-contrast colours so the frame reads at a glance, even shrunk.

import { HALF_W, TRACK, TRACK_LENGTH, WORLD_H, WORLD_W, nearestSample, pointAtDistance } from './track.js';

export const VIEW_W = 1280;
export const VIEW_H = 800;
const ZOOM = 0.92;

// --- tiny deterministic RNG for decoration placement ------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmtTime(t) {
  if (t === null || t === undefined || !isFinite(t)) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

// --- the pre-rendered track layer -------------------------------------------
function paintTrackLayer() {
  const layer = document.createElement('canvas');
  layer.width = WORLD_W;
  layer.height = WORLD_H;
  const g = layer.getContext('2d');
  const samples = TRACK.samples;
  const n = samples.length;

  // Grass with mowing bands and a few pale patches.
  g.fillStyle = '#2e7a37';
  g.fillRect(0, 0, WORLD_W, WORLD_H);
  g.fillStyle = '#2a7032';
  for (let y = 0; y < WORLD_H; y += 180) g.fillRect(0, y, WORLD_W, 90);
  const rng = mulberry32(20261202);
  for (let i = 0; i < 90; i++) {
    g.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.05)';
    g.beginPath();
    g.arc(rng() * WORLD_W, rng() * WORLD_H, 30 + rng() * 90, 0, Math.PI * 2);
    g.fill();
  }

  // Asphalt: one thick round-joined stroke of the centreline.
  const trace = (width, style) => {
    g.strokeStyle = style;
    g.lineWidth = width;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(samples[0].x, samples[0].y);
    for (let i = 1; i < n; i++) g.lineTo(samples[i].x, samples[i].y);
    g.closePath();
    g.stroke();
  };
  trace(HALF_W * 2 + 10, '#23262b'); // dark shoulder
  trace(HALF_W * 2, '#3d424b');     // asphalt
  trace(HALF_W * 2 - 16, '#43484f'); // lighter driving band

  // Edge lines and red/white kerbs at the corners.
  const edgePath = (offset) => {
    g.beginPath();
    for (let i = 0; i <= n; i++) {
      const s = samples[i % n];
      const nx = -Math.sin(s.angle);
      const ny = Math.cos(s.angle);
      const x = s.x + nx * offset;
      const y = s.y + ny * offset;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
  };
  for (const off of [-HALF_W + 4, HALF_W - 4]) {
    edgePath(off);
    g.strokeStyle = '#f2f2f2';
    g.lineWidth = 4;
    g.stroke();
  }
  // Kerb dashes where the track actually turns.
  for (let i = 0; i < n; i += 2) {
    const s = samples[i];
    if (s.curve < 0.0016) continue;
    const red = Math.floor(i / 4) % 2 === 0;
    g.fillStyle = red ? '#e23b2e' : '#f5f5f5';
    for (const off of [-HALF_W - 2, HALF_W - 2]) {
      const nx = -Math.sin(s.angle);
      const ny = Math.cos(s.angle);
      const cx = s.x + nx * off;
      const cy = s.y + ny * off;
      g.save();
      g.translate(cx, cy);
      g.rotate(s.angle);
      g.fillRect(-7, -7, 14, 14);
      g.restore();
    }
  }

  // Dashed centre line, subtle.
  g.strokeStyle = 'rgba(255,255,255,0.28)';
  g.lineWidth = 3;
  g.setLineDash([26, 34]);
  g.beginPath();
  g.moveTo(samples[0].x, samples[0].y);
  for (let i = 1; i < n; i++) g.lineTo(samples[i].x, samples[i].y);
  g.closePath();
  g.stroke();
  g.setLineDash([]);

  // Start / finish: a checkered band across the asphalt at sample 0.
  const s0 = samples[0];
  const nx0 = -Math.sin(s0.angle);
  const ny0 = Math.cos(s0.angle);
  const cell = 16;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 8; c++) {
      const across = -HALF_W + c * cell;
      const along = r * cell - cell;
      const x = s0.x + nx0 * across + Math.cos(s0.angle) * along;
      const y = s0.y + ny0 * across + Math.sin(s0.angle) * along;
      g.fillStyle = (r + c) % 2 === 0 ? '#111111' : '#ffffff';
      g.save();
      g.translate(x, y);
      g.rotate(s0.angle);
      g.fillRect(0, 0, cell, cell);
      g.restore();
    }
  }
  // Gantry posts at the line.
  for (const off of [-HALF_W - 12, HALF_W - 12]) {
    g.fillStyle = '#f5b301';
    g.beginPath();
    g.arc(s0.x + nx0 * off, s0.y + ny0 * off, 9, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#111';
    g.beginPath();
    g.arc(s0.x + nx0 * off, s0.y + ny0 * off, 4, 0, Math.PI * 2);
    g.fill();
  }

  // Corner name boards: T1, hairpin, S-curves, chicane.
  const boards = [
    { d: 1200, label: 'T1' },
    { d: 2440, label: 'HAIRPIN' },
    { d: 3300, label: 'S-CURVES' },
    { d: 3890, label: 'CHICANE' },
  ];
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const b of boards) {
    const p = pointAtDistance(b.d);
    const ox = -Math.sin(p.angle) * (HALF_W + 46);
    const oy = Math.cos(p.angle) * (HALF_W + 46);
    g.fillStyle = 'rgba(10,10,14,0.85)';
    const w = b.label.length * 11 + 18;
    g.fillRect(p.x + ox - w / 2, p.y + oy - 15, w, 30);
    g.fillStyle = '#ffd23e';
    g.font = 'bold 17px Arial, sans-serif';
    g.fillText(b.label, p.x + ox, p.y + oy + 1);
  }

  // Grandstand along the main straight (south of the track, y ~ 1600).
  g.fillStyle = '#8b939e';
  g.fillRect(880, 1590, 620, 66);
  g.fillStyle = '#5d646d';
  g.fillRect(880, 1590, 620, 14);
  const seatColors = ['#e23b2e', '#ffd23e', '#2e9be6', '#f5f5f5'];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 46; c++) {
      g.fillStyle = seatColors[(r * 7 + c) % 4];
      g.fillRect(890 + c * 13, 1612 + r * 13, 8, 8);
    }
  }
  g.fillStyle = '#111';
  g.font = 'bold 20px Arial, sans-serif';
  g.textAlign = 'left';
  g.fillText('SOLAR FLARE GRANDSTAND', 900, 1580);

  // Trees and tyre stacks, kept off the asphalt.
  for (let i = 0; i < 46; i++) {
    const x = 60 + rng() * (WORLD_W - 120);
    const y = 60 + rng() * (WORLD_H - 120);
    const near = nearestSample(x, y, 0);
    if (near.dist < HALF_W + 55) continue;
    g.fillStyle = '#1d5c26';
    g.beginPath();
    g.arc(x, y, 20 + rng() * 10, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#2f8a3c';
    g.beginPath();
    g.arc(x - 5, y - 6, 13 + rng() * 7, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 14; i++) {
    const d = rng() * TRACK_LENGTH;
    const p = pointAtDistance(d);
    const side = rng() > 0.5 ? 1 : -1;
    const off = (HALF_W + 26 + rng() * 30) * side;
    const x = p.x + -Math.sin(p.angle) * off;
    const y = p.y + Math.cos(p.angle) * off;
    for (let k = 0; k < 3; k++) {
      g.fillStyle = k % 2 ? '#c33' : '#eee';
      g.beginPath();
      g.arc(x + (k - 1) * 13, y + (k % 2) * 8, 10, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#222';
      g.beginPath();
      g.arc(x + (k - 1) * 13, y + (k % 2) * 8, 4, 0, Math.PI * 2);
      g.fill();
    }
  }
  return layer;
}

// --- one car, drawn top-down -----------------------------------------------
function drawCar(g, car) {
  g.save();
  g.translate(car.x, car.y);
  g.rotate(car.angle);
  // Shadow.
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath();
  g.roundRect(-19, -9, 40, 22, 6);
  g.fill();
  // Wheels (front pair steers with the car).
  g.fillStyle = '#141414';
  const steer = car.steerVis * 0.45;
  const wheel = (wx, wy, ang) => {
    g.save();
    g.translate(wx, wy);
    g.rotate(ang);
    g.fillRect(-5, -3.5, 10, 7);
    g.restore();
  };
  wheel(11, -12, steer);
  wheel(11, 12, steer);
  wheel(-11, -12, 0);
  wheel(-11, 12, 0);
  // Body: tapered nose, coloured, with an accent stripe and roof number.
  g.beginPath();
  g.moveTo(21, 0);
  g.lineTo(13, -10);
  g.lineTo(-16, -10);
  g.lineTo(-19, -7);
  g.lineTo(-19, 7);
  g.lineTo(-16, 10);
  g.lineTo(13, 10);
  g.closePath();
  g.fillStyle = car.color;
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(0,0,0,0.55)';
  g.stroke();
  // Nose stripe.
  g.fillStyle = car.accent;
  g.fillRect(8, -2.5, 11, 5);
  // Windshield + roof.
  g.fillStyle = '#10151d';
  g.beginPath();
  g.roundRect(2, -7, 9, 14, 3);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.beginPath();
  g.arc(-6, 0, 6.5, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#111';
  g.font = 'bold 9px Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(car.number), -6, 0.5);
  // Rear spoiler.
  g.fillStyle = car.accent;
  g.fillRect(-21, -11, 4, 22);
  g.restore();

  // Player marker: a bright ring and a floating arrow so the eye finds you.
  if (car.isPlayer) {
    g.save();
    g.translate(car.x, car.y);
    g.strokeStyle = '#ffd23e';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(0, 0, 28, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffd23e';
    g.beginPath();
    g.moveTo(0, -40);
    g.lineTo(-7, -52);
    g.lineTo(7, -52);
    g.closePath();
    g.fill();
    g.restore();
  }
}

// --- the renderer ------------------------------------------------------------
export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const layer = paintTrackLayer();
  let camX = WORLD_W / 2;
  let camY = WORLD_H / 2;

  function panel(x, y, w, h) {
    ctx.fillStyle = 'rgba(8,10,16,0.78)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,210,62,0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  function drawSkidMarks(marks) {
    ctx.lineCap = 'round';
    for (const m of marks) {
      ctx.strokeStyle = `rgba(12,12,14,${0.52 * m.life})`;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(m.x1, m.y1);
      ctx.lineTo(m.x2, m.y2);
      ctx.stroke();
    }
  }

  function drawMinimap(cars, player) {
    const mx = VIEW_W - 258;
    const my = VIEW_H - 178;
    const mw = 242;
    const mh = 162;
    panel(mx, my, mw, mh);
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 12px Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('TRACK MAP', mx + 10, my + 18);
    const scale = Math.min((mw - 28) / WORLD_W, (mh - 34) / WORLD_H);
    const ox = mx + 14 + ((mw - 28) - WORLD_W * scale) / 2;
    const oy = my + 26 + ((mh - 34) - WORLD_H * scale) / 2;
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const s = TRACK.samples;
    for (let i = 0; i < s.length; i += 4) {
      const x = ox + s[i].x * scale;
      const y = oy + s[i].y * scale;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
    for (const car of cars) {
      const x = ox + car.x * scale;
      const y = oy + car.y * scale;
      ctx.fillStyle = car.color;
      ctx.beginPath();
      ctx.arc(x, y, car.isPlayer ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
      if (car.isPlayer) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    void player;
  }

  function drawHud(state) {
    const p = state.player;
    ctx.textBaseline = 'alphabetic';

    // Top-left: lap + position.
    panel(16, 14, 252, 96);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 15px Arial, sans-serif';
    ctx.fillText('LAP', 30, 38);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px Arial, sans-serif';
    ctx.fillText(`${Math.min(3, p.lap)}/3`, 30, 72);
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 15px Arial, sans-serif';
    ctx.fillText('POSITION', 150, 38);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px Arial, sans-serif';
    ctx.fillText(`${state.position}/8`, 150, 72);
    if (p.driftScore > 0) {
      ctx.fillStyle = '#7ee0ff';
      ctx.font = 'bold 14px Arial, sans-serif';
      ctx.fillText(`DRIFT PTS ${Math.round(p.driftScore)}`, 30, 100);
    }

    // Top-right: speed + gauge.
    panel(VIEW_W - 268, 14, 252, 96);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 15px Arial, sans-serif';
    ctx.fillText('SPEED', VIEW_W - 30, 38);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px Arial, sans-serif';
    ctx.fillText(`${Math.round(Math.abs(p.speed) * 0.62)}`, VIEW_W - 78, 76);
    ctx.font = 'bold 15px Arial, sans-serif';
    ctx.fillStyle = '#c8c8c8';
    ctx.fillText('km/h', VIEW_W - 30, 74);
    // Gauge arc under the number.
    const gx = VIEW_W - 142;
    const gy = 96;
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(gx, gy, 34, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    const frac = Math.min(1, Math.abs(p.speed) / 545);
    ctx.strokeStyle = frac > 0.85 ? '#e23b2e' : '#ffd23e';
    ctx.beginPath();
    ctx.arc(gx, gy, 34, Math.PI * 1.15, Math.PI * (1.15 + 0.7 * frac));
    ctx.stroke();

    // Bottom-left: lap times.
    panel(16, VIEW_H - 108, 268, 92);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.fillText('LAP TIME', 30, VIEW_H - 82);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px Arial, sans-serif';
    ctx.fillText(fmtTime(state.lapTime), 30, VIEW_H - 54);
    ctx.fillStyle = '#c8c8c8';
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.fillText(`LAST  ${fmtTime(state.lastLap)}`, 30, VIEW_H - 32);
    ctx.fillStyle = '#7ee0ff';
    ctx.fillText(`BEST  ${fmtTime(p.bestLap)}`, 168, VIEW_H - 32);

    drawMinimap(state.cars, p);

    // Bottom-centre: controls hint, small and out of the way.
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.fillText('Arrows / WASD drive  -  SPACE handbrake drift  -  P pause  -  R restart', VIEW_W / 2, VIEW_H - 14);

    // Centre flashes.
    ctx.textAlign = 'center';
    if (state.phase === 'racing' && (p.drifting || state.driftFlash > 0)) {
      ctx.fillStyle = '#7ee0ff';
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.fillText('DRIFT!', VIEW_W / 2, 150);
    }
    if (state.phase === 'racing' && p.wrongWay) {
      ctx.fillStyle = '#ff5a4a';
      ctx.font = 'bold 34px Arial, sans-serif';
      ctx.fillText('WRONG WAY!', VIEW_W / 2, 150);
    }
    if (state.phase === 'racing' && p.lap === 3 && p.armed && p.lapsDone === 2) {
      ctx.fillStyle = '#ffd23e';
      ctx.font = 'bold 26px Arial, sans-serif';
      ctx.fillText('FINAL LAP', VIEW_W / 2, 116);
    }
    if (state.phase === 'racing' && p.offTrack) {
      ctx.fillStyle = '#ffb03a';
      ctx.font = 'bold 20px Arial, sans-serif';
      ctx.fillText('OFF TRACK — SLOWING', VIEW_W / 2, 186);
    }
    if (state.phase === 'paused') {
      ctx.fillStyle = 'rgba(8,10,16,0.6)';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 52px Arial, sans-serif';
      ctx.fillText('PAUSED', VIEW_W / 2, VIEW_H / 2 - 10);
      ctx.font = 'bold 20px Arial, sans-serif';
      ctx.fillStyle = '#ffd23e';
      ctx.fillText('Press P to resume · R to restart', VIEW_W / 2, VIEW_H / 2 + 30);
    }
  }

  function drawCountdown(lights) {
    // lights: 0..3 red lights lit, 4 = GO.
    const cx = VIEW_W / 2;
    const cy = 210;
    ctx.fillStyle = 'rgba(8,10,16,0.8)';
    ctx.beginPath();
    ctx.roundRect(cx - 150, cy - 44, 300, 88, 12);
    ctx.fill();
    for (let i = 0; i < 3; i++) {
      const x = cx - 88 + i * 88;
      const lit = lights > i;
      ctx.beginPath();
      ctx.arc(x, cy, 30, 0, Math.PI * 2);
      ctx.fillStyle = lit ? '#ff2e1f' : '#3a1512';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#666';
      ctx.stroke();
      if (lit) {
        ctx.fillStyle = 'rgba(255,46,31,0.25)';
        ctx.beginPath();
        ctx.arc(x, cy, 38, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (lights >= 4) {
      ctx.fillStyle = '#37e05a';
      ctx.font = 'bold 64px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('GO!', cx, cy + 130);
    }
  }

  function drawTitle(state) {
    ctx.fillStyle = 'rgba(6,8,14,0.55)';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.fillText('MAKE.FUN PRESENTS', VIEW_W / 2, 168);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 84px Arial, sans-serif';
    ctx.fillText('SOLAR FLARE', VIEW_W / 2, 258);
    ctx.fillStyle = '#ff7a1a';
    ctx.font = 'bold 84px Arial, sans-serif';
    ctx.fillText('CIRCUIT', VIEW_W / 2, 342);
    ctx.fillStyle = '#e8e8e8';
    ctx.font = 'bold 22px Arial, sans-serif';
    ctx.fillText('3 laps · 8 cars · one sun-scorched circuit — brake late, drift the hairpin, beat the field', VIEW_W / 2, 392);
    ctx.fillStyle = '#7ee0ff';
    ctx.font = 'bold 19px Arial, sans-serif';
    ctx.fillText('Arrows / WASD to drive · SPACE handbrake · P pause · R restart', VIEW_W / 2, 430);
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 24px Arial, sans-serif';
    ctx.fillText('Click START RACE or press SPACE', VIEW_W / 2, 480);
  }

  function drawResults(state) {
    ctx.fillStyle = 'rgba(6,8,14,0.72)';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    const pw = 620;
    const ph = 560;
    const px = (VIEW_W - pw) / 2;
    const py = (VIEW_H - ph) / 2;
    panel(px, py, pw, ph);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 40px Arial, sans-serif';
    ctx.fillText('RACE COMPLETE', VIEW_W / 2, py + 58);
    const p = state.player;
    const pos = state.position;
    const suffix = pos === 1 ? 'st' : pos === 2 ? 'nd' : pos === 3 ? 'rd' : 'th';
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.fillText(`You finished ${pos}${suffix} of 8`, VIEW_W / 2, py + 98);
    ctx.fillStyle = '#7ee0ff';
    ctx.font = 'bold 22px Arial, sans-serif';
    ctx.fillText(`Total time ${fmtTime(state.raceTime)}   ·   Best lap ${fmtTime(p.bestLap)}   ·   Drift pts ${Math.round(p.driftScore)}`, VIEW_W / 2, py + 130);
    // Results table, ordered by finish.
    const rows = state.results;
    ctx.textAlign = 'left';
    ctx.font = 'bold 18px Arial, sans-serif';
    let y = py + 168;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rowY = y + i * 38;
      if (r.isPlayer) {
        ctx.fillStyle = 'rgba(255,210,62,0.18)';
        ctx.fillRect(px + 16, rowY - 22, pw - 32, 32);
      }
      ctx.fillStyle = '#fff';
      ctx.fillText(`${i + 1}`, px + 36, rowY);
      ctx.fillStyle = r.color;
      ctx.beginPath();
      ctx.arc(px + 76, rowY - 6, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(r.name, px + 96, rowY);
      ctx.textAlign = 'right';
      ctx.fillStyle = r.isPlayer ? '#ffd23e' : '#c8c8c8';
      ctx.fillText(r.timeText, px + pw - 36, rowY);
      ctx.textAlign = 'left';
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd23e';
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.fillText('Press R or click RESTART to race again', VIEW_W / 2, py + ph - 22);
  }

  function draw(state) {
    // Camera follows the player with a little velocity lead — or, on the title
    // screen, the slow aerial drift the game supplies as cameraTarget.
    const p = state.player;
    const focus = state.cameraTarget
      ? { x: state.cameraTarget.x, y: state.cameraTarget.y }
      : { x: p.x + p.vx * 0.28, y: p.y + p.vy * 0.28 };
    const tx = focus.x;
    const ty = focus.y;
    camX += (tx - camX) * 0.08;
    camY += (ty - camY) * 0.08;
    const viewW = VIEW_W / ZOOM;
    const viewH = VIEW_H / ZOOM;
    camX = Math.max(viewW / 2 - 120, Math.min(WORLD_W - viewW / 2 + 120, camX));
    camY = Math.max(viewH / 2 - 120, Math.min(WORLD_H - viewH / 2 + 120, camY));

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#1c4d24';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.setTransform(ZOOM, 0, 0, ZOOM, VIEW_W / 2 - camX * ZOOM, VIEW_H / 2 - camY * ZOOM);
    ctx.drawImage(layer, 0, 0);
    drawSkidMarks(state.skidMarks);
    // Draw the back markers first so the player sits on top when bunched.
    const sorted = [...state.cars].sort((a, b) => a.totalProgress - b.totalProgress);
    for (const car of sorted) drawCar(ctx, car);

    // Back to screen space.
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // Speed lines at the screen edges when flat out.
    const speed = Math.abs(p.speed);
    if (speed > 380 && state.phase === 'racing') {
      const n = Math.round((speed - 380) / 14);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 2;
      for (let i = 0; i < n; i++) {
        const side = i % 2 === 0;
        const y = ((i * 97 + state.frame * 7) % 760) + 20;
        const len = 30 + (speed - 380) * 0.25;
        ctx.beginPath();
        if (side) { ctx.moveTo(6, y); ctx.lineTo(6 + len, y); }
        else { ctx.moveTo(VIEW_W - 6, y); ctx.lineTo(VIEW_W - 6 - len, y); }
        ctx.stroke();
      }
    }

    if (state.phase === 'title') drawTitle(state);
    else {
      drawHud(state);
      if (state.phase === 'countdown') drawCountdown(state.countdownLights);
      if (state.phase === 'finished') drawResults(state);
    }
  }

  return { draw };
}
