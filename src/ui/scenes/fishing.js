// A man fishing from the end of a jetty, with his dog, under high mountains, from sunset until the moon is up.
import { TAU, clamp, css, hash, mix, noise, pine, smooth, zoomFor } from './kit.js';

const SHORE = 0.64; // where the lake meets the mountains, as a share of the height

// The evening, in seconds.
const RELEASE = 4.92;
const LANDS = 6.25;
const BITE = 11.3;
const LEAP = 14.9;
const SLIP = 15.6; // the fish shakes off the hook in mid air
const SPLASH = 16.3;

/** A value that eases from key to key: track(t, [second, value], ...). */
function track(t, ...keys) {
  const i = keys.findIndex(([at]) => at > t);
  if (i === 0) return keys[0][1];
  if (i < 0) return keys[keys.length - 1][1];
  const [[a, from], [b, to]] = [keys[i - 1], keys[i]];
  return from + (to - from) * smooth(a, b, t);
}
const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
/** (x, y), measured from `o` and turned by `a`. */
const turned = (o, a, x, y) => ({ x: o.x + x * Math.cos(a) - y * Math.sin(a), y: o.y + x * Math.sin(a) + y * Math.cos(a) });

/* ---- The land ---- */

// Where a peak stands (share of the width), how high it is and how wide to one side (shares of the height).
const FAR = [[0.02, 0.24, 0.42], [0.27, 0.32, 0.44], [0.66, 0.37, 0.46], [0.93, 0.33, 0.44]];
const CLOSE = [[-0.03, 0.22, 0.40], [0.15, 0.17, 0.36], [0.42, 0.45, 0.56], [0.545, 0.29, 0.40], [0.80, 0.35, 0.52], [1.01, 0.27, 0.46]];

function range(peaks, w, h, snow, seed) {
  const base = h * SHORE;
  const zoom = zoomFor(h);
  const step = 4 * zoom;
  const slope = ([px, high, half], x) => high * h * Math.max(0, 1 - Math.abs(x - px * w) / (half * h)) ** 1.18;
  const at = (x) => {
    const up = Math.max(0.03 * h, ...peaks.map((peak) => slope(peak, x)));
    const rough = (noise(x / zoom / 34, seed) - 0.5) * 0.17 + (noise(x / zoom / 11, seed + 1) - 0.5) * 0.09;
    return base - up * (1 + rough) - 0.02 * h * noise(x / zoom / 50, seed + 2);
  };
  const xs = Array.from({ length: Math.ceil(w / step) + 3 }, (_, i) => (i - 1) * step);
  const land = new Path2D();
  land.moveTo(-step, base + 1);
  xs.forEach((x) => land.lineTo(x, at(x)));
  land.lineTo(w + step * 2, base + 1);
  land.closePath();

  // Snow follows the outline and hangs down in tongues. Below the snow line it has no thickness.
  const cap = new Path2D();
  const hem = (x) => at(x) + Math.max(0, h * snow - at(x)) * (0.3 + 0.75 * noise(x / zoom / 13, seed + 4));
  xs.forEach((x) => cap.lineTo(x, at(x)));
  xs.slice().reverse().forEach((x) => cap.lineTo(x, hem(x)));

  // The side of each peak that is turned away from the moon.
  const shade = new Path2D();
  for (const peak of peaks) {
    const [px, , half] = peak;
    const top = xs.reduce((best, x) => (Math.abs(x - px * w) < 0.03 * h && at(x) < at(best) ? x : best), px * w);
    shade.moveTo(top, at(top));
    // Down to where the next peak stands in front, and along the foot of that one.
    let x = top + step;
    for (; x < top + half * h * 0.85 && peaks.every((other) => slope(other, x) <= slope(peak, x)); x += step) shade.lineTo(x, at(x));
    for (let k = 1; k <= 5; k++) shade.lineTo(x - (base - at(x)) * (0.17 * k + 0.1 * (hash(k, seed + px * 7) - 0.5)), at(x) + (base - at(x)) * k / 5);
    shade.lineTo(top + half * h * 0.22, base);
    for (let k = 0.9; k > 0.05; k -= 0.1) shade.lineTo(top + half * h * (0.22 * k + 0.1 * (hash(Math.round(k * 10), seed + px * 9) - 0.5)), base - (base - at(top)) * (1 - k));
    shade.closePath();
  }
  return { land, cap, shade };
}

let known = null;
/** The mountains never change, so their outlines are kept for as long as the canvas keeps its size. */
function ranges(w, h) {
  if (known?.w !== w || known?.h !== h) known = { w, h, far: range(FAR, w, h, 0.42, 3), close: range(CLOSE, w, h, 0.41, 11) };
  return known;
}

function drawMountains(g, w, h, light) {
  const { far, close } = ranges(w, h);
  const base = h * SHORE;
  const layer = (mountain, depth, top) => {
    const body = mix(light.haze, light.near, depth);
    const fill = g.createLinearGradient(0, h * top, 0, base);
    fill.addColorStop(0, css(body)); fill.addColorStop(1, css(mix(body, light.haze, 0.75)));
    g.fillStyle = fill;
    g.fill(mountain.land);
    g.fillStyle = css(mix(mix(light.low, [255, 255, 255], 0.42), body, 0.2 + 0.25 * (1 - depth)));
    g.fill(mountain.cap);
    const dusk = g.createLinearGradient(0, h * top, 0, base);
    dusk.addColorStop(0, css(light.near, 0.34)); dusk.addColorStop(1, css(light.near, 0));
    g.fillStyle = dusk;
    g.fill(mountain.shade);
  };
  layer(far, 0.2, 0.26);
  layer(close, 0.42, 0.18);
}

