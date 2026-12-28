// Early morning at sea: an old wooden cutter rides the swell, and a humpback comes up beside it to breathe.
import { TAU, bird, clamp, css, hash, mix, smooth, zoomFor } from './kit.js';

const HORIZON = 0.6;

// Far to near. `top` is a share of the canvas height; `amp`, `length` and `speed` are in px at the usual window size.
const SWELLS = [
  { top: 0.612, amp: 1.2, length: 74, speed: 5, depth: 0.16 },
  { top: 0.634, amp: 2.4, length: 122, speed: 9, depth: 0.27 },
  { top: 0.664, amp: 4.2, length: 190, speed: 15, depth: 0.39 },
  { top: 0.708, amp: 6.5, length: 270, speed: 25, depth: 0.52 },
  { top: 0.768, amp: 10, length: 520, speed: 56, depth: 0.66 },
  { top: 0.856, amp: 14, length: 660, speed: 80, depth: 0.83 },
  { top: 0.955, amp: 19, length: 880, speed: 112, depth: 1 },
];
const WHALE = 3; // the swell that hides the lower half of the whale
const BOAT = 4; // the swell the boat floats in

const phase = (s, i, x, t, zoom) => (x / zoom + t * s.speed) / s.length + i * 0.37;

/** Height of the water: narrow crests and wide troughs, in groups, so that no two waves in a row are alike. */
function seaAt(i, x, w, h, t) {
  const s = SWELLS[i];
  const zoom = zoomFor(h);
  const p = phase(s, i, x - w / 2, t, zoom);
  const crest = 2 * (0.5 + 0.5 * Math.cos(p * TAU)) ** 1.6 - 0.8;
  return h * s.top - s.amp * zoom * (crest * (0.75 + 0.25 * Math.sin(p * 1.7 + i)) + 0.32 * Math.sin(p * TAU * 1.62 + t * 0.35 + i));
}

/** Passes through [time, value] pairs without stopping at any of them. */
function keys(t, list) {
  if (t <= list[0][0]) return list[0][1];
  const i = list.findIndex(([at]) => at > t);
  if (i < 0) return list.at(-1)[1];
  const [a, b] = [list[i - 1], list[i]];
  const slope = (n) => (n > 0 && n < list.length - 1 ? (list[n + 1][1] - list[n - 1][1]) / (list[n + 1][0] - list[n - 1][0]) : 0);
  const span = b[0] - a[0];
  const u = (t - a[0]) / span;
  return a[1] + (b[1] - a[1]) * u * u * (3 - 2 * u) + span * u * (1 - u) * (slope(i - 1) * (1 - u) - slope(i) * u);
}

/** A sliver that lies on the water, pointed at both ends, added to the current path. */
function sliver(g, x, y, half, thick, tilt = 0) {
  g.moveTo(x - half, y - tilt);
  g.quadraticCurveTo(x, y - thick, x + half, y + tilt);
  g.quadraticCurveTo(x, y + thick, x - half, y - tilt);
}

const water = (light, depth) => mix(light.haze, mix(light.near, light.top, 0.5 - 0.3 * depth), 0.2 + 0.72 * depth);

