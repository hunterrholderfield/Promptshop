// What moves on screen while a picture is being made: a journey through hills for a new picture, and dabs of paint
// crossing the old picture for an edit. Both draw on one canvas and stop when the wait ends.
// The on-device engine may be using every core at the same time, so frames are few and the canvas is never huge.

const still = matchMedia('(prefers-reduced-motion: reduce)');
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (n, seed) => { const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s); };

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

/* ---------- a new picture: travelling through hills, day into night ---------- */

const LAP = 80;       // seconds from one sunrise to the next
const DAYLIGHT = 0.6; // share of a lap with the sun up
export const START = LAP * 0.445; // late afternoon, so that even a short wait gets the sunset

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = (c, alpha = 1) => `rgb(${c.map(Math.round).join(' ')} / ${alpha})`;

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

function lightAt(p) {
  const i = LIGHT.findIndex(([at]) => at > p);
  const [a, from] = LIGHT[i - 1];
  const [b, to] = LIGHT[i];
  return from.map((c, k) => mix(c, to[k], (p - a) / (b - a)));
}

// Far to near. `top` and `rise` are shares of the canvas height, `span` is the width of a hill and `speed` is px a second.
const RIDGES = [
  { top: 0.60, rise: 0.20, span: 260, speed: 3, depth: 0.16, jag: 0.34 },
  { top: 0.69, rise: 0.15, span: 330, speed: 7, depth: 0.32, jag: 0.22 },
  { top: 0.77, rise: 0.12, span: 300, speed: 14, depth: 0.52, jag: 0.10, trees: { gap: 13, size: 15, share: 0.62 } },
  { top: 0.86, rise: 0.10, span: 420, speed: 28, depth: 0.76, jag: 0.05, trees: { gap: 27, size: 38, share: 0.5 }, homes: true },
  { top: 0.965, rise: 0.06, span: 620, speed: 62, depth: 1, jag: 0.03, trees: { gap: 74, size: 125, share: 0.3 } },
];

function noise(x, seed) {
  const i = Math.floor(x);
  const t = x - i;
  return hash(i, seed) + (hash(i + 1, seed) - hash(i, seed)) * t * t * (3 - 2 * t);
}

const groundAt = (ridge, seed, x, h) => h * (ridge.top - ridge.rise * (noise(x / ridge.span, seed) - 0.35
  + ridge.jag * (noise(x / ridge.span * 4.3, seed + 20) - 0.5) + ridge.jag * 0.4 * (noise(x / ridge.span * 13, seed + 40) - 0.5)));

function pine(g, x, y, size, lean) {
  const half = size * 0.21;
  g.moveTo(x + lean, y - size);
  for (const [out, down] of [[0.5, 0.42], [0.26, 0.4], [0.78, 0.72], [0.42, 0.7], [1, 1.04]]) g.lineTo(x + half * out, y - size * (1 - down));
  for (const [out, down] of [[1, 1.04], [0.42, 0.7], [0.78, 0.72], [0.26, 0.4], [0.5, 0.42]]) g.lineTo(x - half * out, y - size * (1 - down));
  g.closePath();
}

