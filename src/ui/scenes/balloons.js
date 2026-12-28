// Hot air balloons over a wide river valley. One comes down to skim the water while two people watch from the bank.
import { TAU, clamp, css, hash, mix, noise, smooth, zoomFor } from './kit.js';

const RED = [198, 92, 70];
const CREAM = [246, 232, 204];
const GOLD = [224, 170, 82];
const TEAL = [62, 116, 124];
const ROSE = [214, 150, 138];
const PLUM = [120, 84, 116];
const WICKER = [156, 108, 64];
const DARK = [44, 40, 46];

/* The valley floor in perspective: `v` is 0 at the horizon and 1 at the bottom of the window, X is in window widths at v = 1. */
const HORIZON = 0.6;
const floor = (w, h, X, v) => [w * (0.5 + X * v), h * (HORIZON + (1 - HORIZON) * v)];
const course = (z) => 0.03 + 0.21 * z ** 0.6 * Math.sin((z - 1) * 1.1); // the river, by distance 1 / v

function shape(g, points) {
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
}

function limb(g, width, ...points) {
  g.lineWidth = width;
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}

/** The river's outline, `more` wider on each side for the grass along it. */
function river(g, w, h, more = 0) {
  const left = [];
  const right = [];
  for (let i = 0; i <= 100; i++) {
    const v = 0.035 * (1.02 / 0.035) ** (i / 100);
    const z = 1 / v;
    const bend = (course(z + 0.05) - course(z - 0.05)) * 10;
    const half = 0.115 * Math.hypot(1, bend) + more;
    left.push(floor(w, h, course(z) - half, v));
    right.unshift(floor(w, h, course(z) + half, v));
  }
  shape(g, left.concat(right));
}

/** Adds a poplar standing on (x, y) to the current path. */
function poplar(g, x, y, size, lean) {
  const half = size * 0.115;
  g.moveTo(x - half * 0.18, y);
  g.lineTo(x - half * 0.18, y - size * 0.1);
  g.bezierCurveTo(x - half * 1.5, y - size * 0.16, x - half * 1.1 + lean * 0.4, y - size * 0.68, x + lean, y - size);
  g.bezierCurveTo(x + half * 1.1 + lean * 0.4, y - size * 0.68, x + half * 1.5, y - size * 0.16, x + half * 0.18, y - size * 0.1);
  g.lineTo(x + half * 0.18, y);
  g.closePath();
}

/** Adds a leafy tree or bush to the current path. */
function bush(g, x, y, size) {
  for (const [dx, dy, r] of [[-0.32, 0.26, 0.3], [0.3, 0.24, 0.28], [0, 0.44, 0.36]]) {
    g.moveTo(x + (dx + r) * size, y - dy * size);
    g.arc(x + dx * size, y - dy * size, r * size, 0, TAU);
  }
}

function drawRidge(g, w, h, seed, top, rise, span, color, mist) {
  const zoom = zoomFor(h);
  g.beginPath();
  g.moveTo(0, h * 0.66);
  for (let x = 0; x <= w + 8; x += 8) {
    const at = x / zoom / span;
    g.lineTo(x, h * (top - rise * (noise(at, seed) + 0.22 * noise(at * 3.7, seed + 1) + 0.06 * noise(at * 11, seed + 2) - 0.4)));
  }
  g.lineTo(w + 8, h * 0.66);
  g.closePath();
  const fill = g.createLinearGradient(0, h * (top - rise), 0, h * 0.63);
  fill.addColorStop(0, css(color)); fill.addColorStop(1, css(mist));
  g.fillStyle = fill;
  g.fill();
}