function drawSwell(g, w, h, t, light, i) {
  const s = SWELLS[i];
  const zoom = zoomFor(h);
  const body = water(light, s.depth);
  const at = (x) => seaAt(i, x, w, h, t);
  const step = s.length * zoom / 26;
  const crestTop = h * s.top - s.amp * zoom * 1.5;
  const next = h * (SWELLS[i + 1]?.top ?? 1.02);

  const foot = SWELLS[i + 1] ? next + SWELLS[i + 1].amp * zoom * 1.5 : h + 2; // no deeper than the next one hides
  const band = (from, to) => {
    g.beginPath();
    g.moveTo(from, foot);
    for (let x = from; x < to; x += step) g.lineTo(x, at(x));
    g.lineTo(to, at(to)); g.lineTo(to, foot);
    g.fill();
  };
  const fill = g.createLinearGradient(0, crestTop, 0, next + s.amp * zoom);
  fill.addColorStop(0, css(mix(body, light.haze, 0.1)));
  fill.addColorStop(0.3, css(body));
  fill.addColorStop(1, css(mix(body, light.haze, 0.3 - 0.22 * s.depth)));
  g.fillStyle = fill;
  band(-2, w + 2);

  const { disc } = light;
  const risen = disc.sun ? smooth(h * (HORIZON + 0.05), h * (HORIZON - 0.12), disc.y) : 0;
  const spread = (24 + 105 * s.depth) * zoom * (0.7 + 0.3 * disc.up);
  const gold = mix([255, 205, 128], [255, 240, 205], disc.up);
  if (risen) { // the sun's wide glow on the water
    const reach = spread * 2.4;
    const glow = g.createLinearGradient(disc.x - reach, 0, disc.x + reach, 0);
    const alpha = (0.42 - 0.22 * disc.up) * risen;
    [[0, 0], [0.25, 0.3], [0.5, 1], [0.75, 0.3], [1, 0]].forEach(([k, a]) => glow.addColorStop(k, css(gold, alpha * a)));
    g.fillStyle = glow;
    band(Math.max(-2, disc.x - reach), disc.x + reach);
  }

  // Light catches the upper side of each wave, and a few long folds lie lower down.
  const length = s.length * zoom;
  const start = phase(s, i, -w / 2, t, zoom);
  const shine = g.createLinearGradient(0, crestTop, 0, crestTop + s.amp * zoom * 2.6);
  shine.addColorStop(0, css(mix(light.low, [255, 255, 255], 0.3), 0.3)); shine.addColorStop(1, css(light.low, 0));
  g.fillStyle = shine;
  g.beginPath();
  const folds = [];
  for (let n = Math.floor(start) - 1; n < start + w / length + 1; n++) {
    const x = (n - start) * length;
    const reach = length * (0.3 + 0.12 * hash(n, i));
    g.moveTo(x - reach, at(x - reach));
    for (let k = -7; k <= 8; k++) g.lineTo(x + reach * k / 8, at(x + reach * k / 8));
    g.quadraticCurveTo(x + reach * 0.1, at(x) + s.amp * zoom * 1.4, x - reach, at(x - reach));
    for (let k = 0; k < 3; k++) {
      const fx = x + length * (hash(n, i + 11 + k) - 0.5);
      folds.push([fx, at(fx) + (next - h * s.top) * (0.3 + 0.24 * k) + s.amp * zoom * 0.5, length * (0.08 + 0.1 * hash(n, i + 21 + k))]);
    }
  }
  g.fill();
  g.fillStyle = css(mix(body, light.low, 0.5), 0.36);
  g.beginPath();
  for (const [x, y, half] of folds) sliver(g, x, y, half, s.amp * zoom * 0.13, s.amp * zoom * 0.1);
  g.fill();
  if (!risen) return;

  // Bright slivers in the glow, which swell and shrink as the waves tip them.
  const top = h * s.top;
  const count = 8 + i * 2;
  for (const [alpha, part] of [[0.4, 0], [0.75, 1]]) {
    g.fillStyle = css(gold, alpha * risen * (1 - 0.35 * disc.up));
    g.beginPath();
    for (let k = part; k < count; k += 2) {
      const across = hash(k, i + 71) + hash(k, i + 72) - 1;
      const pulse = Math.sin(t * (0.7 + 0.5 * hash(k, i + 73)) + k * 2.4);
      if (pulse < -0.75) continue;
      const x = disc.x + across * spread * 1.2 + Math.sin(t * 0.4 + k) * 5 * zoom;
      const y = at(x) + (next - top) * (0.1 + 0.85 * (k + 0.5) / count);
      const size = (pulse + 0.75) / 1.75;
      sliver(g, x, y, spread * (0.16 + 0.24 * hash(k, i + 74)) * size, (0.8 + 2.4 * s.depth) * zoom * size);
    }
    g.fill();
  }
}

