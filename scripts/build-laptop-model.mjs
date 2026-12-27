// Builds the Acer Aspire 7 laptop used on the landing page and in its teardown.
//
//   node scripts/build-laptop-model.mjs
//
// Measured from the six-view reference drawing, scaled to the real 363.4 x 254.5 mm
// body. Millimetres: +X right, +Y up, +Z towards the person typing; feet at y = 0.
//
// The teardown relies on two nodes: Aspire7_LidPivot (rotated to open and close) and
// Part_BottomPanel (taken off to show the internals).

import * as THREE from "three";
import sharp from "sharp";
import {
  Part, block, box, circle, extrude, loft, mapFromAbove, plan, planRect, roundedPolygon,
  roundedRect, slab, smoothNormals, standard, strokeShape, writeGlb,
} from "./lib/model-kit.mjs";
import { BAY_CEILING, LEFT_PORTS, RIGHT_PORTS } from "./lib/laptop-layout.mjs";

const OUT = "public/models/web/acer-aspire7.glb";

const W = 181.7; // half width
const FRONT = 127.2;
const BACK = -113;
const DECK = 17; // height of the palm rest
const FLOOR = 3; // underside
const WALL = 2;

const M = {
  chassis: standard("Aspire7_CharcoalChassis", 0x1f2023, 0.6),
  side: standard("Aspire7_SideWall", 0x5e6168, 0.45, 0.15),
  edge: standard("Aspire7_ChamferEdge", 0x5c5f65, 0.34, 0.6),
  inner: standard("Aspire7_InnerPlastic", 0x17181a, 0.8),
  dark: standard("Aspire7_DarkCavity", 0x070708, 0.9),
  keys: standard("Aspire7_KeyboardKeysMat", 0xa8a8a8, 0.68, 0, { texture: "keyboard" }),
  touchpad: standard("Aspire7_Touchpad", 0x17181a, 0.68),
  sensor: standard("Aspire7_FingerprintSensor", 0x0c0d0f, 0.3),
  lid: standard("Aspire7_CharcoalAluminumLid", 0x232427, 0.55),
  bezel: standard("Aspire7_ScreenBezelMat", 0x1a1b1d, 0.62),
  screen: standard("Aspire7_FHD_Display", 0xffffff, 0.24, 0, { texture: "screen" }),
  webcam: standard("Aspire7_WebcamGlass", 0x050608, 0.1),
  hinge: standard("Aspire7_HingeBar", 0x4a4c51, 0.42, 0.7),
  silver: standard("Aspire7_LogoSilver", 0xc9ccd1, 0.3, 0.75),
  portMetal: standard("Aspire7_PortMetal", 0x9b9ea4, 0.36, 0.85),
  usbBlue: standard("Aspire7_USB3Blue", 0x1583d8, 0.5),
  ledBlue: standard("Aspire7_StatusLEDBlue", 0x38bdf8, 0.4),
  ledAmber: standard("Aspire7_StatusLEDAmber", 0xf59e0b, 0.4),
  rubber: standard("Aspire7_RubberFeet", 0x101113, 0.92),
  brass: standard("Aspire7_BrassPost", 0xc2a15c, 0.4, 0.8),
  steel: standard("Aspire7_HingeSteel", 0xa7a8a6, 0.45, 0.8),
};

const laptop = new Part("Acer_Aspire7_Root");

// ------------------------------------------------------------ base and bottom

/** The underside is flat, then sweeps up to a thin front edge. */
const bottomAt = (z) => FLOOR + 8.2 * Math.max((z - 96) / 31.2, 0) ** 2;
/** Where the bottom cover meets the side walls. */
const seamAt = (z) => bottomAt(z) + 2.2;