/** A village on its hill, the church on top. */
function drawVillage(g, w, h, zoom, light, tone) {
  const s = zoom * 1.05;
  const at = w * 0.845;
  const foot = h * 0.645;
  const top = h * 0.475;
  const up = (dx) => foot - (foot - top) * Math.exp(-((dx / (132 * s)) ** 2)) - 7 * s * Math.exp(-(((dx + 210 * s) / (90 * s)) ** 2));
  g.beginPath();
  g.moveTo(at - 420 * s, foot + 4);
  for (let dx = -420; dx <= 420; dx += 14) g.lineTo(at + dx * s, up(dx * s));
  g.lineTo(at + 420 * s, foot + 4);
  g.closePath();
  const slope = g.createLinearGradient(0, top, 0, foot);
  slope.addColorStop(0, css(tone(light.near, 0.52))); slope.addColorStop(1, css(tone(light.near, 0.3)));
  g.fillStyle = slope;
  g.fill();

  // Terraces of vines follow the curve of the hill.
  g.strokeStyle = css(tone(light.near, 0.62), 0.5);
  g.lineWidth = 1.1 * s;
  g.beginPath();
  for (let row = 0; row < 6; row++) {
    const drop = (22 + row * 9) * s;
    for (let dx = -200 + row * 16; dx <= -62 - row * 4; dx += 12) {
      const y = up(dx * s) + drop * Math.exp(-((dx / 170) ** 2));
      if (dx === -200 + row * 16) g.moveTo(at + dx * s, y); else g.lineTo(at + dx * s, y);
    }
  }
  g.stroke();

  g.fillStyle = css(tone(light.near, 0.56));
  g.beginPath();
  for (let i = 0; i < 26; i++) if (noise(i / 3, 87) > 0.42) bush(g, at + (i * 21 - 270 + 9 * hash(i, 88)) * s, foot + 5 * s, (12 + 9 * hash(i, 89)) * s);
  g.fill();

  const wall = tone([250, 236, 208], 0.72);
  const shade = tone([176, 150, 134], 0.72);
  const roof = tone([184, 104, 78], 0.72);
  const trees = tone(light.near, 0.66);
  const sunny = light.disc.x < at ? 1 : -1; // which gable end is in the light
  const house = (dx, dy, wide, tall) => {
    const x = at + dx * s;
    const y = up(dx * s) + dy * s;
    const [a, b] = [wide * s, tall * s];
    g.fillStyle = css(wall); g.fillRect(x, y - b, a, b + 3 * s);
    g.fillStyle = css(shade); g.fillRect(sunny > 0 ? x + a * 0.68 : x, y - b, a * 0.32, b + 3 * s);
    g.fillStyle = css(roof);
    shape(g, [[x - a * 0.07, y - b], [x + a * 0.12, y - b - 5.5 * s], [x + a * 0.88, y - b - 5.5 * s], [x + a * 1.07, y - b]]);
    g.fill();
    g.fillStyle = css(shade);
    g.fillRect(x + a * (sunny > 0 ? 0.16 : 0.46), y - b * 0.66, 2 * s, 3.4 * s);
    g.fillRect(x + a * (sunny > 0 ? 0.42 : 0.72), y - b * 0.66, 2 * s, 3.4 * s);
  };
  g.fillStyle = css(trees);
  g.beginPath();
  for (const [dx, size] of [[-74, 30], [-66, 24], [40, 34], [66, 26], [73, 32]]) poplar(g, at + dx * s, up(dx * s) + 4 * s, size * s, 0);
  for (const [dx, size] of [[-92, 14], [-54, 17], [55, 18], [90, 15], [104, 12]]) bush(g, at + dx * s, up(dx * s) + 3 * s, size * s);
  g.fill();
  for (const at of [[-50, 0, 18, 11], [-30, 0, 16, 13], [20, 1, 17, 13], [38, 2, 18, 11]]) house(...at);

  // The church: nave, tower with a belfry, and a spire.
  const x = at - 4 * s;
  const y = up(0);
  g.fillStyle = css(wall); g.fillRect(x, y - 17 * s, 25 * s, 20 * s); g.fillRect(x - 11 * s, y - 40 * s, 12 * s, 43 * s);
  g.fillStyle = css(shade); g.fillRect(sunny > 0 ? x - 3 * s : x - 11 * s, y - 40 * s, 4 * s, 43 * s);
  g.fillStyle = css(roof);
  shape(g, [[x, y - 17 * s], [x, y - 26 * s], [x + 22 * s, y - 26 * s], [x + 27 * s, y - 17 * s]]); g.fill();
  shape(g, [[x - 12.5 * s, y - 40 * s], [x - 5 * s, y - 63 * s], [x + 2.5 * s, y - 40 * s]]); g.fill();
  g.fillStyle = css(mix(shade, light.near, 0.4));
  g.beginPath();
  g.rect(x - 7.6 * s, y - 34 * s, 5 * s, 6 * s);
  g.moveTo(x - 2.6 * s, y - 34 * s); g.arc(x - 5.1 * s, y - 34 * s, 2.5 * s, 0, Math.PI, true);
  for (const dx of [6, 12, 18]) g.rect(x + dx * s, y - 13 * s, 2 * s, 6 * s);
  g.fill();

  for (const at of [[-64, 13, 17, 11], [-44, 14, 19, 12], [-21, 13, 18, 11], [1, 14, 20, 12], [25, 14, 17, 12], [45, 15, 19, 11],
    [-33, 27, 18, 11], [-8, 28, 19, 12], [17, 28, 18, 11]]) house(...at);
  g.fillStyle = css(trees);
  g.beginPath();
  for (const [dx, dy, size] of [[-78, 17, 17], [-51, 30, 16], [-12, 44, 15], [41, 32, 18], [68, 20, 16], [4, 45, 12]]) bush(g, at + dx * s, up(dx * s) + dy * s, size * s);
  g.fill();
}

