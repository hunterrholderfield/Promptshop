// The night train crosses a viaduct and is gone by sunrise. In the valley the lamps go out, and an owl calls it a night.
import { TAU, bird, clamp, css, hash, mix, noise, pine, smooth, zoomFor } from './kit.js';

const DECK = 0.555; // height of the rails, as a share of the canvas
const LAMP = [255, 206, 122];
const CARS = 5;
const CAR = 93;
const TRAIN = 137 + CARS * CAR; // length, in the train's own units: 1 is one pixel at the usual window size

// Far to near, all dipping towards the middle, where the valley is.
const RIDGES = [
  { top: 0.50, rise: 0.21, dip: 0.05, span: 170, depth: 0.13, jag: 0.36, seed: 3 },
  { top: 0.58, rise: 0.12, dip: 0.12, span: 230, depth: 0.27, jag: 0.22, seed: 8 },
  { top: 0.65, rise: 0.09, dip: 0.13, span: 260, depth: 0.42, jag: 0.10, seed: 5, trees: 15 },
];

let masks = null;
let tinted = null;
/** Three soft wisps in one colour, side by side on a sheet. They serve as steam and, drawn wide, as mist. */
function wisps(color) {
  if (!masks) {
    const sheet = () => Object.assign(document.createElement('canvas'), { width: 384, height: 128 });
    masks = sheet();
    tinted = sheet();
    const m = masks.getContext('2d');
    for (let n = 0; n < 3; n++) {
      for (let i = 0; i < 22; i++) {
        const far = 30 * Math.sqrt(hash(i, n + 71));
        const turn = hash(i, n + 74) * TAU;
        const x = 64 + n * 128 + Math.cos(turn) * far;
        const y = 64 + Math.sin(turn) * far;
        const r = 16 + 16 * hash(i, n + 77);
        const soft = m.createRadialGradient(x, y, 0, x, y, r);
        soft.addColorStop(0, 'rgb(255 255 255 / .2)'); soft.addColorStop(0.5, 'rgb(255 255 255 / .09)'); soft.addColorStop(1, 'rgb(255 255 255 / 0)');
        m.fillStyle = soft;
        m.fillRect(x - r, y - r, r * 2, r * 2);
      }
    }
  }
  const c = tinted.getContext('2d');
  c.globalCompositeOperation = 'copy'; c.drawImage(masks, 0, 0);
  c.globalCompositeOperation = 'source-in'; c.fillStyle = css(color); c.fillRect(0, 0, 384, 128);
  return tinted;
}

function drawRidge(g, w, h, ridge, light) {
  const zoom = zoomFor(h);
  const { seed, span, jag } = ridge;
  const at = (px) => {
    const x = px / zoom;
    return h * (ridge.top + ridge.dip * Math.cos((px / w - 0.52) * Math.PI) ** 2 - ridge.rise * (noise(x / span, seed) - 0.35
      + jag * (noise(x / span * 4.3, seed + 20) - 0.5) + jag * 0.4 * (noise(x / span * 13, seed + 40) - 0.5)));
  };
  const body = mix(light.haze, light.near, ridge.depth);
  const fill = g.createLinearGradient(0, h * (ridge.top - ridge.rise * 0.5), 0, h * (ridge.top + ridge.dip + 0.12));
  fill.addColorStop(0, css(body));
  fill.addColorStop(1, css(mix(body, light.haze, 0.6)));
  g.fillStyle = fill;
  g.beginPath(); g.moveTo(0, h);
  for (let x = 0; x <= w + 8; x += 8) g.lineTo(x, at(x));
  g.lineTo(w + 8, h); g.closePath(); g.fill();
  if (!ridge.trees) return;
  g.fillStyle = css(body);
  g.beginPath();
  for (let n = 0; n * 9 * zoom < w; n++) {
    if (hash(n, seed + 5) > 1.5 * noise(n / 8, seed + 6)) continue;
    const x = (n + hash(n, seed + 7) * 0.8) * 9 * zoom;
    pine(g, x, at(x) + 1, ridge.trees * zoom * (0.55 + 0.45 * hash(n, seed + 8)), 0);
  }
  g.fill();
}

