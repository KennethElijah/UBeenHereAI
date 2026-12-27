// Builds the EMEET webcam model used on the landing page.
//
//   node scripts/build-webcam-model.mjs
//
// Measurements are pixels taken from the six-view reference drawing. The origin is the
// middle of the camera body, +Y is up and +Z is the way the camera faces.

import * as THREE from "three";
import sharp from "sharp";
import {
  Part, circle, extrude, lathe, loft, planRect, roundedRect, slab, softMax, solid, standard, writeGlb,
} from "./lib/model-kit.mjs";

const OUT = "public/models/web/webcam.glb";

const M = {
  body: standard("Webcam_SatinBlack", 0x46484c, 0.46, 0.1),
  clip: standard("Webcam_ClipBlack", 0x424448, 0.5, 0.05),
  rubber: standard("Webcam_MatteRubber", 0x242528, 0.85),
  gap: standard("Webcam_DarkGap", 0x070708, 0.9),
  face: standard("Webcam_PianoBlackGlass", 0xffffff, 0.16, 0, { texture: "print" }),
  ring: standard("Webcam_LensRing", 0xf4f5f6, 0.32, 0.1),
  barrel: standard("Webcam_LensBarrel", 0x141518, 0.34, 0.3),
  lens: standard("Webcam_LensGlass", 0xffffff, 0.07, 0, { texture: "print" }),
  steel: standard("Webcam_ScrewSteel", 0x54565b, 0.4, 0.7),
  brass: standard("Webcam_BrassThread", 0xc99a55, 0.34, 0.8),
  cable: standard("Webcam_Cable", 0x3a3b3f, 0.55),
  fade: standard("Webcam_CableFade", 0x3a3b3f, 0.55, 0, { vertexColors: true, transparent: true }),
};

const webcam = new Part("EMEET_Webcam_Root");
webcam.meshName = (material) => material.name;
const add = (material, geometry) => webcam.add(M[material], geometry);

// --------------------------------------------------------------------- body

const HALF = 119; // from the middle to the centre of each round end
const SEAM_Z = 26; // line between the front and rear shells
const BACK_Z = -44;

/** The pill outline of the body at depth z, `r` being half its height. */
function pill(r, z, steps = 40) {
  const points = [];
  for (const side of [1, -1]) {
    for (let i = 0; i <= steps; i++) {
      const a = side * -Math.PI / 2 + (Math.PI * i) / steps;
      points.push([side * HALF + r * Math.cos(a), r * Math.sin(a), z]);
    }
  }
  return points;
}
const quarter = (steps, place) =>
  Array.from({ length: steps + 1 }, (_, i) => place(((i / steps) * Math.PI) / 2));

add("body", loft([
  ...[0, 6, 12, 18].map((r) => pill(r, BACK_Z - 1 + (r / 23) ** 2)),
  ...quarter(12, (a) => pill(23 + 21 * Math.sin(a), BACK_Z + 21 * (1 - Math.cos(a)))),
  pill(45, SEAM_Z - 1), pill(44.7, SEAM_Z - 0.6), pill(43.6, SEAM_Z - 0.5),
]));
add("gap", loft([pill(44, SEAM_Z - 1), pill(44, SEAM_Z + 1)]));
add("body", loft([
  pill(43.6, SEAM_Z + 0.5), pill(44.7, SEAM_Z + 0.6), pill(45, SEAM_Z + 1),
  ...quarter(7, (a) => pill(41 + 4 * Math.cos(a), 40 + 4 * Math.sin(a))),
  pill(40.6, 43.9), pill(40.2, 42.4),
]));