/** A patchwork of fields, then rows of lavender on the near right. */
function drawFields(g, w, h, t, light, tone) {
  const green = mix(light.near, [128, 166, 92], 0.5);
  const crops = [green, mix(green, [232, 200, 112], 0.72), mix(green, light.near, 0.35), mix(green, [206, 208, 128], 0.5), mix(green, [150, 122, 168], 0.6), mix(green, [120, 170, 110], 0.5)];
  const ground = (v) => 0.26 + 0.66 * v ** 0.55; // how much of its own colour the ground still has at this distance
  g.fillStyle = css(tone(green, ground(0)));
  g.fillRect(0, h * HORIZON, w, h * (1 - HORIZON));
  const rows = [0, 0.045, 0.085, 0.14, 0.22, 0.34, 0.54, 1.05];
  for (let i = 0; i < rows.length - 1; i++) {
    const [far, close] = [rows[i], rows[i + 1]];
    const wide = 0.62 + 0.5 * hash(i, 3);
    const reach = 0.5 / Math.max(far, 0.02);
    for (let n = Math.floor(-reach / wide) - 1; n * wide < reach; n++) {
      const X = (n + 0.3 * hash(n, i + 11)) * wide;
      const next = (n + 1 + 0.3 * hash(n + 1, i + 11)) * wide;
      const turn = 0.12 * (hash(i, 5) - 0.5) / Math.max(far, 0.05);
      g.fillStyle = css(tone(crops[Math.floor(hash(n * 3 + i * 17, 8) * crops.length)], ground((far + close) / 2)));
      const lift = (x) => 1 + 0.05 * Math.sin(x * far * 6 + i * 2);
      shape(g, [floor(w, h, X + turn, far * lift(X)), floor(w, h, next + turn, far * lift(next)), floor(w, h, next, close * 1.06), floor(w, h, X, close * 1.06)]);
      g.fill();
    }
    // Hedges and trees stand along the far edge of some fields.
    if (i < 1) continue;
    g.fillStyle = css(tone(mix(light.near, green, 0.25), ground(far)));
    g.beginPath();
    const size = 62 * zoomFor(h) * far ** 0.85;
    for (let n = 0; n * size * 0.62 < w; n++) {
      if (noise(n / 6, i + 21) < 0.56 || (i === 6 && n * size * 0.62 > w * 0.24)) continue;
      bush(g, (n + 0.5 * hash(n, i)) * size * 0.62, h * (HORIZON + (1 - HORIZON) * far) + size * 0.12, size * (0.6 + 0.6 * hash(n, i + 4)));
    }
    g.fill();
  }

  // Lavender: mounded rows that run to one point on the horizon.
  const [hx, hy] = [w * 0.66, h * HORIZON];
  const spot = (n, v) => [hx + (n * 0.052 * w) * v, hy + (h - hy) * v];
  const edge = 0.36;
  shape(g, [spot(-12, edge), spot(26, edge), spot(26, 1.05), spot(-12, 1.05)]);
  const soil = g.createLinearGradient(0, h * 0.74, 0, h);
  soil.addColorStop(0, css(tone(mix(green, [150, 128, 150], 0.6), 0.74))); soil.addColorStop(1, css(tone(mix(light.near, [104, 124, 78], 0.5), 0.96)));
  g.fillStyle = soil;
  g.fill();
  const bloom = [[136, 112, 176], [108, 86, 152]];
  for (const [part, color] of bloom.entries()) {
    const fill = g.createLinearGradient(0, h * 0.74, 0, h);
    fill.addColorStop(0, css(tone(color, 0.68))); fill.addColorStop(1, css(mix(color, light.near, 0.14 + 0.12 * part)));
    g.fillStyle = fill;
    g.beginPath();
    for (let n = -11; n < 26; n++) {
      const side = [];
      for (let i = 0; i <= 12; i++) {
        const v = edge * (1.05 / edge) ** (i / 12);
        const swell = 0.36 + 0.07 * hash(n * 13 + i, 6);
        const sway = 0.035 * Math.sin(t * 1.4 - i * 0.9 + n * 0.5);
        const [l, y] = spot(n - swell + sway, v);
        // The shaded half of a row is the one away from the sun.
        const [r] = spot(n + (part ? -0.02 : swell) + sway, v);
        g[i ? 'lineTo' : 'moveTo'](l, y);
        side.unshift([r, y]);
      }
      side.forEach(([x, y]) => g.lineTo(x, y));
      g.closePath();
    }
    g.fill();
  }
}

/** Shadows of clouds, moving over the land. */
function drawShadows(g, w, h, t, light) {
  for (let i = 0; i < 3; i++) {
    const v = [0.16, 0.42, 0.78][i];
    const x = w * (((0.1 + i * 0.37 + t * 0.012 * (0.5 + v)) % 1.3) - 0.15);
    const r = w * (0.1 + 0.16 * v);
    g.save();
    g.translate(x, h * (HORIZON + (1 - HORIZON) * v));
    g.scale(1, 0.13);
    const soft = g.createRadialGradient(0, 0, r * 0.2, 0, 0, r);
    soft.addColorStop(0, css(light.near, 0.2)); soft.addColorStop(1, css(light.near, 0));
    g.fillStyle = soft;
    g.fillRect(-r, -r, r * 2, r * 2);
    g.restore();
  }
}

/** The water, with whatever `mirror` draws lying in it. */
function drawRiver(g, w, h, t, light, tone, mirror) {
  const zoom = zoomFor(h);
  river(g, w, h, 0.035);
  const bank = g.createLinearGradient(0, h * HORIZON, 0, h);
  const grass = mix(light.near, [112, 150, 84], 0.42);
  bank.addColorStop(0, css(tone(grass, 0.4))); bank.addColorStop(1, css(tone(grass, 0.95)));
  g.fillStyle = bank;
  g.fill();
  g.save();
  river(g, w, h);
  const water = g.createLinearGradient(0, h * HORIZON, 0, h);
  water.addColorStop(0, css(mix(light.low, [255, 255, 255], 0.3)));
  water.addColorStop(0.45, css(mix(light.middle, [255, 255, 255], 0.12)));
  water.addColorStop(1, css(mix(light.top, light.near, 0.22)));
  g.fillStyle = water;
  g.fill();
  g.clip();
  mirror();
  // Long flat ripples slide with the stream and break the reflection up.
  g.fillStyle = css(mix(light.low, [255, 255, 255], 0.4), 0.34);
  g.beginPath();
  for (let i = 0; i < 26; i++) {
    const go = (hash(i, 41) + t * 0.016) % 1;
    const v = 0.14 + 0.9 * go;
    const long = (26 + 60 * hash(i, 42)) * v * zoom * Math.sin(go * Math.PI);
    const [x, y] = floor(w, h, course(1 / v) + 0.19 * (hash(i, 43) - 0.5), v);
    g.moveTo(x - long, y);
    g.quadraticCurveTo(x, y - 1.7 * v * zoom, x + long, y);
    g.quadraticCurveTo(x, y + 1.7 * v * zoom, x - long, y);
  }
  g.fill();
  g.restore();
}

