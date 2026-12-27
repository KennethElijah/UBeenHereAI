// Builds the laptop's internal parts for the teardown.
//
//   node scripts/build-laptop-internals.mjs
//
// Traced from the open-chassis reference photo. Coordinates are explained in
// lib/laptop-layout.mjs. Each Part_* node sits exactly where it belongs in the bay.

import * as THREE from "three";
import sharp from "sharp";
import {
  Part, block, circle, flatTube, lathe, mapFromAbove, plan, planRect, slab, standard, writeGlb,
} from "./lib/model-kit.mjs";
import { LEFT_PORTS, RIGHT_PORTS } from "./lib/laptop-layout.mjs";

const OUT = "public/models/web/acer-aspire7-teardown.glb";

// The photo was traced from two enlarged halves; both convert to millimetres. It shows the
// chassis including the hinge, so depths shrink slightly to fit the bay in front of it.
const depth = (z) => 117.5 - (117.5 - z) * 0.938;
const L = (cx, cy) => [184.7 - cx * 0.1546, depth(130.8 - cy * 0.1546)];
const R = (cx, cy) => [2.06 - cx * 0.1571, depth(130.8 - cy * 0.1571)];
/** Centre and size of a traced rectangle. */
const rect = (side, x0, y0, x1, y1) => {
  const [[ax, az], [bx, bz]] = [side(x0, y0), side(x1, y1)];
  return [(ax + bx) / 2, (az + bz) / 2, Math.abs(ax - bx), Math.abs(az - bz)];
};

const M = {
  pcb: standard("TD_MotherboardBluePCB", 0xc0c0c0, 0.6, 0, { texture: "board" }),
  green: standard("TD_ComponentGreenPCB", 0x246b30, 0.6),
  ssd: standard("TD_SSDBluePCB", 0x173552, 0.6),
  label: standard("TD_WhiteLabel", 0xc4c4c4, 0.6, 0, { texture: "labels" }),
  ic: standard("TD_ICPackageBlack", 0x121315, 0.6),
  chip: standard("TD_ICPackageGrey", 0x26282c, 0.6),
  socket: standard("TD_SocketGrey", 0x4b4f58, 0.55),
  white: standard("TD_ConnectorWhite", 0xaaaba6, 0.55),
  tan: standard("TD_CapacitorTan", 0x86704f, 0.55),
  silver: standard("TD_PortMetal", 0xa19e97, 0.36, 0.8),
  gold: standard("TD_GoldContacts", 0xb58833, 0.34, 0.85),
  copper: standard("TD_HeatpipeCopper", 0xbb6f42, 0.34, 0.85),
  copperDark: standard("TD_FinCopper", 0x55301e, 0.5, 0.6),
  aluminium: standard("TD_BrushedAluminum", 0x9c958a, 0.44, 0.55),
  plastic: standard("TD_FanPlastic", 0x191a1d, 0.7),
  blade: standard("TD_FanBlade", 0x1c1e23, 0.55),
  hub: standard("TD_FanHub", 0x2b303c, 0.5),
  fin: standard("TD_FinDark", 0x1b1c1f, 0.5, 0.4),
  die: standard("TD_SiliconDie", 0x6a707a, 0.24, 0.6),
  substrate: standard("TD_SiliconSubstrateGreen", 0x1a3c2d, 0.6),
  battery: standard("TD_BatteryMatteBlack", 0x222326, 0.6),
  speaker: standard("TD_SpeakerPlastic", 0x232528, 0.62),
  foam: standard("TD_SpeakerFoam", 0x37342f, 0.95),
  cone: standard("TD_SpeakerCone", 0x1a1a1b, 0.75),
  grommet: standard("TD_RedGrommet", 0x9a4a49, 0.7),
  usbBlue: standard("TD_RibbonBlue", 0x1c86d6, 0.5),
  red: standard("TD_WireRed", 0xc23a35, 0.55),
  yellow: standard("TD_WireYellow", 0xe0a63a, 0.55),
  black: standard("TD_WireBlack", 0x151517, 0.6),
  purple: standard("TD_WirePurple", 0x8a4a72, 0.55),
};

const root = new Part("Aspire7_Teardown_Root");
const part = (name) => root.child(name, { center: true });

/** A repeatable random sequence, so rebuilding gives the same model. */
let seed = 20261226;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + random() * (b - a);

const cylinder = (x, z, r, y0, y1, segments = 20) =>
  new THREE.CylinderGeometry(r, r, y1 - y0, segments).translate(x, (y0 + y1) / 2, z);
function screw(target, x, z, y, r = 1.9) {
  target.add(M.silver, cylinder(x, z, r, y - 0.6, y + 0.3, 18));
  target.add(M.ic, block(x, z, r * 1.2, r * 0.3, y, y + 0.34));
  target.add(M.ic, block(x, z, r * 0.3, r * 1.2, y, y + 0.34));
}
/** A soldered washer around a mounting hole. */
function mount(target, x, z, y, material = M.copper) {
  target.add(material, cylinder(x, z, 3.3, y, y + 0.25, 22));
  target.add(M.ic, cylinder(x, z, 1.5, y, y + 0.32, 14));
}

// -------------------------------------------------------------------- labels

const SHEET = 1024;
const LABELS = { // left, top, right, bottom on the label sheet
  ram: [0, 0, 512, 126], ssd: [0, 140, 460, 400], wifi: [0, 410, 260, 670],
  qr: [280, 410, 408, 538], ribbon: [430, 410, 942, 540], note: [280, 550, 536, 650],
};
/** A printed sticker lying flat at height y. */
const sticker = ([x, z, w, d], y, name) =>
  mapFromAbove(
    new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, y, z),
    [x - w / 2, z - d / 2, w, d],
    LABELS[name].map((n) => n / SHEET)
  );