/** The wood across the lake: low land with a dense row of pines. */
function drawFarShore(g, w, h, light) {
  const zoom = zoomFor(h);
  const base = h * SHORE;
  const rise = (x) => h * (0.012 + 0.05 * smooth(0.42, 0, x / w) + 0.035 * smooth(0.6, 1, x / w)) * (0.7 + 0.6 * noise(x / zoom / 90, 21));
  g.fillStyle = css(mix(light.haze, light.near, 0.66));
  g.beginPath();
  g.moveTo(0, base + 1);
  for (let x = 0; x <= w + 12; x += 12) g.lineTo(x, base - rise(x));
  g.lineTo(w + 12, base + 1);
  g.closePath();
  for (let x = 4; x < w; x += 9 * zoom) {
    if (hash(x, 23) > 0.35 + 1.3 * Math.abs(x / w - 0.5)) continue;
    pine(g, x, base - rise(x) + 2, zoom * (10 + 17 * hash(x, 24) * (0.5 + Math.abs(x / w - 0.5))), 0);
  }
  g.fill();
}

function drawLake(g, w, h, t, light) {
  const zoom = zoomFor(h);
  const base = h * SHORE;
  const deep = mix(light.near, light.middle, 0.42);
  const water = g.createLinearGradient(0, base, 0, h);
  water.addColorStop(0, css(mix(light.low, light.middle, 0.25))); water.addColorStop(0.5, css(mix(light.low, light.middle, 0.8))); water.addColorStop(1, css(deep));
  g.fillStyle = water;
  g.fillRect(0, base, w, h - base);

  // The mountains stand on their heads in it, pressed flat and fading towards us.
  g.save();
  g.beginPath(); g.rect(0, base, w, h - base); g.clip();
  g.translate(0, base * 1.62); g.scale(1, -0.62);
  g.globalAlpha = 0.5;
  drawMountains(g, w, h, light);
  g.globalAlpha = 0.6;
  drawFarShore(g, w, h, light);
  g.restore();
  const fade = g.createLinearGradient(0, base, 0, h);
  fade.addColorStop(0, css(deep, 0)); fade.addColorStop(1, css(deep, 0.85));
  g.fillStyle = fade;
  g.fillRect(0, base, w, h - base);

  // Long ripples break the reflection.
  g.lineCap = 'round';
  for (let i = 0; i < 44; i++) {
    const near = hash(i, 41) ** 1.3;
    const y = base + (h - base) * (0.03 + 0.95 * near);
    const long = (26 + 90 * near) * zoom * (0.6 + 0.8 * hash(i, 42));
    const x = ((hash(i, 43) * (w + 300) + t * (3 + 7 * near)) % (w + 300)) - 150;
    g.strokeStyle = css(i % 3 ? mix(light.low, [255, 255, 255], 0.2) : light.near, (i % 3 ? 0.3 : 0.2) * (0.5 + 0.5 * Math.sin(t * 0.8 + i * 2.4)));
    g.lineWidth = (0.7 + 1.1 * near) * zoom;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + long / 2, y + 2 * near * zoom, x + long, y); g.stroke();
  }
  drawGlitter(g, h, t, light);
}

/** The path of light under the sun or the moon, in long slivers that stretch and shrink. */
function drawGlitter(g, h, t, light) {
  const { disc } = light;
  const base = h * SHORE;
  const strength = smooth(0.6, 0.36, disc.y / h) * (disc.sun ? 0.6 : 0.75);
  if (strength <= 0) return;
  g.fillStyle = css(disc.sun ? [255, 214, 140] : [226, 232, 230], strength);
  g.beginPath();
  for (let i = 0; i < 17; i++) {
    const near = (i + 0.6) / 17;
    const y = base + (h - base) * near ** 1.35 + (hash(i, 52) - 0.5) * 9 * near * zoomFor(h);
    const half = disc.r * (0.35 + 1.0 * near) * (0.25 + 0.85 * noise(t * 0.9 + i * 5.3, 51));
    const x = disc.x + Math.sin(t * 0.9 + i * 2.1) * disc.r * 0.4 * near;
    g.moveTo(x + half, y);
    g.ellipse(x, y, half, (0.7 + 1.9 * near) * zoomFor(h), 0, 0, TAU);
  }
  g.fill();
}

/** Thin mist that creeps along the far shore. */
function drawMist(g, w, h, t, light) {
  for (let i = 0; i < 4; i++) {
    const wide = w * (0.2 + 0.1 * hash(i, 71));
    const x = w * (0.08 + 0.28 * i) + Math.sin(t * 0.09 + i * 1.8) * w * 0.05;
    g.save();
    g.translate(x, h * (SHORE - 0.012 + 0.02 * (i % 2)));
    g.scale(1, 0.1);
    const puff = g.createRadialGradient(0, 0, 0, 0, 0, wide);
    puff.addColorStop(0, css(mix(light.low, [255, 255, 255], 0.18), 0.5)); puff.addColorStop(1, css(light.low, 0));
    g.fillStyle = puff;
    g.fillRect(-wide, -wide, wide * 2, wide * 2);
    g.restore();
  }
}