// Half the outline of an envelope, from crown to mouth, as [radius, depth]: a ball that runs out into a cone.
const OUTLINE = Array.from({ length: 31 }, (_, i) => {
  if (i <= 24) { const a = i / 24 * 2.27; return [Math.sin(a), 1 - Math.cos(a)]; }
  const k = (i - 24) / 6;
  const [r, y] = [Math.sin(2.27), 1 - Math.cos(2.27)];
  return [r + (0.17 - r) * k - 0.02 * Math.sin(k * Math.PI), y + 0.74 * k];
});
const DEPTH = OUTLINE.at(-1)[1];
const HANG = 0.86; // from the bottom of the basket to the mouth
const TALL = HANG + DEPTH;

/**
 * A balloon with the bottom of its basket at (0, 0) and an envelope of radius `r`.
 * `look` is { gores: colours that go round it, belt: [from, to, colour, zigzag], cap, skirt }, `tilt` is how far we see it from below,
 * `spin` its slow turn, `sun` -1..1 the side the light comes from, `fire` 0..1 the burner, `far` 0..1 the mist in front of it.
 */
function drawBalloon(g, r, look, { tilt, spin, sun, fire, far, t, light, crew }) {
  const paint = (c) => mix(c, mix(light.haze, light.middle, 0.4), far);
  const step = r > 26 ? 1 : 2;
  const count = r > 26 ? 24 : 12;
  const at = (i, turn) => [OUTLINE[i][0] * Math.sin(turn) * r, (OUTLINE[i][1] - TALL - tilt * OUTLINE[i][0] * Math.cos(turn)) * r];
  const mouth = -HANG * r;

  // The inside, seen through the mouth.
  g.fillStyle = css(mix(paint(mix(look.skirt, DARK, 0.6)), [255, 190, 96], fire * 0.7));
  g.beginPath(); g.ellipse(0, mouth, 0.17 * r, 0.17 * r * Math.abs(tilt) + 0.5, 0, 0, TAU); g.fill();

  const rim = [];
  for (let i = 0; i < OUTLINE.length; i += step) { rim.push([OUTLINE[i][0] * r, (OUTLINE[i][1] - TALL) * r]); rim.unshift([-OUTLINE[i][0] * r, (OUTLINE[i][1] - TALL) * r]); }
  const lip = 0.17 * r * tilt;
  g.beginPath();
  rim.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.quadraticCurveTo(0, mouth - lip * 2, rim[0][0], rim[0][1]);
  g.closePath();
  g.save();
  g.fillStyle = css(paint(look.gores[0]));
  g.fill();
  g.clip();

  // Only the gores that face us, cut off where the envelope turns away.
  const gores = [];
  for (let n = 0; n < count; n++) {
    let a = (n / count * TAU + spin) % TAU;
    if (a > Math.PI) a -= TAU;
    const b = a + TAU / count;
    if (b > -Math.PI / 2 && a < Math.PI / 2) gores.push([n, Math.max(a, -Math.PI / 2), Math.min(b, Math.PI / 2)]);
  }
  const panel = (from, to, a, b, zig = 0) => {
    const side = [];
    for (let i = from; i < to; i += step) { side.push(at(i, a)); }
    side.push(at(to, a));
    side.push(at(to + zig, b));
    for (let i = to + zig - step; i > from + zig; i -= step) side.push(at(i, b));
    side.push(at(from + zig, b));
    shape(g, side);
    g.fill();
  };
  for (const [n, a, b] of gores) {
    g.fillStyle = css(paint(look.gores[n % look.gores.length]));
    panel(0, 30, a, b + 0.01);
    if (look.belt) {
      const [from, to, color, zig] = look.belt;
      g.fillStyle = css(paint(color));
      panel(n % 2 ? from + zig : from, n % 2 ? to + zig : to, a, b + 0.01, n % 2 ? -zig : zig);
    }
    if (look.cap) { g.fillStyle = css(paint(look.cap)); panel(0, 4, a, b + 0.01); }
    g.fillStyle = css(paint(look.skirt));
    panel(28, 30, a, b + 0.01);
  }
  if (r > 26) {
    g.strokeStyle = css(paint(DARK), 0.2);
    g.lineWidth = Math.max(0.6, r * 0.008);
    g.beginPath();
    for (const [, a] of gores) for (let i = 1; i < OUTLINE.length; i++) g[i > 1 ? 'lineTo' : 'moveTo'](...at(i, a));
    g.stroke();
  }

  // Round it off: shade on the side away from the sun and below, a soft bright place towards it.
  const [cx, cy] = [0, (1 - TALL) * r];
  const shade = g.createRadialGradient(cx + sun * r * 0.55, cy - r * 0.5, r * 0.3, cx + sun * r * 0.2, cy, r * 1.72);
  const cool = mix(light.near, PLUM, 0.35);
  shade.addColorStop(0, css(cool, 0)); shade.addColorStop(0.45, css(cool, 0.1 * (1 - far))); shade.addColorStop(0.75, css(cool, 0.36 * (1 - far))); shade.addColorStop(1, css(cool, 0.5 * (1 - far)));
  g.fillStyle = shade;
  g.fillRect(-r * 1.1, -TALL * r - r * 0.1, r * 2.2, r * 2.7);
  const shine = g.createRadialGradient(cx + sun * r * 0.5, cy - r * 0.45, 0, cx + sun * r * 0.5, cy - r * 0.45, r * 0.75);
  shine.addColorStop(0, `rgb(255 248 224 / ${0.36 * (1 - far)})`); shine.addColorStop(1, 'rgb(255 248 224 / 0)');
  g.fillStyle = shine;
  g.fillRect(-r * 1.1, -TALL * r - r * 0.1, r * 2.2, r * 2.7);
  if (fire > 0) {
    const warm = g.createRadialGradient(0, mouth, 0, 0, mouth - r * 0.3, r * 1.75);
    warm.addColorStop(0, css([255, 196, 96], 0.6 * fire)); warm.addColorStop(0.5, css([255, 176, 88], 0.3 * fire)); warm.addColorStop(1, css([255, 170, 90], 0));
    g.fillStyle = warm;
    g.fillRect(-r * 1.1, -TALL * r, r * 2.2, r * 2.6);
  }
  g.restore();

  // Ropes come down from the skirt to the corners of the burner frame and on to the basket.
  const deck = -0.27 * r;
  const frame = -0.6 * r;
  const half = 0.18 * r;
  const rope = css(paint(DARK), 0.75);
  g.strokeStyle = rope; g.lineCap = 'round'; g.lineJoin = 'round';
  g.lineWidth = Math.max(0.5, r * 0.009);
  g.beginPath();
  for (const k of r > 26 ? [-1, -0.62, 0.62, 1] : [-1, 1]) {
    g.moveTo(k * 0.165 * r, mouth - (1 - k * k) * lip); g.lineTo(k * half * 0.72, frame);
    g.lineTo(k * half * 0.94, deck);
  }
  g.stroke();
  if (r <= 26) {
    g.fillStyle = css(paint(WICKER));
    g.fillRect(-half * 0.9, deck, half * 1.8, -deck);
    return;
  }

  if (fire > 0) {
    const high = r * (0.36 + 0.04 * Math.sin(t * 17)) * fire;
    const flame = (wide, tall, color) => {
      g.fillStyle = color;
      g.beginPath(); g.moveTo(-wide, frame - r * 0.04);
      g.bezierCurveTo(-wide * 1.5, frame - tall * 0.45, -wide * 0.3, frame - tall * 0.7, r * 0.008 * Math.sin(t * 11), frame - tall);
      g.bezierCurveTo(wide * 0.3, frame - tall * 0.7, wide * 1.5, frame - tall * 0.45, wide, frame - r * 0.04);
      g.fill();
    };
    flame(r * 0.045, high, 'rgb(255 170 70 / .85)');
    flame(r * 0.024, high * 0.66, 'rgb(255 242 200 / .95)');
  }
  g.fillStyle = css(paint(DARK));
  g.fillRect(-half * 0.76, frame - r * 0.014, half * 1.52, r * 0.028);
  g.fillRect(-r * 0.05, frame - r * 0.055, r * 0.1, r * 0.075);
  if (crew) drawCrew(g, r, deck, frame, { fire, t, paint, wave: crew });

  // The basket: willow, woven, with a padded rim.
  g.beginPath();
  g.moveTo(-half, deck); g.lineTo(half, deck);
  g.quadraticCurveTo(half * 0.96, deck * 0.4, half * 0.9, -r * 0.03); g.quadraticCurveTo(half * 0.88, 0, half * 0.76, 0);
  g.lineTo(-half * 0.76, 0); g.quadraticCurveTo(-half * 0.88, 0, -half * 0.9, -r * 0.03); g.quadraticCurveTo(-half * 0.96, deck * 0.4, -half, deck);
  const weave = g.createLinearGradient(-half * sun, 0, half * sun, 0);
  weave.addColorStop(0, css(paint(mix(WICKER, DARK, 0.45)))); weave.addColorStop(1, css(paint(mix(WICKER, GOLD, 0.25))));
  g.fillStyle = weave;
  g.fill();
  g.strokeStyle = css(paint(mix(WICKER, DARK, 0.65)), 0.55);
  g.lineWidth = Math.max(0.5, r * 0.008);
  g.beginPath();
  for (let i = 1; i < 5; i++) { const y = deck * (1 - i / 5); g.moveTo(-half * 0.94, y); g.quadraticCurveTo(0, y + r * 0.014, half * 0.94, y); }
  for (let i = -2; i <= 2; i++) { g.moveTo(i * half * 0.36, deck); g.lineTo(i * half * 0.33, -r * 0.01); }
  g.stroke();
  g.strokeStyle = css(paint(mix(WICKER, DARK, 0.6)));
  limb(g, r * 0.04, [-half, deck], [half, deck]);
}

