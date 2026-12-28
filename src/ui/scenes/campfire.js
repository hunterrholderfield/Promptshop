// A camp at the edge of a pine forest at night, under slow northern lights.
import { TAU, clamp, css, hash, mix, noise, smooth, zoomFor } from './kit.js';

const FLAME = [255, 168, 84];
const FIRE_AT = 0.56; // share of the width
const PUT = 10.6; // when the stick lands in the fire
const lerp = (a, b, p) => a + (b - a) * p;
/** 0, up to 1 between a and b, and back to 0 between c and d. */
const during = (t, a, b, c, d) => smooth(a, b, t) * (1 - smooth(c, d, t));

// ---- Sky and forest

const AURORA = [
  { y: 0.86, tall: 0.62, wave: 0.10, speed: 0.10, bright: 0.85, seed: 3 },
  { y: 0.62, tall: 0.55, wave: 0.13, speed: 0.07, bright: 0.55, seed: 8 },
];
let sheet = null;
let ray = null;

/** Curtains of light, painted small as upright rays and then stretched, which makes them soft. */
function drawAurora(g, w, h, t, lap) {
  const [cols, rows] = [180, 90];
  if (!ray) {
    ray = Object.assign(document.createElement('canvas'), { width: 1, height: 64 });
    const r = ray.getContext('2d');
    const fade = r.createLinearGradient(0, 0, 0, 64);
    [[0, 150, 110, 210, 0], [0.4, 110, 130, 205, 0.16], [0.72, 80, 205, 170, 0.5], [0.88, 130, 240, 180, 0.8], [1, 120, 235, 180, 0]]
      .forEach(([at, ...c]) => fade.addColorStop(at, css(c.slice(0, 3), c[3])));
    r.fillStyle = fade;
    r.fillRect(0, 0, 1, 64);
    sheet = Object.assign(document.createElement('canvas'), { width: cols, height: rows });
  }
  const s = sheet.getContext('2d');
  s.clearRect(0, 0, cols, rows);
  for (const { y, tall, wave, speed, bright, seed } of AURORA) {
    for (let i = 0; i < cols; i++) {
      const x = i / cols;
      const bend = Math.sin(x * 5.2 + t * speed + seed + lap) + 0.45 * Math.sin(x * 11 - t * speed * 1.7 + seed * 2);
      const fold = noise(x * 9 + t * speed * 1.6, seed) * 0.6 + noise(x * 30 - t * speed * 2.5, seed + 1) * 0.4;
      const reach = tall * (0.7 + 0.5 * fold) * rows;
      s.globalAlpha = bright * (0.25 + 0.75 * fold) * smooth(0.12, 0.6, noise(x * 2.6 - t * 0.03, seed + 2) + 0.15);
      s.drawImage(ray, i, (y + bend * wave) * rows - reach, 1, reach);
    }
  }
  g.save();
  g.globalCompositeOperation = 'screen';
  g.globalAlpha = 0.68;
  g.drawImage(sheet, 0, 0, w, h * 0.62);
  g.restore();
}

/** A tall fir with hanging boughs, standing on (x, y), added to the current path. */
function fir(g, x, y, size, lean, seed) {
  const tiers = 7;
  const side = (dir) => {
    const edge = [];
    for (let i = 1; i <= tiers; i++) {
      const p = i / tiers;
      edge.push([dir * size * 0.17 * p ** 0.85 * (0.8 + 0.35 * hash(i, seed + dir)), p * 0.93 + 0.015 * hash(i, seed + 4)]);
    }
    return edge;
  };
  const put = (out, down) => [x + out + lean * (1 - down) ** 2, y - size * (1 - down)];
  g.moveTo(...put(0, 0));
  for (const [out, down] of side(1)) {
    g.quadraticCurveTo(...put(out * 0.45, down - 0.045), ...put(out, down));
    g.lineTo(...put(out * 0.42, down - 0.022));
  }
  g.lineTo(...put(size * 0.013, 0.93)); g.lineTo(...put(size * 0.017, 1.02));
  g.lineTo(...put(-size * 0.017, 1.02)); g.lineTo(...put(-size * 0.013, 0.93));
  for (const [out, down] of side(-1).reverse()) {
    g.lineTo(...put(out * 0.42, down - 0.022)); g.lineTo(...put(out, down));
    g.quadraticCurveTo(...put(out * 0.45, down - 0.045), ...put(out * 0.2, down - 0.1));
  }
  g.closePath();
}

function drawRidge(g, w, h, top, rise, span, seed, color, foot) {
  const z = zoomFor(h);
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w + 8; x += 8) {
    const u = x / z / span;
    g.lineTo(x, h * (top - rise * (noise(u, seed) - 0.4 + 0.3 * (noise(u * 4.1, seed + 20) - 0.5) + 0.1 * (noise(u * 13, seed + 40) - 0.5))));
  }
  g.lineTo(w + 8, h);
  const fill = g.createLinearGradient(0, h * (top - rise * 0.6), 0, h * (top + 0.16));
  fill.addColorStop(0, css(color)); fill.addColorStop(1, css(foot));
  g.fillStyle = fill;
  g.fill();
}