function drawRidge(g, w, h, ridge, seed, time, near, haze, dark) {
  const shift = time * ridge.speed;
  const zoom = clamp(h / 540, 0.8, 2.2);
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

/** One frame. `time` sets the light and `travel` how far along the way it is, both in seconds. */
export function drawJourney(g, w, h, time, travel = time, disc = { r: 58, edge: 60 }) {
  const p = (time / LAP) % 1;
  const [top, middle, low, near] = lightAt(p);
  const dark = smooth(0.6, 0.68, p) * (1 - smooth(0.92, 0.985, p));
  const horizon = h * 0.82;

  const sky = g.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, css(top)); sky.addColorStop(0.55, css(middle)); sky.addColorStop(1, css(low));
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);

  if (dark > 0) {
    g.fillStyle = '#fff';
    for (let i = 0; i < 150; i++) {
      const y = hash(i, 2) ** 1.4 * h * 0.68;
      g.globalAlpha = dark * (1 - y / h) * (0.35 + 0.65 * hash(i, 3)) * (0.75 + 0.25 * Math.sin(travel * (0.6 + hash(i, 4) * 1.6) + i));
      const s = 0.9 + 1.5 * hash(i, 5) ** 4;
      g.beginPath(); g.arc(hash(i, 1) * w, y, s, 0, TAU); g.fill();
    }
    const fall = (travel % 9) / 0.9; // a shooting star now and then
    if (fall < 1) {
      const n = Math.floor(travel / 9);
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

  // Sun and moon take the same path, and go down on the side where the Create button was.
  const day = p < DAYLIGHT;
  const along = day ? p / DAYLIGHT : (p - DAYLIGHT) / (1 - DAYLIGHT);
  const end = w - disc.edge - disc.r;
  const start = w * 0.06;
  const x = (start + end) / 2 - Math.cos(along * Math.PI) * (end - start) / 2;
  const y = horizon + disc.r * 1.1 - Math.sin(along * Math.PI) * h * 0.82;
  const height = Math.sin(along * Math.PI);
  if (day) drawDisc(g, x, y, disc.r * (0.72 + 0.28 * (1 - height)), mix([247, 150, 62], [255, 216, 110], smooth(0, 0.6, height)), [255, 206, 130], 1);
  else drawDisc(g, x, y, disc.r * 0.62, [236, 233, 220], [190, 210, 235], 0.6);

  const zoom = clamp(h / 540, 0.8, 2.2);
  const lane = w + 460 * zoom;
  clouds().concat(clouds().slice(1)).forEach((cloud, i) => {
    const size = (0.75 + 0.55 * hash(i, 31)) * zoom;
    const cx = lane - (((i / 5 + 0.12 * hash(i, 32)) * lane + travel * (5 + 6 * hash(i, 33))) % lane) - 430 * zoom;
    g.globalAlpha = 0.8 - 0.68 * dark;
    g.drawImage(cloud, cx, h * (0.03 + 0.13 * ((i * 2) % 5) * (0.7 + 0.3 * hash(i, 34))), cloud.width * size, cloud.height * size * 0.8);
  });
  g.globalAlpha = 1;

  const flock = (travel % 26) / 15; // birds cross by day
  if (flock < 1 && dark < 1) {
    g.strokeStyle = css(mix(low, near, 0.75), 1 - dark);
    g.lineWidth = 1.7 * zoom; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    for (let i = 0; i < 7; i++) {
      const rank = Math.ceil(i / 2);
      const bx = -80 + flock * (w + 260) - rank * 25 * zoom;
      const by = h * 0.36 + Math.sin(travel * 0.5) * 14 + rank * (i % 2 ? 11 : -9) * zoom + Math.sin(travel * 1.3 + i) * 3;
      const wing = 9 * zoom;
      const flap = Math.sin(travel * 7 + i * 0.9) * wing * 0.55;
      g.moveTo(bx - wing, by - flap); g.quadraticCurveTo(bx - wing * 0.4, by - wing * 0.35 - flap * 0.2, bx, by);
      g.quadraticCurveTo(bx + wing * 0.4, by - wing * 0.35 - flap * 0.2, bx + wing, by - flap);
    }
    g.stroke();
  }

  RIDGES.forEach((ridge, i) => drawRidge(g, w, h, ridge, i + 1, travel, near, mix(low, middle, 0.35), dark));
}

/** Starts the journey. -> stop(), which leaves the last frame up */
export function journey(canvas, { busy = false } = {}) {
  const g = canvas.getContext('2d');
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const button = { r: 3.625 * rem, edge: parseFloat(getComputedStyle(document.getElementById('content')).paddingRight) };
  // Without motion the hills and birds hold still and only the light changes, slowly.
  const calm = still.matches;
  return run(calm ? 2 : busy ? 20 : 30, (t) => {
    const [w, h] = fit(canvas, g, busy ? 1280 : 1920);
    if (w && h) drawJourney(g, w, h, START + t, calm ? 3 : 3 + t, button);
  });
}

/* ---------- an edit: dabs of the picture's own colours cross it ---------- */

/** The picture as a sheet of round dabs, laid out like the window so that each dab lies over its own colour. */
function dabSheet(picture, w, h, cell) {
  const cols = Math.ceil(w / cell);
  const rows = Math.ceil(h / cell);
  const make = (width, height) => Object.assign(document.createElement('canvas'), { width, height }).getContext('2d');
  const zoom = Math.max(w / picture.naturalWidth, h / picture.naturalHeight); // as object-fit: cover does
  const [pw, ph] = [picture.naturalWidth * zoom, picture.naturalHeight * zoom];
  const tiny = make(cols, rows);
  tiny.imageSmoothingQuality = 'high';
  tiny.drawImage(picture, (w - pw) / 2 / cell, (h - ph) / 2 / cell, pw / cell, ph / cell);
  const size = 32;
  const sheet = make(cols * size, rows * size);
  sheet.imageSmoothingEnabled = false;
  sheet.drawImage(tiny.canvas, 0, 0, cols * size, rows * size);
  // Uneven paint, or the wave would vanish over a clear sky.
  for (let n = 0; n < cols * rows; n++) {
    const tone = hash(n, 51) - 0.42;
    sheet.fillStyle = tone > 0 ? `rgb(255 255 255 / ${tone * 0.5})` : `rgb(0 0 0 / ${-tone * 0.4})`;
    sheet.fillRect((n % cols) * size, Math.floor(n / cols) * size, size, size);
  }
  const dot = make(size, size);
  dot.beginPath(); dot.arc(size / 2, size / 2, size / 2 - 1, 0, TAU); dot.fill();
  sheet.globalCompositeOperation = 'destination-in';
  sheet.fillStyle = sheet.createPattern(dot.canvas, 'repeat');
  sheet.fillRect(0, 0, cols * size, rows * size);
  return { image: sheet.canvas, cols, rows, size };
}

const PASS = 6; // seconds for one wave to cross

/** Starts repainting `picture`. -> stop() */
export function repaint(canvas, picture, { busy = false } = {}) {
  if (still.matches || !picture.naturalWidth) return () => {};
  const g = canvas.getContext('2d');
  let sheet = null;
  let cell = 0;
  let made = '';
  return run(busy ? 20 : 30, (t) => {
    const [w, h] = fit(canvas, g, busy ? 1280 : 1920);
    if (!w || !h) return;
    if (made !== `${w} ${h}`) { made = `${w} ${h}`; cell = Math.max(18, w / 56); sheet = dabSheet(picture, w, h, cell); }
    g.clearRect(0, 0, w, h);
    const pass = Math.floor(t / PASS);
    const turn = 0.45 + pass * 2.2; // each wave comes from another side
    const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
    const reach = (Math.abs(dx) * w + Math.abs(dy) * h) / 2;
    const front = (t / PASS - pass) * 2.5 - 1.25;
    for (let row = 0; row < sheet.rows; row++) for (let col = 0; col < sheet.cols; col++) {
      const n = row * sheet.cols + col;
      const x = (col + 0.5) * cell;
      const y = (row + 0.5) * cell;
      const away = ((x - w / 2) * dx + (y - h / 2) * dy) / reach - front + (hash(n, pass) - 0.5) * 0.22 + (noise(x / 170 + y / 260, pass + 3) - 0.5) * 0.3;
      const grown = 1 - smooth(0.04, 0.33, Math.abs(away));
      if (grown < 0.03) continue;
      const s = cell * 1.5 * grown;
      const drift = (1 - grown) * cell * 0.9;
      g.drawImage(sheet.image, col * sheet.size, row * sheet.size, sheet.size, sheet.size, x - s / 2 - dx * drift * Math.sign(away), y - s / 2 - dy * drift * Math.sign(away), s, s);
    }
  });
}