/** Two people behind the rim: the pilot, who reaches for the burner, and a passenger, who waves. */
function drawCrew(g, r, deck, frame, { fire, t, paint, wave }) {
  const u = r * 0.043; // half a head
  const person = (x, coat, hair, face) => {
    g.fillStyle = css(paint(coat));
    g.beginPath();
    g.moveTo(x - u * 1.45, deck); g.bezierCurveTo(x - u * 1.7, deck - u * 2.6, x - u * 1.5, deck - u * 3.1, x - u * 0.45, deck - u * 3.3);
    g.lineTo(x + u * 0.45, deck - u * 3.3); g.bezierCurveTo(x + u * 1.5, deck - u * 3.1, x + u * 1.7, deck - u * 2.6, x + u * 1.45, deck);
    g.fill();
    g.fillStyle = css(paint([222, 172, 138]));
    g.fillRect(x - u * 0.35, deck - u * 3.8, u * 0.7, u * 0.8);
    g.beginPath(); g.ellipse(x, deck - u * 4.6, u * 0.84, u, 0, 0, TAU); g.fill();
    g.fillStyle = css(paint(hair));
    g.beginPath(); g.ellipse(x - face * u * 0.2, deck - u * 4.85, u * 0.95, u * 0.92, 0, Math.PI * (face > 0 ? 0.72 : 0.92), Math.PI * (face > 0 ? 2.08 : 2.28)); g.fill();
  };
  const arm = (coat, shoulder, elbow, hand) => {
    g.strokeStyle = css(paint(coat));
    limb(g, u * 0.8, shoulder, elbow, [elbow[0] + (hand[0] - elbow[0]) * 0.75, elbow[1] + (hand[1] - elbow[1]) * 0.75]);
    g.fillStyle = css(paint([222, 172, 138]));
    g.beginPath(); g.arc(...hand, u * 0.42, 0, TAU); g.fill();
  };
  const [pilot, guest] = [-r * 0.075, r * 0.085];
  person(pilot, TEAL, [74, 52, 42], 1);
  person(guest, GOLD, [120, 70, 44], 1);
  const pull = smooth(0, 1, fire);
  arm(mix(TEAL, DARK, 0.18), [pilot - u * 1.15, deck - u * 2.75], [pilot - u * (2.1 - 0.2 * pull), deck - u * (1.7 + 2.1 * pull)],
    [pilot - u * (1.3 - 1.2 * pull), deck - u * (0.35 + 6 * pull)]);
  const swing = Math.sin(t * 4.4) * 0.38;
  arm(mix(GOLD, DARK, 0.18), [guest + u * 1.15, deck - u * 2.75], [guest + u * (2 + 0.35 * wave), deck - u * (1.5 + 1.9 * wave)],
    [guest + u * (1.2 + (1.2 + 2 * swing) * wave), deck - u * (0.35 + 5.5 * wave)]);
}

