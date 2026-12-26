// Builds the pan-tilt CCTV camera model used on the landing page.
//
//   node scripts/build-cctv-model.mjs
//
// Measurements are pixels taken from the six-view reference drawing. The origin
// is the centre of the lens ball, +Y is up and +Z is the way the camera faces.

import fs from "node:fs/promises";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const OUT = "public/models/web/ptz-cctv.glb";

const BODY_R = 78; // main cylinder
const BALL_R = 69; // lens ball
const FACE_R = 70; // glossy black face, slightly proud of the ball
const SEAM_Y = 84; // line between the top cap and the lower body

// ---------------------------------------------------------------- materials

const standard = (name, color, roughness, metalness = 0, extra = {}) =>
  Object.assign(new THREE.MeshStandardMaterial({ name, color, roughness, metalness }), extra);

const M = {
  white: standard("PTZ_WhitePlastic", 0xeceef0, 0.46),
  recess: standard("PTZ_WhiteRecess", 0xb4b7bb, 0.6),
  gap: standard("PTZ_DarkGap", 0x0b0c0e, 0.9),
  line: standard("PTZ_PanelLine", 0x8d9096, 0.8),
  face: standard("PTZ_PianoBlackGlass", 0x050608, 0.1),
  ring: standard("PTZ_LensBarrel", 0x101114, 0.38, 0.3),
  lens: standard("PTZ_LensGlass", 0xffffff, 0.08, 0.2, { vertexColors: true }),
  ledWindow: standard("PTZ_LedWindow", 0x3c4145, 0.35),
  led: standard("PTZ_LedLens", 0xaeb8ba, 0.25, 0.1),
  steel: standard("PTZ_ScrewSteel", 0x9a9da2, 0.35, 0.85),
  logo: standard("PTZ_LogoGrey", 0x3f4145, 0.5),
};

const parts = new Map(Object.keys(M).map((key) => [key, []]));

/** Files a geometry under a material; everything sharing one becomes a single mesh. */
function add(material, geometry) {
  let geo = geometry;
  for (const name of Object.keys(geo.attributes)) {
    const keep = ["position", "normal"].includes(name) || (name === "color" && material === "lens");
    if (!keep) geo.deleteAttribute(name);
  }
  if (!geo.index) geo = mergeVertices(geo, 1e-3);
  parts.get(material).push(geo);
}

// ----------------------------------------------------------- geometry helpers

/** Smooths normals across soft edges only, weighted by area so flat faces stay flat. */
function smoothNormals(geometry, maxAngleDeg = 40) {
  const geo = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = geo.attributes.position;
  const limit = Math.cos(THREE.MathUtils.degToRad(maxAngleDeg));
  const faces = [];
  const around = new Map();
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const keyOf = (i) =>
    [pos.getX(i), pos.getY(i), pos.getZ(i)].map((n) => Math.round(n * 200)).join();

  for (let i = 0; i < pos.count; i += 3) {
    v.forEach((vec, k) => vec.fromBufferAttribute(pos, i + k));
    const weighted = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0]));
    const face = { weighted, unit: weighted.clone().normalize() };
    faces.push(face);
    for (let k = 0; k < 3; k++) {
      const key = keyOf(i + k);
      if (!around.has(key)) around.set(key, []);
      around.get(key).push(face);
    }
  }
  const normals = new Float32Array(pos.count * 3);
  const sum = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const own = faces[Math.floor(i / 3)];
    sum.set(0, 0, 0);
    for (const face of around.get(keyOf(i))) {
      if (face.unit.dot(own.unit) >= limit) sum.add(face.weighted);
    }
    sum.normalize().toArray(normals, i * 3);
  }
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return geo;
}