/** Points around the base, inset by `d`, at the height given by `y` (a number or y(z)). */
function outline(d, y, radius = 9) {
  const [w, front, back] = [W - d, FRONT - d, BACK + d];
  const r = Math.max(radius - d, 0.4);
  const half = [];
  for (let i = 0; i <= 8; i++) {
    const a = (i / 8) * (Math.PI / 2);
    half.push([w - r + Math.sin(a) * r, front - r + Math.cos(a) * r]);
  }
  const length = front - back - r * 1.4;
  for (let i = 1; i < 30; i++) half.push([w, front - r - length * (i / 30) ** 1.5]);
  const rr = r * 0.4;
  for (let i = 0; i <= 4; i++) {
    const a = (i / 4) * (Math.PI / 2);
    half.push([w - rr + Math.cos(a) * rr, back + rr - Math.sin(a) * rr]);
  }
  const all = [...half, ...half.map(([x, z]) => [-x, z]).reverse()];
  return all.map(([x, z]) => [x, typeof y === "function" ? y(z) : y, z]);
}

/** Closes an outline with strips running left to right, so it can follow the curved underside. */
function fill(ring, up) {
  const n = ring.length;
  const index = [];
  for (let i = 0; i < n / 2 - 1; i++) {
    const [r0, r1, l0, l1] = [i, i + 1, n - 1 - i, n - 2 - i];
    if (up) index.push(r0, r1, l0, r1, l1, l0);
    else index.push(r0, l0, r1, r1, l0, l1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(ring.flat(), 3));
  geo.setIndex(index);
  return smoothNormals(geo, 40);
}

const base = laptop.child("Aspire7_Base");
base.add(M.side, loft([outline(0, seamAt), outline(0, DECK - 0.9)]));
base.add(M.edge, loft([outline(0, DECK - 0.9), outline(0.9, DECK)], 20));
// Inside of the shell: lip, walls and the underside of the deck
base.add(M.inner, loft([outline(WALL, BAY_CEILING), outline(WALL, seamAt), outline(0, seamAt)], 30));
base.add(M.inner, fill(outline(WALL, BAY_CEILING), false));

// Deck plate with openings for the keyboard and touchpad, measured off the top view
const px = (cx) => (cx - 748) * 0.2753;
const pz = (cy) => FRONT - (978 - cy) * 0.2753;
const rectFrom = (x0, y0, x1, y1) => [(px(x0) + px(x1)) / 2, (pz(y0) + pz(y1)) / 2, px(x1) - px(x0), pz(y1) - pz(y0)];

const WELL = rectFrom(110, 195, 1386, 600);
const PAD = rectFrom(382, 645, 771, 933);
const WELL_FLOOR = 15.5;

const deck = plan(outline(0.9, 0).map(([x, , z]) => [x, z]));
deck.holes.push(planRect(...WELL, 6), planRect(PAD[0], PAD[1], PAD[2] + 0.7, PAD[3] + 0.7, 3.4));
base.add(M.chassis, slab(deck, WELL_FLOOR, DECK));

base.add(M.dark, block(PAD[0], PAD[1], PAD[2] + 2, PAD[3] + 2, 15.2, 16));
base.add(M.touchpad, slab(planRect(...PAD, 3.1), 15.8, DECK - 0.12, 0.15));
const sensor = rectFrom(415, 674, 458, 695);
base.add(M.sensor, slab(planRect(...sensor, 0.8), 16.6, DECK - 0.05, 0.05));
// Finger notch for lifting the lid
base.add(M.dark, slab(planRect(0, FRONT - 1.6, 46, 1.2, 0.6), DECK - 0.5, DECK + 0.02));

// ------------------------------------------------------------------ keyboard

const COLUMNS = [[1145, 1195], [1203, 1252], [1262, 1311], [1320, 1368]]; // number pad
const rowOf = (y0, y1, keys) => keys.map(([x0, x1, ...legend]) => ({ x0, x1, y0, y1, legend }));
const evenly = (x0, step, width, legends) => legends.map((l, i) => [x0 + step * i, x0 + step * i + width, ...[l].flat()]);

const KEYS = [
  ...rowOf(215, 247, evenly(130, 59.45, 50.5, [
    "Esc", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
    "PrtSc", "Pause", "Del", "Home", "PgUp", "PgDn", "End", "⏻",
  ])),
  ...rowOf(258, 313, [
    [130, 173, "~", "`"],
    ...evenly(183, 69.2, 57.5, [
      ["!", "1"], ["@", "2"], ["#", "3"], ["$", "4"], ["%", "5"], ["^", "6"], ["&", "7"], ["*", "8"],
      ["(", "9"], [")", "0"], ["_", "-"], ["+", "="],
    ]),
    [1012, 1135, "← Backspace"],
    [...COLUMNS[0], "NumLk"], [...COLUMNS[1], "/"], [...COLUMNS[2], "*"], [...COLUMNS[3], "-"],
  ]),
  ...rowOf(323, 377, [
    [130, 206, "Tab"], ...evenly(217, 69.2, 57.5, [..."QWERTYUIOP", ["{", "["], ["}", "]"]]),
    [1047, 1135, "|", "\\"],
    [...COLUMNS[0], "7", "Home"], [...COLUMNS[1], "8", "↑"], [...COLUMNS[2], "9", "PgUp"],
  ]),
  ...rowOf(387, 440, [
    [130, 223, "Caps Lock"], ...evenly(234, 69.4, 58, [..."ASDFGHJKL", [":", ";"], ['"', "'"]]),
    [995, 1135, "← Enter"],
    [...COLUMNS[0], "4", "←"], [...COLUMNS[1], "5"], [...COLUMNS[2], "6", "→"],
  ]),
  ...rowOf(451, 505, [
    [130, 257, "⇧ Shift"], ...evenly(267, 69.4, 58, [..."ZXCVBNM", ["<", ","], [">", "."], ["?", "/"]]),
    [961, 1135, "⇧ Shift"],
    [...COLUMNS[0], "1", "End"], [...COLUMNS[1], "2", "↓"], [...COLUMNS[2], "3", "PgDn"],
  ]),
  ...rowOf(517, 577, [
    [130, 196, "Ctrl"], [207, 271, "Fn"], [282, 344, "win"], [354, 416, "Alt"], [428, 762],
    [773, 822, "AltGr"], [833, 883, "▤"], [893, 940, "Ctrl"], [951, 1000, "◂"], [1088, 1135, "▸"],
    [1145, 1252, "0", "Ins"], [...COLUMNS[2], ".", "Del"],
  ]),
  ...rowOf(517, 545, [[1009, 1076, "▴"]]),
  ...rowOf(549, 577, [[1009, 1076, "▾"]]),
  ...rowOf(323, 440, [[...COLUMNS[3], "+"]]),
  ...rowOf(451, 577, [[...COLUMNS[3], "Enter"]]),
];

const TEX = 2048;
const PX = TEX / WELL[2];
const wellArea = [WELL[0] - WELL[2] / 2, WELL[1] - WELL[3] / 2, WELL[2], WELL[3]];

/** Key tops and the glow between them share one picture, laid over the whole keyboard. */
async function keyboardTexture() {
  const height = Math.round(WELL[3] * PX);
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const glow = [];
  const tops = [];
  for (const { x0, x1, y0, y1, legend } of KEYS) {
    const [cx, cz, w, d] = rectFrom(x0, y0, x1, y1);
    const [x, y] = [(cx - w / 2 - wellArea[0]) * PX, (cz - d / 2 - wellArea[1]) * PX];
    const [kw, kh] = [w * PX, d * PX];
    glow.push(`<rect x="${x - 2}" y="${y - 2}" width="${kw + 4}" height="${kh + 4}" rx="10"/>`);
    tops.push(`<rect x="${x}" y="${y}" width="${kw}" height="${kh}" rx="8" fill="url(#cap)"/>`);
    const text = (s, tx, ty, size, anchor = "middle") =>
      tops.push(`<text x="${tx}" y="${ty}" font-size="${size}" text-anchor="${anchor}">${esc(s)}</text>`);
    const [a, b] = legend;
    if (a === "win") {
      const s = 9;
      for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        tops.push(`<rect x="${x + kw / 2 - s - 1 + i * (s + 2)}" y="${y + kh / 2 - s - 1 + j * (s + 2)}" width="${s}" height="${s}"/>`);
      }
    } else if (a && b) {
      const letterPair = b.length === 1 && !"↑↓←→".includes(b);
      if (letterPair) {
        text(a, x + 22, y + 34, 25);
        text(b, x + 22, y + kh - 14, 25);
      } else {
        text(a, x + kw / 2, y + kh / 2 - 1, 27);
        text(b, x + kw / 2, y + kh - 13, 16);
      }
    } else if (a?.length === 1 && /[A-Z]/.test(a)) {
      text(a, x + 26, y + 40, 32);
    } else if (a) {
      const size = a.length === 1 ? 28 : y1 - y0 < 40 ? 18 : 19;
      text(a, x + kw / 2, y + kh / 2 + size * 0.36, size);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${TEX}" height="${height}">
    <defs>
      <linearGradient id="cap" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#26282b"/><stop offset="1" stop-color="#1c1d20"/>
      </linearGradient>
      <filter id="soft" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="2.2"/></filter>
    </defs>
    <rect width="100%" height="100%" fill="#101113"/>
    <g fill="none" stroke="#9aa1ab" stroke-width="5" opacity=".75" filter="url(#soft)">${glow.join("")}</g>
    <g fill="#e9ecf0" font-family="Segoe UI, Arial" font-weight="600">${tops.join("")}</g></svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 88 }).toBuffer();
}