const BIG = { gores: [RED, CREAM, RED, GOLD], belt: [12, 18, TEAL, 2], cap: TEAL, skirt: TEAL };
const LOW = { gores: [CREAM, TEAL], belt: [14, 18, GOLD, 0], cap: GOLD, skirt: RED };
// x and y as shares of the window, radius, px a second, mist, then the colours.
const FAR = [
  [0.315, 0.60, 8, 1.6, 0.74, { gores: [RED, CREAM], skirt: RED }],
  [0.455, 0.44, 12, 2.2, 0.66, { gores: [GOLD, RED], skirt: TEAL }],
  [0.665, 0.35, 16, 3, 0.56, { gores: [TEAL, TEAL, CREAM], skirt: TEAL }],
  [0.355, 0.395, 24, 4, 0.42, { gores: [ROSE, CREAM, ROSE], belt: [16, 20, PLUM, 0], skirt: PLUM }],
  [0.90, 0.29, 33, 5, 0.3, { gores: [GOLD, CREAM, GOLD, GOLD], belt: [12, 16, RED, 2], skirt: RED }],
];

/** A burst of the burner from `a` to `b`, and the slow climb that follows it. */
const burn = (t, a, b) => smooth(a, a + 0.35, t) * (1 - smooth(b - 0.3, b, t));
const climb = (t, a) => smooth(a + 0.5, a + 6, t);

/** One of a pair of storks: neck out, legs behind, long wings edged in black. `flap` -1..1 is how high they are. */
function stork(g, x, y, s, flap, light) {
  const white = css(mix([252, 248, 238], light.low, 0.15));
  const black = css(mix(light.near, DARK, 0.6));
  // We look on from a little above, so the near wing comes towards us and the far one goes away.
  const wing = (far) => {
    const [out, up] = [Math.cos(flap * 1.05), Math.sin(flap * 1.05)];
    const tip = far ? [(4 - 3 * up) * s, (-9 * out - 23 * up) * s] : [(-9 - 2 * up) * s, (12 * out - 25 * up) * s];
    const mid = [tip[0] * 0.5, tip[1] * 0.5 - 3.5 * s];
    const edge = (dx, bulge) => [mid[0] + dx * s, mid[1] + bulge * s];
    g.fillStyle = far ? css(mix([252, 248, 238], light.middle, 0.4)) : white;
    g.beginPath(); g.moveTo(5 * s, -0.8 * s); g.quadraticCurveTo(...edge(7, -1), tip[0] + 2 * s, tip[1]);
    g.lineTo(tip[0] - 3 * s, tip[1] + s); g.quadraticCurveTo(...edge(-6, 1), -5 * s, 0); g.fill();
    g.fillStyle = black;
    g.beginPath(); g.moveTo(tip[0] + 2 * s, tip[1]); g.quadraticCurveTo(...edge(2, 0), -2 * s, 0); g.lineTo(-5 * s, 0.2 * s);
    g.quadraticCurveTo(...edge(-7, 1), tip[0] - 4 * s, tip[1] + 0.8 * s); g.quadraticCurveTo(tip[0] - s, tip[1] - 0.8 * s, tip[0] + 2 * s, tip[1]); g.fill();
  };
  g.save();
  g.translate(x, y - flap * 1.2 * s);
  g.lineCap = 'round';
  wing(true);
  g.strokeStyle = css([204, 92, 66]);
  limb(g, 0.8 * s, [-6 * s, 0.6 * s], [-16 * s, 1.8 * s]);
  limb(g, 0.9 * s, [14.5 * s, -0.4 * s], [20 * s, 0.5 * s]);
  g.fillStyle = white;
  g.beginPath(); g.moveTo(-8 * s, 0.6 * s); g.quadraticCurveTo(0, -3.6 * s, 6 * s, -1.4 * s); g.quadraticCurveTo(10 * s, -0.4 * s, 13.4 * s, -1.7 * s);
  g.quadraticCurveTo(16 * s, -1.4 * s, 15 * s, 0.3 * s); g.quadraticCurveTo(10 * s, 1 * s, 6 * s, 1.8 * s); g.quadraticCurveTo(0, 3.8 * s, -8 * s, 0.6 * s); g.fill();
  wing(false);
  g.restore();
}