/** A row of firs. `open(x)` is 0 where none may stand and 1 where they grow to full size. */
function drawFirs(g, w, z, t, y, gap, size, seed, color, open) {
  g.fillStyle = css(color);
  g.beginPath();
  for (let n = -1; n * gap * z < w + size * z; n++) {
    const x = (n + 0.7 * hash(n, seed)) * gap * z;
    const room = open(x / w);
    if (room < 0.15) continue;
    const tall = size * z * room * (0.62 + 0.38 * hash(n, seed + 1));
    fir(g, x, y + 5 * z * hash(n, seed + 2), tall, Math.sin(t * 0.7 + n * 1.9) * tall * 0.012, n + seed);
  }
  g.fill();
}

// ---- Bodies. Drawn around their own origin on the ground, facing right, in px of a 1200 x 544 canvas.

/** Adds a limb through `joints` ([x, y, half its thickness]) to the current path. */
function limb(g, ...joints) {
  joints.forEach(([x, y, r], i) => {
    g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU);
    if (!i) return;
    const [px, py, pr] = joints[i - 1];
    const long = Math.hypot(x - px, y - py) || 1;
    const [nx, ny] = [-(y - py) / long, (x - px) / long];
    g.moveTo(px - nx * pr, py - ny * pr); g.lineTo(x - nx * r, y - ny * r); g.lineTo(x + nx * r, y + ny * r); g.lineTo(px + nx * pr, py + ny * pr);
    g.closePath();
  });
}

/** Where an elbow or knee is. `way` 1 or -1 picks the side it bends to. -> [joint x, joint y, end x, end y] */
function reach(x, y, tx, ty, a, b, way) {
  const far = Math.max(1, Math.hypot(tx - x, ty - y));
  const d = clamp(far, Math.abs(a - b) + 0.5, a + b - 0.5);
  const [ux, uy] = [(tx - x) / far, (ty - y) / far];
  const along = (d * d + a * a - b * b) / (2 * d);
  const off = way * Math.sqrt(Math.max(0, a * a - along * along));
  return [x + ux * along - uy * off, y + uy * along + ux * off, x + ux * d, y + uy * d];
}

/** Cloth, skin and fur: dark on the side of the night, warm on the side of the fire. */
function lit(g, light, base, from, to, warmth) {
  const fill = g.createLinearGradient(from, 0, to, 0);
  const shade = mix(base, light.near, 0.66);
  fill.addColorStop(0, css(shade));
  fill.addColorStop(0.45, css(mix(shade, base, 0.45 * warmth)));
  fill.addColorStop(1, css(mix(base, FLAME, 0.42 * warmth)));
  return fill;
}

const RUST = [172, 74, 52];
const DENIM = [62, 78, 108];
const SKIN = [222, 164, 126];
const WOOL = [218, 168, 92];
const BOOT = [92, 66, 50];
const WOOD = [112, 78, 56];

function drawStick(g, x, y, angle, fill) {
  g.fillStyle = fill;
  g.beginPath();
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  limb(g, [x - c * 6, y - s * 6, 1.9], [x + c * 32, y + s * 32, 1.3]);
  limb(g, [x + c * 16, y + s * 16, 1.1], [x + c * 23 + s * 6, y + s * 23 - c * 6, 0.7]);
  g.fill();
}