// Glossy front, with a hole for the lens
const PRINT = { width: 2048, height: 1024, scale: 6.4 }; // picture size and pixels per unit
const LENS_AT = [260, 780]; // centre of the lens artwork in the picture
const LENS_SCALE = 17;
/** Maps the picture onto a part from the front, `centre` being where the part's middle lands. */
function mapFromFront(geometry, [cx, cy], scale) {
  const pos = geometry.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (cx + pos.getX(i) * scale) / PRINT.width;
    uv[i * 2 + 1] = (cy - pos.getY(i) * scale) / PRINT.height;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geometry;
}
const FACE_AT = [PRINT.width / 2, 264];
const faceShape = new THREE.Shape(pill(40.4, 0).map(([x, y]) => new THREE.Vector2(x, y)));
faceShape.holes.push(circle(0, 0, 25));
add("face", mapFromFront(new THREE.ShapeGeometry(faceShape, 48).translate(0, 0, 43.1), FACE_AT, PRINT.scale));

// Lens: bright ring, stepped barrel and coated glass
const facingFront = (geometry) => geometry.rotateX(Math.PI / 2);
add("ring", facingFront(lathe([
  [23.8, 41], [23.9, 44.4, 0.5], [25.8, 45.4, 0.7], [27.8, 44.3, 0.6], [27.8, 42.8],
], 80, 3)));
add("barrel", facingFront(lathe([
  [11, 36], [13, 38.6, 0.5], [14.6, 38.8, 0.4], [15, 37.8], [18.6, 39.2, 0.4], [19.4, 40.8, 0.4], [21.4, 41.2, 0.4], [24.2, 42.4],
], 72, 2)));
const dome = [];
for (let i = 0; i <= 12; i++) {
  const r = (1 - i / 12) * 12.6;
  dome.push(new THREE.Vector2(r, 41 - (r / 12.6) ** 2 * 3));
}
const glass = facingFront(new THREE.LatheGeometry(dome, 56));
glass.computeVertexNormals();
add("lens", mapFromFront(glass, LENS_AT, LENS_SCALE));

/** A socket-head screw sunk into the back of the body. */
function screw(x, y) {
  const [cx, cy] = [THREE.MathUtils.clamp(x, -HALF, HALF), 0];
  const out = Math.hypot(x - cx, y - cy);
  const tilt = Math.asin(THREE.MathUtils.clamp((out - 23) / 21, 0, 1));
  const z = BACK_Z + 21 * (1 - Math.cos(tilt));
  const normal = new THREE.Vector3(
    ((x - cx) / out) * Math.sin(tilt), ((y - cy) / out) * Math.sin(tilt), -Math.cos(tilt)
  );
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
  const place = (geo, lift) =>
    geo.translate(0, 0, lift).applyQuaternion(turn).translate(x, y, z);
  add("gap", place(new THREE.CircleGeometry(5, 28), 0.12));
  add("steel", place(extrude(circle(0, 0, 3.9), 1, 0.5, 14, 2), -0.5));
  add("gap", place(new THREE.CircleGeometry(1.9, 6), 0.56));
}
for (const [x, y] of [[-59, 27.7], [59, 27.7], [-59, -28], [59, -28], [-145.5, 0], [145.5, 0]]) screw(x, y);

// -------------------------------------------------------------------- cable

const CABLE_Y = -13.5;
/** Turns an upright part so it points straight out of the back. */
const facingBack = (geometry) => geometry.rotateX(-Math.PI / 2).translate(0, CABLE_Y, BACK_Z);
add("cable", facingBack(lathe([
  [5, 39.6], [9.8, 39.6, 0.8], [10.2, 31.4, 0.6], [7.4, 31.4], [7.4, 28.6], [10.4, 28.6, 0.6], [10.8, 17.8, 0.6],
  [7.7, 17.8], [7.7, 15], [10.9, 15, 0.6], [11.3, 5, 0.5], [12.6, 4.6], [14.5, 3.2, 0.7], [14.5, -2],
], 48, 3)));
for (const [w, d, h] of [[20.4, 5, 16.4], [5, 19.8, 30]]) { // links between the strain relief's ribs
  add("cable", facingBack(new THREE.BoxGeometry(w, 3.2, d).translate(0, h, 0)));
}
const CABLE_R = 5.6;
add("cable", facingBack(new THREE.CylinderGeometry(CABLE_R, CABLE_R, 38, 28, 1, true).translate(0, 57, 0)));
// The drawing lets the cable fade out, which also hides the cut end
const end = new THREE.CylinderGeometry(CABLE_R, CABLE_R, 30, 28, 10, true);
const fade = [];
for (let i = 0; i < end.attributes.position.count; i++) {
  fade.push(1, 1, 1, THREE.MathUtils.smoothstep(0.5 - end.attributes.position.getY(i) / 30, 0, 1));
}
end.setAttribute("color", new THREE.Float32BufferAttribute(fade, 4));
add("fade", facingBack(end.translate(0, 91, 0)));