/** Someone on the bank seen from behind, `s` px to a head. `wave` 0..1 lifts the right arm, `hold` is where the left hand goes. */
function watcher(g, x, y, s, heads, coat, legs, hair, wave, hold, t, light) {
  const tone = (c) => css(mix(c, light.near, 0.34));
  const [hip, neck] = [y - heads * 0.47 * s, y - (heads - 1.12) * s];
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = tone(legs);
  limb(g, s * 0.56, [x - s * 0.3, hip], [x - s * 0.4, (hip + y) / 2], [x - s * 0.42, y - s * 0.2]);
  limb(g, s * 0.56, [x + s * 0.3, hip], [x + s * 0.36, (hip + y) / 2], [x + s * 0.34, y - s * 0.2]);
  g.fillStyle = tone(coat);
  g.beginPath();
  g.moveTo(x - s * 0.66, hip + s * 0.3); g.quadraticCurveTo(x - s * 0.52, (hip + neck) / 2, x - s * 0.84, neck + s * 0.4);
  g.quadraticCurveTo(x - s * 0.7, neck + s * 0.06, x, neck); g.quadraticCurveTo(x + s * 0.7, neck + s * 0.06, x + s * 0.84, neck + s * 0.4);
  g.quadraticCurveTo(x + s * 0.52, (hip + neck) / 2, x + s * 0.66, hip + s * 0.3); g.fill();
  const swing = Math.sin(t * 5) * 0.35 * wave;
  const reach = (hip - neck) * 0.62;
  g.strokeStyle = tone(mix(coat, DARK, 0.15));
  limb(g, s * 0.38, [x - s * 0.72, neck + s * 0.38], ...(hold ? [] : [[x - s * 1.02, neck + reach]]), hold || [x - s * 0.84, hip + s * 0.3]);
  limb(g, s * 0.38, [x + s * 0.72, neck + s * 0.38], [x + s * (1.02 + 0.3 * wave), neck + reach * (1 - 1.15 * wave)],
    [x + s * (0.84 + (0.5 + swing) * wave), hip + s * 0.3 + (neck - s * 1.25 - hip - s * 0.3) * wave]);
  g.fillStyle = tone([214, 164, 132]);
  g.fillRect(x - s * 0.18, neck - s * 0.25, s * 0.36, s * 0.4);
  g.fillStyle = tone(hair);
  g.beginPath(); g.ellipse(x, neck - s * 0.6, s * 0.42, s * 0.52, 0, 0, TAU); g.fill();
}