/** A headland with its lighthouse, falling to the sea in steps, and rocks off the point. */
function drawHeadland(g, w, h, t, light) {
  const zoom = zoomFor(h);
  const sea = h * (HORIZON + 0.014);
  g.save();
  g.translate(w * 0.99 - t * 0.9 * zoom, sea);
  g.scale(zoom, zoom);
  const far = mix(light.haze, light.near, 0.15);
  const body = mix(light.haze, light.near, 0.3);
  g.fillStyle = css(far);
  g.beginPath();
  g.moveTo(-330, 4); g.bezierCurveTo(-250, -8, -220, -20, -160, -24); g.bezierCurveTo(-90, -30, -60, -56, 20, -60);
  g.lineTo(140, -66); g.lineTo(140, 4);
  g.fill();
  g.fillStyle = css(body);
  g.beginPath();
  g.moveTo(-226, 4); g.lineTo(-219, -7); g.lineTo(-212, -9); g.lineTo(-205, -2); g.lineTo(-198, 4);
  g.moveTo(-188, 4); g.lineTo(-181, -14); g.lineTo(-174, -18); g.lineTo(-167, -13); g.lineTo(-160, 4);
  g.moveTo(-152, 4); g.lineTo(-147, -12); g.lineTo(-141, -17); g.lineTo(-137, -29); g.quadraticCurveTo(-128, -36, -112, -37);
  g.quadraticCurveTo(-84, -37, -64, -40); g.bezierCurveTo(-40, -43, -26, -34, 0, -36); g.bezierCurveTo(40, -40, 70, -52, 140, -50);
  g.lineTo(140, 4);
  // the keeper's house
  g.rect(-84, -46, 20, 9); g.moveTo(-86, -45); g.lineTo(-81, -52); g.lineTo(-67, -52); g.lineTo(-62, -45);
  g.fill();
  // tower, gallery, lantern and cap
  g.fillStyle = css(mix(body, [255, 246, 232], 0.62));
  g.beginPath(); g.moveTo(-113, -34); g.lineTo(-109.5, -77); g.lineTo(-100.5, -77); g.lineTo(-97, -34); g.fill();
  g.fillStyle = css(mix(body, [176, 74, 58], 0.6));
  g.beginPath();
  g.moveTo(-111.6, -51); g.lineTo(-110.7, -62); g.lineTo(-99.3, -62); g.lineTo(-98.4, -51);
  g.rect(-111.5, -79, 13, 2.4); g.moveTo(-109.5, -86); g.quadraticCurveTo(-105, -94, -100.5, -86);
  g.fill();
  const lamp = 0.35 + 0.65 * Math.max(0, Math.cos(t * TAU / 6)) ** 3;
  g.fillStyle = css(mix(light.haze, [255, 226, 150], lamp));
  g.fillRect(-108.5, -86, 7, 7);
  g.restore();
}

const LONG = 285; // the whale, nose to tail, in px at the usual window size
// Half the thickness of the body along its length, as a share of that length.
const GIRTH = [[0, 0.012], [0.06, 0.04], [0.16, 0.066], [0.34, 0.09], [0.52, 0.08], [0.7, 0.05], [0.86, 0.026], [1, 0.015]];

/**
 * The whale swims along an arch, and only what is above the water shows. `past` is the part of the body that has gone
 * over the top of the arch. Beyond 1 the tail stands on end, and slides under as the whale goes straight down.
 */