/** The bank on the right that the jetty starts from, with tall pines, and reeds in both corners. */
function drawBank(g, w, h, t, light) {
  const zoom = zoomFor(h);
  const ground = (x) => h * (0.93 - 0.19 * smooth(0.85, 1.0, x / w) - 0.012 * noise(x / zoom / 30, 81));
  g.fillStyle = css(mix(light.near, light.haze, 0.13));
  g.beginPath();
  for (const [x, size] of [[0.915, 150], [0.952, 215], [1.0, 250]]) pine(g, w * x, ground(w * x) + 4 * zoom, size * zoom, Math.sin(t * 0.8 + x * 40) * size * 0.008 * zoom);
  g.fill();
  g.fillStyle = css(light.near);
  g.beginPath();
  pine(g, w * 0.978, ground(w * 0.978) + 22 * zoom, 170 * zoom, Math.sin(t * 0.8 + 2) * 1.5 * zoom);
  g.moveTo(w * 0.84, h + 1);
  for (let x = w * 0.84; x <= w + 10; x += 10) g.lineTo(x, ground(x) + h * 0.06 * smooth(0.87, 0.84, x / w));
  g.lineTo(w + 10, h + 1);
  g.fill();
  g.strokeStyle = css(light.near); g.lineCap = 'round';
  for (let i = 0; i < 34; i++) {
    const left = i < 16;
    const x = left ? w * 0.13 * hash(i, 82) ** 1.3 : w * (0.845 + 0.075 * hash(i, 82));
    const tall = (left ? 105 - 380 * x / w : 58) * (0.55 + 0.45 * hash(i, 83)) * zoom;
    const y = left ? h + 4 : ground(x) + 14 * zoom;
    const bow = ((hash(i, 84) - 0.5) * 0.5 + 0.07 * Math.sin(t * 0.9 + x * 0.02 + i * 0.3)) * tall;
    g.lineWidth = 1.7 * zoom;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x, y - tall * 0.6, x + bow, y - tall); g.stroke();
    if (i % 3) continue;
    g.lineWidth = 5 * zoom; // the brown head of a bulrush
    g.beginPath(); g.moveTo(x + bow * 0.62, y - tall * 0.8); g.lineTo(x + bow * 0.86, y - tall * 0.93); g.stroke();
  }
}

/*
 * ---- The man ----
 * He, the rod and the fish live in a space of their own: he sits at (0, 0) and looks along +x, y goes down, and one unit
 * is about a centimetre. The canvas is turned round so that he looks to the left.
 */
const WATER = 40; // where the float lies, a little farther out than the posts
const CAST = { x: 290, y: WATER };
const ROD = 150;

/** How he holds himself at `t`. Everything he touches is worked out from here, so nothing can come apart. */
function pose(t) {
  const breath = Math.sin(t * 1.5) * 0.008;
  const fight = smooth(BITE + 0.2, BITE + 1, t) * (1 - smooth(LEAP + 0.5, SLIP + 0.4, t));
  const pump = fight * Math.sin((t - BITE) * 3.4);
  const lean = breath + 0.035 * pump + track(t, [2.9, 0.14], [4.1, -0.1], [4.4, -0.12], [5.05, 0.26], [5.7, 0.24], [7, 0.13], [10.6, 0.13], [11.2, 0.2], [12.1, -0.24], [14.6, -0.3], [15.5, -0.3], [16.1, -0.16], [17.4, 0.06], [18.6, 0.12]);
  const hip = { x: 0, y: -8 };
  const shoulder = turned(hip, lean, 1, -46);
  // The rod hand, as a direction and a distance from the shoulder.
  const aim = track(t, [2.9, 0.72], [4.1, -1.06], [4.4, -1.12], [5.05, -0.1], [5.7, 0], [7, 0.72], [11.2, 0.6], [12.1, 0.36], [15.5, 0.24], [17.2, 0.72]) + 0.05 * pump;
  const out = track(t, [2.9, 33], [4.1, 35], [4.4, 34], [5.05, 45], [5.7, 44], [7, 33], [11.2, 36], [12.1, 33], [15.5, 32], [17.2, 33]);
  const grip = { x: shoulder.x + Math.cos(aim) * out, y: shoulder.y + Math.sin(aim) * out };

  const rod = breath * 2 + 0.07 * pump + track(t, [2.9, 0.5], [4.1, 2.12], [4.4, 2.2], [5.05, 0.5], [5.7, 0.44], [7, 0.4], [10.6, 0.4], [11.2, 0.33], [12.1, 1.1], [14.6, 1.16], [15.4, 1.3], [16.4, 0.78], [17.6, 0.5]);
  // How far the rod is bent: towards the line, or away from it when negative.
  const after = (from) => Math.max(0, t - from);
  const nibble = 0.12 * Math.max(0, Math.sin((t - 10.2) * 6)) * smooth(10.2, 10.4, t) * (1 - smooth(11, 11.2, t));
  const bend = 0.06 + nibble
    + track(t, [3.1, 0], [3.7, 0.22], [4.4, -0.05], [4.75, -0.5], [RELEASE + 0.2, 0.12], [RELEASE + 0.5, 0])
    - 0.16 * Math.exp(-after(RELEASE + 0.5) * 3) * Math.sin(after(RELEASE + 0.5) * 11)
    + (t < SLIP ? smooth(BITE, 12.1, t) * (0.82 + 0.1 * pump) : 0.82 * Math.exp(-after(SLIP) * 3.2) * Math.cos(after(SLIP) * 9));
  const spine = [grip];
  for (let i = 1; i <= 12; i++) {
    const a = rod - bend * 1.5 * (i / 12) ** 1.7;
    spine.push({ x: spine[i - 1].x + Math.cos(a) * ROD / 12, y: spine[i - 1].y - Math.sin(a) * ROD / 12 });
  }

  // The other hand holds the butt during the cast and the crank of the reel the rest of the time.
  const along = (d, below) => ({ x: grip.x + Math.cos(rod) * d + Math.sin(rod) * below, y: grip.y - Math.sin(rod) * d + Math.cos(rod) * below });
  const reel = along(5, 7);
  const crank = 1 + TAU * (2 * smooth(6.5, 8.2, t) + 9 * smooth(11.9, 14.9, t) + 3 * smooth(16.4, 17.5, t));
  const knob = { x: reel.x + Math.cos(crank) * 4.5, y: reel.y + Math.sin(crank) * 4.5 };
  const hold = track(t, [2.7, 0], [3.2, 1], [5.6, 1], [6.3, 0]);
  const look = track(t, [2.9, 0.1], [4.2, -0.06], [5, 0.02], [6.3, 0.14], [10.3, 0.14], [11, 0.24], [12.2, 0.32], [14.7, 0.34], [15.4, 0.2], [16.4, 0.32], [17.4, 0.12]) - lean * 0.8;
  const neck = turned(hip, lean, 2, -50);
  // Well played: he lifts his hat to the fish.
  const salute = track(t, [17.4, 0], [18, 1], [18.7, 1], [19.4, 0]);
  const tip = track(t, [17.9, 0], [18.3, 1], [18.5, 1], [18.9, 0]);
  const brim = turned(neck, look + lean, 14 + 1.5 * tip, -22 - 6 * tip);
  return { t, hip, lean, shoulder, grip, rod, spine, end: spine[12], reel, knob, look: look + lean, neck, tip, hand: lerp(lerp(knob, along(-15, 0), hold), brim, salute) };
}