/** Turns corner points [radius, height, fillet] into a rounded outline for a lathe. */
function roundedProfile(corners, steps = 5) {
  const out = [];
  corners.forEach(([x, y, r = 0], i) => {
    const p = new THREE.Vector2(x, y);
    if (!r || i === 0 || i === corners.length - 1) {
      out.push(p);
      return;
    }
    const toPrev = new THREE.Vector2(...corners[i - 1].slice(0, 2)).sub(p).normalize();
    const toNext = new THREE.Vector2(...corners[i + 1].slice(0, 2)).sub(p).normalize();
    const start = p.clone().addScaledVector(toPrev, r);
    const end = p.clone().addScaledVector(toNext, r);
    out.push(start.clone().addScaledVector(toPrev, 0.4)); // keeps the long faces flat
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      out.push(
        new THREE.Vector2()
          .addScaledVector(start, (1 - t) ** 2)
          .addScaledVector(p, 2 * t * (1 - t))
          .addScaledVector(end, t * t)
      );
    }
    out.push(end.clone().addScaledVector(toNext, 0.4));
  });
  return out;
}

/** Lathe around Y; the outline must run from top to bottom, or inside to outside facing up. */
const lathe = (corners, segments = 96, steps) =>
  smoothNormals(
    new THREE.LatheGeometry(roundedProfile(corners, steps).reverse(), segments),
    50
  );

function roundedRect(width, height, radius) {
  const [w, h, r] = [width / 2, height / 2, radius];
  const s = new THREE.Shape();
  s.moveTo(-w + r, -h);
  s.lineTo(w - r, -h).absarc(w - r, -h + r, r, -Math.PI / 2, 0);
  s.lineTo(w, h - r).absarc(w - r, h - r, r, 0, Math.PI / 2);
  s.lineTo(-w + r, h).absarc(-w + r, h - r, r, Math.PI / 2, Math.PI);
  s.lineTo(-w, -h + r).absarc(-w + r, -h + r, r, Math.PI, Math.PI * 1.5);
  return s;
}

/** Extrudes from z = 0 to `depth`, keeping the outline's outer size with bevelled edges. */
function extrude(shape, depth, bevel = 1, curveSegments = 10, bevelSegments = 3) {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: depth - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments,
    curveSegments,
  });
  return smoothNormals(geo.translate(0, 0, bevel));
}

const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

/** Splits every triangle in four, `times` times, so a flat shape can follow a curve. */
function subdivide(geometry, times) {
  let geo = geometry.index ? geometry.toNonIndexed() : geometry;
  for (let n = 0; n < times; n++) {
    const src = geo.attributes.position;
    const out = [];
    for (let i = 0; i < src.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(src, i + k));
      const ab = a.clone().lerp(b, 0.5);
      const bc = b.clone().lerp(c, 0.5);
      const ca = c.clone().lerp(a, 0.5);
      for (const p of [a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca]) out.push(p.x, p.y, p.z);
    }
    geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  }
  return geo;
}

/** Lays a flat front-facing shape onto a sphere or cylinder, raised by `lift`. */
function wrapShape(shape, radius, lift, { cylinder = false, detail = 2, curveSegments = 12 } = {}) {
  const geo = subdivide(new THREE.ShapeGeometry(shape, curveSegments), detail);
  const pos = geo.attributes.position;
  const normals = new Float32Array(pos.count * 3);
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = Math.sqrt(radius ** 2 - x ** 2 - (cylinder ? 0 : y ** 2));
    n.set(x, cylinder ? 0 : y, z).normalize();
    pos.setXYZ(i, x + n.x * lift, y + n.y * lift, z + n.z * lift);
    n.toArray(normals, i * 3);
  }
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return geo;
}

function circle(x, y, r) {
  const s = new THREE.Shape();
  s.absarc(x, y, r, 0, Math.PI * 2);
  return s;
}

/** A cross-head screw facing `direction`, sitting at `position`. */
function screw(position, direction, r) {
  const turn = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, 1),
    direction.clone().normalize()
  );
  const place = (geo) => geo.applyQuaternion(turn).translate(...position.toArray());
  add("steel", place(extrude(circle(0, 0, r), 1.6, 0.5, 14, 2).translate(0, 0, -0.8)));
  add("gap", place(box(r * 1.1, r * 0.28, 0.3, 0, 0, 0.8)));
  add("gap", place(box(r * 0.28, r * 1.1, 0.3, 0, 0, 0.8)));
}

// ------------------------------------------------------------ top cap and seam

add("white", lathe([
  [0, 164],
  [62, 164, 3],
  [76.4, 152.5, 4],
  [BODY_R, SEAM_Y + 0.7, 0.6],
  [74, SEAM_Y + 0.7],
]));
add("gap", new THREE.CylinderGeometry(76.6, 76.6, 3, 96, 1, true).translate(0, SEAM_Y, 0));