function drawWhale(g, x, y, u, light, zoom) {
  if (u < 0 || u > 10.6) return;
  const past = keys(u, [[0, 0.12], [2.2, 0.26], [4.4, 0.62], [6, 0.98], [7.4, 1.27], [8.6, 1.48], [10.6, 2.1]]);
  const rise = keys(u, [[0, -0.17], [1.1, -0.018], [3, 0], [4.4, 0.018], [6, 0.12], [7.4, 0.3], [8.4, 0.31], [10.6, 0.2]]);
  const bend = 1.9 + 2.7 * smooth(2, 5.6, u);
  const pitch = (s) => clamp(bend * (past - s), -0.75, 1.42); // how far the nose points down there

  // Walk along the spine from the top of the arch, back past the tail or forward to the nose.
  const spine = [];
  const step = 1 / 64;
  let [px, py, s] = [0, -rise, past];
  while (s > 0) { const a = pitch(s); s -= step; px += Math.cos(a) * step; py += Math.sin(a) * step; if (s <= 1 && s > -step) spine.push([s, px, py]); }
  spine.reverse();
  if (past < 1) {
    [px, py, s] = [0, -rise, past];
    while (s < 1) { spine.push([s, px, py]); const a = pitch(s); s += step; px -= Math.cos(a) * step; py -= Math.sin(a) * step; }
    spine.push([1, px, py]);
  }

  const skin = mix(mix(light.haze, light.near, 0.86), [38, 50, 66], 0.45);
  g.save();
  g.translate(x, y);
  g.scale(LONG * zoom, LONG * zoom);
  const side = (way, share = 1) => spine.map(([at, sx, sy]) => {
    const a = pitch(at);
    // Behind the fin the spine shows as a row of low knuckles.
    const knuckle = way > 0 && share === 1 ? 0.0022 * smooth(0.72, 0.78, at) * (1 - smooth(0.88, 0.94, at)) * (1 + Math.sin(at * 118)) : 0;
    const r = (keys(at, GIRTH) + knuckle) * way * share;
    return [sx + Math.sin(a) * r, sy - Math.cos(a) * r];
  });
  const end = spine.at(-1);
  const up = pitch(1);

  g.fillStyle = css(skin);
  g.beginPath();
  side(1).concat(side(-1).reverse()).forEach(([bx, by]) => g.lineTo(bx, by));
  g.closePath();
  g.fill();
  // The small fin, hooked towards the tail, on a hump two thirds of the way back.
  const fin = spine.find(([at]) => at >= 0.64);
  if (fin) {
    const r = keys(0.64, GIRTH);
    g.save();
    g.translate(fin[1], fin[2]); g.rotate(pitch(0.64)); g.scale(0.85, 1);
    g.beginPath();
    g.moveTo(0.085, -r * 0.86); g.quadraticCurveTo(0.02, -r - 0.01, -0.022, -r - 0.022);
    g.quadraticCurveTo(-0.03, -r - 0.022, -0.028, -r - 0.016); g.quadraticCurveTo(-0.026, -r - 0.004, -0.06, -r * 0.8);
    g.fill();
    g.restore();
  }
  // Wet light along the back.
  g.fillStyle = css(mix(skin, light.low, 0.55), 0.34);
  g.beginPath();
  const lit = ([at]) => at > 0.05 && at < 0.93;
  side(1, 0.93).filter((_, k) => lit(spine[k])).concat(side(1, 0.76).filter((_, k) => lit(spine[k])).reverse()).forEach(([bx, by]) => g.lineTo(bx, by));
  g.fill();

  const wide = 0.18 * (0.1 + 0.9 * smooth(0, 1.15, up));
  // Water runs off the back edge in thin threads.
  const drip = smooth(5.9, 6.7, u) * (1 - smooth(8.6, 9.6, u));
  if (drip) {
    g.strokeStyle = css([240, 247, 246], 0.42 * drip);
    g.lineWidth = 0.004;
    g.beginPath();
    for (let k = 0; k < 10; k++) {
      const across = k / 4.5 - 1;
      const fall = (u * 0.8 + hash(k, 5)) % 1;
      const dx = end[1] + across * wide * 0.9;
      const dy = end[2] - 0.17 * (0.2 + 0.36 * Math.abs(across)) + fall * fall * 0.13;
      g.moveTo(dx, dy); g.lineTo(dx, dy + 0.05 * Math.sin(fall * Math.PI));
    }
    g.stroke();
  }

  // The flukes lie flat behind the body, edge on, and open to the eye as the tail stands up.
  g.save();
  g.translate(end[1], end[2]);
  g.rotate(up - Math.PI / 2);
  const curl = 0.02 * Math.sin(u * 1.3) + 0.05 * smooth(8, 10, u);
  g.scale(wide, 0.17);
  const root = 0.0165 / wide; // as thick as the tail it grows from
  const open = smooth(-0.1, 0.42, up);
  // One side from root to notch, as curves of three points: seen edge on, a tapering blade, and seen from behind.
  const blade = [[1.1, -0.1], [1.2, -0.3], [1, -0.45], [0.9, -0.5], [0.8, -0.55], [0.7, -0.6], [0.5, -0.65], [0.4, -0.7], [0.3, -0.72], [0.2, -0.74], [0.1, -0.76], [0, -0.78]];
  const fluke = [[root + 0.02, -0.2], [0.52, -0.42], [0.8, -0.5 + curl], [0.92, -0.53 + curl], [1.01, -0.5 + curl], [1.07, -0.4 + curl * 2], // the tip hangs a little
    [1, -0.64 + curl], [0.84, -0.74], [0.62, -0.7], [0.42, -0.68], [0.14, -0.72], [0, -0.5]];
  const edge = blade.map((from, k) => mix(from, fluke[k], open));
  const half = (way) => {
    g.moveTo(0, 0.1);
    g.lineTo(way * root, 0.1);
    for (let k = 0; k < 12; k += 3) g.bezierCurveTo(...edge.slice(k, k + 3).flatMap(([ex, ey]) => [ex * way, ey]));
  };
  g.fillStyle = css(skin);
  g.beginPath(); half(-1); half(1); g.fill();
  // pale undersides
  g.fillStyle = css(mix(skin, [236, 240, 238], 0.5), 0.55 * smooth(0.5, 1.2, up));
  g.beginPath();
  for (const way of [-1, 1]) {
    g.moveTo(way * 0.24, -0.24);
    g.bezierCurveTo(way * 0.44, -0.4, way * 0.66, -0.52, way * 0.9, -0.57);
    g.bezierCurveTo(way * 0.7, -0.67, way * 0.4, -0.62, way * 0.2, -0.58);
    g.quadraticCurveTo(way * 0.15, -0.4, way * 0.24, -0.24);
  }
  g.fill();
  g.restore();
  g.restore();
}