/** Where the float is while the line hangs free from the rod. */
function hanging(p) {
  const swing = 0.05 * Math.sin(p.t * 1.7) + track(p.t, [3, 0], [3.6, 0.55], [4.3, -0.35], [4.7, -1.15], [5.05, 1.25], [LANDS, 0])
    + (p.t > SLIP ? 0.5 * Math.exp((SLIP - p.t) * 0.9) * Math.sin((p.t - SLIP) * 3.1) : 0);
  return { x: p.end.x + Math.sin(swing) * 46, y: p.end.y + Math.cos(swing) * 46 };
}

/** The fish in the air, from the water back to the water. */
function leaping(t) {
  const u = (t - LEAP) / (SPLASH - LEAP);
  return { x: 176 - 62 * u, y: WATER - 4 * 66 * u * (1 - u), turn: Math.atan2(-4 * 66 * (1 - 2 * u), -62) };
}

/** Where the line runs to: { float, hook }. The hook only counts while there is a fish on it. */
function tackle(p) {
  const { t } = p;
  if (t < RELEASE) return { float: hanging(p) };
  if (t < LANDS) {
    const from = hanging(pose(RELEASE));
    const u = (t - RELEASE) / (LANDS - RELEASE);
    const drop = u ** 1.9; // it leaves the rod fast and high, and falls steeply
    return { float: { x: from.x + (CAST.x - from.x) * (1 - (1 - u) ** 2.8), y: from.y + (WATER - from.y) * drop - 60 * u * (1 - u) }, slack: -24 * Math.sin(u * Math.PI) };
  }
  const settle = 3 * Math.exp((LANDS - t) * 2) * Math.sin((t - LANDS) * 7);
  const dip = 5 * smooth(10.2, 10.35, t) * (1 - smooth(10.35, 10.6, t)) + 6 * smooth(10.75, 10.9, t) * (1 - smooth(10.9, 11.15, t));
  if (t < BITE) return { float: { x: CAST.x - dip * 0.4, y: WATER + settle + Math.sin(t * 2.1) * 0.8 + dip }, slack: 22 * smooth(LANDS, LANDS + 1.6, t) * (1 - smooth(10.6, 11.3, t)) };
  if (t < SLIP) {
    const pull = smooth(BITE, LEAP, t);
    const weave = Math.sin((t - BITE) * 2.3) * 13 * smooth(BITE, 12.2, t) * (1 - smooth(14.2, LEAP, t));
    const hook = t < LEAP ? { x: CAST.x + (176 - CAST.x) * pull + weave, y: WATER } : leaping(t);
    // It is pulled under at the bite and comes up again, a hand's breadth from the hook, just before the leap.
    const up = 15 * smooth(LEAP - 0.35, LEAP, t);
    const far = Math.hypot(p.end.x - hook.x, p.end.y - hook.y);
    const float = lerp(hook, p.end, up / far);
    float.y += 9 * smooth(BITE, BITE + 0.25, t) * (1 - smooth(LEAP - 0.35, LEAP, t));
    return { float, hook, taut: true };
  }
  const last = tackle(pose(SLIP - 0.001)).float;
  return { float: lerp(last, hanging(p), smooth(SLIP - 0.25, SLIP + 0.9, t) * smooth(SLIP, SLIP + 0.5, t)), slack: 14 * Math.sin(clamp((t - SLIP) / 0.9) * Math.PI) };
}