/** Long banks of mist, drifting across at height `y` and coming round again. */
function drawMist(g, w, sheet, y, tall, t, seed, alpha, zoom) {
  const lane = w + 900 * zoom;
  g.globalAlpha = alpha;
  for (let i = 0; i < 6; i++) {
    const long = (420 + 380 * hash(i, seed)) * zoom;
    const x = ((i / 6 + 0.1 * hash(i, seed + 1)) * lane + t * (7 + 7 * hash(i, seed + 2)) * zoom) % lane - 850 * zoom;
    const high = tall * (0.8 + 0.5 * hash(i, seed + 3));
    g.drawImage(sheet, (i % 3) * 128, 0, 128, 128, x, y - high / 2 + tall * 0.4 * (hash(i, seed + 4) - 0.5), long, high);
  }
  g.globalAlpha = 1;
}

function arches(w, zoom) {
  const bays = Math.round(w * 0.92 / (64 * zoom));
  return { from: w * 0.04, bay: w * 0.92 / bays, bays };
}

/** The floor of the valley: meadows, a river, and a village whose windows go dark one by one as the day comes. */
function drawValley(g, w, h, t, light, sheet) {
  const zoom = zoomFor(h);
  const floor = h * 0.785;
  const body = mix(light.haze, light.near, 0.43);
  const fill = g.createLinearGradient(0, floor, 0, h);
  fill.addColorStop(0, css(body)); fill.addColorStop(1, css(mix(light.haze, light.near, 0.8)));
  g.fillStyle = fill;
  g.beginPath(); g.moveTo(0, h); g.lineTo(0, floor);
  for (let x = 0; x <= w + 10; x += 10) g.lineTo(x, floor - h * 0.035 * (noise(x / (90 * zoom), 15) - 0.4));
  g.lineTo(w, h); g.fill();

  // The river comes from behind the village and widens towards us.
  const water = g.createLinearGradient(0, floor, 0, h);
  water.addColorStop(0, css(mix(light.low, light.haze, 0.3))); water.addColorStop(1, css(mix(light.middle, light.near, 0.3)));
  g.fillStyle = water;
  g.beginPath();
  g.moveTo(w * 0.70, floor + h * 0.006);
  g.bezierCurveTo(w * 0.60, floor + h * 0.02, w * 0.52, h * 0.825, w * 0.57, h * 0.855);
  g.bezierCurveTo(w * 0.62, h * 0.89, w * 0.50, h * 0.93, w * 0.40, h + 2);
  g.lineTo(w * 0.66, h + 2);
  g.bezierCurveTo(w * 0.72, h * 0.93, w * 0.68, h * 0.885, w * 0.625, h * 0.855);
  g.bezierCurveTo(w * 0.57, h * 0.825, w * 0.64, floor + h * 0.024, w * 0.70, floor + h * 0.006);
  g.fill();
  g.strokeStyle = css(mix(light.low, [255, 255, 255], 0.45));
  g.lineCap = 'round';
  for (let i = 0; i < 16; i++) {
    const near = (i + 0.5) / 16;
    const wide = (0.012 + 0.07 * near) * w;
    const mid = w * (0.60 + 0.045 * Math.sin(near * 5 + 0.2) - 0.045 * near * near);
    const x = mid + wide * (hash(i, 51) - 0.5) + Math.sin(t * 0.5 + i) * 5 * zoom;
    const long = (3 + 13 * near) * zoom * (0.7 + 0.5 * hash(i, 52));
    g.globalAlpha = 0.5 * Math.max(0, Math.sin(t * (0.7 + 0.5 * hash(i, 53)) + i * 2.4));
    g.lineWidth = (0.7 + near) * zoom;
    g.beginPath(); g.moveTo(x - long, h * (0.85 + 0.15 * near)); g.lineTo(x + long, h * (0.85 + 0.15 * near)); g.stroke();
  }
  g.globalAlpha = 1;

  // Every house stands in the opening of an arch, `at` bays from the church, so that no pier hides it.
  const { from, bay, bays } = arches(w, zoom);
  const cx = from + (Math.round(bays * 0.42) + 0.5) * bay - 5 * zoom;
  const homes = [[-2.86, 11], [-1.95, 14], [-1.12, 12], [-0.76, 13], [0.98, 13], [1.27, 10], [2.12, 13]].map(([at, size]) => [cx + (at + 0.05) * bay, size]);
  const base = floor + 9 * zoom;
  g.fillStyle = css(mix(light.haze, light.near, 0.72));
  g.beginPath();
  homes.forEach(([x, size], i) => {
    const s = size * zoom * 0.72;
    const y = base + (i % 3) * 3 * zoom;
    g.rect(x - s, y - s, s * 2, s);
    g.moveTo(x - s * 1.2, y - s * 0.95); g.lineTo(x - s * 0.7, y - s * 1.75); g.lineTo(x + s * 0.7, y - s * 1.75); g.lineTo(x + s * 1.2, y - s * 0.95); g.closePath();
    g.rect(x + s * 0.3, y - s * 2.1, s * 0.25, s * 0.5);
  });
  g.rect(cx - 4 * zoom, base - 21 * zoom, 8 * zoom, 21 * zoom); // the church
  g.moveTo(cx - 5.2 * zoom, base - 20.5 * zoom); g.lineTo(cx, base - 39 * zoom); g.lineTo(cx + 5.2 * zoom, base - 20.5 * zoom); g.closePath();
  g.rect(cx + 3 * zoom, base - 10 * zoom, 15 * zoom, 10 * zoom);
  g.moveTo(cx + 2 * zoom, base - 9.5 * zoom); g.lineTo(cx + 5 * zoom, base - 16 * zoom); g.lineTo(cx + 16 * zoom, base - 16 * zoom); g.lineTo(cx + 19.5 * zoom, base - 9.5 * zoom); g.closePath();
  g.fill();
  homes.forEach(([x, size], i) => {
    const s = size * zoom * 0.72;
    for (const side of [0, 1]) {
      const out = 7.5 + 9 * hash(i * 2 + side, 57);
      const lit = 1 - smooth(out, out + 0.5, t);
      if (!lit) continue;
      g.fillStyle = css(LAMP, lit * 0.95);
      g.fillRect(x + s * (side ? 0.22 : -0.62), base + (i % 3) * 3 * zoom - s * 0.7, s * 0.4, s * 0.4);
    }
  });
  drawMist(g, w, sheet, h * 0.75, h * 0.1, t, 81, 0.5, zoom);
}