/** A whale's breath: a jet that opens into a bushy cloud, leans with the wind and thins out. */
function drawBlow(g, x, y, u, size, light) {
  if (u < 0 || u > 4.6) return;
  const tint = mix(light.low, [255, 255, 255], 0.72);
  const life = smooth(0, 0.35, u) * (1 - smooth(1.2, 4.6, u));
  for (let k = 0; k < 11; k++) {
    const high = k / 10;
    const out = 1 - Math.exp(-u * (3.4 - high));
    const px = x + size * ((hash(k, 81) - 0.5) * 0.42 * high * out + u * 0.13 * high);
    const py = y - size * (high * out - 0.05 * u * high);
    const r = size * (0.07 + 0.2 * high) * (0.45 + 0.55 * out + 0.16 * u);
    const puff = g.createRadialGradient(px, py, 0, px, py, r);
    puff.addColorStop(0, css(tint, 0.42 * life)); puff.addColorStop(0.5, css(tint, 0.2 * life)); puff.addColorStop(1, css(tint, 0));
    g.fillStyle = puff;
    g.fillRect(px - r, py - r, r * 2, r * 2);
  }
}

/** Foam where the whale breaks the surface, then the wide smooth ring it leaves behind. */
function drawFoam(g, x, at, u, light, zoom) {
  const foam = mix(light.low, [255, 255, 255], 0.7);
  const rolling = smooth(0.5, 1.4, u) * (1 - smooth(4.6, 6, u));
  if (rolling) {
    g.fillStyle = css(foam, 0.6 * rolling);
    g.beginPath();
    for (let k = 0; k < 7; k++) {
      const fx = x + (k / 6 - 0.5) * 150 * zoom + Math.sin(u + k * 2) * 4 * zoom;
      sliver(g, fx, at(fx) + (1.5 + 3 * hash(k, 91)) * zoom, (11 + 13 * hash(k, 92)) * zoom, 1.7 * zoom);
    }
    g.fill();
  }
  const cx = x + 71 * zoom; // where the tail goes down
  g.lineCap = 'round';
  for (const [born, reach] of [[6.4, 0.45], [8.7, 0.8], [9.3, 1.15]]) {
    const age = u - born;
    if (age < 0 || age > 5.5) continue;
    const r = (12 + 62 * (1 - Math.exp(-age * 0.5))) * zoom * reach;
    g.strokeStyle = css(foam, 0.7 * smooth(0, 0.5, age) * (1 - smooth(1.4, 5.5, age)));
    for (let k = 0; k < 6; k++) { // a ring that is broken here and there
      const a = (k + 0.3 * hash(k, born)) / 6 * TAU;
      g.lineWidth = (1 + 1.3 * hash(k, born + 1)) * zoom;
      g.beginPath();
      g.ellipse(cx, at(cx) + r * 0.12, r, r * 0.17, 0, a, a + 0.55 + 0.45 * hash(k, born + 2));
      g.stroke();
    }
  }
}