const keyboard = laptop.child("Aspire7_Keyboard");
keyboard.add(M.keys, mapFromAbove(
  new THREE.PlaneGeometry(WELL[2], WELL[3]).rotateX(-Math.PI / 2).translate(WELL[0], WELL_FLOOR + 0.05, WELL[1]),
  wellArea
));
for (const { x0, x1, y0, y1 } of KEYS) {
  const [x, z, w, d] = rectFrom(x0, y0, x1, y1);
  const cap = extrude(roundedPolygon([
    [x - w / 2, -z - d / 2], [x + w / 2, -z - d / 2], [x + w / 2, -z + d / 2], [x - w / 2, -z + d / 2],
  ], 1.3), 1.5, 0.22, 3, 1).rotateX(-Math.PI / 2).translate(0, WELL_FLOOR + 0.1, 0);
  keyboard.add(M.keys, mapFromAbove(cap, wellArea));
}

// --------------------------------------------------------------------- ports

/** Turns something drawn facing +Z so it sits on the left (-1) or right (+1) wall. */
const onSide = (geo, side, z, y) => geo.rotateY((side * Math.PI) / 2).translate(side * W, y, z);
const ring = (outer, inner) => {
  outer.holes.push(inner);
  return outer;
};
const PORT_Y = 10.9;