// ------------------------------------------- lower body: a yoke around the ball

/** Rounded maximum: intersects two solids and leaves a soft edge of radius k. */
const softMax = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};

function bodyDistance(x, y, z) {
  // Cylinder with a round end, as seen from the front
  const drop = Math.min(y - 10, 0);
  const capsule = Math.hypot(x, z, drop) - BODY_R;

  // Side outline: full depth, then a chamfer down to two rounded arms
  let arms;
  if (y > 10) {
    const t = Math.max((y - 32) / 27, 0);
    const slope = (26.5 * 1.4 * Math.min(t, 1) ** 0.4) / 27;
    const half = t < 1 ? 50.5 + 26.5 * t ** 1.4 : 77 + (y - 59) * slope;
    arms = (Math.abs(z) - half) / Math.hypot(1, slope);
  } else arms = Math.hypot(z, y - 10) - 50.5;

  // Arched opening for the ball
  const side = Math.min(Math.abs(x) / 54.5, 1.2);
  const archSlope = (2 * 17 * side) / 54.5;
  const opening = Math.max(
    Math.abs(x) - 54.5,
    (y - (54.5 - 17 * side ** 2)) / Math.hypot(1, archSlope)
  );

  return softMax(softMax(capsule, arms, 7), -opening, 5);
}

function gradient(p) {
  const e = 0.05;
  const { x, y, z } = p;
  return new THREE.Vector3(
    bodyDistance(x + e, y, z) - bodyDistance(x - e, y, z),
    bodyDistance(x, y + e, z) - bodyDistance(x, y - e, z),
    bodyDistance(x, y, z + e) - bodyDistance(x, y, z - e)
  ).divideScalar(2 * e);
}

/** Meshes the body with surface nets, then snaps each vertex onto the true surface. */
function buildBody(step = 2) {
  const min = [-82, -48, -82];
  const size = [164, 142, 164].map((s) => Math.ceil(s / step) + 1);
  const [nx, ny, nz] = size;
  const at = (i, j, k) => i + nx * (j + ny * k);
  const field = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        field[at(i, j, k)] = bodyDistance(
          min[0] + i * step, min[1] + j * step, min[2] + k * step
        );

  const cellVertex = new Int32Array(field.length).fill(-1);
  const positions = [];
  const normals = [];
  const heights = [];
  const corner = (c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1];
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const p = new THREE.Vector3();
        let crossings = 0;
        for (let a = 0; a < 8; a++)
          for (const bit of [1, 2, 4]) {
            if (a & bit) continue;
            const [ca, cb] = [corner(a), corner(a | bit)];
            const fa = field[at(i + ca[0], j + ca[1], k + ca[2])];
            const fb = field[at(i + cb[0], j + cb[1], k + cb[2])];
            if (fa < 0 === fb < 0) continue;
            const t = fa / (fa - fb);
            p.x += ca[0] + (cb[0] - ca[0]) * t;
            p.y += ca[1] + (cb[1] - ca[1]) * t;
            p.z += ca[2] + (cb[2] - ca[2]) * t;
            crossings++;
          }
        if (!crossings) continue;
        p.divideScalar(crossings).add(new THREE.Vector3(i, j, k)).multiplyScalar(step);
        p.add(new THREE.Vector3(...min));
        for (let n = 0; n < 6; n++) {
          const g = gradient(p);
          p.addScaledVector(g, -bodyDistance(p.x, p.y, p.z) / Math.max(g.lengthSq(), 0.25));
        }
        cellVertex[at(i, j, k)] = positions.length / 3;
        heights.push(p.y);
        // The wall is vertical here, so trimming at the seam leaves a clean edge
        positions.push(p.x, Math.min(p.y, SEAM_Y - 0.7), p.z);
        normals.push(...gradient(p).normalize().toArray());
      }

  const index = [];
  const offsets = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++)
        offsets.forEach(([dx, dy, dz], axis) => {
          const fa = field[at(i, j, k)];
          const fb = field[at(i + dx, j + dy, k + dz)];
          if (fa < 0 === fb < 0) return;
          const [u, v] = [offsets[(axis + 1) % 3], offsets[(axis + 2) % 3]];
          const quad = [[1, 1], [0, 1], [0, 0], [1, 0]].map(([m, n]) =>
            cellVertex[at(i - m * u[0] - n * v[0], j - m * u[1] - n * v[1], k - m * u[2] - n * v[2])]
          );
          if (quad.every((q) => heights[q] >= SEAM_Y - 0.7)) return; // above the seam
          const [a, b, c, d] = fa < 0 ? quad : [...quad].reverse();
          index.push(a, b, c, a, c, d);
        });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(index);
  return geo;
}
add("white", buildBody());