/** The cutter in its own space: the waterline amidships is 0, 0 and the bow points right. */
function drawBoat(g, t, light) {
  const air = (color, share = 0.16) => mix(color, light.haze, share);
  const wood = air(mix(light.near, [84, 46, 32], 0.6), 0.05);
  const spar = air(mix(light.near, [150, 98, 58], 0.62), 0.1);
  const puff = Math.sin(t * 0.8) + 0.5 * Math.sin(t * 1.9 + 1); // the wind in the sails

  g.lineCap = 'round'; g.lineJoin = 'round';
  const line = (color, width, ...points) => {
    g.strokeStyle = css(color); g.lineWidth = width;
    g.beginPath(); points.forEach(([x, y]) => g.lineTo(x, y)); g.stroke();
  };
  const rope = air(light.near, 0.35);
  line(rope, 0.8, [16, -216], [-100, -30]); // backstay
  line(rope, 0.8, [20, -214], [152, -47], [103, -8]);

  // Sails: jib, staysail, mainsail. Each is lit through from the sunny side.
  const cloth = (from, to, a, b) => {
    const fill = g.createLinearGradient(...from, ...to);
    fill.addColorStop(0, css(air(a))); fill.addColorStop(1, css(air(b)));
    g.fillStyle = fill;
    g.fill();
  };
  const seams = (list) => {
    g.strokeStyle = css(air([112, 46, 36]), 0.32); g.lineWidth = 0.9;
    g.beginPath();
    for (const [x1, y1, cx, cy, x2, y2] of list) { g.moveTo(x1, y1); g.quadraticCurveTo(cx, cy, x2, y2); }
    g.stroke();
  };
  g.beginPath();
  g.moveTo(24, -204); g.quadraticCurveTo(98 + puff, -128, 149, -51);
  g.quadraticCurveTo(110, -44 - puff, 66, -57); g.quadraticCurveTo(62 + puff * 2, -132, 24, -204);
  cloth([40, -120], [120, -70], [240, 214, 172], [214, 170, 124]);
  seams([[50, -148, 72, -142, 82, -134], [61, -108, 92, -102, 111, -100], [65, -78, 105, -70, 133, -72]]);
  g.beginPath();
  g.moveTo(22, -164); g.quadraticCurveTo(70 + puff, -100, 105, -43);
  g.quadraticCurveTo(70, -38 - puff, 31, -49); g.quadraticCurveTo(38 + puff * 1.5, -108, 22, -164);
  cloth([24, -100], [90, -50], [206, 104, 70], [160, 66, 50]);
  seams([[33, -122, 46, -118, 54, -114], [34, -84, 62, -78, 80, -80]]);

  g.beginPath();
  g.moveTo(14, -152); g.quadraticCurveTo(-26, -176 - puff * 0.5, -66, -204);
  g.quadraticCurveTo(-92 - puff, -134, -95, -66);
  g.quadraticCurveTo(-42, -54 - puff, 14, -60);
  g.closePath();
  cloth([-95, -120], [16, -104], [222, 124, 80], [162, 66, 50]);
  // the hollow of the sail along the mast
  g.beginPath();
  g.moveTo(14, -152); g.quadraticCurveTo(-20 + puff * 2, -106, -10, -59); g.lineTo(14, -60); g.closePath();
  g.fillStyle = css(air([112, 42, 38]), 0.28); g.fill();
  seams([[-76, -180, -30, -152, 14, -134], [-84, -150, -36, -124, 14, -114], [-90, -118, -38, -98, 14, -94], [-94, -88, -40, -76, 14, -76]]);

  line(spar, 3, [17, -152], [-69, -206]); // gaff
  line(spar, 3.4, [16, -58], [-100, -63]); // boom
  line(rope, 0.8, [17, -196], [-42, -190]);
  line(rope, 1, [-88, -62], [-84, -26]); // mainsheet
  g.fillStyle = css(spar);
  g.beginPath(); g.moveTo(14, -18); g.lineTo(16, -219); g.lineTo(19.5, -219); g.lineTo(22, -18); g.fill();
  line(spar, 3.4, [84, -31], [153, -47]); // bowsprit
  line(rope, 0.8, [18, -160], [2, -22]);
  line(rope, 0.8, [18, -160], [34, -24]);
  // The pennant blows forward, with the wind.
  g.fillStyle = css(air([232, 182, 84]));
  g.beginPath(); g.moveTo(18, -221);
  for (const k of [0.25, 0.5, 0.75, 1]) g.lineTo(18 + 27 * k, -218 + Math.sin(t * 5 - k * 5) * 3 * k);
  for (const k of [0.75, 0.5, 0.25]) g.lineTo(18 + 27 * k, -217 + 5 * (1 - k) - 1 + Math.sin(t * 5 - k * 5) * 3 * k);
  g.lineTo(18, -212); g.fill();

  // Cabin, behind the rail.
  g.fillStyle = css(air([222, 200, 164], 0.2));
  g.beginPath(); g.moveTo(-38, -14); g.lineTo(-36, -33); g.quadraticCurveTo(0, -37, 50, -35); g.lineTo(56, -16); g.fill();
  line(spar, 2.6, [-40, -34], [0, -37], [52, -36]);
  g.fillStyle = css(mix(light.near, light.top, 0.3));
  g.beginPath(); for (const x of [-22, -4, 34]) g.roundRect(x, -31, 10, 5.4, 2.6); g.fill();

  drawSailor(g, t, light, air, spar);

  // Hull
  g.beginPath();
  g.moveTo(-107, -31); g.quadraticCurveTo(-102, -6, -84, 12); g.quadraticCurveTo(-10, 30, 62, 20);
  g.quadraticCurveTo(98, 10, 111, -37); g.quadraticCurveTo(20, -13, -107, -31);
  const side = g.createLinearGradient(-105, 0, 105, 0);
  side.addColorStop(0, css(mix(wood, light.low, 0.24))); side.addColorStop(0.35, css(wood)); side.addColorStop(1, css(mix(wood, light.near, 0.3)));
  g.fillStyle = side; g.fill();
  g.strokeStyle = css(mix(wood, light.near, 0.5), 0.5); g.lineWidth = 0.9; // planks
  g.beginPath();
  g.moveTo(-103, -20); g.quadraticCurveTo(15, -4, 107, -23);
  g.moveTo(-100, -12); g.quadraticCurveTo(15, 5, 103, -12);
  g.stroke();
  g.strokeStyle = css(air([240, 222, 188])); g.lineWidth = 2.8; // the pale rail
  g.beginPath(); g.moveTo(-107, -30); g.quadraticCurveTo(20, -12, 111, -36); g.stroke();
}

