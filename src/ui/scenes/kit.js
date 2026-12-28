// What every scene shares: number and colour helpers, the light of the day, and things that turn up in more than one.

export const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const hash = (n, seed) => { const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s); };

export function noise(x, seed) {
  const i = Math.floor(x);
  const t = x - i;
  return hash(i, seed) + (hash(i + 1, seed) - hash(i, seed)) * t * t * (3 - 2 * t);
}

export const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
export const css = (c, alpha = 1) => `rgb(${c.map(Math.round).join(' ')} / ${alpha})`;

// Part of the lap, then the sky from top to horizon, then the nearest hill.
const LIGHT = [
  [0.00, '#4f6f9c', '#b99fae', '#f6c39a', '#25323f'],
  [0.09, '#7eaec8', '#bcd3d2', '#f6e2bd', '#28484a'],
  [0.28, '#7fb2cb', '#a9cdd6', '#dbe9e4', '#2a5650'],
  [0.42, '#7ba4bf', '#b5c9c6', '#f2dcae', '#2e4d45'],
  [0.51, '#4f6c98', '#c99a94', '#f9b06a', '#2a333c'],
  [0.61, '#262f5e', '#7a5583', '#e07b6c', '#191f33'],
  [0.70, '#0a1630', '#17304c', '#31566f', '#071119'],
  [0.92, '#0b1933', '#1c3552', '#3f6078', '#08131c'],
  [1.00, '#4f6f9c', '#b99fae', '#f6c39a', '#25323f'],
].map(([at, ...colors]) => [at, colors.map(rgb)]);

function colorsAt(p) {
  const i = LIGHT.findIndex(([at]) => at > p);
  const [a, from] = LIGHT[i - 1];
  const [b, to] = LIGHT[i];
  return from.map((c, k) => mix(c, to[k], (p - a) / (b - a)));
}

/** How far up things are drawn for this canvas: 1 at the usual window size. */
export const zoomFor = (h) => clamp(h / 540, 0.8, 2.2);

const DAYLIGHT = 0.6; // share of a day with the sun up

/**
 * The light at one moment. `p` is the part of the day gone by: 0 sunrise, 0.3 noon, 0.6 sunset, 0.8 the middle of the night.
 * -> { p, top, middle, low (sky, down to the horizon), near (the closest ground), haze (the farthest), dark 0..1,
 *      disc: { sun, x, y, r, up 0..1 } } with colours as [r, g, b]
 */
export function lightAt(p, w, h, edge) {
  const [top, middle, low, near] = colorsAt(p);
  const dark = smooth(0.6, 0.68, p) * (1 - smooth(0.92, 0.985, p));
  const sun = p < DAYLIGHT;
  const along = sun ? p / DAYLIGHT : (p - DAYLIGHT) / (1 - DAYLIGHT);
  const up = Math.sin(along * Math.PI);
  const size = 58 * zoomFor(h);
  const from = w * 0.06;
  const to = w - edge - size;
  const disc = { sun, up, r: size * (sun ? 1 - 0.28 * up : 0.62), x: (from + to) / 2 - Math.cos(along * Math.PI) * (to - from) / 2, y: h * (0.94 - 0.82 * up) };
  return { p, top, middle, low, near, haze: mix(low, middle, 0.35), dark, disc };
}

