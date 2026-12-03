// main.js — Solar Flare Circuit: the game itself.
// Owns the state machine (title -> countdown -> racing -> finished), the input,
// the fixed-step loop, positions, skid marks and the scripted screenshot hooks
// (?shot=race|drift|start|finish). Physics lives in car.js, rivals in ai.js,
// drawing in render.js, sound in audio.js.

import { pointAtDistance } from './track.js';
import { collideCars, makeCar, resetCarToGrid, stepCar } from './car.js';
import { driveAI, driveAutopilot } from './ai.js';
import { RaceAudio } from './audio.js';
import { VIEW_H, VIEW_W, createRenderer } from './render.js';

const TOTAL_LAPS = 3;
const STEP = 1 / 60;
const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed') || 7);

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

// --- the field: 8 cars, told apart by colour and silhouette stripe ----------
const RIVALS = [
  { name: 'NOVA', color: '#e23b2e', accent: '#ffffff', number: 3 },
  { name: 'VEGA', color: '#2e9be6', accent: '#ffffff', number: 5 },
  { name: 'COMET', color: '#37b24d', accent: '#111111', number: 9 },
  { name: 'PULSAR', color: '#9b59d0', accent: '#ffd23e', number: 12 },
  { name: 'QUASAR', color: '#ff7a1a', accent: '#111111', number: 21 },
  { name: 'METEOR', color: '#e8e8e8', accent: '#e23b2e', number: 27 },
  { name: 'FLARE', color: '#ff4d8d', accent: '#ffffff', number: 33 },
];

const canvas = document.getElementById('game');
canvas.width = VIEW_W;
canvas.height = VIEW_H;
const renderer = createRenderer(canvas);
const audio = new RaceAudio();
const statusEl = document.getElementById('status');

const rng = mulberry32(SEED);
const cars = [];
// Player starts at the back of the grid (slot 7): a fight through the field.
const player = makeCar({
  name: 'YOU', color: '#ffd23e', accent: '#111111', number: 7, isPlayer: true,
});
cars.push(player);
for (let i = 0; i < RIVALS.length; i++) {
  const r = RIVALS[i];
  cars.push(makeCar({
    name: r.name, color: r.color, accent: r.accent, number: r.number,
    skill: 0.925 + rng() * 0.075,
    latOffset: (rng() * 2 - 1) * 30,
  }));
}

const state = {
  phase: 'title', // title | countdown | racing | paused | finished
  raceTime: 0,
  countdownT: 0,
  countdownLights: 0,
  countdownBeeped: 0,
  results: [],
  skidMarks: [],
  driftFlash: 0, // seconds the DRIFT! flash lingers after a slide ends
  frame: 0,
  titleT: 0,
  cameraTarget: null,
  freezeCountdown: false,
  player,
  cars,
  position: 8,
  lapTime: 0,
  lastLap: null,
};

function resetRace() {
  cars.forEach((car, i) => resetCarToGrid(car, i === 0 ? 7 : i - 1));
  // Player is cars[0] but takes grid slot 7; rivals take 0..6 in order.
  state.skidMarks = [];
  state.raceTime = 0;
  state.countdownT = 0;
  state.countdownLights = 0;
  state.countdownBeeped = 0;
  state.results = [];
  state.position = 8;
  state.lapTime = 0;
  state.lastLap = null;
  for (const car of cars) car.lapStart = 0;
}

function startCountdown() {
  resetRace();
  state.phase = 'countdown';
  state.freezeCountdown = false;
  audio.ensure();
  updateButtons();
}

function startRaceInstant() {
  // Skip the lights: used by scripted runs and the autostart query. Cars arm
  // themselves when they first cross the start line (see car.js).
  resetRace();
  state.phase = 'racing';
  updateButtons();
}

// --- input -------------------------------------------------------------------
const keys = {};
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  audio.ensure();
  keys[e.code] = true;
  if (e.code === 'Space' && state.phase === 'title') startCountdown();
  if (e.code === 'KeyP') togglePause();
  if (e.code === 'KeyR') startCountdown();
  if (e.code === 'KeyM') toggleMute();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

function playerInput() {
  const up = keys.ArrowUp || keys.KeyW;
  const down = keys.ArrowDown || keys.KeyS;
  const left = keys.ArrowLeft || keys.KeyA;
  const right = keys.ArrowRight || keys.KeyD;
  return {
    throttle: up ? 1 : down ? -1 : 0,
    steer: (left ? -1 : 0) + (right ? 1 : 0),
    handbrake: !!(keys.Space && state.phase === 'racing'),
  };
}