const PORT_BUILDERS = {
  usb(side, z, blue) {
    base.add(M.portMetal, onSide(extrude(ring(roundedRect(14, 6.2, 0.8), roundedRect(12.4, 4.6, 0.3)), 0.35, 0.1, 3, 1), side, z, PORT_Y));
    base.add(M.dark, onSide(box(12.6, 4.8, 0.12, 0, 0, 0.06), side, z, PORT_Y));
    base.add(blue ? M.usbBlue : M.inner, onSide(box(11, 1.9, 0.24, 0, 0.75, 0.12), side, z, PORT_Y));
  },
  usbc(side, z) {
    base.add(M.portMetal, onSide(extrude(ring(roundedRect(9.4, 3.6, 1.75), roundedRect(8.2, 2.4, 1.15)), 0.3, 0.1, 6, 1), side, z, PORT_Y));
    base.add(M.dark, onSide(extrude(roundedRect(8.4, 2.6, 1.25), 0.1, 0, 6), side, z, PORT_Y));
    base.add(M.portMetal, onSide(box(5.6, 0.6, 0.22, 0, 0, 0.11), side, z, PORT_Y));
  },
  hdmi(side, z) {
    const shape = (g) => roundedPolygon([
      [-7.6 - g, 2.6 + g], [-7.6 - g, -0.6], [-5.4 - g / 2, -2.6 - g], [5.4 + g / 2, -2.6 - g], [7.6 + g, -0.6], [7.6 + g, 2.6 + g],
    ], 0.5);
    base.add(M.portMetal, onSide(extrude(ring(shape(0.7), shape(0)), 0.3, 0.1, 3, 1), side, z, PORT_Y));
    base.add(M.dark, onSide(extrude(shape(0.1), 0.1, 0, 3), side, z, PORT_Y));
    base.add(M.inner, onSide(box(11, 1, 0.24, 0, 0.6, 0.12), side, z, PORT_Y));
  },
  ethernet(side, z) {
    base.add(M.inner, onSide(extrude(roundedRect(17, 9.6, 0.6), 0.5, 0.15, 3, 1), side, z, PORT_Y - 0.6));
    base.add(M.dark, onSide(box(11.6, 5.6, 0.12, 0, 0.8, 0.52), side, z, PORT_Y));
    base.add(M.dark, onSide(box(5.4, 2, 0.12, 0, -2.6, 0.52), side, z, PORT_Y));
    for (let i = -3; i <= 3; i++) base.add(M.brass, onSide(box(0.5, 1.6, 0.1, i * 1.25, 2.4, 0.6), side, z, PORT_Y));
  },
  audio(side, z) {
    base.add(M.portMetal, onSide(extrude(ring(circle(0, 0, 2.9), circle(0, 0, 2.1)), 0.35, 0.1, 10, 1), side, z, PORT_Y));
    base.add(M.dark, onSide(extrude(circle(0, 0, 2.2), 0.1, 0, 10), side, z, PORT_Y));
  },
  lock(side, z) {
    base.add(M.portMetal, onSide(extrude(ring(roundedRect(7.6, 4.2, 0.7), roundedRect(6.6, 3.2, 0.4)), 0.25, 0.08, 3, 1), side, z, PORT_Y));
    base.add(M.dark, onSide(box(6.7, 3.3, 0.1, 0, 0, 0.05), side, z, PORT_Y));
  },
};
for (const { kind, z, blue } of LEFT_PORTS) PORT_BUILDERS[kind](-1, z, blue);
for (const { kind, z, blue } of RIGHT_PORTS) PORT_BUILDERS[kind](1, z, blue);

