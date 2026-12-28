// Travelling through hills, with birds overhead.
import { bird, css, hash, mix, noise, pine, zoomFor } from './kit.js';

// Far to near. `top` and `rise` are shares of the canvas height, `span` is the width of a hill and `speed` is px a second.
const RIDGES = [
  { top: 0.60, rise: 0.20, span: 260, speed: 3, depth: 0.16, jag: 0.34 },
  { top: 0.69, rise: 0.15, span: 330, speed: 7, depth: 0.32, jag: 0.22 },
  { top: 0.77, rise: 0.12, span: 300, speed: 14, depth: 0.52, jag: 0.10, trees: { gap: 13, size: 15, share: 0.62 } },
  { top: 0.86, rise: 0.10, span: 420, speed: 28, depth: 0.76, jag: 0.05, trees: { gap: 27, size: 38, share: 0.5 }, homes: true },
  { top: 0.965, rise: 0.06, span: 620, speed: 62, depth: 1, jag: 0.03, trees: { gap: 74, size: 125, share: 0.3 } },
];

const groundAt = (ridge, seed, x, h) => h * (ridge.top - ridge.rise * (noise(x / ridge.span, seed) - 0.35
  + ridge.jag * (noise(x / ridge.span * 4.3, seed + 20) - 0.5) + ridge.jag * 0.4 * (noise(x / ridge.span * 13, seed + 40) - 0.5)));

function drawRidge(g, w, h, ridge, seed, time, near, haze, dark) {
  const shift = time * ridge.speed;
  const zoom = zoomFor(h);
  const at = (x) => groundAt(ridge, seed, x / zoom, h);
  // Points are fixed to the ground, not to the window, or the outline would shimmer as it moves.
  const step = 6;
  g.beginPath();
  g.moveTo(-step, h);
  for (let x = Math.floor(shift / step) * step - step; x <= shift + w + step * 2; x += step) g.lineTo(x - shift, at(x));
  g.lineTo(w + step * 2, h);
  g.closePath();
  const body = mix(haze, near, ridge.depth);
  const fill = g.createLinearGradient(0, h * (ridge.top - ridge.rise * 0.7), 0, h * Math.min(1, ridge.top + 0.16));
  fill.addColorStop(0, css(body));
  fill.addColorStop(1, css(mix(body, haze, 0.42 * (1 - ridge.depth * 0.8)))); // mist lies in the valleys
  g.fillStyle = fill;
  g.fill();

  if (!ridge.trees) return;
  const gap = ridge.trees.gap * zoom;
  const reach = ridge.trees.size * zoom;
  g.fillStyle = css(body);
  g.beginPath();
  const homes = [];
  for (let n = Math.floor((shift - reach) / gap); n * gap < shift + w + reach; n++) {
    if (ridge.homes && hash(n, seed + 9) > 0.965) { homes.push(n); continue; }
    if (hash(n, seed + 5) > ridge.trees.share * 1.7 * noise(n / 7, seed + 6)) continue;
    const x = (n + hash(n, seed + 7) * 0.7) * gap;
    const size = reach * (0.55 + 0.45 * hash(n, seed + 8));
    pine(g, x - shift, at(x) + size * 0.01, size, Math.sin(time * 0.9 + n * 1.7) * size * 0.008);
  }
  g.fill();
  for (const n of homes) {
    const x = n * gap - shift;
    const s = 15 * zoom;
    const y = Math.max(at(n * gap - s), at(n * gap + s)) + 2;
    g.fillStyle = css(mix(body, haze, 0.1));
    g.beginPath();
    g.rect(x - s, y - s * 0.95, s * 2, s * 1.2);
    g.moveTo(x - s * 1.18, y - s * 0.9); g.lineTo(x - s * 0.7, y - s * 1.75); g.lineTo(x + s * 0.7, y - s * 1.75); g.lineTo(x + s * 1.18, y - s * 0.9);
    g.rect(x + s * 0.3, y - s * 2.1, s * 0.28, s * 0.5);
    g.fill();
    if (dark > 0.05) {
      g.fillStyle = css([255, 204, 112], dark);
      g.fillRect(x - s * 0.6, y - s * 0.62, s * 0.36, s * 0.36);
      g.fillRect(x + s * 0.2, y - s * 0.62, s * 0.36, s * 0.36);
    }
  }
}

/** Flocks follow each other, so that one comes in as another goes out. */
function drawBirds(g, w, h, time, light) {
  const zoom = zoomFor(h);
  g.strokeStyle = css(mix(light.low, light.near, 0.75), 1 - light.dark);
  g.lineWidth = 1.7 * zoom; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  const gap = w * 0.62;
  const way = time * w / 17;
  for (let n = Math.floor((way - w * 1.25) / gap); n * gap < way + w * 0.3; n++) {
    const count = 5 + Math.floor(hash(n, 61) * 5);
    const height = h * (0.2 + 0.2 * hash(n, 62));
    const size = 0.75 + 0.45 * hash(n, 63);
    for (let i = 0; i < count; i++) {
      const rank = Math.ceil(i / 2);
      const x = way - n * gap - rank * 25 * zoom * size;
      const y = height + Math.sin(time * 0.5 + n) * 14 + rank * (i % 2 ? 11 : -9) * zoom * size + Math.sin(time * 1.3 + i) * 3;
      bird(g, x, y, 9 * zoom * size, time * 7 + i * 0.9 + n);
    }
  }
  g.stroke();
}

export function draw(g, w, h, t, light, lap) {
  drawBirds(g, w, h, t + 9, light);
  RIDGES.forEach((ridge, i) => drawRidge(g, w, h, ridge, i + 1 + lap * 7, t + 3, light.near, light.haze, light.dark));
}