// --- buttons ------------------------------------------------------------------
const btnStart = document.getElementById('btn-start');
const btnRestart = document.getElementById('btn-restart');
const btnPause = document.getElementById('btn-pause');
const btnMute = document.getElementById('btn-mute');
btnStart.addEventListener('click', () => { audio.ensure(); startCountdown(); });
btnRestart.addEventListener('click', () => { audio.ensure(); startCountdown(); });
btnPause.addEventListener('click', () => togglePause());
btnMute.addEventListener('click', () => toggleMute());

function togglePause() {
  if (state.phase === 'racing') { state.phase = 'paused'; updateButtons(); }
  else if (state.phase === 'paused') { state.phase = 'racing'; updateButtons(); }
}

function toggleMute() {
  audio.ensure();
  const muted = audio.toggleMute();
  btnMute.textContent = muted ? '🔇 Muted' : '🔊 Sound';
}

function updateButtons() {
  btnStart.style.display = state.phase === 'title' ? 'inline-block' : 'none';
  btnRestart.style.display = state.phase === 'title' ? 'none' : 'inline-block';
  btnPause.style.display = (state.phase === 'racing' || state.phase === 'paused') ? 'inline-block' : 'none';
  btnPause.textContent = state.phase === 'paused' ? '▶ Resume' : '⏸ Pause';
}

// --- positions -----------------------------------------------------------------
function computePosition() {
  const ordered = [...cars].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.totalProgress - a.totalProgress;
  });
  state.position = ordered.indexOf(player) + 1;
  return ordered;
}

function finishRace() {
  state.phase = 'finished';
  audio.fanfare();
  // Freeze the lap clock on the final lap time for the results screen.
  if (player.lapTimes.length > 0) state.lapTime = player.lapTimes[player.lapTimes.length - 1];
  const ordered = computePosition();
  state.results = ordered.map((car) => ({
    name: car.name,
    color: car.color,
    isPlayer: car.isPlayer,
    timeText: car.finished
      ? fmtTimeShort(car.finishTime)
      : `Lap ${Math.min(TOTAL_LAPS, car.lap)}/${TOTAL_LAPS}`,
  }));
  updateButtons();
}

function fmtTimeShort(t) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

// --- skid marks ------------------------------------------------------------------
const rearWheelPos = new Map();
function recordSkids(car, dt) {
  const rearX = car.x - Math.cos(car.angle) * 14;
  const rearY = car.y - Math.sin(car.angle) * 14;
  const prev = rearWheelPos.get(car);
  const sliding = car.drifting || car.scraping;
  if (sliding && prev) {
    const dx = rearX - prev.x;
    const dy = rearY - prev.y;
    if (dx * dx + dy * dy > 4) {
      state.skidMarks.push({ x1: prev.x, y1: prev.y, x2: rearX, y2: rearY, life: 1 });
      if (state.skidMarks.length > 900) state.skidMarks.splice(0, state.skidMarks.length - 900);
    }
  }
  rearWheelPos.set(car, { x: rearX, y: rearY });
  void dt;
}

// --- one fixed step of the race --------------------------------------------------
function updateRace(dt, playerOverride) {
  state.raceTime += dt;
  // Drivers.
  for (const car of cars) {
    if (car.finished) { car.input = { throttle: 0, steer: 0, handbrake: false }; continue; }
    if (car.isPlayer) car.input = playerOverride || playerInput();
    else driveAI(car, player.totalProgress, cars, state.raceTime);
  }
  // Physics + collisions.
  for (const car of cars) {
    if (!car.finished) stepCar(car, dt, state.raceTime);
  }
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) collideCars(cars[i], cars[j]);
  }
  for (const car of cars) recordSkids(car, dt);
  for (const mark of state.skidMarks) mark.life -= dt / 12;
  state.skidMarks = state.skidMarks.filter((m) => m.life > 0);
  // The DRIFT! flash lingers briefly so a slide reads even as it ends.
  if (player.drifting) state.driftFlash = 0.7;
  // Finishes.
  for (const car of cars) {
    if (!car.finished && car.armed && car.lapsDone >= TOTAL_LAPS) {
      car.finished = true;
      car.finishTime = state.raceTime;
    }
  }
  computePosition();
  state.lapTime = player.armed ? state.raceTime - player.lapStart : state.raceTime;
  state.lastLap = player.lapTimes.length > 0 ? player.lapTimes[player.lapTimes.length - 1] : null;
  if (player.finished && state.phase === 'racing') finishRace();
  // Audio follows the player.
  audio.update(Math.min(1, Math.abs(player.speed) / 545), player.drifting, state.phase === 'racing');
}