base.add(M.ledBlue, onSide(extrude(circle(0, 0, 0.8), 0.2, 0, 6), -1, 28, PORT_Y));
base.add(M.ledAmber, onSide(extrude(circle(0, 0, 0.8), 0.2, 0, 6), -1, 35, PORT_Y));
base.add(M.dark, onSide(extrude(circle(0, 0, 0.7), 0.1, 0, 6), -1, 42, PORT_Y));
// Exhaust slots beside the fans
for (let i = 0; i < 10; i++) {
  base.add(M.dark, onSide(extrude(roundedRect(4.6, 6.6, 0.7), 0.1, 0, 3), 1, -11.3 - i * 6.15, PORT_Y));
}

// --------------------------------------------------------------- inside shell

// Written in bay coordinates (see laptop-layout.mjs), then turned right way up
const toLaptop = (geo) => geo.rotateZ(Math.PI).translate(0, BAY_CEILING, 0);
const bay = (material, geo) => base.add(material, toLaptop(geo));
const post = (x, z, top = 7.5) => {
  bay(M.brass, new THREE.CylinderGeometry(2.1, 2.1, top, 14).translate(x, top / 2, z));
  bay(M.dark, new THREE.CylinderGeometry(1.1, 1.1, 0.1, 10).translate(x, top + 0.05, z));
  bay(M.inner, new THREE.CylinderGeometry(3.6, 4.2, top - 1, 14).translate(x, (top - 1) / 2, z));
};
for (const [x, z] of [[171, 118], [47, 121], [-52, 121], [-171, 118]]) post(x, z, 3.4);
for (const x of [143, 102, -9, -100, -144]) bay(M.dark, block(x, 122.4, 11, 2.2, 0, 4)); // clips
for (const z of [90, 55, 20]) for (const s of [-1, 1]) bay(M.dark, block(s * 178.4, z, 1.6, 7, 0, 5));
// Hinge mounts in the rear corners
bay(M.steel, slab(plan([[-150, -72], [-177, -72], [-177, -104], [-153, -104]], 2), 0, 4.2, 0.3));
for (const [x, z] of [[-158, -78], [-171, -78], [-155, -92], [-166, -92]]) {
  bay(M.dark, new THREE.CylinderGeometry(1.8, 1.8, 0.4, 14).translate(x, 4.3, z));
}
bay(M.dark, slab(plan([[142, -78], [178, -78], [178, -109], [142, -109]], 3), 0, 6.5, 0.6));
bay(M.steel, slab(plan([[143, -70], [170, -70], [170, -79], [143, -79]], 1), 0, 5.4, 0.3));