/** Rings on the water that began `age` seconds ago. */
function ring(g, x, y, age, reach, color) {
  for (let i = 0; i < 3; i++) {
    const k = (age - i * 0.45) / 2.8;
    if (k <= 0 || k >= 1) continue;
    const r = reach * (1 - (1 - k) ** 1.7);
    g.strokeStyle = css(color, 0.6 * (1 - k) * smooth(0, 0.1, k));
    g.lineWidth = 1.3 - 0.7 * k;
    g.beginPath(); g.ellipse(x, y, r, r * 0.2, 0, 0, TAU); g.stroke();
  }
}

/** Drops thrown up at (x, y): short streaks along their way. */
function spray(g, x, y, age, count, color) {
  if (age <= 0 || age > 0.9) return;
  g.strokeStyle = css(color, 0.8 * (1 - age / 0.9)); g.lineWidth = 1.1; g.lineCap = 'round';
  g.beginPath();
  for (let i = 0; i < count; i++) {
    const vx = (i / (count - 1) - 0.5) * 62;
    const vy = -62 - 30 * hash(i, 91);
    const py = vy * age + 100 * age * age;
    if (py > 0) continue;
    g.moveTo(x + vx * age, y + py);
    g.lineTo(x + vx * (age - 0.13), y + py - (vy + 200 * age) * 0.13);
  }
  g.stroke();
}

function drawWaterplay(g, t, color) {
  const rings = [[1.2, 128, 60, 20], [LANDS, CAST.x, WATER, 34], [10.3, CAST.x, WATER, 17], [10.85, CAST.x, WATER, 20], [BITE, CAST.x, WATER, 30],
    [LEAP - 0.05, 176, WATER, 40], [SPLASH, 114, WATER, 54], [18.6, 214, 28, 22], [8.4, 330, 14, 22]];
  for (const [at, x, y, reach] of rings) if (t > at && t < at + 4) ring(g, x, y, t - at, reach, color);
  if (t > BITE && t < LEAP) for (let n = Math.floor((t - 2.8) / 0.6); n * 0.6 < t; n++) { // the line cuts through the water
    const at = n * 0.6;
    if (at > BITE + 0.2 && at < LEAP) ring(g, tackle(pose(at)).hook.x, WATER, t - at, 13, color);
  }
  spray(g, CAST.x, WATER, t - LANDS, 4, color);
  spray(g, 176, WATER, t - LEAP, 7, color);
  spray(g, 114, WATER, t - SPLASH, 9, color);
}

function drawFish(g, t, light) {
  if (t < LEAP || t > SPLASH + 0.2) return;
  const { x, y, turn } = leaping(t);
  const wag = Math.sin((t - LEAP) * 17) * 3.4;
  g.save();
  g.beginPath(); g.rect(x - 60, -200, 120, 200 + WATER); g.clip(); // what is still under water
  g.translate(x, y); g.rotate(turn); g.scale(1, -1);
  const shape = new Path2D(); // the mouth is at (0, 0)
  shape.moveTo(0, 0);
  shape.bezierCurveTo(-6, -6, -18, -7 + wag * 0.4, -30, -1.6 + wag);
  shape.lineTo(-39, -7 + wag * 2); shape.quadraticCurveTo(-35.5, wag * 1.7, -38, 6.5 + wag * 2); shape.lineTo(-30, 1.8 + wag);
  shape.bezierCurveTo(-18, 7 + wag * 0.4, -6, 5, 0, 0);
  g.fillStyle = css(mix(light.near, light.haze, 0.45));
  g.fill(shape);
  g.beginPath(); g.moveTo(-15, -5); g.lineTo(-22, -9.5); g.lineTo(-23, -3.5 + wag * 0.4); g.moveTo(-12, 4); g.lineTo(-17, 8.5); g.lineTo(-17, 4); g.fill();
  g.clip(shape);
  g.fillStyle = css(mix(light.low, [255, 255, 255], 0.55)); // a pale belly
  g.beginPath(); g.moveTo(0, 1); g.quadraticCurveTo(-16, 0.5 + wag * 0.4, -32, 1 + wag); g.lineTo(-30, 12); g.lineTo(0, 12); g.fill();
  g.fillStyle = css(light.near);
  g.beginPath(); g.arc(-4.6, -1, 0.9, 0, TAU); g.fill();
  g.restore();
}

function drawTackle(g, p, light) {
  const { float, hook, slack = 0, taut } = tackle(p);
  g.save();
  g.beginPath(); g.rect(-400, -500, 1000, 500 + WATER); g.clip();
  g.strokeStyle = css(mix(light.low, [255, 255, 255], 0.5), 0.75);
  g.lineWidth = 0.65;
  g.beginPath();
  g.moveTo(p.end.x, p.end.y);
  if (taut) g.lineTo(hook.x, hook.y);
  else g.quadraticCurveTo((p.end.x + float.x) / 2, (p.end.y + float.y) / 2 + slack, float.x, float.y - 4);
  g.stroke();
  g.translate(float.x, float.y);
  g.rotate(taut ? Math.atan2(p.end.x - float.x, float.y - p.end.y) : 0);
  g.fillStyle = css(mix([240, 236, 224], light.near, 0.12));
  g.beginPath(); g.ellipse(0, 0, 3, 4.4, 0, 0, TAU); g.fill();
  g.fillStyle = css(mix([226, 74, 52], light.near, 0.12));
  g.beginPath(); g.ellipse(0, 0, 3, 4.4, 0, Math.PI, TAU); g.rect(-0.6, -7.5, 1.2, 4); g.fill();
  g.restore();
}