/** Round arches on tall piers that widen towards the foot. */
function drawViaduct(g, w, h, light) {
  const zoom = zoomFor(h);
  const top = h * DECK;
  const foot = h * 0.885;
  const { from, bay, bays } = arches(w, zoom);
  const r = bay * 0.39;
  const spring = top + 11 * zoom + r;
  const holes = (shift) => {
    for (let i = 0; i < bays; i++) {
      const x = from + (i + 0.5) * bay + shift;
      g.moveTo(x - r * 0.86, foot); g.lineTo(x - r, spring); g.arc(x, spring, r, Math.PI, TAU); g.lineTo(x + r * 0.86, foot); g.closePath();
    }
  };
  const stone = mix(mix(light.haze, light.near, 0.7), [150, 128, 118], 0.12);
  const fade = (color) => {
    const fill = g.createLinearGradient(0, top, 0, foot);
    fill.addColorStop(0, css(color)); fill.addColorStop(0.45, css(color)); fill.addColorStop(1, css(mix(color, light.haze, 0.4)));
    return fill;
  };
  // The far side shows through the arches, which gives the wall its thickness.
  for (const [shift, color] of [[5 * zoom, mix(stone, light.near, 0.5)], [0, stone]]) {
    g.fillStyle = fade(color);
    g.beginPath(); g.rect(from, top, w * 0.92, foot - top); holes(shift); g.fill('evenodd');
  }
  const edge = mix(stone, light.low, 0.28);
  g.strokeStyle = css(edge, 0.55); g.lineWidth = 1.2 * zoom;
  g.beginPath();
  for (let i = 0; i < bays; i++) {
    const x = from + (i + 0.5) * bay;
    g.moveTo(x - r - 2.5 * zoom, spring); g.arc(x, spring, r + 2.5 * zoom, Math.PI, TAU);
  }
  g.stroke();
  g.fillStyle = css(edge);
  for (let i = 0; i <= bays; i++) g.fillRect(from + i * bay - bay * 0.11 - 1.5 * zoom, spring, bay * 0.22 + 3 * zoom, 2 * zoom);
  g.fillStyle = css(mix(stone, light.haze, 0.3));
  for (let i = 0; i <= bays; i++) g.fillRect(from + i * bay - bay * 0.2, foot - 5 * zoom, bay * 0.4, 7 * zoom);
  g.fillStyle = css(mix(stone, light.near, 0.35)); g.fillRect(from, top + 3 * zoom, w * 0.92, 2 * zoom);
  g.fillStyle = css(edge); g.fillRect(from, top, w * 0.92, 3 * zoom);
}