// --- the main loop ---------------------------------------------------------------
let lastT = performance.now();
let acc = 0;
let lastStatus = '';
function frame(now) {
  requestAnimationFrame(frame);
  const dtMs = Math.min(100, now - lastT);
  lastT = now;
  state.frame++;
  if (state.driftFlash > 0) state.driftFlash -= dtMs / 1000;
  if (state.phase === 'title') {
    state.titleT += dtMs / 1000;
    // Slow aerial drift around the circuit behind the title card.
    state.cameraTarget = pointAtDistance(state.titleT * 55);
  } else {
    state.cameraTarget = null;
  }
  if (state.phase === 'countdown' && !state.freezeCountdown) {
    state.countdownT += dtMs / 1000;
    const lights = Math.min(3, Math.floor(state.countdownT / 0.8) + 1);
    if (lights > state.countdownBeeped && lights <= 3) {
      audio.countdownBeep(false);
      state.countdownBeeped = lights;
    }
    state.countdownLights = lights;
    if (state.countdownT >= 2.6) {
      state.phase = 'racing';
      state.countdownLights = 4;
      state.raceTime = 0;
      // Cars arm themselves on their first start-line crossing (car.js);
      // do NOT set armed here or the start would count as a lap.
      audio.countdownBeep(true);
    }
  } else if (state.phase === 'racing') {
    acc += dtMs / 1000;
    let guard = 0;
    while (acc >= STEP && guard++ < 5) {
      updateRace(STEP, null);
      acc -= STEP;
      if (state.phase !== 'racing') { acc = 0; break; }
    }
  }
  renderer.draw(state);
  const status = `${state.phase} lap ${Math.min(3, player.lap)}/3 pos ${state.position}/8 speed ${Math.round(Math.abs(player.speed) * 0.62)}`;
  if (status !== lastStatus) {
    statusEl.textContent = status;
    lastStatus = status;
  }
}

// --- scripted runs for screenshots (?shot=...) -----------------------------------
// These fast-forward the real simulation in this session, so the screenshots
// are genuine renders of live racing, never staged by hand.
function runShotMode() {
  const shot = params.get('shot');
  if (!shot) return;
  audio.ensure();
  if (shot === 'start') {
    // Grid under the lights: freeze the countdown with two reds lit.
    startCountdown();
    state.countdownT = 1.7;
    state.countdownLights = 2;
    state.freezeCountdown = true;
  } else if (shot === 'race') {
    // Mid-race: 26 seconds in, autopilot driving the player, field spread out.
    startRaceInstant();
    for (let i = 0; i < Math.round(26 / STEP); i++) {
      for (const car of cars) if (car.isPlayer) driveAutopilot(car, cars, state.raceTime);
      updateRace(STEP, player.input);
      if (state.phase === 'finished') break;
    }
  } else if (shot === 'drift') {
    // 10 seconds in, then a short partial-lock handbrake slide: the screenshot
    // catches the car mid-drift, nose ~35 degrees off the road, speed up,
    // skid marks fresh behind it. Full lock for longer spins the car out.
    startRaceInstant();
    for (let i = 0; i < Math.round(10 / STEP); i++) {
      for (const car of cars) if (car.isPlayer) driveAutopilot(car, cars, state.raceTime);
      updateRace(STEP, player.input);
    }
    for (let i = 0; i < Math.round(0.25 / STEP); i++) {
      updateRace(STEP, { throttle: 1, steer: -0.55, handbrake: true });
    }
  } else if (shot === 'finish') {
    // A whole race, autopilot at the wheel, straight to the results screen.
    startRaceInstant();
    for (let i = 0; i < Math.round(170 / STEP); i++) {
      for (const car of cars) if (car.isPlayer) driveAutopilot(car, cars, state.raceTime);
      updateRace(STEP, player.input);
      if (state.phase === 'finished') break;
    }
  }
  window.__shotReady = true;
}

// --- boot -------------------------------------------------------------------------
resetRace();
updateButtons();
// Debug handle for playtesting (harmless in production).
window.__game = { state, cars, player };
if (params.get('autostart')) startCountdown();
runShotMode();
requestAnimationFrame(frame);