// --------------------------------------------------------------------- neck

add("body", lathe([
  [0, -42], [26, -42], [25.2, -59.3, 1.2], [21.4, -59.4], [21.4, -60.6], [22.8, -60.7, 0.6],
  [22.6, -65], [23.6, -67.4], [26.6, -69.4],
], 72, 4));

// --------------------------------------------------------------------- clip

const { clamp, lerp } = THREE.MathUtils;
/** Distance to a rectangle with rounded corners, given its edges. */
const rectangle = (u, v, u0, u1, v0, v1, r = 0) => {
  const a = Math.abs(u - (u0 + u1) / 2) - (u1 - u0) / 2 + r;
  const b = Math.abs(v - (v0 + v1) / 2) - (v1 - v0) / 2 + r;
  return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - r;
};

const PLATE = { top: -68.9, under: -94.9, front: 52.2, back: -108.4 };
const LIP = { back: 43.6, bottom: -131.5 };
const HINGE = { y: -104.5, z: -109.4, r: 15.9 };

/** The plate under the camera and the lip that hooks over the screen, as one piece. */
function clipDistance(x, y, z) {
  const side = Math.max(
    Math.min(
      rectangle(z, y, PLATE.back, PLATE.front, PLATE.under, PLATE.top),
      rectangle(z, y, LIP.back, PLATE.front, LIP.bottom, PLATE.top)
    ),
    rectangle(z, y, PLATE.back - 40, PLATE.front, LIP.bottom - 40, PLATE.top, 9)
  );
  const width = lerp(66, 72.5, clamp((z - PLATE.back) / 150, 0, 1));
  const front = rectangle(x, y, -width, width, LIP.bottom, PLATE.top, y > -100 ? 15 : 21);
  const hinge = Math.max(Math.hypot(y - HINGE.y, z - HINGE.z) - 17.6, 33 - Math.abs(x));
  return Math.max(softMax(side, front, 4), -hinge);
}
add("clip", solid(clipDistance, { min: [-80, -140, -117], size: [160, 80, 178], step: 4 }));
add("rubber", slab(planRect(0, -23, 126, 126, 6), PLATE.under - 1.5, PLATE.under + 1, 0.5));
add("rubber", extrude(roundedRect(132, 32, 12), 4, 0.6).translate(0, -112.5, LIP.back - 3));

for (const [x0, x1] of [[-61.3, -33.2], [-32.6, 32.6], [33.2, 61.3]]) {
  const half = (x1 - x0) / 2;
  const { r } = HINGE;
  add("clip", lathe([[0, half], [r, half, 0.9], [r, -half, 0.9], [0, -half]], 48, 3)
    .rotateZ(Math.PI / 2).translate((x0 + x1) / 2, HINGE.y, HINGE.z));
}
add("gap", new THREE.CylinderGeometry(14.6, 14.6, 122, 40).rotateZ(Math.PI / 2).translate(0, HINGE.y, HINGE.z));
for (const side of [-1, 1]) { // round cover on each end of the hinge
  add("gap", new THREE.RingGeometry(10.7, 11.4, 40).rotateY((side * Math.PI) / 2)
    .translate(side * 61.4, HINGE.y, HINGE.z));
}

// ----------------------------------------------------------------- lower leg