function drawPerson(g, t, light, warmth) {
  const sip = during(t, 4, 5.2, 6.2, 7.4) + during(t, 16.6, 17.8, 18.8, 20);
  const grab = during(t, 8, 9.1, 9.3, 10.2); // down to the pile of wood
  const give = during(t, 9.3, 10.3, 10.8, 12.4); // over to the fire
  const lean = 0.17 + 0.012 * Math.sin(t * 1.5) + 0.62 * Math.max(grab, give) - 0.05 * sip;
  const hip = [0, -33];
  // `up` along the back and `out` to the front, from the hip.
  const on = (up, out) => [hip[0] + up * Math.sin(lean) + out * Math.cos(lean), hip[1] - up * Math.cos(lean) + out * Math.sin(lean)];
  const shoulder = on(37, 1);
  const mouth = on(54, 14);
  const cloth = (base) => lit(g, light, base, -16, 46, warmth);

  // The arm and leg on the far side.
  const mug = [lerp(33, mouth[0] + 7, sip), lerp(-49, mouth[1] + 5, sip)];
  const farArm = reach(shoulder[0] + 2, shoulder[1] + 1, mug[0] - 3, mug[1] + 2, 21, 20, 1);
  const farLeg = reach(3, -34, 50, -6, 32, 31, -1);
  g.fillStyle = cloth(mix(DENIM, light.near, 0.35));
  g.beginPath(); limb(g, [3, -34, 8], [farLeg[0], farLeg[1], 6.2], [farLeg[2], farLeg[3], 4.2]); g.fill();
  drawBoot(g, farLeg[2], farLeg[3], cloth(mix(BOOT, light.near, 0.3)));

  // The leg on the near side, then the coat over it.
  const leg = reach(1, -33, 38, -6, 32, 31, -1);
  g.fillStyle = cloth(DENIM);
  g.beginPath(); limb(g, [0, -34, 9.5], [leg[0], leg[1], 7], [leg[2], leg[3], 4.6]); g.fill();
  drawBoot(g, leg[2], leg[3], cloth(BOOT));

  g.save();
  g.translate(...on(54, 4));
  g.rotate(lean * 0.35 + 0.1 * Math.max(grab, give) - 0.2 * sip + 0.03 * Math.sin(t * 0.8));
  drawHead(g, light, warmth);
  g.restore();

  g.fillStyle = cloth(mix(RUST, light.near, 0.35));
  g.beginPath(); limb(g, [shoulder[0] + 2, shoulder[1] + 1, 5.5], [farArm[0], farArm[1], 4.8], [farArm[2], farArm[3], 3.6]); g.fill();
  drawMug(g, mug, sip, t, light, warmth, 1 - Math.max(grab, give));

  g.fillStyle = cloth(RUST);
  g.beginPath();
  g.moveTo(-9, -23);
  g.bezierCurveTo(...on(8, -13), ...on(28, -15), ...on(42, -7));
  g.quadraticCurveTo(...on(46, -1), ...on(44, 7));
  g.bezierCurveTo(...on(34, 13), ...on(16, 13), 15, -36);
  g.quadraticCurveTo(12, -25, -2, -22);
  g.closePath();
  g.fill();
  g.beginPath(); limb(g, [...on(44, -4), 4.5], [...on(45, 5), 4]); g.fill(); // hood, lying on the neck

  // The arm on the near side, with the stick while it is carried.
  const base = [27, -43];
  const pile = [45, -13];
  const over = [70, -40];
  const hand = [0, 1].map((k) => lerp(lerp(base[k], pile[k], grab), over[k], give));
  const arm = reach(...shoulder, ...hand, 22, 21, 1);
  if (t > 9.2 && t < PUT) drawStick(g, arm[2], arm[3], lerp(0, 0.35, smooth(9.8, PUT, t)), cloth(WOOD));
  g.fillStyle = cloth(SKIN);
  g.beginPath(); limb(g, [arm[2], arm[3], 3.6], [arm[2] + 4, arm[3] + 1, 2.6]); g.fill();
  g.fillStyle = lit(g, light, mix(RUST, [255, 200, 150], 0.08), -10, 52, warmth);
  g.beginPath(); limb(g, [shoulder[0], shoulder[1] + 1, 6.8], [arm[0], arm[1], 5.4], [arm[2], arm[3], 4]); g.fill();
}

function drawBoot(g, x, y, fill) {
  g.fillStyle = fill;
  g.beginPath();
  g.moveTo(x - 5, y - 6); g.lineTo(x + 4.5, y - 6);
  g.quadraticCurveTo(x + 5, y - 1, x + 11, y); g.quadraticCurveTo(x + 15, y + 2, x + 14, y + 6);
  g.lineTo(x - 5.5, y + 6); g.closePath();
  g.fill();
}

function drawHead(g, light, warmth) {
  g.fillStyle = lit(g, light, SKIN, -9, 9, warmth);
  g.beginPath();
  g.moveTo(-6, 12); g.lineTo(-7, 0); g.lineTo(7.5, -5);
  g.lineTo(8.2, -1.5); g.lineTo(11, 2.2); g.lineTo(8.6, 3.4); // brow and nose
  g.lineTo(9, 5.4); g.lineTo(8.2, 6.6); g.quadraticCurveTo(8.6, 10, 5, 10.2); // lips and chin
  g.quadraticCurveTo(1.5, 10, 1.5, 13); g.closePath();
  g.fill();
  g.fillStyle = lit(g, light, [96, 60, 44], -12, 10, warmth); // hair, below the hat
  g.beginPath();
  g.moveTo(1.5, -4); g.quadraticCurveTo(2.5, 3, 0, 5); g.quadraticCurveTo(-1, 13, -7, 14.5); g.quadraticCurveTo(-12, 7, -9.5, -4); g.closePath();
  g.fill();
  g.fillStyle = lit(g, light, WOOL, -11, 10, warmth);
  g.beginPath();
  g.moveTo(-10.5, -1); g.bezierCurveTo(-14, -17, 8, -19, 9, -5); g.closePath();
  g.fill();
  g.beginPath(); limb(g, [-9.4, -1.4, 2.3], [8, -4.8, 2.1]); g.fill();
}