function wheel(g, x, r, turn, spokes) {
  g.moveTo(x + r, -r); g.arc(x, -r, r, 0, TAU);
  for (let i = 0; i < spokes; i++) {
    const a = turn + i * TAU / spokes;
    g.moveTo(x, -r); g.lineTo(x + Math.cos(a) * r, -r + Math.sin(a) * r);
  }
}

/** The train, heading right from its front buffer at 0, with the rails at 0. `gone` is the way travelled, in the same units. */
function drawTrain(g, gone, light) {
  const black = mix(light.near, light.haze, 0.06);
  const steel = css(mix(light.near, light.low, 0.5));
  const shine = css(mix(light.near, light.low, 0.42));
  const red = css(mix(light.near, [128, 34, 38], 0.42));

  // Carriages first, so that the couplings run into the tender.
  g.fillStyle = css(black);
  g.fillRect(-TRAIN + 8, -9, TRAIN - 100, 2);
  const rolling = [];
  for (let c = 0; c < CARS; c++) {
    const x = -137 - c * CAR;
    g.fillStyle = css(black);
    g.beginPath();
    g.moveTo(x + 1, -27); g.quadraticCurveTo(x - 1, -32, x - 9, -32.5); g.lineTo(x - 79, -32.5); g.quadraticCurveTo(x - 87, -32, x - 89, -27); g.closePath();
    g.rect(x - 88, -11, 88, 4); g.rect(x - 56, -8, 24, 4.5);
    g.rect(x - 93, -24, 6, 16);
    g.fill();
    g.fillStyle = red; g.fillRect(x - 88, -27, 88, 17);
    g.fillStyle = css(LAMP, 0.35); g.fillRect(x - 86, -12.6, 84, 0.7);
    for (let i = 0; i < 8; i++) {
      const left = x - 83.5 + i * 10.2;
      g.fillStyle = css(mix(LAMP, [255, 172, 84], hash(i + c * 8, 66) * 0.7));
      g.fillRect(left, -24, 7.4, 8.4);
      if (hash(i + c * 8, 67) > 0.62) { // someone awake
        g.fillStyle = css(mix(light.near, [120, 60, 40], 0.4));
        g.beginPath(); g.arc(left + 3.6, -19.9, 1.5, 0, TAU); g.moveTo(left + 0.9, -15.6); g.quadraticCurveTo(left + 1.2, -18.4, left + 3.6, -18.4); g.quadraticCurveTo(left + 6, -18.4, left + 6.3, -15.6); g.fill();
      }
    }
    g.strokeStyle = shine; g.lineWidth = 0.9;
    g.beginPath(); g.moveTo(x - 6, -32.1); g.lineTo(x - 82, -32.1); g.stroke();
    rolling.push(x - 10, x - 21, x - 67, x - 78);
  }

  // Tender, with its heap of coal
  g.fillStyle = css(black);
  g.beginPath();
  g.moveTo(-97, -8); g.lineTo(-97, -25); g.lineTo(-101, -25);
  g.quadraticCurveTo(-108, -30, -115, -28); g.quadraticCurveTo(-124, -28, -127, -24); g.lineTo(-132, -24); g.lineTo(-132, -8); g.closePath();
  g.fill();
  g.fillRect(-137, -11, 45, 3);
  g.beginPath();
  // Engine: cab, firebox, boiler, smokebox, running board, cylinder, buffers
  g.moveTo(-93, -9); g.lineTo(-93, -14); g.lineTo(-91, -20); g.lineTo(-91, -33); g.lineTo(-75, -33); g.lineTo(-75, -9); g.closePath();
  g.moveTo(-95, -33); g.quadraticCurveTo(-83, -38, -72, -33); g.closePath();
  g.moveTo(-76, -13); g.lineTo(-76, -29.5); g.lineTo(-63, -28.5); g.lineTo(-24, -27.5); g.lineTo(-24, -28.5); g.lineTo(-11, -28.5); g.quadraticCurveTo(-7, -21, -11, -13.5); g.closePath();
  g.rect(-92, -13.5, 87, 2.6);
  g.rect(-76, -12, 52, 6);
  g.moveTo(-5, -14); g.lineTo(-3, -14); g.lineTo(-3, -7); g.lineTo(-8, -7); g.lineTo(-10, -11); g.closePath();
  g.rect(-3, -11.6, 3, 1.4); g.rect(-0.8, -13, 1.2, 4.2);
  g.rect(-28, -11.5, 14, 7);
  g.moveTo(-21, -28); g.lineTo(-20.2, -36); g.lineTo(-21.6, -36.6); g.lineTo(-21.6, -38.2); g.lineTo(-12.4, -38.2); g.lineTo(-12.4, -36.6); g.lineTo(-13.8, -36); g.lineTo(-13, -28); g.closePath(); // chimney
  g.moveTo(-48, -27.5); g.lineTo(-47.4, -31); g.quadraticCurveTo(-46.6, -34, -43, -34); g.quadraticCurveTo(-39.4, -34, -38.6, -31); g.lineTo(-38, -27.5); g.closePath(); // steam dome
  g.rect(-67, -32.5, 4, 4);
  g.rect(-10.5, -33, 4, 4.5);
  g.fill();
  g.fillStyle = css([255, 158, 74]); g.fillRect(-87.5, -29.5, 7.5, 7.5); // firelight in the cab
  g.strokeStyle = shine; g.lineWidth = 0.8;
  g.beginPath();
  g.moveTo(-74, -27.4); g.lineTo(-25, -25.9); g.moveTo(-23, -27.2); g.lineTo(-12, -27.2);
  g.moveTo(-94, -33.6); g.quadraticCurveTo(-83, -37.6, -73, -33.6);
  g.moveTo(-91, -13.1); g.lineTo(-5, -13.1);
  for (const x of [-34, -52, -62]) { g.moveTo(x, -27); g.lineTo(x, -14); }
  g.stroke();

  // Wheels turn with the ground they cover, and the rods follow the crank.
  const r = 7.8;
  const turn = gone / r;
  g.fillStyle = css(black);
  g.beginPath();
  for (const x of [-36, -53.5, -71]) { g.moveTo(x + r, -r); g.arc(x, -r, r, 0, TAU); }
  for (const x of [-12, -22, ...rolling, -101, -114.5, -128]) { g.moveTo(x + 3.9, -3.9); g.arc(x, -3.9, 3.9, 0, TAU); }
  g.fill();
  g.strokeStyle = steel; g.lineWidth = 0.9;
  g.beginPath();
  for (const x of [-36, -53.5, -71]) wheel(g, x, r - 0.5, turn, 5);
  g.stroke();
  g.lineWidth = 0.7;
  g.beginPath();
  for (const x of [-12, -22, ...rolling, -101, -114.5, -128]) wheel(g, x, 3.6, gone / 3.9, 3);
  g.stroke();
  const px = Math.cos(turn) * 4;
  const py = -r + Math.sin(turn) * 4;
  const cross = -53.5 + px + Math.sqrt(26 ** 2 - (py + r) ** 2); // the far end of the connecting rod slides level with the cylinder
  g.strokeStyle = css(mix(light.near, light.low, 0.75)); g.lineWidth = 1.7; g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-71 + px, py); g.lineTo(-36 + px, py);
  g.moveTo(-53.5 + px, py); g.lineTo(cross, -r); g.lineTo(-20, -r);
  g.stroke();
  g.fillStyle = css(black); g.fillRect(-28, -11.5, 14, 7);
}