// ----------------------------------------------------------------- lens ball

const BALL_HALF = 53; // the ball is sliced flat where it meets the arms
const ballEdge = Math.asin(BALL_HALF / BALL_R);
const ballProfile = [[0, BALL_HALF], [Math.cos(ballEdge) * BALL_R - 1.2, BALL_HALF]];
for (let i = 0; i <= 32; i++) {
  const a = THREE.MathUtils.lerp(ballEdge - 0.02, -ballEdge + 0.02, i / 32);
  ballProfile.push([Math.cos(a) * BALL_R, Math.sin(a) * BALL_R]);
}
ballProfile.push([Math.cos(ballEdge) * BALL_R - 1.2, -BALL_HALF], [0, -BALL_HALF]);
add("white", lathe(ballProfile, 96).rotateZ(Math.PI / 2));

// Dark sleeve filling the hairline gap between ball and arms
for (const side of [-1, 1]) {
  add("gap", new THREE.CylinderGeometry(37, 37, 1.6, 48).rotateZ(Math.PI / 2)
    .translate(side * 53.8, 0, 0));
}

// Seam where the ball's two shells meet, underneath
const seam = new THREE.TorusGeometry(BALL_R, 0.28, 4, 40, ballEdge * 2 - 0.04);
add("line", seam.rotateZ(-Math.PI / 2 - ballEdge + 0.02));

// Black face, open in the middle for the lens
const faceProfile = [];
for (let i = 0; i <= 14; i++) {
  const a = THREE.MathUtils.lerp(Math.asin(15 / FACE_R), 0.745, i / 14);
  faceProfile.push([Math.sin(a) * FACE_R, Math.cos(a) * FACE_R]);
}
faceProfile.push([Math.sin(0.756) * (FACE_R - 0.5), Math.cos(0.756) * (FACE_R - 0.5)]);
faceProfile.push([Math.sin(0.756) * 66, Math.cos(0.756) * 66]);
add("face", lathe(faceProfile, 96).rotateX(Math.PI / 2));

// Lens: outer bezel, stepped barrel, then coated glass
add("ring", lathe([
  [10.4, 68], [11.4, 69.6, 0.4], [13.2, 69.8, 0.4], [14, 71.8, 0.5], [17, 72.2, 0.9], [18.4, 65],
], 64, 3).rotateX(Math.PI / 2));

const glassProfile = [];
for (let i = 0; i <= 10; i++) {
  const r = (i / 10) * 10.8;
  glassProfile.push(new THREE.Vector2(r, 70.6 - (r / 10.8) ** 2 * 1.7));
}
const glass = new THREE.LatheGeometry(glassProfile.reverse(), 48).rotateX(Math.PI / 2);
glass.computeVertexNormals();
const tints = [
  [0, 0x1a0f33], [0.2, 0x6a3fb0], [0.34, 0x24164a], [0.5, 0x5a4fc8],
  [0.72, 0x3c6fd0], [0.88, 0x1a2350], [1, 0x07080f],
].map(([stop, hex]) => [stop, new THREE.Color(hex)]);
const glassColors = [];
for (let i = 0; i < glass.attributes.position.count; i++) {
  const r = Math.min(
    Math.hypot(glass.attributes.position.getX(i), glass.attributes.position.getY(i)) / 10.8, 1
  );
  const next = Math.max(tints.findIndex(([stop]) => stop >= r - 1e-6), 1);
  const [s0, c0] = tints[next - 1];
  const [s1, c1] = tints[next];
  glassColors.push(...c0.clone().lerp(c1, (r - s0) / (s1 - s0)).toArray());
}
glass.setAttribute("color", new THREE.Float32BufferAttribute(glassColors, 3));
add("lens", glass);