let puffs = null;
/** Three soft clouds, drawn once. */
function clouds() {
  return puffs ||= [1, 2, 3].map((seed) => {
    const c = Object.assign(document.createElement('canvas'), { width: 420, height: 130 });
    const g = c.getContext('2d');
    for (let i = 0; i < 46; i++) {
      const across = hash(i, seed);
      const r = 14 + 34 * Math.sin(across * Math.PI) * hash(i, seed + 3);
      const x = 50 + across * 320;
      const y = 96 - r * 0.75 - hash(i, seed + 6) * 26 * Math.sin(across * Math.PI);
      const glow = g.createRadialGradient(x, y, 0, x, y, r);
      glow.addColorStop(0, 'rgb(255 255 255 / .34)');
      glow.addColorStop(1, 'rgb(255 255 255 / 0)');
      g.fillStyle = glow;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    return c;
  });
}

function drawDisc(g, x, y, r, color, glow, strength) {
  const reach = r * 5.5;
  const halo = g.createRadialGradient(x, y, r * 0.8, x, y, reach);
  halo.addColorStop(0, css(glow, 0.5 * strength));
  halo.addColorStop(0.3, css(glow, 0.17 * strength));
  halo.addColorStop(1, css(glow, 0));
  g.fillStyle = halo;
  g.fillRect(x - reach, y - reach, reach * 2, reach * 2);
  g.fillStyle = css(color);
  g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
}

/** The sky, from edge to edge and down past any horizon. `time` never jumps, so clouds and stars drift through every scene. */
export function drawSky(g, w, h, time, light) {
  const { dark, disc } = light;
  const sky = g.createLinearGradient(0, 0, 0, h * 0.82);
  sky.addColorStop(0, css(light.top)); sky.addColorStop(0.55, css(light.middle)); sky.addColorStop(1, css(light.low));
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  if (dark > 0) drawStars(g, w, h, time, dark);
  if (disc.sun) drawDisc(g, disc.x, disc.y, disc.r, mix([247, 150, 62], [255, 216, 110], smooth(0, 0.6, disc.up)), [255, 206, 130], 1);
  else drawDisc(g, disc.x, disc.y, disc.r, [236, 233, 220], [190, 210, 235], 0.6);

  const zoom = zoomFor(h);
  const lane = w + 460 * zoom;
  clouds().concat(clouds().slice(1)).forEach((cloud, i) => {
    const size = (0.75 + 0.55 * hash(i, 31)) * zoom;
    const x = lane - (((i / 5 + 0.12 * hash(i, 32)) * lane + time * (5 + 6 * hash(i, 33))) % lane) - 430 * zoom;
    g.globalAlpha = 0.8 - 0.68 * dark;
    g.drawImage(cloud, x, h * (0.03 + 0.13 * ((i * 2) % 5) * (0.7 + 0.3 * hash(i, 34))), cloud.width * size, cloud.height * size * 0.8);
  });
  g.globalAlpha = 1;
}

function drawStars(g, w, h, time, dark) {
  g.fillStyle = '#fff';
  for (let i = 0; i < 150; i++) {
    const y = hash(i, 2) ** 1.4 * h * 0.68;
    g.globalAlpha = dark * (1 - y / h) * (0.35 + 0.65 * hash(i, 3)) * (0.75 + 0.25 * Math.sin(time * (0.6 + hash(i, 4) * 1.6) + i));
    const s = 0.9 + 1.5 * hash(i, 5) ** 4;
    g.beginPath(); g.arc(hash(i, 1) * w, y, s, 0, TAU); g.fill();
  }
  const fall = (time % 9) / 0.9; // a shooting star now and then
  if (fall < 1) {
    const n = Math.floor(time / 9);
    const x = w * (0.2 + 0.6 * hash(n, 11)) + fall * 190;
    const y = h * (0.08 + 0.2 * hash(n, 12)) + fall * 70;
    const tail = g.createLinearGradient(x, y, x - 95, y - 35);
    tail.addColorStop(0, 'rgb(255 255 255 / .9)'); tail.addColorStop(1, 'rgb(255 255 255 / 0)');
    g.globalAlpha = dark * Math.sin(fall * Math.PI);
    g.strokeStyle = tail; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x - 95, y - 35); g.stroke();
  }
  g.globalAlpha = 1;
}

/** Adds a conifer standing on (x, y) to the current path. */
export function pine(g, x, y, size, lean) {
  const half = size * 0.21;
  g.moveTo(x + lean, y - size);
  for (const [out, down] of [[0.5, 0.42], [0.26, 0.4], [0.78, 0.72], [0.42, 0.7], [1, 1.04]]) g.lineTo(x + half * out, y - size * (1 - down));
  for (const [out, down] of [[1, 1.04], [0.42, 0.7], [0.78, 0.72], [0.26, 0.4], [0.5, 0.42]]) g.lineTo(x - half * out, y - size * (1 - down));
  g.closePath();
}

/** One flying bird, `wing` px from body to wing tip, added to the current path for stroke(). */
export function bird(g, x, y, wing, beat) {
  const flap = Math.sin(beat) * wing * 0.55;
  g.moveTo(x - wing, y - flap); g.quadraticCurveTo(x - wing * 0.4, y - wing * 0.35 - flap * 0.2, x, y);
  g.quadraticCurveTo(x + wing * 0.4, y - wing * 0.35 - flap * 0.2, x + wing, y - flap);
}