function drawMug(g, [x, y], sip, t, light, warmth, steam) {
  g.save();
  g.translate(x, y);
  g.strokeStyle = css([230, 235, 240], steam * (0.16 + 0.06 * Math.sin(t * 2)));
  g.lineWidth = 1.6; g.lineCap = 'round';
  g.beginPath(); g.moveTo(1, -8); g.bezierCurveTo(4 + Math.sin(t * 1.4) * 2, -13, -2 + Math.sin(t * 1.4 + 1) * 3, -17, 2 + Math.sin(t * 1.4 + 2) * 3, -24); g.stroke();
  g.rotate(-0.55 * sip);
  g.fillStyle = lit(g, light, [214, 220, 214], -8, 6, warmth);
  g.beginPath(); g.roundRect(-4, -5.5, 9, 10, [0.8, 0.8, 2, 2]); g.fill();
  g.fillStyle = lit(g, light, SKIN, -12, 6, warmth);
  g.beginPath(); limb(g, [-4, 2, 3.2], [0.5, 0.5, 2.2]); g.fill();
  g.restore();
}

const FUR = [196, 128, 70];

function drawDog(g, t, light, warmth) {
  const up = during(t, 13.6, 14.6, 18.2, 19.6);
  const wag = during(t, 14.6, 15.2, 17.4, 18.4);
  const breath = Math.sin(t * 1.9) * 0.7;
  const fur = lit(g, light, FUR, -44, 40, warmth);
  const dark = lit(g, light, mix(FUR, light.near, 0.4), -44, 40, warmth);

  // The tail thumps on the ground.
  const beat = Math.sin(t * 11) * wag;
  g.fillStyle = dark;
  g.beginPath();
  limb(g, [-29, -8, 3.4], [-39, -6 - 5 * wag - beat * 2, 3.4], [-48, -4.5 - 11 * wag - beat * 5, 3], [-56, -3.5 - 15 * wag - beat * 8, 1.4]);
  g.fill();

  const neck = [14, lerp(-14.5, -17, up)];
  const head = [lerp(33, 27, up), lerp(-8.5, -36, up)];
  g.beginPath(); limb(g, [13, -4, 4], [31, -2.6, 2.8], [38, -2.4, 2.4]); g.fill(); // far foreleg
  g.fillStyle = fur;
  g.beginPath();
  g.moveTo(-29, 0);
  g.bezierCurveTo(-37, -7, -33, -21, -21, -22 - breath * 0.4);
  g.bezierCurveTo(-10, -21.5 - breath, 0, -24 - breath, 9, -24.5 - breath * 0.6);
  g.bezierCurveTo(20, -24.5, lerp(33, 26, up), -14, 21, 0);
  g.closePath();
  g.fill();
  g.beginPath(); limb(g, [neck[0], neck[1], 9.4], [head[0] - lerp(8, 3, up), head[1] + lerp(-1, 7, up), 6]); g.fill();
  // Haunch and hind foot, set off by a darker line.
  g.fillStyle = dark;
  g.beginPath(); g.ellipse(-18.7, -10.6, 12.2, 9.6, -0.4, -0.9, 1.5); g.fill();
  g.fillStyle = fur;
  g.beginPath(); g.ellipse(-20, -10.4, 11.9, 9.5, -0.4, 0, TAU); g.fill();
  g.beginPath(); limb(g, [-22, -2.8, 2.8], [-3, -2.4, 2.4]); g.fill();
  g.beginPath(); limb(g, [15, -8, 5], [21, -3.2, 3.2], [43, -2.5, 2.5]); g.fill();

  g.save();
  g.translate(head[0], head[1]);
  g.scale(1.12, 1.12);
  g.rotate(lerp(0.12, -0.12, up) + 0.05 * Math.sin(t * 0.9) * up);
  g.fillStyle = lit(g, light, FUR, -14, 14, warmth);
  g.beginPath();
  g.moveTo(-8, 4); g.bezierCurveTo(-10, -8, 0, -10, 4, -5.5);
  g.quadraticCurveTo(6, -3, 14, -2.2); g.quadraticCurveTo(17, -1, 16, 1.8);
  g.quadraticCurveTo(12, 4.6, 5, 5); g.quadraticCurveTo(-2, 8, -8, 4);
  g.fill();
  g.fillStyle = css(mix([30, 22, 20], light.near, 0.3));
  g.beginPath(); g.ellipse(15.4, -1.2, 1.9, 1.5, 0.2, 0, TAU); g.fill();
  if (up > 0.35) { g.beginPath(); g.arc(4.2, -2.4, 1.05, 0, TAU); g.fill(); } else g.fillRect(2.6, -2.6, 3.4, 0.8);
  g.fillStyle = lit(g, light, mix(FUR, [70, 40, 26], 0.6), -14, 12, warmth); // ear
  g.beginPath(); g.moveTo(-5, -7); g.bezierCurveTo(1, -7, 2, 0, -1, 6.5); g.bezierCurveTo(-7, 8, -9, -1, -5, -7); g.fill();
  g.restore();
}