/** Sits at the stern with a hand on the tiller, and lifts an arm to the whale. */
function drawSailor(g, t, light, air, spar) {
  const coat = air([226, 164, 62], 0.12);
  const skin = air([206, 146, 112], 0.1);
  const wave = smooth(11.6, 12.6, t) * (1 - smooth(15, 16, t));
  const lean = Math.sin(t * 0.7) * 0.7;
  g.strokeStyle = css(spar); g.lineWidth = 2.6;
  g.beginPath(); g.moveTo(-101, -36); g.quadraticCurveTo(-84, -40, -62, -37 + lean * 0.5); g.stroke();
  g.save();
  g.translate(-74 + lean * 0.4, -25);
  // torso, a little hunched, over the hips
  g.fillStyle = css(coat);
  g.beginPath();
  g.moveTo(-6, 6); g.quadraticCurveTo(-8.5, -8, -4.5, -15); g.quadraticCurveTo(-1, -18.5, 3, -16.5);
  g.quadraticCurveTo(7, -12, 6.5, -4); g.lineTo(8, 6); g.fill();
  // neck, head and cap
  g.fillStyle = css(skin);
  g.beginPath(); g.rect(-1.6, -19, 3.8, 4); g.ellipse(1.4, -21.8, 3.7, 4.4, 0.12, 0, TAU); g.moveTo(4.6, -22.4); g.lineTo(6.1, -20.8); g.lineTo(4.4, -20.2); g.fill();
  g.fillStyle = css(mix(light.near, light.top, 0.25));
  g.beginPath(); g.moveTo(-2.9, -21.4); g.quadraticCurveTo(-3.4, -27.6, 1.6, -27.6); g.quadraticCurveTo(5.4, -27.4, 5.5, -23.6); g.quadraticCurveTo(1.4, -23.8, -2.9, -21.4); g.fill();
  // The near arm goes from the tiller up to a greeting.
  const elbow = mix([5.5, -6.5], [9, -15.5], wave);
  const hand = mix([12.5, -11.8], [15.5 + Math.sin(t * 5) * 1.6, -26], wave);
  g.strokeStyle = css(mix(coat, light.near, 0.16)); g.lineWidth = 4.4;
  g.beginPath(); g.moveTo(0.5, -13); g.lineTo(...elbow); g.lineTo(...mix(elbow, hand, 0.82)); g.stroke();
  g.fillStyle = css(skin);
  g.beginPath(); g.arc(hand[0], hand[1], 1.9, 0, TAU); g.fill();
  g.restore();
}