/** Adds a limb that narrows from `a` to `b` to the current path. */
function limb(g, a, b, ra, rb) {
  const way = Math.atan2(b.y - a.y, b.x - a.x);
  g.moveTo(a.x + Math.cos(way + Math.PI / 2) * ra, a.y + Math.sin(way + Math.PI / 2) * ra);
  g.arc(a.x, a.y, ra, way + Math.PI / 2, way + Math.PI * 1.5);
  g.arc(b.x, b.y, rb, way - Math.PI / 2, way + Math.PI / 2);
  g.closePath();
}

/** Sleeve and hand, with the elbow where two bones of 28 and 27 put it. */
function arm(g, from, hand, sleeve, skin) {
  const dx = hand.x - from.x;
  const dy = hand.y - from.y;
  const far = clamp(Math.hypot(dx, dy), 4, 54.5);
  const k = (28 * 28 - 27 * 27 + far * far) / (2 * far);
  const out = Math.sqrt(Math.max(0, 28 * 28 - k * k));
  const elbow = { x: from.x + (dx * k - dy * out) / far, y: from.y + (dy * k + dx * out) / far };
  const cuff = lerp(elbow, hand, 0.84);
  g.fillStyle = skin;
  g.beginPath(); limb(g, cuff, hand, 2.7, 3.6); g.fill();
  g.fillStyle = sleeve;
  g.beginPath(); limb(g, from, elbow, 7, 5.4); limb(g, elbow, cuff, 5.4, 4); g.fill();
}

function leg(g, t, x, swing, cloth, boot) {
  const knee = { x: x + 41, y: -8 };
  const foot = turned(knee, swing, 0, 37);
  g.fillStyle = boot;
  const at = (px, py) => { const q = turned(foot, swing + 0.16, px, py); return [q.x, q.y]; };
  g.beginPath();
  g.moveTo(...at(-5.5, -12)); g.lineTo(...at(5.5, -12)); g.lineTo(...at(5.5, -2));
  g.bezierCurveTo(...at(9, 0), ...at(17, 0), ...at(17.5, 5)); g.lineTo(...at(17, 7)); g.lineTo(...at(-6, 7)); g.closePath();
  g.fill();
  g.fillStyle = cloth;
  g.beginPath(); limb(g, { x, y: -8 }, knee, 9, 7.2); limb(g, knee, lerp(knee, foot, 0.8), 7.2, 5.8); g.fill();
}

function drawMan(g, p, light, tone, lamp) {
  const { t } = p;
  const skin = css(tone([222, 164, 126]));
  const coat = tone([176, 74, 52]);
  const cloth = tone([70, 88, 112]);
  const boot = css(tone([64, 50, 44], 0.3));
  const dark = (c) => css(mix(c, light.near, 0.4));

  // From the far side to the near side of him.
  leg(g, t, 1, 0.1 + 0.13 * Math.sin(t * 1.15 + 1.9), dark(cloth), boot);
  arm(g, { x: p.shoulder.x + 3, y: p.shoulder.y + 1 }, p.grip, dark(coat), dark(tone([222, 164, 126])));
  drawRod(g, p, light, tone);
  leg(g, t, 0, 0.02 + 0.15 * Math.sin(t * 1.15), css(cloth), boot);

  g.save();
  g.translate(p.hip.x, p.hip.y); g.rotate(p.lean);
  g.fillStyle = css(coat);
  g.beginPath();
  g.moveTo(-11, 8);
  g.bezierCurveTo(-15, -10, -17, -36, -8, -50); g.quadraticCurveTo(-4, -55, 3, -54);
  g.bezierCurveTo(11, -51, 13, -36, 11.5, -22); g.quadraticCurveTo(11, -8, 13, 2);
  g.quadraticCurveTo(4, 9, -11, 8);
  g.fill();
  if (lamp > 0) { // the lantern behind him catches his back
    g.clip();
    g.strokeStyle = css([255, 190, 100], 0.5 * lamp); g.lineWidth = 2.6;
    g.beginPath(); g.moveTo(-11, 8); g.bezierCurveTo(-15, -10, -17, -36, -8, -50); g.stroke();
  }
  g.restore();

  drawHead(g, p, light, tone, skin, lamp);
  arm(g, p.shoulder, p.hand, css(mix(coat, light.near, 0.12)), skin);
}