// The leg hangs from the hinge at an angle. `along` runs down its length and
// `inward` towards the screen it grips, both measured from the hinge.
const ALONG = new THREE.Vector3(0, -0.728, 0.686).normalize();
const INWARD = new THREE.Vector3(0, ALONG.z, -ALONG.y);
const LEG = { start: 12, end: 158, inner: 7, outer: -22.2 };
const THREAD_AT = 80; // tripod thread, measured along the leg

function legDistance(x, y, z) {
  const along = (y - HINGE.y) * ALONG.y + (z - HINGE.z) * ALONG.z;
  const inward = (y - HINGE.y) * INWARD.y + (z - HINGE.z) * INWARD.z;
  const side = rectangle(along, inward, LEG.start, LEG.end, LEG.outer, LEG.inner, along > 80 && inward > -7 ? 13 : 2);
  const width = lerp(68.5, 72.5, clamp((along - LEG.start) / 140, 0, 1));
  const outline = rectangle(x, along, -width, width, LEG.start, LEG.end, along > 80 ? 21 : 4);
  const soft = lerp(16, 4, clamp((inward + 16) / 16, 0, 1)); // rounder on the outside
  const hinge = Math.max(Math.hypot(along, inward) - 17, Math.abs(x) - 62.4);
  const thread = Math.max(Math.hypot(x, along - THREAD_AT) - 11.5, inward - LEG.outer - 12);
  return Math.max(softMax(side, outline, soft), -hinge, -thread);
}
add("clip", solid(legDistance, { min: [-80, -242, -146], size: [160, 160, 164], step: 4 }));

/** Places a flat part, drawn from above as [x, along], on the leg's inner or outer face. */
const onLeg = (geometry, inner) =>
  geometry.applyMatrix4(
    new THREE.Matrix4()
      .makeBasis(
        new THREE.Vector3(1, 0, 0),
        INWARD.clone().multiplyScalar(inner ? 1 : -1),
        ALONG.clone().multiplyScalar(inner ? 1 : -1)
      )
      .setPosition(0, HINGE.y, HINGE.z)
  );
add("rubber", onLeg(slab(planRect(0, 86, 128, 120, 13), LEG.inner - 1, LEG.inner + 1.5, 0.5), true));

const outside = -LEG.outer;
const outline = roundedRect(116, 95, 12);
outline.holes.push(roundedRect(114.6, 93.6, 11.3));
add("gap", onLeg(new THREE.ShapeGeometry(outline, 8).rotateX(-Math.PI / 2).translate(0, outside + 0.06, -74.5), false));
add("brass", onLeg(lathe([
  [0, -11], [8.8, -11], [9, 0.2, 0.2], [10.4, 1.1, 0.4], [13.2, 1.1, 0.6], [14.1, 0.2, 0.2], [14.1, -1],
], 48, 3).translate(0, outside, -THREAD_AT), false));
for (let i = 0; i < 5; i++) { // screw thread
  add("gap", onLeg(new THREE.TorusGeometry(9, 0.35, 4, 32).rotateX(Math.PI / 2)
    .translate(0, outside - 2 - i * 1.8, -THREAD_AT), false));
}
add("rubber", onLeg(slab(planRect(0, -139, 112, 20, 5), outside - 1, outside + 0.5, 0.3), false));
for (let i = 0; i < 7; i++) { // grip ridges
  add("rubber", onLeg(slab(planRect(0, -131.4 - i * 2.5, 106, 1.3, 0.5), outside + 0.3, outside + 1.1, 0.3, 2), false));
}

// ------------------------------------------------------------ printed artwork