/** The headlamp and what it lights up ahead. */
function drawBeam(g, light) {
  const strength = 0.35 + 0.65 * light.dark;
  g.save();
  g.translate(-6.5, -30.7);
  for (const [spread, alpha] of [[0.22, 0.07], [0.14, 0.1], [0.07, 0.13]]) {
    const beam = g.createRadialGradient(0, 0, 0, 0, 0, 210);
    beam.addColorStop(0, css([255, 232, 180], alpha * 2 * strength)); beam.addColorStop(0.4, css([255, 232, 180], alpha * strength)); beam.addColorStop(1, css([255, 232, 180], 0));
    g.fillStyle = beam;
    g.beginPath(); g.moveTo(0, -1.4); g.arc(0, 0, 210, 0.05 - spread, 0.05 + spread); g.lineTo(0, 1.4); g.fill();
  }
  const halo = g.createRadialGradient(0, 0, 0, 0, 0, 17);
  halo.addColorStop(0, css([255, 236, 190], 0.75 * strength)); halo.addColorStop(1, css([255, 220, 150], 0));
  g.fillStyle = halo; g.fillRect(-17, -17, 34, 34);
  g.fillStyle = css([255, 244, 214]); g.beginPath(); g.arc(0, 0, 1.9, 0, TAU); g.fill();
  g.restore();
}