function drawHead(g, p, light, tone, skin, lamp) {
  g.save();
  g.translate(p.neck.x, p.neck.y); g.rotate(p.look);
  g.fillStyle = skin;
  g.beginPath();
  g.moveTo(-6, 3); g.lineTo(-6, -8);
  g.bezierCurveTo(-13, -14, -11, -29, 1, -29);
  g.bezierCurveTo(8, -29, 10, -24, 9.6, -19);
  g.lineTo(13, -14.4); g.quadraticCurveTo(12.4, -13, 10, -13);
  g.lineTo(10.2, -9.6); g.quadraticCurveTo(10, -4.5, 5, -4.5); g.lineTo(4, 3);
  g.closePath(); g.fill();
  g.fillStyle = css(tone([112, 78, 58])); // hair and beard
  g.beginPath();
  g.moveTo(-1, -20); g.bezierCurveTo(0, -14, 4, -13, 10.4, -12.4); g.lineTo(10, -10.6); g.lineTo(11, -9);
  g.bezierCurveTo(12, -3, 8, -0.5, 4, -1.5); g.bezierCurveTo(-1, -3, -4, -8, -6, -7);
  g.bezierCurveTo(-11, -9, -12, -17, -9.5, -21); g.closePath(); g.fill();
  g.fillStyle = skin;
  g.beginPath(); g.ellipse(-3, -14.5, 1.9, 2.8, -0.15, 0, TAU); g.fill();

  g.translate(0, -20.5); g.rotate(0.05 - 0.22 * p.tip); g.translate(1.5 * p.tip, -6 * p.tip);
  const felt = tone([198, 160, 104]);
  g.fillStyle = css(felt);
  g.beginPath(); // the crown, with a dent
  g.moveTo(-10.5, -1); g.bezierCurveTo(-11.5, -11, -9, -15, -4, -14.6); g.quadraticCurveTo(0.5, -12.6, 4.5, -14); g.bezierCurveTo(9.5, -14, 10.5, -8, 10.5, -1);
  g.closePath(); g.fill();
  g.fillStyle = css(mix(felt, light.near, 0.55));
  g.beginPath(); g.moveTo(-10.8, -4.6); g.quadraticCurveTo(0, -2.6, 10.6, -4.6); g.lineTo(10.6, -0.6); g.lineTo(-10.6, -0.6); g.closePath(); g.fill();
  g.fillStyle = css(mix(felt, light.near, 0.12));
  g.beginPath(); g.moveTo(-18, -1.6); g.quadraticCurveTo(0, -3.4, 19, 0.6); g.quadraticCurveTo(20, 2.2, 18, 2.4); g.quadraticCurveTo(0, 2.6, -17.5, 0.4); g.closePath(); g.fill();
  if (lamp > 0) {
    g.strokeStyle = css([255, 200, 116], 0.55 * lamp); g.lineWidth = 0.9; g.lineCap = 'round';
    g.beginPath(); g.moveTo(-10.4, -4); g.bezierCurveTo(-11, -11, -8.6, -14.2, -4.4, -14); g.moveTo(-17.4, -1); g.lineTo(-11.5, -1.8); g.stroke();
  }
  g.restore();
}

function drawRod(g, p, light, tone) {
  const { spine, rod, grip, reel, knob } = p;
  g.strokeStyle = g.fillStyle = css(tone([92, 66, 50], 0.35)); g.lineCap = 'round'; g.lineJoin = 'round';
  g.lineWidth = 3.4; // the cork handle, then a blank that gets thinner
  g.beginPath(); g.moveTo(grip.x - Math.cos(rod) * 19, grip.y + Math.sin(rod) * 19); g.lineTo(spine[1].x, spine[1].y); g.stroke();
  for (const [from, to, wide] of [[1, 5, 2.2], [5, 9, 1.6], [9, 12, 1.1]]) {
    g.lineWidth = wide;
    g.beginPath(); g.moveTo(spine[from].x, spine[from].y);
    for (let i = from + 1; i <= to; i++) g.lineTo(spine[i].x, spine[i].y);
    g.stroke();
  }
  g.beginPath(); g.arc(reel.x, reel.y, 4.2, 0, TAU); g.fill();
  g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(grip.x + Math.cos(rod) * 5, grip.y - Math.sin(rod) * 5); g.lineTo(reel.x, reel.y); g.lineTo(knob.x, knob.y); g.stroke();
}

/** The dog sits beside him, follows the float and cannot keep still when the fish comes. */
function drawDog(g, t, light, tone, lamp) {
  const glad = smooth(11.4, 12.2, t) * (1 - smooth(17.5, 19.5, t));
  const nod = track(t, [3, 0.02], [4.3, -0.3], [5.2, -0.12], [6.3, 0.08], [9.2, 0.08], [9.8, 0.22], [10.9, 0.14], [11.5, -0.02], [14.8, 0.06], [15.5, -0.14], [16.4, 0.14], [18, 0.02]) + 0.04 * glad * Math.sin(t * 5);
  const fur = tone([190, 138, 88]);
  g.save();
  g.translate(-54, 0);
  g.strokeStyle = g.fillStyle = css(fur); g.lineCap = 'round'; g.lineWidth = 4;
  const wag = Math.sin(t * 2) * 1.5 + glad * Math.sin(t * 11) * 5;
  g.beginPath(); g.moveTo(-12, -4); g.quadraticCurveTo(-22, -2, -27, -12 + wag); g.stroke();
  g.beginPath();
  g.moveTo(-13, 0);
  g.bezierCurveTo(-19, -10, -10, -22, -3, -33); g.quadraticCurveTo(0, -40, 7, -40); g.lineTo(14, -34);
  g.bezierCurveTo(18, -27, 16, -20, 14.5, -14); g.lineTo(14.5, -3); g.quadraticCurveTo(20, -3, 19.5, 0);
  g.lineTo(9, 0); g.lineTo(8, -11); g.quadraticCurveTo(4, -8, 5, -3); g.quadraticCurveTo(9, -3, 8.5, 0);
  g.closePath(); g.fill();
  if (lamp > 0) {
    g.save(); g.clip();
    g.strokeStyle = css([255, 190, 100], 0.5 * lamp); g.lineWidth = 2.4;
    g.beginPath(); g.moveTo(-13, 0); g.bezierCurveTo(-19, -10, -10, -22, -3, -33); g.stroke();
    g.restore();
  }
  g.strokeStyle = css(mix(fur, light.near, 0.4)); g.lineWidth = 1; // the haunch
  g.beginPath(); g.moveTo(-6, -15); g.quadraticCurveTo(5, -15, 3, -4); g.stroke();
  g.translate(6, -40); g.rotate(nod);
  g.fillStyle = css(fur);
  g.beginPath();
  g.moveTo(-6, 5); g.bezierCurveTo(-9, -5, -4, -12, 3, -11.5); g.quadraticCurveTo(8, -11, 10, -6.4);
  g.lineTo(18.5, -4.6); g.quadraticCurveTo(20.5, -1.5, 18, 0); g.lineTo(9, 1.8); g.quadraticCurveTo(8, 6, 7, 8);
  g.closePath(); g.fill();
  g.fillStyle = css(mix(fur, light.near, 0.6));
  g.beginPath(); g.arc(18.7, -3.7, 1.6, 0, TAU); g.fill();
  g.beginPath(); g.arc(8, -6.2, 0.95, 0, TAU); g.fill();
  g.beginPath(); g.moveTo(-3, -9.6); g.bezierCurveTo(4, -10, 4, -3, 2, 3); g.bezierCurveTo(-3, 4, -7, -2, -3, -9.6); g.fill(); // ear
  g.restore();
}