/** `gone` is the ground it has covered, which moves the legs. `alert` 0..1 lifts the head and sets all four feet down. */
function drawDeer(g, gone, alert, t, body, shade, pale) {
  const cycle = 74;
  const leg = (x, y, phase, hind) => {
    const p = (((gone / cycle + phase) % 1) + 1) % 1;
    const swing = clamp((p - 0.62) / 0.38);
    const step = p < 0.62 ? 23 - p / 0.62 * 46 : -23 + 46 * smooth(0, 1, swing);
    const fx = x + (hind ? -4 : 1) + lerp(step, phase < 0.4 ? 7 : -5, alert);
    const fy = -3 - 11 * Math.sin(swing * Math.PI) * (1 - alert);
    // Forelegs bend forward at the knee, hind legs back at the hock.
    const [kx, ky, ex, ey] = reach(x, y, fx, fy, hind ? 37 : 31, hind ? 36 : 32, hind ? 1 : -1);
    limb(g, [x, y, hind ? 11 : 8], [kx, ky, 3.4], [ex, ey, 2.1], [ex + 2, ey + 1.5, 2.4]);
  };
  g.fillStyle = css(shade);
  g.beginPath(); leg(25, -64, 0.5, false); leg(-31, -72, 0.25, true); g.fill();
  g.fillStyle = css(body);
  g.beginPath(); leg(28, -64, 0, false); leg(-29, -72, 0.75, true); g.fill();
  g.beginPath();
  g.moveTo(-41, -86);
  g.bezierCurveTo(-34, -102, -14, -96, 4, -97);
  g.bezierCurveTo(18, -98, 26, -104, 34, -98);
  g.bezierCurveTo(44, -86, 42, -62, 28, -57);
  g.bezierCurveTo(8, -54, -8, -62, -22, -62);
  g.bezierCurveTo(-36, -58, -46, -70, -41, -86);
  g.fill();
  const head = [lerp(65, 57, alert), lerp(-121, -141, alert) + Math.sin(gone / cycle * TAU * 2) * 1.2];
  g.beginPath(); limb(g, [26, -84, 14.5], [43, lerp(-105, -110, alert), 9], [head[0] - 3, head[1] + 2, 5.6]); g.fill();
  g.fillStyle = css(pale);
  g.beginPath(); g.ellipse(-42, -83, 3.4, 8.5, 0.35 + 0.1 * Math.sin(t * 5) * alert, 0, TAU); g.fill();
  g.save();
  g.translate(...head);
  g.rotate(lerp(0.42, 0.16, alert));
  g.strokeStyle = css(shade); g.lineWidth = 2.3; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); // antlers
  for (const x of [-5, 0]) {
    g.moveTo(x, -6); g.bezierCurveTo(x - 14, -14, x - 14, -28, x - 2, -36);
    g.moveTo(x - 9.5, -17); g.lineTo(x - 1, -24);
    g.moveTo(x - 3, -9); g.lineTo(x + 5, -14);
  }
  g.stroke();
  g.fillStyle = css(body);
  g.beginPath();
  g.moveTo(-8, 4); g.bezierCurveTo(-9, -8, 2, -9, 8, -5); g.lineTo(20, -1.6); g.quadraticCurveTo(24, 1, 20.5, 4.6); g.lineTo(8, 6.5); g.closePath();
  g.moveTo(-3, -5); g.quadraticCurveTo(-10, -13 - alert * 3, -19, -11 - alert * 3); g.quadraticCurveTo(-15, -3, -6, -1); g.closePath();
  g.fill();
  g.restore();
}

// ---- The camp