/** Every puff is left where the chimney was, then rises, spreads and thins out. */
function drawSteam(g, t, chimney, y, pace, sheet, zoom, wind) {
  const every = 0.13;
  const life = 6.5;
  for (let n = Math.max(0, Math.ceil((t - life) / every)); n * every <= t; n++) {
    const age = t - n * every;
    const beat = 0.75 + 0.5 * hash(n, 91); // some breaths are deeper than others
    const carried = pace * 0.3 * (1 - Math.exp(-age / 0.3)); // it leaves the chimney at the speed of the train
    const x = chimney(n * every) - carried + wind * age * age * 0.45 * zoom + (hash(n, 92) - 0.5) * 9 * age * zoom;
    const up = (27 * (1 - Math.exp(-age / 0.6)) + 6.5 * age * (0.6 + 0.8 * hash(n, 93))) * zoom;
    const r = (8 + 17 * age ** 0.75 * beat) * zoom;
    g.globalAlpha = clamp(age / 0.12) * 0.62 * (1 - age / life) ** 1.7;
    g.save();
    g.translate(x, y - up); g.rotate(n * 1.7 + age * 0.25 * (n % 2 ? 1 : -1));
    g.drawImage(sheet, (n % 3) * 128, 0, 128, 128, -r * 1.25, -r * 1.25, r * 2.5, r * 2.5);
    g.restore();
  }
  g.globalAlpha = 1;
}

// Row, depth, how far up the slope, and the height of its trees
const WOODS = [[0, 0.8, 0.03, 88], [1, 0.9, -0.045, 100], [2, 1, -0.17, 112]];

const slopeAt = (u, h, seed) => h * (0.475 + 0.09 * smooth(0, 0.13, u) + 0.47 * smooth(0.08, 0.36, u) + 0.03 * (noise(u * 26, seed) - 0.5));

/** The wooded sides of the valley. They hide both ends of the line, so the train comes out of the forest and goes back into it. */
function drawSlopes(g, w, h, t, light, rows) {
  const zoom = zoomFor(h);
  for (const [row, depth, lift, size] of rows) {
    const body = mix(light.haze, light.near, depth);
    const fill = g.createLinearGradient(0, h * 0.5, 0, h);
    fill.addColorStop(0, css(body)); fill.addColorStop(1, css(mix(body, light.haze, 0.12)));
    g.fillStyle = fill;
    for (const side of [0, 1]) {
      const seed = 11 + side * 6 + row;
      const at = (u) => slopeAt(Math.max(u, 0) + row * 0.02, h, seed) - lift * h;
      const place = (u) => (side ? w * (1 - u) : w * u);
      g.beginPath();
      g.moveTo(place(-0.02), h + 2);
      for (let u = -0.02; u <= 0.42; u += 0.01) g.lineTo(place(u), at(u));
      g.lineTo(place(0.42), h + 2); g.closePath(); g.fill();
      g.beginPath();
      const gap = (19 + row * 6) * zoom / w;
      for (let n = -1; n * gap < 0.31; n++) {
        const u = (n + 0.7 * hash(n, seed + 30)) * gap;
        const s = size * zoom * (0.5 + 0.5 * hash(n, seed + 31)) * (1 - 0.9 * Math.max(0, u - 0.05));
        pine(g, place(u), at(u) + s * 0.05, s, Math.sin(t * 0.8 + n * 1.7) * s * 0.007);
      }
      g.fill();
    }
  }
}