function drawJetty(g, t, light, tone, lamp, reach) {
  const wood = tone([146, 112, 86], 0.34);
  const side = css(mix(wood, light.near, 0.45));
  g.fillStyle = css(light.near, 0.4); // its shadow on the water
  g.beginPath(); g.ellipse(-reach * 0.5 + 14, 55, reach * 0.5 + 10, 5, 0, 0, TAU); g.fill();
  g.fillStyle = side;
  for (let x = 20; x > -reach; x -= 66) { g.fillRect(x, 4, 7, 50); g.fillRect(x - 9, 1, 4.5, 44); }
  g.beginPath(); g.moveTo(-reach, -3.5); g.lineTo(27, -3.5); g.lineTo(32, 3); g.lineTo(-reach, 3); g.closePath();
  g.fillStyle = css(wood); g.fill();
  g.strokeStyle = side; g.lineWidth = 0.8;
  g.beginPath();
  for (let x = 22; x > -reach; x -= 11) { g.moveTo(x - 4, -3.5); g.lineTo(x, 3); }
  g.stroke();
  g.fillStyle = side;
  g.fillRect(-reach, 3, reach + 32, 5.5);

  // A post with a lantern that is lit when it gets dark.
  const post = -92;
  g.fillRect(post - 3, -82, 5.5, 84);
  g.strokeStyle = side; g.lineWidth = 2.4; g.lineCap = 'round';
  g.beginPath(); g.moveTo(post, -78); g.lineTo(post + 16, -78); g.moveTo(post, -66); g.lineTo(post + 11, -78); g.stroke();
  g.save();
  g.translate(post + 14, -78); g.rotate(0.05 * Math.sin(t * 1.3));
  if (lamp > 0) {
    const glow = g.createRadialGradient(0, 15, 1, 0, 15, 95);
    glow.addColorStop(0, css([255, 196, 104], 0.62 * lamp)); glow.addColorStop(0.25, css([255, 170, 84], 0.2 * lamp)); glow.addColorStop(1, css([255, 160, 80], 0));
    g.fillStyle = glow;
    g.fillRect(-95, -80, 190, 190);
  }
  g.lineWidth = 1.2;
  g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 4); g.moveTo(-5, 10); g.quadraticCurveTo(0, 0, 5, 10); g.stroke();
  g.fillStyle = css(mix(mix(light.haze, light.near, 0.3), [255, 220, 140], lamp));
  g.fillRect(-4.2, 9.5, 8.4, 11.5);
  g.fillStyle = side;
  g.beginPath(); g.moveTo(-6, 10); g.lineTo(-3, 6); g.lineTo(3, 6); g.lineTo(6, 10); g.closePath(); g.rect(-5.5, 20.5, 11, 3); g.rect(-0.5, 9, 1, 12); g.fill();
  g.restore();
}

/** Lantern light on the water below, in slivers like those of the moon. */
function drawLampPath(g, t, lamp) {
  if (lamp <= 0) return;
  g.fillStyle = css([255, 184, 96], 0.42 * lamp);
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const half = 5 + 11 * noise(t * 1.1 + i * 3.7, 95);
    const x = -78 + Math.sin(t + i * 2) * 3;
    g.moveTo(x + half, 50 + i * 5.2);
    g.ellipse(x, 50 + i * 5.2, half, 0.9 + i * 0.12, 0, 0, TAU);
  }
  g.fill();
}

export function draw(g, w, h, t, light) {
  drawMountains(g, w, h, light);
  drawFarShore(g, w, h, light);
  drawLake(g, w, h, t, light);
  drawMist(g, w, h, t, light);

  const size = 1.5 * zoomFor(h);
  // Colours of people and things sink into the dusk, but never quite.
  const tone = (c, share = 0.62) => mix(light.near, mix(c, light.middle, 0.12), share * (1 - 0.35 * light.dark));
  const lamp = smooth(0.1, 0.6, light.dark) * (0.94 + 0.06 * Math.sin(t * 2.3) * Math.sin(t * 3.7));
  const p = pose(t);
  g.save();
  g.translate(w * 0.72, h * 0.77); g.scale(-size, size);
  const pale = mix(light.low, [255, 255, 255], 0.45);
  drawWaterplay(g, t, pale);
  drawLampPath(g, t, lamp);
  drawJetty(g, t, light, tone, lamp, w * 0.2 / size);
  drawDog(g, t, light, tone, lamp);
  drawFish(g, t, light);
  drawTackle(g, p, light);
  drawMan(g, p, light, tone, lamp);
  g.restore();
  drawBank(g, w, h, t, light);
}
