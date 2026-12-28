// What moves on screen while a new picture is being made: one long day that passes through several places and comes
// round to where it began. The sky never cuts. Only the land changes, through a bank of mist.
// The on-device engine may be using every core at the same time, so frames are few and the canvas is never huge.
import { clamp, css, drawSky, lightAt, smooth } from './scenes/kit.js';
import { draw as hills } from './scenes/hills.js';
import { draw as fishing } from './scenes/fishing.js';
import { draw as campfire } from './scenes/campfire.js';
import { draw as train } from './scenes/train.js';
import { draw as sailing } from './scenes/sailing.js';
import { draw as balloons } from './scenes/balloons.js';

/*
 * A scene is draw(g, w, h, t, light, lap): the land and all that lives there, drawn over a finished sky. `t` runs from
 * 0 to LENGTH + FADE seconds, `light` is described at lightAt(), and `lap` counts the days, to vary what can vary.
 * They stand in the order of the day.
 */
export const SCENES = [hills, fishing, campfire, train, sailing, balloons];
export const LENGTH = 20;
export const FADE = 3;
const DAY = SCENES.length * LENGTH;
const FIRST_LIGHT = 0.4; // the hills begin in the late afternoon

const still = matchMedia('(prefers-reduced-motion: reduce)');

/** Calls `draw(seconds)` until stopped. The browser pauses it by itself while the window is hidden. */
function run(fps, draw) {
  let frame;
  let last = -Infinity;
  let time = 0;
  const loop = (now) => {
    frame = requestAnimationFrame(loop);
    if (now - last < 1000 / fps - 4) return;
    time += clamp((now - last) / 1000, 0, 0.1);
    last = now;
    draw(time);
  };
  frame = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(frame);
}

/** Matches the canvas to its size on the page. -> [width, height] in CSS pixels */
function fit(canvas, g, most) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const scale = Math.min(devicePixelRatio || 1, most / Math.max(w, 1));
  const [pw, ph] = [Math.round(w * scale), Math.round(h * scale)];
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  g.setTransform(scale, 0, 0, scale, 0, 0);
  return [w, h];
}

let layer = null;
/** Draws a land on a sheet of its own first, so that it fades as a whole. */
function faded(g, alpha, paint) {
  if (alpha <= 0) return;
  layer ||= document.createElement('canvas');
  const { width, height } = g.canvas;
  if (layer.width !== width || layer.height !== height) { layer.width = width; layer.height = height; }
  const l = layer.getContext('2d');
  l.setTransform(1, 0, 0, 1, 0, 0);
  l.clearRect(0, 0, width, height);
  l.setTransform(g.getTransform());
  l.save();
  paint(l);
  l.restore();
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = alpha;
  g.drawImage(layer, 0, 0);
  g.restore();
}

/** One frame, `time` seconds after the first sunset began. `calm` holds everything still but the light. */
export function drawDay(g, w, h, time, { edge = 60, calm = false } = {}) {
  const light = lightAt((time / DAY + FIRST_LIGHT) % 1, w, h, edge);
  const n = Math.floor(time / LENGTH);
  const t = time - n * LENGTH;
  const scene = (at, into) => (target) => {
    target.save();
    SCENES[at % SCENES.length](target, w, h, calm ? 7 : into, light, Math.floor(at / SCENES.length));
    target.restore();
  };
  drawSky(g, w, h, calm ? 0 : time, light);
  if (t >= FADE || n === 0) return scene(n, t)(g);

  const part = t / FADE;
  faded(g, 1 - smooth(0.25, 0.7, part), scene(n - 1, LENGTH + t));
  faded(g, smooth(0.3, 0.8, part), scene(n, t));
  g.globalAlpha = Math.sin(part * Math.PI) ** 1.5;
  const mist = g.createLinearGradient(0, h * 0.35, 0, h);
  mist.addColorStop(0, css(light.haze, 0)); mist.addColorStop(0.45, css(light.haze, 0.8)); mist.addColorStop(1, css(light.haze, 0.95));
  g.fillStyle = mist;
  g.fillRect(0, h * 0.35, w, h * 0.65);
  g.globalAlpha = 1;
}

let next = 0;
/** Starts the day, each time in another place than the last. -> stop(), which leaves the last frame up */
export function journey(canvas, { busy = false } = {}) {
  const g = canvas.getContext('2d');
  const edge = parseFloat(getComputedStyle(document.getElementById('content')).paddingRight);
  const start = next * LENGTH + (next ? FADE : 0); // past the mist
  next = (next + 1) % SCENES.length;
  const calm = still.matches;
  return run(calm ? 2 : busy ? 15 : 30, (t) => {
    const [w, h] = fit(canvas, g, busy ? 1280 : 1920);
    if (w && h) drawDay(g, w, h, start + t, { edge, calm });
  });
}