// Two LEDs behind a small window above the lens
const windowShape = new THREE.Shape();
windowShape.absarc(10.8, 30, 6.8, -Math.PI / 2, Math.PI / 2);
windowShape.absarc(-10.8, 30, 6.8, Math.PI / 2, Math.PI * 1.5);
add("ledWindow", wrapShape(windowShape, FACE_R, 0.2));
for (const side of [-1, 1]) {
  const x = side * 9.6;
  add("led", wrapShape(circle(x, 30, 5.6), FACE_R, 0.4, { detail: 1, curveSegments: 10 }));
  add("ledWindow", wrapShape(circle(x, 30, 3.7), FACE_R, 0.6, { detail: 1, curveSegments: 10 }));
  add("led", wrapShape(circle(x, 30, 2.7), FACE_R, 0.8, { detail: 1, curveSegments: 10 }));
}

// Screws and speaker holes on the underside of the ball
const onBall = (x, y, back, lift = 0) => {
  const dir = new THREE.Vector3(x, y, (back ? -1 : 1) * Math.sqrt(BALL_R ** 2 - x ** 2 - y ** 2));
  return { dir: dir.clone().normalize(), point: dir.setLength(BALL_R + lift) };
};
for (const x of [-33, 33]) {
  for (const [y, back] of [[-44, true], [-52, false]]) {
    const { dir, point } = onBall(x, y, back, -0.2);
    screw(point, dir, 2.6);
  }
}
for (let row = 0; row < 3; row++) {
  for (let i = -5; i <= 5; i++) {
    const { dir, point } = onBall(i * 3.1 + (row % 2) * 1.5, -58.5 - row * 2.2, true, 0.12);
    const hole = new THREE.CircleGeometry(0.75, 8).applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir)
    );
    add("gap", hole.translate(...point.toArray()));
  }
}

// ---------------------------------------------------------------------- logo

const px = (points) => points.map(([x, y]) => new THREE.Vector2(x / 13.04, (268 - y) / 13.04 + 115.5));
const shield = new THREE.Shape(px([
  [0, 98], [-34, 104], [-80, 124], [-140, 158], [-195, 188], [-150, 262], [-80, 360], [0, 440],
  [80, 360], [150, 262], [195, 188], [140, 158], [80, 124], [34, 104],
]));
shield.holes.push(
  new THREE.Path(px([
    [-146, 200], [-90, 218], [-45, 232], [0, 237], [45, 232], [90, 218], [146, 200], [108, 262],
    [68, 326], [82, 264], [42, 276], [0, 280], [-42, 276], [-82, 264], [-68, 326], [-108, 262],
  ])),
  new THREE.Path(px([[-40, 184], [-20, 188], [0, 189], [20, 188], [40, 184], [22, 206], [0, 212], [-22, 206]]))
);
add("logo", wrapShape(shield, BODY_R - 0.55, 0.75, { cylinder: true, detail: 2 }));

// ------------------------------------------------------------------ antennas

for (const side of [-1, 1]) {
  const x = side * 48;
  const s = new THREE.Shape();
  s.moveTo(-6, 124).lineTo(6, 124).quadraticCurveTo(14, 124, 14, 132);
  s.lineTo(11.6, 259.4).absarc(0, 259.4, 11.6, 0, Math.PI);
  s.lineTo(-14, 132).quadraticCurveTo(-14, 124, -6, 124);
  add("white", extrude(s, 13, 3.6, 14, 4).translate(x, 0, -87));
  // Hinge knob joining the antenna to the body
  const knob = lathe([[0, -60], [6, -60], [6, -64.5, 0.6], [9.5, -64.5, 1.6], [9.5, -73, 1.6], [6, -73], [6, -76]]
    .map(([r, z, f]) => [r, z, f]), 32, 3);
  add("white", knob.rotateX(Math.PI / 2).translate(x, 136, 0));
}

// -------------------------------------------------------------- wall bracket