/** An owl on a dead tree. It watches the train go by and shuts its eyes when the day comes. */
function drawOwl(g, x, y, s, t, watch, light) {
  const body = css(light.near);
  g.strokeStyle = body; g.fillStyle = body; g.lineCap = 'round';
  g.beginPath(); // the tree, wide at the foot
  g.moveTo(x + 20 * s, y + 215 * s); g.quadraticCurveTo(x + 24 * s, y + 60 * s, x + 21 * s, y - 34 * s);
  g.lineTo(x + 23 * s, y - 28 * s); g.lineTo(x + 25 * s, y - 42 * s); g.quadraticCurveTo(x + 29 * s, y + 60 * s, x + 34 * s, y + 215 * s); g.fill();
  for (const [thick, x1, y1, cx, cy, x2, y2] of [[3.4, 26, 14, 10, 1, -18, 1], [2, -4, 2, -14, 0, -24, -9], [2.6, 25, 34, 40, 26, 47, 8], [1.6, 39, 24, 46, 24, 54, 20], [2, 24, -8, 16, -14, 12, -26]]) {
    g.lineWidth = thick * s;
    g.beginPath(); g.moveTo(x + x1 * s, y + y1 * s); g.quadraticCurveTo(x + cx * s, y + cy * s, x + x2 * s, y + y2 * s); g.stroke();
  }
  const breath = 1 + 0.02 * Math.sin(t * 1.8);
  g.save();
  g.translate(x, y); g.scale(s, s);
  g.beginPath(); // tail, then the folded body
  g.moveTo(1, -4); g.lineTo(5.5, 11); g.lineTo(-0.5, 12); g.lineTo(-3, -2); g.closePath();
  g.moveTo(-1, 1); g.bezierCurveTo(-10 * breath, -2, -10 * breath, -16, -5, -20); g.lineTo(5, -20); g.bezierCurveTo(10.5 * breath, -15, 9 * breath, -2, 3, 1.5); g.closePath();
  g.fill();
  g.strokeStyle = css(mix(light.near, light.low, 0.3)); g.lineWidth = 0.7;
  g.beginPath(); g.moveTo(5.8, -15); g.quadraticCurveTo(3, -7, 4.2, -1); g.moveTo(-5.8, -15); g.quadraticCurveTo(-4.4, -8, -5, -3.4); g.stroke();
  // The head turns a little further than the face can follow.
  const sleepy = smooth(15.5, 18, t);
  g.translate(0, -20 + sleepy * 1.4); g.rotate(-0.07 * watch);
  g.beginPath();
  g.moveTo(-7, 1.5); g.bezierCurveTo(-9.4, -2, -8, -7, -7.4, -12.2); g.quadraticCurveTo(-5, -8.9, 0, -8.6); g.quadraticCurveTo(5, -8.9, 7.4, -12.2); g.bezierCurveTo(8, -7, 9.4, -2, 7, 1.5); g.quadraticCurveTo(0, 5.5, -7, 1.5);
  g.fill();
  const face = -2.3 * watch;
  g.fillStyle = css(mix(light.near, light.low, 0.24));
  g.beginPath(); g.ellipse(face - 3, -3, 3.3, 3.9, 0.2, 0, TAU); g.ellipse(face + 3, -3, 3.3, 3.9, -0.2, 0, TAU); g.fill();
  const blink = Math.max(sleepy, 1 - smooth(0.05, 0.16, Math.abs((t + 1.5) % 4.6 - 2.3)));
  const open = 1.75 * (1 - blink);
  g.fillStyle = css([246, 190, 84]); g.strokeStyle = body; g.lineWidth = 0.8;
  if (open > 0.3) {
    g.beginPath(); for (const eye of [-3, 3]) { g.moveTo(face + eye + 1.75, -3.2); g.ellipse(face + eye, -3.2, 1.75, open, 0, 0, TAU); } g.fill();
    g.fillStyle = body;
    g.beginPath(); for (const eye of [-3, 3]) { g.moveTo(face * 1.25 + eye + 0.9, -3.2); g.ellipse(face * 1.25 + eye, -3.2, 0.9, Math.min(open, 0.9), 0, 0, TAU); } g.fill();
  } else {
    g.beginPath(); for (const eye of [-3, 3]) { g.moveTo(face + eye - 1.7, -3.4); g.quadraticCurveTo(face + eye, -1.8, face + eye + 1.7, -3.4); } g.stroke();
  }
  g.fillStyle = body;
  g.beginPath(); g.moveTo(face - 1, -2.4); g.lineTo(face + 1, -2.4); g.lineTo(face * 1.15, 0.6); g.fill();
  g.restore();
}