function drawTent(g, t, light) {
  const lamp = 0.9 + 0.1 * noise(t * 0.8, 5);
  const wind = Math.sin(t * 0.9) * 1.2;
  const night = mix(light.near, light.haze, 0.25);
  const glow = (c, k) => css(mix(night, c, k * lamp));
  const halo = g.createRadialGradient(96, -40, 10, 96, -40, 200);
  halo.addColorStop(0, css(FLAME, 0.26 * lamp)); halo.addColorStop(1, css(FLAME, 0));
  g.fillStyle = halo;
  g.fillRect(-104, -240, 400, 400);

  g.strokeStyle = css(mix(light.haze, FLAME, 0.15), 0.7); g.lineWidth = 1;
  g.beginPath(); g.moveTo(44, -88); g.lineTo(-26, 0); g.moveTo(128, -100); g.lineTo(212, 4); g.stroke(); // guy ropes

  const side = g.createRadialGradient(104, -30, 6, 96, -34, 112); // the lamp shines through the cloth
  side.addColorStop(0, glow([255, 196, 104], 0.95)); side.addColorStop(0.45, glow([236, 138, 66], 0.82)); side.addColorStop(1, glow([150, 70, 52], 0.6));
  g.fillStyle = side;
  g.beginPath();
  g.moveTo(0, 0); g.quadraticCurveTo(28, -40, 44, -88);
  g.quadraticCurveTo(86, -88 + wind, 128, -100); g.quadraticCurveTo(110, -44, 84, 2); g.closePath();
  g.fill();
  g.strokeStyle = glow([120, 54, 40], 0.7); g.lineWidth = 1.3;
  g.beginPath(); g.moveTo(84, -91 + wind * 0.5); g.quadraticCurveTo(66, -42, 41, 1); g.stroke();

  g.fillStyle = glow([226, 118, 58], 0.85); // the front
  g.beginPath(); g.moveTo(128, -100); g.quadraticCurveTo(110, -44, 84, 2); g.lineTo(180, 4); g.quadraticCurveTo(148, -46, 128, -100); g.fill();
  const inside = g.createRadialGradient(131, -38, 3, 131, -34, 60);
  inside.addColorStop(0, glow([255, 240, 190], 1)); inside.addColorStop(0.35, glow([255, 208, 124], 0.98)); inside.addColorStop(1, glow([240, 150, 74], 0.9));
  g.fillStyle = inside;
  g.beginPath(); g.moveTo(128, -84); g.quadraticCurveTo(121, -36, 107, 2.6); g.lineTo(157, 3.6); g.quadraticCurveTo(140, -40, 128, -84); g.fill();
  g.fillStyle = glow([176, 82, 46], 0.85); // the door, tied back
  g.beginPath(); g.moveTo(128, -84); g.quadraticCurveTo(152, -44, 150, -26); g.quadraticCurveTo(156, -10, 168 + wind, 3.8); g.lineTo(157, 3.6); g.quadraticCurveTo(140, -40, 128, -84); g.fill();
  g.fillStyle = glow([120, 58, 48], 0.75); // bedding
  g.beginPath(); g.moveTo(108, 2.6); g.quadraticCurveTo(112, -9, 124, -8); g.quadraticCurveTo(146, -9, 151, 3.5); g.fill();
  g.strokeStyle = css(mix(light.near, WOOD, 0.5)); g.lineWidth = 2.4;
  g.beginPath(); g.moveTo(128, -106); g.lineTo(128, -98); g.stroke();
}

/** Tongues of flame in three colours, one inside the other, each tongue with a rhythm of its own. */
function drawFlames(g, t, power) {
  const layers = [[[238, 92, 40], 1, 5, 0.85], [[255, 156, 54], 0.74, 4, 0.95], [[255, 226, 138], 0.46, 3, 1]];
  layers.forEach(([color, size, count, alpha], k) => {
    g.fillStyle = css(color, alpha);
    g.beginPath();
    for (let i = 0; i < count; i++) {
      const across = count > 1 ? i / (count - 1) * 2 - 1 : 0;
      const beat = noise(t * 3.4 + i * 9.7, k + 50);
      const tall = 50 * size * power * (1 - 0.5 * across * across) * (0.62 + 0.62 * beat);
      const wide = 9.5 * size * (0.9 + 0.2 * power);
      const x = across * 15 * size;
      const tip = x * 0.55 + (noise(t * 2.3 + i * 5, k + 70) - 0.5) * 17 * size;
      g.moveTo(x - wide, -5);
      g.bezierCurveTo(x - wide * 1.25, -tall * 0.42, tip + 2, -tall * 0.55, tip, -5 - tall);
      g.bezierCurveTo(tip + wide * 0.7, -tall * 0.62, x + wide * 1.35, -tall * 0.4, x + wide, -5);
      g.quadraticCurveTo(x, 1, x - wide, -5);
    }
    g.fill();
  });
}

function drawSmoke(g, t, light, tall) {
  const fade = g.createLinearGradient(0, -50, 0, -tall);
  const pale = mix(light.haze, [190, 200, 210], 0.4);
  fade.addColorStop(0, css(pale, 0)); fade.addColorStop(0.2, css(pale, 0.2)); fade.addColorStop(1, css(pale, 0));
  g.fillStyle = fade;
  g.beginPath();
  const steps = 22;
  const edge = (i, side) => {
    const p = i / steps;
    const x = 26 * p + p * (16 * Math.sin(p * 7 - t * 0.9) + 8 * Math.sin(p * 13 - t * 1.4));
    g.lineTo(x + side * (2 + 15 * p) * (0.75 + 0.25 * Math.sin(p * 9 - t * 1.1 + side)), -50 - p * (tall - 50));
  };
  for (let i = 0; i <= steps; i++) edge(i, -1);
  for (let i = steps; i >= 0; i--) edge(i, 1);
  g.fill();
}