// -------------------------------------------------------------- bottom cover

const panel = laptop.child("Part_BottomPanel", { center: true });
panel.add(M.chassis, loft([
  outline(11, bottomAt),
  outline(5, (z) => bottomAt(z) + 0.3),
  outline(2, (z) => bottomAt(z) + 0.95),
  outline(0.5, (z) => bottomAt(z) + 1.75),
  outline(0.15, (z) => seamAt(z) - 0.12),
  outline(1.6, (z) => seamAt(z) - 0.12),
  outline(3, (z) => bottomAt(z) + 1.3),
], 50));
panel.add(M.chassis, fill(outline(11, bottomAt), false));
panel.add(M.inner, fill(outline(3, (z) => bottomAt(z) + 1.3), true));

for (const [cx, cz] of [[48, -45], [115, -42]]) { // intakes under the two fans
  for (let row = -5; row <= 5; row++) {
    const half = Math.sqrt(27 ** 2 - (row * 4.6) ** 2);
    const count = Math.floor((half * 2) / 9.5);
    for (let i = 0; i < count; i++) {
      panel.add(M.dark, block(cx + (i - (count - 1) / 2) * 9.5, cz + row * 4.6, 7.6, 2, FLOOR - 0.06, FLOOR + 0.2));
    }
  }
}
for (const s of [-1, 1]) { // speaker slots on the curved front corners
  for (let i = 0; i < 9; i++) {
    const z = 99;
    panel.add(M.dark, box(2, 0.3, 12, 0, 0, 0).rotateX(-0.1).translate(s * (118 + i * 4.6), bottomAt(z) + 0.1, z));
  }
}
panel.add(M.rubber, slab(planRect(0, -98, 270, 8, 4), 0, FLOOR, 0.7));
for (const s of [-1, 1]) panel.add(M.rubber, slab(planRect(s * 142, 82, 30, 9, 4.5), 0.2, FLOOR, 0.7));
for (const [x, z] of [[-168, -88], [0, -84], [168, -88], [-172, 20], [172, 20], [-60, 30], [60, 30], [-168, 90], [0, 92], [168, 90]]) {
  panel.add(M.dark, new THREE.CylinderGeometry(2.6, 2.6, 0.3, 18).translate(x, FLOOR + 0.05, z));
  panel.add(M.steel, new THREE.CylinderGeometry(1.7, 1.7, 0.3, 14).translate(x, FLOOR, z));
}