function labelSheet() {
  const out = [];
  const text = (x, y, size, s, weight = 500) =>
    out.push(`<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}">${s}</text>`);
  const bars = (x, y, w, h) => {
    for (let at = x; at < x + w; ) {
      const bar = between(1.4, 4.5);
      out.push(`<rect x="${at}" y="${y}" width="${bar}" height="${h}"/>`);
      at += bar + between(1.4, 4.5);
    }
  };
  const qr = (x, y, size) => {
    const n = 21;
    const s = size / n;
    const finder = (i, j) => [[0, 0], [n - 7, 0], [0, n - 7]].some(([a, b]) => i >= a && i < a + 7 && j >= b && j < b + 7);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (!finder(i, j) && random() < 0.48) out.push(`<rect x="${x + i * s}" y="${y + j * s}" width="${s + 0.3}" height="${s + 0.3}"/>`);
      }
    }
    for (const [a, b] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
      out.push(`<rect x="${x + (a + 0.5) * s}" y="${y + (b + 0.5) * s}" width="${6 * s}" height="${6 * s}" fill="none" stroke="#1b1c1e" stroke-width="${s}"/>`);
      out.push(`<rect x="${x + (a + 2) * s}" y="${y + (b + 2) * s}" width="${3 * s}" height="${3 * s}"/>`);
    }
  };
  const ce = (x, y, h) => {
    const r = h / 2;
    out.push(`<g fill="none" stroke="#1b1c1e" stroke-width="${h * 0.15}">
      <path d="M${x + r} ${y} A${r} ${r} 0 0 0 ${x + r} ${y + h}"/>
      <path d="M${x + r * 2.9} ${y} A${r} ${r} 0 0 0 ${x + r * 2.9} ${y + h} M${x + r * 1.95} ${y + r} h${r * 0.8}"/></g>`);
  };
  const paper = ([x0, y0, x1, y1], fill = "#f1f2f0") =>
    out.push(`<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="${fill}"/>`);

  paper(LABELS.ram);
  bars(14, 14, 16, 98);
  text(44, 34, 19, "8GB 1Rx8 PC4-3200AA-SA2-11", 700);
  text(44, 58, 16, "DDR4 SO-DIMM 1.2V");
  text(44, 80, 14, "CT8G4SFRA32A  2137");
  bars(44, 90, 330, 24);
  ce(412, 30, 56);

  paper(LABELS.ssd);
  text(20, 176, 24, "NVMe SSD 512GB", 700);
  text(20, 202, 16, "M.2 2280  PCIe Gen3 x4");
  for (let i = 0; i < 5; i++) text(20, 228 + i * 18, 13, ["DC +3.3V 2.5A", "FW: 51060A", "P/N KN.5120B.021", "SSD0R78823", "Made for Aspire 7"][i]);
  bars(20, 328, 270, 42);
  qr(330, 158, 110);
  ce(334, 296, 46);
  out.push(`<circle cx="420" cy="350" r="20" fill="none" stroke="#1b1c1e" stroke-width="4"/>`);

  paper(LABELS.wifi, "#eef2e2");
  out.push(`<rect x="0" y="410" width="260" height="34" fill="#c8dc7a"/>`);
  text(12, 434, 20, "Wi-Fi 6  802.11ax", 700);
  for (let i = 0; i < 5; i++) text(12, 470 + i * 19, 14, ["Model: AX200NGW", "FCC ID: PD9AX200NG", "IC: 1000M-AX200NG", "MAC: 5C80B6", "Bluetooth 5.1"][i]);
  qr(20, 574, 84);
  ce(150, 590, 44);

  paper(LABELS.qr);
  qr(292, 422, 104);
  paper(LABELS.note);
  for (let i = 0; i < 3; i++) text(296, 580 + i * 26, 20, ["RU CN", "3V 210mAh", "E89382"][i]);

  const [rx0, ry0, rx1, ry1] = LABELS.ribbon;
  paper(LABELS.ribbon);
  out.push(`<rect x="${rx0 + 180}" y="${ry0}" width="150" height="130" fill="#e6c9c6"/>`);
  for (let y = ry0 + 4; y < ry1; y += 5.2) out.push(`<rect x="${rx0}" y="${y}" width="512" height="1.6" fill="#b9b6b0"/>`);
  for (const x of [rx0, rx1 - 78]) out.push(`<rect x="${x}" y="${ry0}" width="78" height="130" fill="#1b86d8"/>`);

  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET}" height="${SHEET}">
    <rect width="100%" height="100%" fill="#f1f2f0"/>
    <g fill="#1b1c1e" font-family="Arial">${out.join("")}</g></svg>`)).webp({ quality: 86 }).toBuffer();
}

// --------------------------------------------------------------- motherboard

const BOARD_Y = 3; // top face of the board
const board = part("Part_Motherboard");
const mainOutline = [
  L(45, 665), L(270, 665), L(270, 690), L(745, 690), L(1000, 672), R(150, 672), R(500, 652), R(640, 665),
  R(640, 760), R(690, 765), R(690, 880), R(555, 905), R(545, 1000), R(455, 1022), R(62, 1022), R(62, 1610),
  L(300, 1640), L(300, 1360), L(45, 1350),
];
const daughterOutline = [
  R(1035, 430), R(1140, 430), R(1140, 860), R(1035, 860), R(1025, 770), R(985, 660), R(985, 585), R(1035, 580),
];
const BOARD_AREA = [-178.5, -109, 357, 178];
for (const points of [mainOutline, daughterOutline]) {
  board.add(M.pcb, mapFromAbove(slab(plan(points, 2.5), BOARD_Y - 1.1, BOARD_Y, 0.1), BOARD_AREA));
}

const RAM = { x: 106, w: 69.6, d: 30, z1: 19.2, z2: -19.2 }; // centres of the two memory sticks
const SSD = { x: 21, z: 4.6, w: 80, d: 22 };
const WIFI = { x: -33.6, z: 3.4, w: 22, d: 27 };
const CPU = { x: 103, z: -50, w: 35, d: 25 };
const GPU = { x: 24, z: -72, w: 29, d: 29 };
const VRAM = [[48, -60], [48, -80], [32, -97.5], [14, -97.5]];

// Memory slots: spring arms at each end and a long contact bar
for (const [z, dir] of [[RAM.z1, -1], [RAM.z2, 1]]) {
  const bar = z + dir * (RAM.d / 2 + 1);
  board.add(M.socket, slab(planRect(RAM.x, bar, RAM.w + 4, 6.2, 0.5), BOARD_Y, 7.6, 0.3));
  board.add(M.ic, block(RAM.x, bar - dir * 3.15, RAM.w - 1, 0.2, 5.6, 6.8));
  for (const s of [-1, 1]) {
    board.add(M.silver, block(RAM.x + s * (RAM.w / 2 + 1), bar - dir * 14, 1, 24, BOARD_Y, 6.6));
    board.add(M.socket, block(RAM.x + s * (RAM.w / 2 + 1), bar - dir * 23, 2.2, 4, BOARD_Y, 7));
  }
}
// M.2 slots and their screws
board.add(M.ic, slab(planRect(SSD.x + SSD.w / 2 - 0.5, SSD.z, 5.4, 23, 0.4), BOARD_Y, 6.4, 0.2));
board.add(M.ic, slab(planRect(WIFI.x, WIFI.z - WIFI.d / 2 + 0.5, 23, 5, 0.4), BOARD_Y, 6.2, 0.2));
board.add(M.silver, cylinder(SSD.x - SSD.w / 2 + 0.6, SSD.z, 2.4, BOARD_Y, 5.1));

/** A metal connector shell with a dark mouth facing outwards. */
function connector(side, z, w, d, h, { material = M.silver, blue = false } = {}) {
  const x = side * (178.6 - d / 2);
  board.add(material, slab(planRect(x, z, d, w, 0.5), BOARD_Y - 0.6, BOARD_Y - 0.6 + h, 0.2));
  board.add(M.ic, block(side * 178.62, z, 0.2, w - 1.4, BOARD_Y, BOARD_Y + h - 1.4));
  for (const k of [-0.22, 0.22]) board.add(M.ic, block(x + side * d * 0.1, z + k * w, d * 0.42, 1.1, 0, BOARD_Y - 0.55 + h));
  if (blue) board.add(M.usbBlue, block(side * 178.7, z, 0.2, w - 3, BOARD_Y + 1.6, BOARD_Y + 2.8));
}
const SIZES = {
  usb: [13.4, 16, 6.2], usbc: [9, 8, 3.8], hdmi: [15, 12.5, 6], audio: [7, 11, 5], ethernet: [16.5, 15, 6.6],
};
for (const { kind, z, blue } of LEFT_PORTS) connector(1, z, ...SIZES[kind], { blue, material: kind === "ethernet" ? M.ic : M.silver });
for (const { kind, z } of RIGHT_PORTS) if (SIZES[kind]) connector(-1, z, ...SIZES[kind], { material: kind === "audio" ? M.white : M.silver });

// Larger chips, coils and plugs traced from the photo
const chips = [
  [L, 185, 1240, 250, 1335], [L, 275, 1270, 312, 1320], [L, 165, 930, 215, 980], [L, 192, 1035, 240, 1085],
  [L, 1095, 945, 1145, 1000], [L, 340, 1400, 398, 1465], [L, 345, 690 + 640, 395, 1372], [R, 525, 745, 570, 795],
  [R, 1055, 725, 1090, 775], [L, 145, 835, 185, 885], [L, 660, 1340, 715, 1400],
];
for (const [side, ...box] of chips) board.add(M.ic, slab(planRect(...rect(side, ...box), 0.3), BOARD_Y, 4.2, 0.15));
const coils = [
  [L, 195, 780, 235, 815], [L, 340, 1470, 390, 1520], [L, 668, 1475, 712, 1520], [L, 970, 942, 1008, 980],
  [R, 415, 752, 458, 796], [L, 160, 735, 186, 765],
];
for (const [side, ...box] of coils) board.add(M.silver, slab(planRect(...rect(side, ...box), 0.8), BOARD_Y, 6, 0.5));
const plugs = [
  [L, 775, 672, 985, 715], [L, 1015, 695, 1075, 725], [L, 1105, 690, 1190, 720], [R, 95, 675, 165, 712],
  [L, 128, 680, 182, 710], [R, 330, 705, 455, 738], [R, 645, 862, 690, 950],
];
for (const [side, ...box] of plugs) {
  const [x, z, w, d] = rect(side, ...box);
  board.add(M.white, slab(planRect(x, z, w, d, 0.4), BOARD_Y, 5.2, 0.25));
  board.add(M.ic, block(x, z + d * 0.2, w * 0.86, d * 0.3, 5.1, 5.3));
}
board.add(M.usbBlue, block(...rect(L, 1115, 655, 1175, 690), 5.2, 5.5));
board.add(M.white, block(...rect(L, 728, 1530, 778, 1610), BOARD_Y, 3.4)); // debug header
for (const [side, x, y] of [[L, 75, 690], [L, 800, 970], [R, 52, 695], [R, 527, 692], [R, 1108, 832], [L, 335, 1615], [L, 135, 992]]) {
  mount(board, ...side(x, y), BOARD_Y);
}
for (const [side, x, y] of [[L, 265, 1108], [L, 766, 1108], [L, 363, 1560]]) board.add(M.silver, cylinder(...side(x, y), 2.7, BOARD_Y, 3.6));

// Ribbon to the right-hand port board, and the coin cell with its lead
const ribbon = rect(R, 660, 668, 1030, 758);
board.add(M.label, sticker(ribbon, 6.1, "ribbon"));
board.add(M.white, block(ribbon[0], ribbon[1], ribbon[2], ribbon[3], 5.9, 6.08));
for (const s of [-1, 1]) board.add(M.white, slab(planRect(ribbon[0] + (s * ribbon[2]) / 2, ribbon[1], 4, ribbon[3] + 3, 0.5), BOARD_Y, 6.4, 0.3));
const [cellX, cellZ] = L(312, 512);
board.add(M.silver, lathe([[0, 5.6], [8.8, 5.6, 0.4], [9.9, 5, 0.6], [9.9, 2.4]], 48).translate(cellX, 0, cellZ));
board.add(M.chip, block(cellX, cellZ, 5, 10, 5.6, 5.75).translate(-cellX, 0, -cellZ).rotateY(0.35).translate(cellX, 0, cellZ));
board.add(M.purple, flatTube([[cellX + 5, cellZ - 8], L(180, 605), L(150, 640), L(155, 685)], 1.1, 1.1, 5.4, { samples: 24 }));
board.add(M.purple, flatTube([[cellX + 3, cellZ - 9], L(195, 615), L(190, 655), L(170, 690)], 1.1, 1.1, 5, { samples: 24 }));

// Hundreds of tiny parts, scattered wherever the board is free
const reserved = [
  [RAM.x, 0, RAM.w + 8, 74], [SSD.x, SSD.z, SSD.w + 6, SSD.d + 3], [WIFI.x, WIFI.z, WIFI.w + 3, WIFI.d + 5],
  [CPU.x, CPU.z, CPU.w + 5, CPU.d + 5], [GPU.x, GPU.z, GPU.w + 5, GPU.d + 5], ribbon,
  ...VRAM.map(([x, z]) => [x, z, 13, 15]),
  ...[...chips, ...coils, ...plugs].map(([side, ...b]) => rect(side, ...b).map((n, i) => (i > 1 ? n + 1.5 : n))),
  ...LEFT_PORTS.map(({ z, kind }) => [170, z, 20, SIZES[kind][0] + 2]),
  ...RIGHT_PORTS.filter(({ kind }) => SIZES[kind]).map(({ z, kind }) => [-170, z, 20, SIZES[kind][0] + 2]),
];
const inside = (x, z, points) => {
  let hit = false;
  points.forEach(([ax, az], i) => {
    const [bx, bz] = points.at(i - 1);
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
  });
  return hit;
};
const onBoard = (x, z, m = 2) =>
  [mainOutline, daughterOutline].some((o) => [[-m, -m], [m, -m], [-m, m], [m, m]].every(([a, b]) => inside(x + a, z + b, o)));
const small = [];
for (let tries = 0; small.length < 330 && tries < 9000; tries++) {
  const [x, z] = [between(-177, 178), between(-108, 66)];
  const big = random() < 0.12;
  const [a, b] = big ? [between(2.2, 4), between(2, 3.6)] : [between(1, 1.9), between(0.6, 1)];
  const [w, d] = random() < 0.5 ? [a, b] : [b, a];
  const clear = (list, gap) => list.every(([rx, rz, rw, rd]) => Math.abs(x - rx) > (rw + w) / 2 + gap || Math.abs(z - rz) > (rd + d) / 2 + gap);
  if (!onBoard(x, z) || !clear(reserved, 0.3) || !clear(small, 0.7)) continue;
  small.push([x, z, w, d]);
  const material = big ? (random() < 0.6 ? M.ic : M.silver) : [M.tan, M.ic, M.silver, M.white][Math.floor(random() * 4)];
  board.add(material, block(x, z, w, d, BOARD_Y, BOARD_Y + (big ? 1 : 0.6)));
}

function boardTexture() {
  const width = 2048;
  const k = width / BOARD_AREA[2];
  const height = Math.round(BOARD_AREA[3] * k);
  const u = (x) => ((x - BOARD_AREA[0]) * k).toFixed(1);
  const v = (z) => ((z - BOARD_AREA[1]) * k).toFixed(1);
  const traces = [];
  for (let i = 0; i < 620; i++) {
    let [x, z] = [between(-178, 178), between(-108, 68)];
    if (!onBoard(x, z, 0)) continue;
    let d = `M${u(x)} ${v(z)}`;
    let angle = Math.floor(random() * 8) * 45;
    const lanes = 1 + Math.floor(random() * 5);
    const path = [];
    for (let s = 0; s < 3; s++) {
      const step = between(3, 17);
      x += Math.cos((angle * Math.PI) / 180) * step;
      z += Math.sin((angle * Math.PI) / 180) * step;
      path.push([x, z]);
      d += ` L${u(x)} ${v(z)}`;
      angle += random() < 0.5 ? 45 : -45;
    }
    for (let n = 0; n < lanes; n++) {
      traces.push(`<path d="${d}" transform="translate(${n * 5} ${n * 5})"/>`);
    }
  }
  const vias = Array.from({ length: 1500 }, () => [between(-178, 178), between(-108, 68)])
    .map(([x, z]) => `<circle cx="${u(x)}" cy="${v(z)}" r="2.1"/>`);
  const pads = small.map(([x, z, w, d]) =>
    `<rect x="${u(x - w / 2 - 0.35)}" y="${v(z - d / 2 - 0.35)}" width="${(w + 0.7) * k}" height="${(d + 0.7) * k}"/>`);
  const outlines = [...reserved.slice(0, 5), ...reserved.slice(6)].map(([x, z, w, d]) =>
    `<rect x="${u(x - w / 2)}" y="${v(z - d / 2)}" width="${w * k}" height="${d * k}"/>`);
  const names = small.filter((_, i) => i % 3 === 0).map(([x, z, , d], i) =>
    `<text x="${u(x - 1.5)}" y="${v(z - d / 2 - 0.6)}">${"RCULQD"[i % 6]}${100 + ((i * 37) % 899)}</text>`);
  const balls = [CPU, GPU].map(({ x, z, w, d }) => {
    const dots = [];
    for (let a = -w / 2 + 1.5; a < w / 2 - 1; a += 1.5) for (let b = -d / 2 + 1.5; b < d / 2 - 1; b += 1.5) dots.push(`<circle cx="${u(x + a)}" cy="${v(z + b)}" r="2.6"/>`);
    return dots.join("");
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="#1b4c7e"/>
    <g fill="#174470">${Array.from({ length: 60 }, () => `<rect x="${between(0, width)}" y="${between(0, height)}" width="${between(40, 240)}" height="${between(30, 160)}" rx="6"/>`).join("")}</g>
    <g fill="none" stroke="#2f6ca6" stroke-width="2" opacity=".8">${traces.join("")}</g>
    <g fill="#0d2c4c" stroke="#6f98bd" stroke-width="1.2">${vias.join("")}</g>
    <g fill="#c9b98c">${pads.join("")}${balls.join("")}</g>
    <g fill="none" stroke="#c9d6e2" stroke-width="2" opacity=".75">${outlines.join("")}</g>
    <g fill="#dfe8f0" font-family="Arial" font-size="11" opacity=".85">${names.join("")}</g>
    <g fill="#e8eef4" font-family="Arial" font-weight="700" font-size="22">
      <text x="${u(-20)}" y="${v(-28)}">GH5VZ LA-K831P</text><text x="${u(-20)}" y="${v(-23)}" font-size="15">REV 1.0  2021</text></g></svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 80 }).toBuffer();
}

// ---------------------------------------------------------- processor and GPU

/** The gold corner mark that shows which way round a chip goes. */
const cornerMark = (x, z) => slab(plan([[x - 0.9, z + 0.9], [x - 0.9, z - 0.7], [x + 0.7, z + 0.9]]), 4.08, 4.16);

function processor(name, { x, z, w, d }, dieW, dieD) {
  const p = part(name);
  p.add(M.substrate, slab(planRect(x, z, w, d, 0.6), BOARD_Y + 0.15, 4.1, 0.1));
  p.add(M.die, slab(planRect(x, z, dieW, dieD, 0.2), 4.1, 4.9, 0.08));
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const [cx, cz] = [x + Math.cos(a) * (w / 2 - 2.4), z + Math.sin(a) * (d / 2 - 2.4)];
    if (Math.abs(cx - x) < dieW / 2 + 1 && Math.abs(cz - z) < dieD / 2 + 1) continue;
    p.add(i % 3 ? M.tan : M.silver, block(cx, cz, 1.3, 0.8, 4.1, 4.55));
  }
  p.add(M.gold, cornerMark(x - w / 2 + 1.6, z + d / 2 - 1.6));
  return p;
}
processor("Part_CPU", CPU, 19, 10);
const gpu = processor("Part_GPU", GPU, 16, 14);
for (const [x, z] of VRAM) {
  gpu.add(M.ic, slab(planRect(x, z, 11.5, 13, 0.3), BOARD_Y + 0.1, 4.3, 0.12));
  gpu.add(M.chip, cylinder(x - 4, z + 4.8, 0.5, 4.3, 4.34, 10));
}

// -------------------------------------------------------------------- memory

function memory(name, z, pins) {
  const p = part(name);
  const [y0, y1] = [5.6, 6.7];
  const at = (dx, dz) => [RAM.x + dx, z + pins * dz]; // dz grows towards the contacts
  const [hw, hd] = [RAM.w / 2, RAM.d / 2];
  const notch = 9;
  const outline = [
    at(-hw, -hd), at(hw, -hd), at(hw, 1), at(hw - 1.6, 1.6), at(hw - 1.6, 4), at(hw, 4.6), at(hw, hd - 4), at(hw - 1.2, hd - 4), at(hw - 1.2, hd),
    at(notch + 0.8, hd), at(notch + 0.8, hd - 3.4), at(notch - 0.8, hd - 3.4), at(notch - 0.8, hd),
    at(-hw + 1.2, hd), at(-hw + 1.2, hd - 4), at(-hw, hd - 4), at(-hw, 4.6), at(-hw + 1.6, 4), at(-hw + 1.6, 1.6), at(-hw, 1),
  ];
  p.add(M.green, slab(plan(pins > 0 ? outline : [...outline].reverse(), 0.35), y0, y1, 0.08));
  for (let x = -hw + 2.4; x < hw - 2; x += 1) {
    if (Math.abs(x - notch) < 1.4) continue;
    p.add(M.gold, block(...at(x, hd - 1.3), 0.66, 2.4, y0 - 0.03, y1 + 0.03));
  }
  const chip = (dx, dz, top) => {
    const [a, b] = top ? [y1, y1 + 1] : [y0 - 1, y0];
    p.add(M.ic, slab(planRect(...at(dx, dz), 8, 11.5, 0.3), a, b, 0.12));
  };
  chip(pins * 27, -3.5, true);
  for (const x of [-26, -14, 14, 26]) chip(x, -3.5, false);
  const label = [RAM.x - pins * 5, z - pins * 3.5, 46, 11.4];
  p.add(M.label, sticker(label, y1 + 0.35, "ram"));
  p.add(M.ic, block(...label.slice(0, 2), 44, 10, y1, y1 + 0.33));
  for (let i = 0; i < 26; i++) {
    const row = i % 2 ? -12.6 : 5.4;
    p.add(i % 4 ? M.tan : M.ic, block(...at(-30 + i * 2.35, row), 1.3, 0.7, y1, y1 + 0.4));
  }
  p.add(M.socket, block(...at(-1, 7.6), 3.4, 2.4, y1, y1 + 0.6));
}
memory("Part_RAM_Stick1", RAM.z1, -1);
memory("Part_RAM_Stick2", RAM.z2, 1);

// ----------------------------------------------------------- storage, wireless

{
  const p = part("Part_NVMeSSD");
  const { x, z, w, d } = SSD;
  const [y0, y1] = [5.1, 5.9];
  const end = x + w / 2; // contacts, on the laptop's left
  const shape = plan([
    [x - w / 2, z - d / 2], [end - 4, z - d / 2], [end - 4, z - d / 2 + 1], [end, z - d / 2 + 1], [end, z + 3.4], [end - 3.6, z + 3.4],
    [end - 3.6, z + 4.6], [end, z + 4.6], [end, z + d / 2 - 1], [end - 4, z + d / 2 - 1], [end - 4, z + d / 2], [x - w / 2, z + d / 2],
  ], 0.3);
  shape.holes.push(circle(x - w / 2 + 0.6, -z, 0.01));
  p.add(M.ssd, slab(shape, y0, y1, 0.08));
  p.add(M.gold, new THREE.RingGeometry(1.9, 3.1, 20, 1, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(x - w / 2, y1 + 0.03, z));
  for (let i = 0; i < 33; i++) {
    const pz = z - d / 2 + 1.7 + i * 0.58;
    if (Math.abs(pz - z - 4) < 0.9) continue;
    p.add(M.gold, block(end - 1.3, pz, 2.5, 0.36, y0 - 0.03, y1 + 0.03));
  }
  p.add(M.ic, slab(planRect(x + 28.5, z + 3, 11, 13, 0.3), y1, y1 + 1.2, 0.12));
  p.add(M.chip, slab(planRect(x + 17, z + 3, 10.5, 12, 0.3), y1, y1 + 1.1, 0.12));
  p.add(M.ic, slab(planRect(x + 4.6, z, 12, 17.5, 0.3), y1, y1 + 1.2, 0.12));
  for (let i = 0; i < 26; i++) {
    p.add([M.tan, M.white, M.ic][i % 3], block(x + 33 - (i % 13) * 1.7, z - 5.6 - Math.floor(i / 13) * 2.2, 1.1, 1.4, y1, y1 + 0.6));
  }
  p.add(M.white, block(x - 19.6, z, 34, 19.6, y1, y1 + 1));
  p.add(M.label, sticker([x - 19.6, z, 34.4, 19.8], y1 + 1.03, "ssd"));
}
{
  const p = part("Part_WifiCard");
  const { x, z, w, d } = WIFI;
  const [y0, y1] = [4.9, 5.7];
  p.add(M.green, slab(planRect(x, z, w, d, 0.5), y0, y1, 0.08));
  p.add(M.silver, slab(planRect(x, z + 1.4, 20, 19.4, 0.6), y1, 7.1, 0.25));
  p.add(M.label, sticker([x, z + 1.4, 18.4, 18], 7.14, "wifi"));
  for (let i = 0; i < 30; i++) {
    if (i > 6 && i < 10) continue;
    p.add(M.gold, block(x - w / 2 + 1.6 + i * 0.65, z - d / 2 + 1.2, 0.4, 2.3, y0 - 0.03, y1 + 0.03));
  }
  for (const s of [-1, 1]) p.add(M.gold, cylinder(x + s * 5, z + d / 2 - 1, 0.9, y1, 6.6, 14));
}

// ------------------------------------------------------------------- cooling

const cooling = part("Part_CoolingSystem");
const FANS = [[-47.7, -45.4], [-116, -41]];
const FAN_R = 21.4;

/** The metal lid over both blowers, traced from the photo. */
function shroud(inset, holes) {
  const p = (x, y) => { const [a, b] = R(x, y); return [a, -b]; };
  const s = new THREE.Shape();
  s.moveTo(...p(68 + inset, 1458 - inset));
  s.lineTo(...p(66 + inset, 1230));
  s.bezierCurveTo(...p(66 + inset, 1090), ...p(140, 975 + inset), ...p(275, 963 + inset));
  s.quadraticCurveTo(...p(395, 963 + inset), ...p(462, 1042 + inset));
  s.lineTo(...p(570, 1042 + inset));
  s.quadraticCurveTo(...p(640, 957 + inset), ...p(768, 957 + inset));
  s.lineTo(...p(966 - inset, 957 + inset));
  s.lineTo(...p(966 - inset, 1300));
  s.quadraticCurveTo(...p(930, 1312), ...p(950 - inset, 1345));
  s.lineTo(...p(950 - inset, 1458 - inset));
  if (holes) s.holes.push(...FANS.map(([x, z]) => circle(x, -z, holes)));
  return s;
}
cooling.add(M.plastic, slab(shroud(8, FAN_R + 0.6), 1.2, 8.3, 0, 26));
cooling.add(M.plastic, slab(shroud(8), 0.9, 1.4, 0, 12));
cooling.add(M.aluminium, slab(shroud(0, FAN_R), 8.3, 8.9, 0.15, 26));
for (const [x, z] of FANS) {
  cooling.add(M.hub, lathe([[0, 8.1], [11.6, 8.1, 0.5], [13.4, 7.4, 0.8], [13.4, 2]], 48).translate(x, 0, z));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    cooling.add(M.plastic, cylinder(x + Math.cos(a) * 2.4, z + Math.sin(a) * 2.4, 0.7, 8.1, 8.14, 10));
  }
  for (let i = 0; i < 57; i++) {
    const blade = new THREE.BoxGeometry(8.6, 4.6, 0.34).rotateY(0.62).translate(16.9, 5, 0);
    cooling.add(M.blade, blade.rotateY((i / 57) * Math.PI * 2).translate(x, 0, z));
  }
}
for (const points of [ // pressed ridges
  [[78, 1282], [135, 1284], [175, 1322], [225, 1362], [300, 1376], [508, 1376]],
  [[545, 1284], [585, 1290], [625, 1330], [680, 1366], [750, 1376], [944, 1376]],
]) cooling.add(M.aluminium, flatTube(points.map((p) => R(...p)), 1.3, 0.5, 8.9, { samples: 40 }));
cooling.add(M.plastic, slab(planRect(...R(497, 1325), 8, 8, 3.9), 8.6, 8.96));
for (const [x, y] of [[150, 1000], [445, 1050], [588, 1062], [893, 990], [928, 1305], [78, 1300]]) {
  cooling.add(M.ic, cylinder(...R(x, y), 1.3, 8.7, 8.94, 14));
}
screw(cooling, ...R(497, 1325), 9.1, 2.6);
for (const [x, y] of [[100, 1000], [555, 1005]]) { // rubber-mounted ears
  cooling.add(M.plastic, slab(planRect(...R(x, y), 9, 9, 4.4), 3, 7.6, 0.6));
  screw(cooling, ...R(x, y), 7.7, 1.8);
}

// Fin stacks: one beside the fans, one along the back edge
const [sx, sz, sw, sd] = rect(R, 970, 957, 1140, 1308);
cooling.add(M.fin, block(sx, sz, sw, sd, 1.2, 1.7)).add(M.fin, block(sx, sz, sw, sd, 8.2, 8.5));
for (let i = 0; i <= 44; i++) cooling.add(M.fin, block(sx, sz - sd / 2 + (i / 44) * sd, sw, 0.35, 1.2, 8.8));
const [bx, bz, bw] = rect(R, 48, 1570, 948, 1606);
cooling.add(M.copperDark, block(bx, bz, bw, 7.4, 1.2, 1.7)).add(M.aluminium, block(bx, bz + 2.6, bw, 2.2, 7, 7.5));
for (let i = 0; i <= 90; i++) cooling.add(M.copperDark, block(bx - bw / 2 + (i / 90) * bw, bz, 0.4, 7.4, 1.2, 7.2));

// Copper spreaders over the processor and GPU
cooling.add(M.copper, slab(plan([
  L(418, 1325), L(575, 1325), L(575, 1475), L(636, 1475), L(636, 1568), L(576, 1568), L(576, 1592), L(512, 1592), L(512, 1542), L(418, 1542),
], 1), 5, 5.8, 0.15));
cooling.add(M.copper, slab(planRect(CPU.x, CPU.z, 30, 21, 1), 4.95, 5.9, 0.15));
cooling.add(M.ic, slab(planRect(...L(485, 1395), 5, 13, 2.4), 5.7, 5.86));
cooling.add(M.aluminium, slab(planRect(...L(485, 1378), 2.6, 12, 1.2), 5.8, 6.2, 0.1));
screw(cooling, ...L(485, 1415), 6.3, 1.6);
cooling.add(M.copper, slab(plan([
  L(922, 1050), L(948, 1050), L(948, 1010), L(1030, 1010), L(1030, 1040), L(1042, 1040), L(1042, 1010), L(1082, 1010), L(1082, 1095),
  L(1172, 1095), L(1172, 1065), R(28, 1062), R(28, 1175), L(922, 1196),
], 1.2), 5, 5.8, 0.15));
cooling.add(M.aluminium, slab(plan([L(786, 1312), R(40, 1235), R(40, 1545), L(1045, 1628), L(786, 1628)], 1.5), 4.95, 5.3, 0.1));
cooling.add(M.copper, slab(plan([L(806, 1330), L(870, 1212), R(28, 1205), R(28, 1530), L(1036, 1614), L(822, 1614)], 1.2), 5.2, 6, 0.15));

/** A steel spring arm holding a heat spreader down, screwed at its outer end. */
function clamp(from, to, w = 6) {
  cooling.add(M.aluminium, flatTube([from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], to], w, 0.8, 6.3, { samples: 12, taper: [0.9, 0.8] }));
  screw(cooling, ...from, 6.8, 1.9);
}
clamp(L(1090, 1168), L(1002, 1262));
clamp(L(772, 1478), L(872, 1385));
clamp(L(322, 1164), L(495, 1166), 4.6);
clamp(L(663, 1164), L(490, 1166), 4.6);

// Heat pipes, flattened copper tubes running to the fin stacks
const pipe = (points, y = 7.05) => cooling.add(M.copper, flatTube(points, 6.5, 2.3, y, { samples: 90, taper: [0.35, 0.8] }));
pipe([L(345, 1218), L(480, 1218), L(620, 1218), L(740, 1219), L(835, 1238), L(915, 1290), L(1000, 1378), L(1075, 1450), L(1160, 1489), R(60, 1490), R(300, 1490), R(600, 1490), R(940, 1490)]);
pipe([L(345, 1268), L(480, 1268), L(620, 1268), L(735, 1270), L(815, 1292), L(890, 1350), L(975, 1444), L(1050, 1510), L(1140, 1542), R(60, 1542), R(300, 1542), R(600, 1542), R(940, 1542)]);
pipe([L(935, 1238), L(1000, 1290), L(1070, 1362), L(1130, 1412), L(1195, 1433), R(60, 1434), R(400, 1434), R(800, 1436), R(920, 1430), R(985, 1395), R(1018, 1330), R(1022, 1262)], 6.9);
cooling.add(M.white, block(...rect(R, 0, 1512, 48, 1560), 8.2, 8.4));

// ------------------------------------------------------------------- battery

const battery = part("Part_Battery");
{
  const [ax, az] = L(395, 90);
  const [bx2, bz2] = R(820, 626);
  const [x, z, w, d] = [(ax + bx2) / 2, (az + bz2) / 2, ax - bx2, az - bz2];
  battery.add(M.battery, slab(planRect(x, z, w, d, 1.6), 0.6, 7, 0.6));
  const cell = (w - 8) / 3;
  for (let i = -1; i <= 1; i++) {
    battery.add(M.battery, slab(planRect(x + i * (cell + 1.6), z + 4, cell, d - 14, 2.4), 6.9, 7.5, 0.45));
  }
  battery.add(M.battery, slab(planRect(x, z - d / 2 + 3.4, w - 10, 3, 1.4), 6.9, 7.3, 0.3));
  for (const tab of [rect(L, 355, 512, 400, 618), rect(R, 815, 505, 858, 608)]) {
    battery.add(M.speaker, slab(planRect(...tab, 2.4), 1.4, 4.4, 0.4));
    screw(battery, tab[0], tab[1] - 4, 4.6, 1.5);
    battery.add(M.ic, cylinder(tab[0], tab[1] + 4.4, 1.3, 4.3, 4.46, 14));
  }
  // Power lead to the mainboard
  [M.red, M.yellow, M.red, M.black, M.black].forEach((wire, i) => {
    const o = i * 9;
    battery.add(wire, flatTube([R(20, 640 + o * 0.3), R(120, 648 + o * 0.5), R(240, 628 + o), R(335, 592 + o), R(405, 612 + o * 0.7), R(428, 655), R(425 - o * 0.8, 690)], 1.25, 1.25, 6.4 + (i % 2) * 0.5, { samples: 40 }));
  });
  battery.add(M.white, slab(planRect(...R(408, 694), 12, 5, 0.5), 5.4, 8, 0.3));
}

// ------------------------------------------------------------------ speakers

const speakers = part("Part_Speakers");
function speaker(name, body, driver, tabs, qr) {
  const p = speakers.child(name, { center: true });
  p.add(M.speaker, slab(plan(body, 1.2), 0.6, 7, 0.6));
  const [x, z, w, d] = driver;
  p.add(M.foam, slab(planRect(x, z, w, d, 1), 6.6, 7.9, 0.3));
  p.add(M.cone, slab(planRect(x, z, w * 0.74, d * 0.8, w * 0.34), 7.8, 8.05, 0.1, 12));
  const bowl = lathe([[0, 8.5], [0.3, 8.5], [0.62, 8.15], [0.78, 8.6, 0.05], [0.95, 8.05]], 40);
  p.add(M.foam, bowl.scale(w * 0.32, 1, d * 0.36).translate(x, 0, z));
  p.add(M.speaker, slab(planRect(x, z, w * 0.2, w * 0.2, 0.4), 8.2, 8.75, 0.2));
  for (const [tx, tz, ax, az] of tabs) {
    p.add(M.speaker, slab(planRect((tx + ax) / 2, (tz + az) / 2, Math.abs(tx - ax) + 9, Math.abs(tz - az) + 9, 4), 1.6, 4, 0.4));
    p.add(M.grommet, lathe([[1.9, 5.6], [3.9, 5.6, 0.7], [4.2, 1.2]], 28).translate(tx, 0, tz));
    p.add(M.ic, cylinder(tx, tz, 2.1, 1.4, 5.3, 20));
  }
  p.add(M.label, sticker(qr, 7.04, "qr"));
}
speaker("Speaker_Left",
  [L(70, 118), L(282, 118), L(282, 182), L(360, 182), L(360, 405), L(150, 405), L(150, 502), L(75, 502)],
  rect(L, 68, 162, 188, 368), [[...L(330, 152), ...L(300, 175)], [...L(122, 540), ...L(118, 500)]], [...L(307, 291), 7.6, 7.6]);
speaker("Speaker_Right",
  [R(840, 112), R(1035, 112), R(1035, 158), R(1115, 158), R(1115, 395), R(970, 395), R(970, 480), R(845, 480)],
  rect(R, 998, 155, 1118, 362), [[...R(1070, 133), ...R(1050, 165)], [...R(926, 520), ...R(920, 480)]], [...R(897, 368), 7.6, 7.6]);

await writeGlb(root, OUT, { board: await boardTexture(), labels: await labelSheet() });