/** A few glowing specks, drawn as short strokes along their way up. */
function drawSparks(g, t, burst) {
  g.lineCap = 'round'; g.lineWidth = 1.3;
  for (let i = 0; i < 8; i++) {
    const life = 2.1 + hash(i, 81) * 1.4;
    const round = t / life + hash(i, 82);
    const p = round % 1;
    const n = Math.floor(round);
    const strength = i < 3 ? 0.8 : burst;
    if (strength < 0.05) continue;
    const at = (q) => [(hash(n, i + 90) - 0.5) * 18 + Math.sin(q * 6 + i * 2) * 10 * q + 20 * q, -38 - q * (75 + 60 * hash(n, i + 91))];
    g.strokeStyle = css([255, 186, 96], strength * smooth(0, 0.12, p) * (1 - p) ** 1.2);
    g.beginPath(); g.moveTo(...at(p)); g.lineTo(...at(p + 0.022)); g.stroke();
  }
}

function drawFireplace(g, t, light, warmth, power) {
  const stone = (x, y, r) => {
    g.fillStyle = css(mix(mix(light.near, light.haze, 0.45), FLAME, 0.12 * warmth));
    g.beginPath(); g.ellipse(x, y, r, r * 0.66, 0, Math.PI, 0); g.quadraticCurveTo(x, y + r * 0.7, x - r, y); g.fill();
  };
  for (const [x, r] of [[-21, 6], [-9, 6], [5, 5.5], [18, 6.5]]) stone(x, -5, r);
  const wood = (a, b, r) => {
    g.fillStyle = css(mix(mix(WOOD, light.near, 0.55), FLAME, 0.16 * warmth));
    g.beginPath(); limb(g, [...a, r], [...b, r * 0.8]); g.fill();
  };
  wood([-20, -2], [12, -17], 4);
  if (t >= PUT) { // it falls the last bit, then burns with the rest
    const p = smooth(PUT, PUT + 0.35, t);
    drawStick(g, lerp(-28, -21, p), lerp(-40, -13, p), lerp(0.35, 0.1, p), css(mix(WOOD, FLAME, 0.3)));
  }
  drawFlames(g, t, power);
  wood([21, -2], [-12, -15], 4.4);
  g.fillStyle = css([255, 150, 70], 0.75);
  g.beginPath(); g.ellipse(0, -3, 14, 3, 0, 0, TAU); g.fill();
  for (const [x, r] of [[-26, 7], [-13, 6.4], [0, 7.4], [14, 6.4], [27, 7]]) stone(x, 3, r);
}