/** The engine puts up some birds as it reaches the far trees. */
function drawBirds(g, w, h, t, light, zoom, lap) {
  const since = t - 13;
  if (since < 0) return;
  g.strokeStyle = css(mix(light.low, light.near, 0.8), smooth(0, 1.2, since));
  g.lineWidth = 1.6 * zoom; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const go = Math.max(0, since - i * 0.16);
    const x = w * 0.13 + (go * (44 + 9 * hash(i, 41 + lap)) + 24 * Math.sin(i * 2.1)) * zoom;
    const y = h * 0.47 - h * 0.31 * (1 - Math.exp(-go / 3.2)) + (Math.sin(go * 1.1 + i) * 6 + (i % 4) * 9) * zoom;
    bird(g, x, y, (7 + 2 * hash(i, 42)) * zoom, t * (9 - 2 * smooth(0, 4, go)) + i * 1.3);
  }
  g.stroke();
}

export function draw(g, w, h, t, light, lap) {
  const zoom = zoomFor(h);
  const rails = h * DECK;
  const pace = (w * 0.84 + TRAIN * zoom) / 16.6; // from behind one wood to behind the other
  const front = (at) => w * 0.92 - pace * (at - 2.6);
  const dawn = smooth(8, 19, t);

  RIDGES.forEach((ridge) => drawRidge(g, w, h, ridge, light));
  const sunrise = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.5); // first light spills over the ridges
  sunrise.addColorStop(0, css([255, 214, 150], 0.5 * dawn)); sunrise.addColorStop(0.5, css([255, 207, 145], 0.16 * dawn)); sunrise.addColorStop(1, css([255, 200, 140], 0));
  g.save();
  g.translate(w * 0.1, h * 0.62); g.scale(1, h * 1.1 / w);
  g.fillStyle = sunrise; g.fillRect(-w * 0.5, -w * 0.5, w, w);
  g.restore();

  let sheet = wisps(mix(light.haze, [255, 255, 255], 0.1 + 0.2 * dawn));
  drawMist(g, w, sheet, h * 0.66, h * 0.13, t, 84, 0.5, zoom);
  drawValley(g, w, h, t, light, sheet);
  drawViaduct(g, w, h, light);
  drawMist(g, w, sheet, h * 0.885, h * 0.13, t * 1.3, 87, 0.85, zoom);

  g.save();
  g.translate(front(t), rails); g.scale(-zoom, zoom);
  drawBeam(g, light);
  drawTrain(g, pace * t / zoom, light);
  g.restore();
  sheet = wisps(mix(mix(light.haze, light.low, 0.5), [255, 255, 255], 0.42));
  drawSteam(g, t, (at) => front(at) + 17 * zoom, rails - 39 * zoom, pace, sheet, zoom, 1);

  drawBirds(g, w, h, t, light, zoom, lap);
  drawSlopes(g, w, h, t, light, WOODS.slice(0, 2));
  const watch = 0.25 + 0.75 * smooth(4, 9, t) - 0.7 * smooth(14, 16, t);
  drawOwl(g, w * 0.9, h * 0.335, zoom * 1.05, t, watch, light);
  drawSlopes(g, w, h, t, light, WOODS.slice(2)); // over the foot of the owl's tree
}