// --------------------------------------------------------------------- hinge

const HINGE_Z = -120;
/** Extrudes a side profile of [z, y] points between two x positions. */
const acrossX = (points, x0, x1, radius, bevel = 0.3) =>
  extrude(roundedPolygon(points.map(([z, y]) => [-z, y]), radius), x1 - x0, bevel, 5, 1)
    .rotateY(Math.PI / 2).translate(x0, 0, 0);

const hinge = laptop.child("Aspire7_Hinge");
hinge.add(M.hinge, acrossX([[-113.4, 9], [-114, 18.6], [-116.6, 21.2], [-124.5, 20.4], [-127.2, 16], [-126, 9], [-120, 6]], -154, 154, 1.6));
hinge.add(M.silver, box(307, 0.5, 0.9, 0, 19.95, -115.05)); // bright line along the top edge
hinge.add(M.dark, block(0, -113.3, 300, 1.2, 5, 15));

/** The lettering on the bar, readable from the front. */
const LETTERS = {
  A: [[[0, 0], [1, 2.4], [2, 0]], [[0.45, 0.8], [1.55, 0.8]]],
  S: [[[1.8, 2.1], [0.9, 2.4], [0.2, 1.8], [1, 1.2], [1.8, 0.6], [1.1, 0], [0.1, 0.3]]],
  P: [[[0.1, 0], [0.1, 2.4]], [[0.1, 2.35], [1.3, 2.3], [1.8, 1.75], [1.3, 1.15], [0.1, 1.1]]],
  I: [[[1, 0], [1, 2.4]]],
  R: [[[0.1, 0], [0.1, 2.4]], [[0.1, 2.35], [1.3, 2.3], [1.8, 1.75], [1.3, 1.15], [0.1, 1.1]], [[0.9, 1.1], [1.9, 0]]],
  E: [[[1.8, 2.4], [0.1, 2.4], [0.1, 0], [1.8, 0]], [[0.1, 1.2], [1.5, 1.2]]],
};
[..."ASPIRE"].forEach((letter, i) => {
  for (const stroke of LETTERS[letter]) {
    const smooth = letter === "S" || stroke.length > 4;
    const lines = smooth ? [stroke] : stroke.slice(1).map((p, k) => [stroke[k], p]);
    for (const line of lines) {
      const geo = extrude(strokeShape(line, 0.36, { smooth, samples: 12 }), 0.12, 0, 3);
      hinge.add(M.silver, geo.translate((i - 2.5) * 11 - 1, -1.2, 0).rotateX(-Math.PI / 2 - 0.1).translate(0, 20.95, -120.5));
    }
  }
});

// ----------------------------------------------------------------------- lid

const LID_OPEN = -0.31416; // 108 degrees; the teardown animates from this angle
const LID_TOP = 246;
const lid = laptop.child("Aspire7_LidPivot", { position: [0, DECK + 1.3, HINGE_Z], rotationX: LID_OPEN });

const lidShape = (d, bottom, top, r) => roundedPolygon([
  [-W + d, bottom, 1], [W - d, bottom, 1], [W - d, top - d, r], [-W + d, top - d, r],
]);
lid.add(M.lid, extrude(lidShape(0, 6, LID_TOP, 7), 5, 1.1, 8, 3).translate(0, 0, -5));
lid.add(M.edge, extrude(ring(lidShape(0.35, 6.2, LID_TOP, 7), lidShape(1.15, 7, LID_TOP, 6.2)), 0.3, 0, 8).translate(0, 0, -0.12));