const PLATE = { y: 115.5, back: -137, front: -118 };
const wall = -123; // inside face of the hollow plate
const tray = roundedRect(120, 99, 14);
tray.holes.push(roundedRect(113, 92, 11));
add("white", extrude(tray, PLATE.front - PLATE.back, 1).translate(0, PLATE.y, PLATE.back));
add("white", extrude(roundedRect(119, 98, 13.5), 4, 1).translate(0, PLATE.y, wall + 1));
add("recess", new THREE.ShapeGeometry(roundedRect(116, 95, 12), 10).rotateY(Math.PI)
  .translate(0, PLATE.y, wall));

const rib = (w, h, x, y) =>
  add("white", extrude(roundedRect(w, h, 0.9), 13, 0.7, 2, 2).translate(x, y, wall - 13));
for (const side of [-1, 1]) {
  rib(2.6, 92, side * 32, PLATE.y);
  rib(24.5, 2.6, side * 44.5, 92);
  rib(2.4, 17, side * 17.8, 153);

  // Keyhole slot for hanging the camera on a wall screw
  const keyhole = (grow) => (path) => {
    const [big, small] = [7 + grow, 4 + grow];
    const a = Math.acos(small / big);
    path.absarc(0, 0, big, a, Math.PI - a, true);
    path.absarc(0, 14, small, Math.PI, 0, true);
    path.closePath();
    return path;
  };
  const rim = keyhole(3)(new THREE.Shape());
  rim.holes.push(keyhole(0)(new THREE.Path()));
  add("white", extrude(rim, 11, 0.6, 12, 2).translate(side * 44.6, 130, wall - 11));
  add("line", new THREE.ShapeGeometry(keyhole(0.4)(new THREE.Shape()), 12)
    .rotateY(Math.PI).translate(side * 44.6, 130, wall - 0.3));

  const backward = new THREE.Vector3(0, 0, -1);
  screw(new THREE.Vector3(side * 22.5, 117, wall - 1), backward, 4);
  screw(new THREE.Vector3(side * 44.6, 81, wall - 1), backward, 3.2);
}
// Cable notch at the bottom edge
const notch = new THREE.Shape();
notch.moveTo(9.5, 0).lineTo(9.5, 10).absarc(0, 10, 9.5, 0, Math.PI).lineTo(-9.5, 0);
notch.lineTo(-7, 0).lineTo(-7, 10).absarc(0, 10, 7, Math.PI, 0, true).lineTo(7, 0);
add("white", extrude(notch, 12, 0.5, 12, 1).translate(0, 68, wall - 12));

// Arm from the plate to the body, drawn from the side and extruded across
const arm = new THREE.Shape();
arm.moveTo(-60, 162).lineTo(-120, 162).lineTo(-120, 67).lineTo(-107, 67);
arm.quadraticCurveTo(-98, 67, -98, 77).lineTo(-98, 100);
arm.quadraticCurveTo(-97, 117, -82, 117).lineTo(-60, 117);
add("white", extrude(arm, 64, 2.4, 14, 3).translate(0, 0, -32).rotateY(-Math.PI / 2));

// -------------------------------------------------------------------- export

const root = new THREE.Group();
root.name = "PTZ_Camera";
let triangles = 0;
const EXTENT = 300;
for (const [key, geometries] of parts) {
  const merged = mergeGeometries(geometries);
  // 16-bit positions and normals: a third smaller, accurate to 0.01 mm
  const packed = (attribute, scale) =>
    new THREE.BufferAttribute(
      Int16Array.from(attribute.array, (n) => Math.round((n / scale) * 32767)), 3, true
    );
  merged.setAttribute("position", packed(merged.attributes.position, EXTENT));
  merged.setAttribute("normal", packed(merged.attributes.normal, 1));
  triangles += merged.index.count / 3;
  const mesh = new THREE.Mesh(merged, M[key]);
  mesh.name = M[key].name;
  mesh.scale.setScalar(EXTENT / 1000); // millimetres to metres
  root.add(mesh);
}

// GLTFExporter expects the browser's FileReader
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buffer) => {
      this.result = buffer;
      this.onloadend();
    });
  }
};
const glb = await new GLTFExporter().parseAsync(root, { binary: true });
await fs.writeFile(OUT, Buffer.from(glb));
console.log(`${OUT}: ${(glb.byteLength / 1e6).toFixed(2)} MB, ${Math.round(triangles)} triangles`);