function printTexture() {
  const [cx, cy] = FACE_AT;
  const s = PRINT.scale;
  const out = [];
  // Ring of dots around the lens
  const rows = 7;
  const perRow = 88;
  for (let row = 0; row < rows; row++) {
    const r = (29.4 + row * 1.72) * s;
    for (let i = 0; i < perRow; i++) {
      const a = ((i + (row % 2) / 2) / perRow) * Math.PI * 2;
      out.push(`<circle cx="${(cx + Math.cos(a) * r).toFixed(1)}" cy="${(cy + Math.sin(a) * r).toFixed(1)}" r="${(0.62 + row * 0.018) * s}"/>`);
    }
  }
  for (const side of [-1, 1]) { // lines leading to the microphones
    const [x0, x1] = [87.8, 125.2].map((x) => cx + side * x * s);
    out.push(`<path d="M${x0} ${cy} H${x1}" stroke="#f4f5f6" stroke-width="${1.9 * s}" stroke-linecap="round"/>`);
  }
  // Lettering, traced at 30 times the drawing's size from [174, 122]
  const lettering = (paths, dy = 0) =>
    `<g transform="translate(${cx + (174 - 260.25) * s} ${cy + (122 - 131.5) * s}) scale(${s / 30}) translate(0 ${dy})"
      fill="none" stroke="#f4f5f6" stroke-linejoin="round">${paths}</g>`;
  out.push(lettering(`<g stroke-width="30">
    <path d="M302 212 H222 C152 212 138 255 138 291 C138 329 152 370 222 370 H302 M186 290 H302"/>
    <path d="M340 374 V228 Q340 212 356 220 L432 262 L508 220 Q525 212 525 228 V374" stroke-width="32"/>
    <path d="M724 212 H662 C596 212 582 255 582 291 C582 329 596 370 662 370 H724 M630 290 H726"/>
    <path d="M1108 212 H842 C776 212 762 255 762 291 C762 329 776 370 842 370 H924 M810 290 H924"/>
    <path d="M1022 212 V380" stroke-width="44"/></g>`));
  out.push(`<g transform="translate(${(304 - 174) * s} 0)">${lettering(`<g stroke-width="36" stroke-linecap="round">
    <path d="M292 940 V788 L184 888 H318"/><path d="M408 782 V950 M526 782 L420 868 L526 950"/>
    <path d="M650 950 L722 782 L794 950 M680 906 H764"/><path d="M862 950 V784 H962 M862 866 H950"/></g>`, -580)}</g>`);

  const holes = [-1, 1].map((side) => `<circle cx="${cx + side * 133 * s}" cy="${cy}" r="${1.6 * s}" fill="#08090a" stroke="#55585d" stroke-width="${0.35 * s}"/>`);
  const [lx, ly] = LENS_AT;
  const k = LENS_SCALE;
  const lens = `<g transform="translate(${lx} ${ly}) scale(${k})">
    <circle r="14" fill="#0b0c10"/>
    <circle r="10.6" fill="#15171d" stroke="#3c414c" stroke-width=".35"/>
    <circle r="8.6" fill="#101219" stroke="#2c303b" stroke-width=".3"/>
    <circle r="6.6" fill="url(#pupil)"/>
    <circle cx="1.6" cy="-1.6" r="3.6" fill="url(#glow)"/><circle cx="1.6" cy="-1.6" r="1.7" fill="#86b6ff"/>
    <circle cx="-2.5" cy="1.2" r="2.8" fill="url(#glow)" opacity=".8"/><circle cx="-2.5" cy="1.2" r="1" fill="#6f7be8"/></g>`;
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PRINT.width}" height="${PRINT.height}">
    <defs>
      <radialGradient id="pupil"><stop offset="0" stop-color="#0c1c4a"/><stop offset=".6" stop-color="#0a1130"/><stop offset="1" stop-color="#05060d"/></radialGradient>
      <radialGradient id="glow"><stop offset="0" stop-color="#3f7dff"/><stop offset=".5" stop-color="#2350c8" stop-opacity=".7"/><stop offset="1" stop-color="#12226a" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="100%" height="100%" fill="#2e3033"/>
    <g fill="#f4f5f6">${out.join("")}</g>${holes.join("")}${lens}</svg>`)).webp({ quality: 88 }).toBuffer();
}

await writeGlb(webcam, OUT, { print: await printTexture() });