/** Water thrown aside at the bow, sliding along the hull and trailing off astern. */
function drawWake(g, x, at, tilt, t, light, zoom) {
  const foam = mix(light.low, [255, 255, 255], 0.68);
  const push = 1 + 0.35 * clamp(tilt * 14, -1, 1); // more when the bow goes down
  g.fillStyle = css(light.near, 0.24); // the boat's shadow on the water
  g.beginPath(); sliver(g, x - 6 * zoom, at(x) + 9 * zoom, 112 * zoom, 13 * zoom); g.fill();
  g.fillStyle = css(foam, 0.8);
  g.beginPath();
  const bow = x + 101 * zoom;
  const by = at(bow) + 3 * zoom;
  g.moveTo(bow + 7 * zoom, by); g.quadraticCurveTo(bow + 3 * zoom, by - 7 * zoom * push, bow - 5 * zoom, by - 6 * zoom * push);
  g.quadraticCurveTo(bow - 4 * zoom, by - 2 * zoom, bow - 14 * zoom, by - 2.5 * zoom * push);
  g.quadraticCurveTo(bow - 26 * zoom, by - zoom, bow - 58 * zoom, at(bow - 58 * zoom) + 3 * zoom);
  g.quadraticCurveTo(bow - 18 * zoom, by + 4 * zoom, bow + 7 * zoom, by);
  g.fill();
  for (let k = 0; k < 15; k++) {
    const gone = (k / 15 + t * 0.09) % 1;
    const fx = bow - (18 + gone * 350) * zoom;
    const life = Math.sin(gone * Math.PI) ** 0.7;
    g.fillStyle = css(foam, 0.6 * life * (1 - 0.5 * gone));
    g.beginPath();
    sliver(g, fx, at(fx) + (3 + (4 + 15 * hash(k, 96)) * gone) * zoom, (9 + 24 * hash(k, 97)) * zoom * life, (1.1 + 1.2 * hash(k, 98)) * zoom, (at(fx + 8) - at(fx - 8)) * 0.9);
    g.fill();
  }
}

/** Gulls circle the boat in long loops, a few beats and then a glide. */
function drawGulls(g, x, y, t, light, zoom) {
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (let k = 0; k < 6; k++) {
    const a = t * (0.3 + 0.07 * hash(k, 51)) + k * 1.13;
    const near = 0.5 + 0.5 * Math.sin(a + 0.8);
    const gx = x + (Math.cos(a) * (165 + 60 * hash(k, 52)) - 25) * zoom;
    const gy = y + (Math.sin(a * 2 + k) * 17 + near * 34 - 70 * hash(k, 53)) * zoom;
    const beating = smooth(-0.3, 0.5, Math.sin(t * 0.9 + k * 1.9));
    g.strokeStyle = css(mix(light.haze, light.near, 0.5 + 0.3 * near));
    g.lineWidth = (1.3 + 0.7 * near) * zoom;
    g.beginPath();
    bird(g, gx, gy, (7.5 + 5 * near) * zoom, 0.35 + beating * Math.sin(t * 6.5 + k * 2) * 1.2);
    g.stroke();
  }
}

export function draw(g, w, h, t, light, lap) {
  const zoom = zoomFor(h);
  const boatX = w * (0.34 + 0.0035 * t);
  const whaleX = w * (0.7 + 0.03 * (hash(lap, 3) - 0.5));
  const u = t - 5.2; // the whale's own time
  const at = (i) => (x) => seaAt(i, x, w, h, t);
  drawHeadland(g, w, h, t, light);
  const swells = (from, to) => { for (let i = from; i < to; i++) drawSwell(g, w, h, t, light, i); };

  swells(0, 2);
  drawBlow(g, w * 0.62, h * 0.652, t - 16.2, 34 * zoom, light); // another one answers, far off
  swells(2, WHALE);
  const level = h * SWELLS[WHALE].top + (at(WHALE)(whaleX) - h * SWELLS[WHALE].top) * 0.6;
  drawWhale(g, whaleX, level, u, light, zoom);
  drawBlow(g, whaleX + 6 * zoom, level - 15 * zoom, u - 1, 92 * zoom, light);
  swells(WHALE, BOAT);
  drawFoam(g, whaleX, at(WHALE), u, light, zoom);

  // The hull rests on the very swell that hides its bottom, so the waterline holds as it pitches.
  const sea = at(BOAT);
  const [stern, middle, bow] = [-80, 0, 80].map((d) => sea(boatX + d * zoom));
  const tilt = Math.atan2(bow - stern, 160 * zoom) * 0.85;
  g.save();
  g.translate(boatX, (stern + middle * 2 + bow) / 4 + 1.5 * zoom);
  g.rotate(tilt + Math.sin(t * 1.1) * 0.006);
  g.scale(zoom, zoom);
  drawBoat(g, t, light);
  g.restore();
  swells(BOAT, BOAT + 1);
  drawWake(g, boatX, sea, tilt, t, light, zoom);
  drawGulls(g, boatX, h * 0.36, t, light, zoom);
  swells(BOAT + 1, SWELLS.length);
}