export function draw(g, w, h, t, light, lap) {
  const z = zoomFor(h);
  const { near, haze } = light;
  const fx = w * FIRE_AT;
  const floor = h * 0.9;
  const c = z * 1.2; // the camp is nearer than the forest
  const burst = during(t, PUT + 0.1, PUT + 0.9, PUT + 1.4, PUT + 4);
  const warmth = 0.86 + 0.14 * noise(t * 2.6, 44) + 0.16 * burst;
  const put = (x, y, size, paint) => { g.save(); g.translate(x, y); g.scale(size, size); paint(); g.restore(); };

  drawAurora(g, w, h, t, lap);
  drawRidge(g, w, h, 0.60, 0.26, 250, 4 + lap * 7, mix(haze, near, 0.10), haze);
  drawRidge(g, w, h, 0.68, 0.16, 330, 5 + lap * 7, mix(haze, near, 0.26), mix(haze, near, 0.02));

  // The forest stands back around the clearing and closes in towards the edges.
  const gap = (x) => 1 - Math.exp(-(((x - 0.56) / 0.2) ** 2));
  drawFirs(g, w, z, t, h * 0.84, 21, 145, 11, mix(haze, near, 0.3), (x) => 0.55 + 0.45 * gap(x));
  const mist = g.createLinearGradient(0, h * 0.62, 0, h * 0.84);
  mist.addColorStop(0, css(haze, 0)); mist.addColorStop(1, css(mix(haze, light.low, 0.4), 0.75));
  g.fillStyle = mist;
  g.fillRect(0, h * 0.62, w, h * 0.22);
  const dim = mix(haze, near, 0.62);
  drawFirs(g, w, z, t, h * 0.835, 37, 190, 17, mix(haze, near, 0.42), (x) => (x > 0.3 && x < 0.69) || (x > 0.8 && x < 0.93) ? 0 : 0.6 + 0.4 * gap(x));

  // A stag crosses an opening on the right, stops to look at the fire, and goes on into the trees.
  const way = lerp(0, 105, smooth(11.8, 14.6, t)) + lerp(0, 175, smooth(16.8, 23.4, t));
  if (t > 11.5) {
    const size = 0.6;
    const start = w * 0.955;
    put(start - way * w / 1200, h * 0.832, size * z, () => {
      g.scale(-1, 1);
      drawDeer(g, way * w / 1200 / size / z, during(t, 13.7, 14.6, 16.8, 17.8), t, mix(haze, near, 0.72), mix(haze, near, 0.6), mix(light.low, [220, 225, 225], 0.35));
    });
  }
  drawFirs(g, w, z, t, h * 0.835, 47, 235, 23, dim, (x) => (x > 0.33 && x < 0.755) || (x > 0.81 && x < 0.925) ? 0 : 0.6 + 0.4 * gap(x));

  // The clearing, and the light of the fire on it.
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w + 12; x += 12) g.lineTo(x, h * (0.832 + 0.012 * Math.sin(x / w * 7 + 1) * gap(x / w)) - 2.5 * z * noise(x / z / 9, 61));
  g.lineTo(w + 12, h);
  const ground = g.createLinearGradient(0, h * 0.82, 0, h);
  ground.addColorStop(0, css(mix(haze, near, 0.6))); ground.addColorStop(1, css(mix(haze, near, 0.95)));
  g.fillStyle = ground;
  g.fill();
  const circle = (x, y, r, flat, strength) => {
    g.save();
    g.translate(x, y); g.scale(1, flat);
    const pool = g.createRadialGradient(0, 0, 0, 0, 0, r);
    pool.addColorStop(0, css(FLAME, strength)); pool.addColorStop(0.35, css([240, 130, 64], strength * 0.45)); pool.addColorStop(1, css([220, 100, 60], 0));
    g.fillStyle = pool;
    g.fillRect(-r, -r, r * 2, r * 2);
    g.restore();
  };
  circle(fx, floor + 2 * c, 270 * c * (0.94 + 0.06 * warmth), 0.17, 0.62 * warmth);
  circle(fx, floor - 34 * c, 190 * c, 1, 0.24 * warmth);

  put(fx - 418 * c, floor - 14 * c, 1.06 * c, () => drawTent(g, t, light));

  const seat = fx - 100 * c;
  // Shadows point away from the fire.
  g.fillStyle = css(near, 0.5);
  g.beginPath(); g.ellipse(seat - 34 * c, floor + 3 * c, 86 * c, 6 * c, 0, 0, TAU); g.fill();
  put(fx, floor, c, () => drawSmoke(g, t, light, floor / c * 0.8));
  put(seat, floor, c, () => { // the log, seen from its end
    g.fillStyle = css(mix(mix(WOOD, near, 0.6), FLAME, 0.08));
    g.beginPath(); limb(g, [-10, -14, 12], [0, -12, 13]); g.fill();
    g.fillStyle = lit(g, light, [176, 128, 88], -14, 16, warmth * 0.8);
    g.beginPath(); g.arc(0, -12, 11, 0, TAU); g.fill();
    g.strokeStyle = css(mix(WOOD, near, 0.35), 0.6); g.lineWidth = 0.9;
    g.beginPath(); g.arc(-0.5, -12, 7.4, 0, TAU); g.moveTo(3, -12); g.arc(-0.5, -12, 3.6, 0, TAU); g.stroke();
  });
  put(seat, floor, c, () => drawPerson(g, t, light, warmth));
  put(seat, floor + 7 * c, c, () => { // firewood within reach
    const count = t < 9.2 ? 4 : 3;
    for (let i = 0; i < count; i++) drawStick(g, 42 + [0, 6, -1, 3][i], [-2, -4, -7, -11][i], [0.02, -0.04, 0.05, 0][i], lit(g, light, WOOD, 20, 80, warmth));
  });
  put(fx, floor, c, () => {
    drawFireplace(g, t, light, warmth, 1 + 0.4 * burst);
    drawSparks(g, t, burst);
  });
  put(seat - 66 * c, floor + 7 * c, 1.05 * c, () => drawDog(g, t, light, warmth));

  // Dark firs up close frame the camp.
  const front = mix(haze, near, 0.93);
  drawFirs(g, w, z, t, h * 1.02, 88, 430, 37, front, (x) => (x > 0.13 && x < 0.965 ? 0 : 1));
  g.fillStyle = css(front);
  g.beginPath();
  g.moveTo(0, h);
  for (let x = 0; x <= w + 6; x += 6) g.lineTo(x, h * (0.985 - 0.035 * gap(x / w)) - 5 * z * noise(x / z / 5, 63));
  g.lineTo(w + 6, h);
  g.fill();
}