const SCREEN = { x: 174, y0: 34.5, y1: 230.5 };
const frame = ring(lidShape(1.2, 7, LID_TOP, 6), roundedPolygon([
  [-SCREEN.x, SCREEN.y0], [SCREEN.x, SCREEN.y0], [SCREEN.x, SCREEN.y1], [-SCREEN.x, SCREEN.y1],
], 1));
lid.add(M.bezel, extrude(frame, 0.7, 0.15, 8, 1).translate(0, 0, -0.05));
const panelGlass = new THREE.PlaneGeometry(SCREEN.x * 2 + 1, SCREEN.y1 - SCREEN.y0 + 1);
const glassUv = panelGlass.attributes.uv;
for (let i = 0; i < glassUv.count; i++) glassUv.setY(i, 1 - glassUv.getY(i)); // glTF counts from the top
lid.add(M.screen, panelGlass.translate(0, (SCREEN.y0 + SCREEN.y1) / 2, 0.12));

/** A switched-off panel with the soft diagonal sheen seen in the reference. */
const screenTexture = () => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="0.9">
      <stop offset="0" stop-color="#34373c"/><stop offset=".35" stop-color="#1d1f23"/><stop offset="1" stop-color="#0b0c0e"/>
    </linearGradient>
  </defs>
  <rect width="640" height="360" fill="#050506"/><rect x="5" y="4" width="630" height="352" fill="url(#g)"/></svg>`))
  .webp({ quality: 92 }).toBuffer();

lid.add(M.webcam, new THREE.CylinderGeometry(2.4, 2.4, 0.15, 24).rotateX(Math.PI / 2).translate(0, 238.4, 0.7));
lid.add(M.silver, new THREE.TorusGeometry(1.5, 0.12, 6, 20).translate(0, 238.4, 0.78));
lid.add(M.ledBlue, new THREE.CylinderGeometry(0.45, 0.45, 0.1, 10).rotateX(Math.PI / 2).translate(7, 238.4, 0.7));
for (const s of [-1, 1]) {
  lid.add(M.dark, new THREE.CylinderGeometry(0.5, 0.5, 0.1, 10).rotateX(Math.PI / 2).translate(s * 24, 238.4, 0.68));
  for (const y of [242.4, 10.4]) {
    lid.add(M.rubber, extrude(roundedRect(22, 1.8, 0.9), 0.7, 0.2, 4, 1).translate(s * 86, y, 0.4));
  }
  // Hinge covers either side of the bar
  const cover = [[-6, 10], [-6.6, 0], [-5, -7], [0, -9], [3.8, -6], [4.4, 0], [0.4, 6.4], [0, 10]];
  const [x0, x1] = s > 0 ? [155.4, W - 0.2] : [-W + 0.2, -155.4];
  lid.add(M.lid, acrossX(cover, x0, x1, 1.6, 0.7));
}

// The "acer" wordmark, traced as pen strokes from the reference (y grows downwards there)
const WORDMARK = [
  [[158, 131], [205, 123], [248, 126], [272, 146], [268, 190], [250, 268]],
  [[262, 200], [205, 201], [150, 214], [119, 244], [130, 268], [175, 270], [250, 264]],
  [[448, 127], [395, 122], [352, 138], [325, 180], [315, 235], [336, 268], [418, 268]],
  [[474, 205], [540, 203], [592, 192], [604, 152], [578, 126], [525, 124], [482, 152], [462, 205], [464, 250], [494, 270], [600, 266]],
  [[640, 272], [655, 212], [676, 160], [712, 130], [790, 127]],
];
const wordmark = (width, depth) => WORDMARK.map((points) => {
  const k = width / 690;
  return extrude(strokeShape(points.map(([x, y]) => [(x - 450) * k, (196 - y) * k]), 33 * k, { samples: 30 }), depth, 0, 3);
});
for (const geo of wordmark(55, 0.35)) lid.add(M.silver, geo.rotateY(Math.PI).translate(0, 134, -4.95));
for (const geo of wordmark(27, 0.2)) lid.add(M.silver, geo.translate(0, 20.6, 0.62));

await writeGlb(laptop, OUT, { keyboard: await keyboardTexture(), screen: await screenTexture() });