export function draw(g, w, h, t, light, lap) {
  const zoom = zoomFor(h);
  const air = mix(light.haze, light.middle, 0.25);
  const tone = (c, own) => mix(air, c, own);
  const sunAt = (x) => clamp((light.disc.x - x) / (w * 0.22), -1, 1);
  const from = (y) => clamp((h * HORIZON - y) / h * 0.5, -0.1, 0.16);

  drawRidge(g, w, h, 71, 0.55, 0.15, 300, tone(light.near, 0.24), tone(light.near, 0.08));
  drawRidge(g, w, h, 74, 0.592, 0.085, 210, tone(light.near, 0.38), tone(light.near, 0.18));

  // The smallest are beyond the village, so they go in first.
  for (const [i, [x, y, r, speed, far, look]] of FAR.entries()) {
    const start = 2.5 + ((i * 3.7 + lap * 2.3) % 14);
    const fire = burn(t, start, start + 1.5);
    const by = h * y + (Math.sin(t * 0.32 + i * 2) * 3 + t * 0.5 - 14 * climb(t, start)) * zoom * r / 20;
    const bx = w * x + t * speed * zoom;
    g.save();
    g.translate(bx, by);
    drawBalloon(g, r * zoom, look, { tilt: from(by - r * 2 * zoom), spin: i + t * 0.02, sun: sunAt(bx), fire: fire * (1 - far * 0.5), far, t, light, crew: 0 });
    g.restore();
  }

  drawFields(g, w, h, t, light, tone);
  drawVillage(g, w, h, zoom, light, tone);
  drawShadows(g, w, h, t, light);

  // The low balloon: down to the water, a long burn, and up again.
  const low = {
    r: 62 * zoom,
    x: w * (0.5 + 0.0098 * t),
    y: h * (HORIZON + (1 - HORIZON) * 0.62),
    up: (118 * (1 - smooth(0, 9.6, t)) + 205 * smooth(11, 25, t) + Math.sin(t * 0.8) * 1.2 + 1) * zoom,
    lean: Math.sin(t * 0.7) * 0.012 - 0.03 * smooth(9, 10.2, t) * (1 - smooth(10.6, 13, t)),
    fire: Math.max(burn(t, 6.4, 7.3), burn(t, 9.6, 12.2), burn(t, 16.4, 17.5)),
  };
  const lowBalloon = (way) => {
    g.save();
    g.translate(low.x, low.y - low.up * way);
    g.scale(1, way);
    g.rotate(low.lean);
    drawBalloon(g, low.r, LOW, { tilt: from(low.y - low.up - low.r * 2), spin: 0.3 + t * 0.03, sun: sunAt(low.x), fire: low.fire, far: 0.1, t, light,
      crew: way > 0 ? Math.max(0.001, smooth(7, 7.8, t) * (1 - smooth(14.5, 15.3, t))) : 0.001 });
    g.restore();
  };
  drawRiver(g, w, h, t, light, tone, () => { g.globalAlpha = 0.5; lowBalloon(-1); g.globalAlpha = 1; });

  // Poplars line the banks, far ones first.
  for (const [v, side, count] of [[0.1, 1, 4], [0.13, -1, 5], [0.2, 1, 4], [0.25, -1, 4]]) {
    g.fillStyle = css(tone(mix(light.near, [84, 120, 74], 0.2), 0.42 + v * 1.1));
    g.beginPath();
    for (let i = 0; i < count; i++) {
      const z = 1 / v - i * 0.16 / v * 0.6;
      const [x, y] = floor(w, h, course(z) + side * (0.2 + 0.05 * hash(i, 9) + i * 0.02), 1 / z);
      const size = 250 * zoom * (1 / z) * (0.8 + 0.35 * hash(i, v * 100));
      poplar(g, x, y, size, Math.sin(t * 0.8 + i * 1.3) * size * 0.012);
    }
    g.fill();
  }

  // Where the basket touches, rings run out over the water.
  const touch = smooth(8.9, 9.8, t) * (1 - smooth(11.6, 14, t));
  if (touch > 0) {
    g.strokeStyle = `rgb(255 255 255 / ${0.55 * touch})`;
    g.lineWidth = 1.2 * zoom;
    for (let i = 0; i < 3; i++) {
      const k = ((t - 8.9) * 0.42 + i / 3) % 1;
      g.globalAlpha = 1 - k;
      g.beginPath(); g.ellipse(low.x, low.y, (10 + 44 * k) * zoom, (2 + 7 * k) * zoom, 0, 0, TAU); g.stroke();
    }
    g.globalAlpha = 1;
  }
  lowBalloon(1);

  if (t > 11 && t < 21.5) {
    const x = w * (1.06 - (t - 11) * 0.115);
    for (const [dx, dy, i] of [[0, 0, 0], [58, -20, 1]]) {
      const glide = smooth(-0.2, 0.5, Math.sin(t * 0.9 + i)); // a few beats, then a glide
      g.save(); g.scale(-1, 1);
      stork(g, -(x + dx * zoom), h * 0.3 + dy * zoom + Math.sin(t * 0.7 + i) * 6 * zoom, (0.98 - 0.1 * i) * zoom, 0.22 * glide + (1 - glide) * 0.9 * Math.sin(t * 5.5 + i), light);
      g.restore();
    }
  }

  const big = { r: 98 * zoom, x: w * 0.125 + t * 6.4 * zoom };
  const fire = Math.max(burn(t, 4, 5.8), burn(t, 13.4, 15.2));
  big.y = h * 0.665 + (Math.sin(t * 0.45) * 4 + t * 2.1 - 26 * climb(t, 4) - 26 * climb(t, 13.4)) * zoom;
  g.save();
  g.translate(big.x, big.y);
  g.rotate(Math.sin(t * 0.55) * 0.012);
  drawBalloon(g, big.r, BIG, { tilt: 0.13, spin: 0.1 + t * 0.022, sun: sunAt(big.x), fire, far: 0, t, light,
    crew: Math.max(0.001, smooth(7.2, 8, t) * (1 - smooth(12.2, 13, t)), smooth(16.4, 17.2, t)) });
  g.restore();

  // The near bank, with tall grass and the two who watch.
  const bank = (x) => h * (0.885 + 0.13 * smooth(0, 0.4, x / w) + 0.012 * Math.sin(x / w * 21));
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w * 0.42; x += 12) g.lineTo(x, bank(x));
  g.lineTo(w * 0.42, h);
  g.closePath();
  const turf = mix(light.near, [96, 128, 72], 0.22);
  g.fillStyle = css(turf);
  g.fill();
  const s = 8.6 * zoom;
  const px = w * 0.245;
  watcher(g, px, bank(px) + 3 * zoom, s, 7.2, [226, 214, 190], [70, 86, 110], [70, 48, 40], 0, null, t, light);
  watcher(g, px + 18 * zoom, bank(px + 18 * zoom) + 3 * zoom, s * 0.86, 5.4, RED, [96, 90, 92], [140, 92, 54], smooth(7.6, 8.3, t) * (1 - smooth(15, 15.8, t)), [px + 7.2 * zoom, bank(px) - 23.5 * zoom], t, light);
  g.fillStyle = css(turf);
  g.beginPath();
  for (let i = 0; i < 90; i++) {
    const x = (i + hash(i, 51)) / 90 * w * 0.37;
    const size = (9 + 15 * hash(i, 52)) * zoom;
    const lean = (hash(i, 53) - 0.4) * size * 0.5 + Math.sin(t * 1.3 - x / w * 14) * size * 0.13;
    const y = bank(x) + 2;
    g.moveTo(x - 1.5 * zoom, y); g.quadraticCurveTo(x, y - size * 0.6, x + lean, y - size); g.quadraticCurveTo(x + 1.6 * zoom, y - size * 0.5, x + 1.7 * zoom, y);
  }
  g.fill();
}
