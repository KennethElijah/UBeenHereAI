// Helpers shared by the scripts that build 3D models from code.
// Geometry is written in millimetres; writeGlb converts it to metres.

import fs from "node:fs/promises";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** A material; pass `{ texture: "name" }` to use one of the images given to writeGlb. */
export const standard = (name, color, roughness, metalness = 0, { texture, ...extra } = {}) => {
  const material = new THREE.MeshStandardMaterial({ name, color, roughness, metalness });
  material.userData = {};
  if (texture) material.userData.texture = texture;
  return Object.assign(material, extra);
};

// ----------------------------------------------------------------- geometry

/** Smooths normals across soft edges only, weighted by area so flat faces stay flat. */
export function smoothNormals(geometry, maxAngleDeg = 40) {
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
export function roundedProfile(corners, steps = 5) {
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
export const lathe = (corners, segments = 96, steps) =>
  smoothNormals(
    new THREE.LatheGeometry(roundedProfile(corners, steps).reverse(), segments),
    50
  );

export function roundedRect(width, height, radius) {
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
export function extrude(shape, depth, bevel = 1, curveSegments = 10, bevelSegments = 3) {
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

export const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

export function circle(x, y, r) {
  const s = new THREE.Shape();
  s.absarc(x, y, r, 0, Math.PI * 2);
  return s;
}

/** Rounds the corners of a polygon; a point may carry its own radius as a third value. */
export function roundedPolygon(points, radius = 0) {
  const s = new THREE.Shape();
  const at = (i) => new THREE.Vector2(...points[(i + points.length) % points.length]);
  points.forEach(([, , own], i) => {
    const [before, p, after] = [at(i - 1), at(i), at(i + 1)];
    const r = Math.min(own ?? radius, p.distanceTo(before) / 2, p.distanceTo(after) / 2);
    const start = p.clone().add(before.sub(p).setLength(r || 1e-6));
    const end = p.clone().add(after.sub(p).setLength(r || 1e-6));
    if (i === 0) s.moveTo(start.x, start.y);
    else s.lineTo(start.x, start.y);
    if (r) s.quadraticCurveTo(p.x, p.y, end.x, end.y);
  });
  s.closePath();
  return s;
}

/** A shape seen from above: takes [x, z] points, where +z is towards the viewer. */
export const plan = (points, radius) =>
  roundedPolygon(points.map(([x, z, ...rest]) => [x, -z, ...rest]), radius);

/** The outline of a rectangle on the plan, given its centre and size. */
export const planRect = (x, z, w, d, radius = 0) =>
  plan([[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]], radius);

/** A flat plate cut to a plan shape, filling heights y0 to y1. */
export const slab = (shape, y0, y1, bevel = 0, curveSegments = 5) =>
  extrude(shape, y1 - y0, bevel, curveSegments, bevel > 0.5 ? 2 : 1)
    .rotateX(-Math.PI / 2)
    .translate(0, y0, 0);

/** Cheap plate for small parts: a plain box on the plan. */
export const block = (x, z, w, d, y0, y1) => box(w, y1 - y0, d, x, (y0 + y1) / 2, z);

/** The outline of a pen stroke through `points`, with round ends. */
export function strokeShape(points, width, { smooth = true, samples = 28 } = {}) {
  const path = points.map(([x, y]) => new THREE.Vector2(x, y));
  const line = smooth && path.length > 2 ? new THREE.SplineCurve(path).getSpacedPoints(samples) : path;
  const left = [];
  const right = [];
  line.forEach((p, i) => {
    const dir = line[Math.min(i + 1, line.length - 1)].clone().sub(line[Math.max(i - 1, 0)]).normalize();
    const n = new THREE.Vector2(-dir.y, dir.x).multiplyScalar(width / 2);
    left.push(p.clone().add(n));
    right.unshift(p.clone().sub(n));
  });
  const cap = (centre, from) =>
    [1, 2, 3, 4].map((k) => from.clone().sub(centre).rotateAround(new THREE.Vector2(), (-k * Math.PI) / 5).add(centre));
  return new THREE.Shape([
    ...left, ...cap(line.at(-1), left.at(-1)), ...right, ...cap(line[0], right.at(-1)),
  ]);
}

/** A flattened tube (rounded strip) following [x, z] points at height y. */
export function flatTube(points, width, height, y, { samples = 70, taper = [1, 1], arch = 0 } = {}) {
  const curve = new THREE.CatmullRomCurve3(
    points.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "centripetal"
  );
  const line = curve.getSpacedPoints(samples);
  const sides = 14;
  const positions = [];
  const index = [];
  line.forEach((p, i) => {
    const dir = line[Math.min(i + 1, samples)].clone().sub(line[Math.max(i - 1, 0)]).normalize();
    const edge = Math.min(i, 3) / 3;
    const tail = Math.min(samples - i, 3) / 3;
    const k = THREE.MathUtils.lerp(taper[0], 1, edge) * THREE.MathUtils.lerp(taper[1], 1, tail);
    const lift = arch * Math.sin((Math.PI * i) / samples);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const across = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.6 * (width / 2) * k;
      const up = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.6 * (height / 2) * k;
      positions.push(p.x - dir.z * across, y + up + lift, p.z + dir.x * across);
      if (i === samples) continue;
      const [a0, a1] = [i * sides + s, i * sides + ((s + 1) % sides)];
      index.push(a0, a0 + sides, a1, a1, a0 + sides, a1 + sides);
    }
  });
  for (const [ring, order] of [[0, 1], [samples * sides, -1]]) {
    for (let s = 1; s < sides - 1; s++) {
      index.push(ring, ring + (order > 0 ? s : s + 1), ring + (order > 0 ? s + 1 : s));
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(index);
  return smoothNormals(geo, 60);
}

/** Skins between outlines that have the same number of points; `closed` joins the last to the first. */
export function loft(rings, maxAngleDeg = 40) {
  const count = rings[0].length;
  const index = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < count; i++) {
      const [a, b] = [r * count + i, r * count + ((i + 1) % count)];
      index.push(a, b, a + count, b, b + count, a + count);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(rings.flat(2), 3));
  geo.setIndex(index);
  return smoothNormals(geo, maxAngleDeg);
}

/** Rounded maximum: intersects two solids and leaves a soft edge of radius k. */
export const softMax = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};

/**
 * Meshes a solid given by a signed distance function (negative inside), using surface
 * nets and then snapping each vertex onto the true surface. Anything above `trimY` is cut off.
 * The box from `min` must clear the solid by more than one `step`, or the mesh is left open.
 */
export function solid(distance, { min, size: extent, step = 2, trimY = Infinity }) {
  const gradient = ({ x, y, z }, e = 0.05) =>
    new THREE.Vector3(
      distance(x + e, y, z) - distance(x - e, y, z),
      distance(x, y + e, z) - distance(x, y - e, z),
      distance(x, y, z + e) - distance(x, y, z - e)
    ).divideScalar(2 * e);

  const [nx, ny, nz] = extent.map((s) => Math.ceil(s / step) + 1);
  const at = (i, j, k) => i + nx * (j + ny * k);
  const field = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        field[at(i, j, k)] = distance(min[0] + i * step, min[1] + j * step, min[2] + k * step);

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
          p.addScaledVector(g, -distance(p.x, p.y, p.z) / Math.max(g.lengthSq(), 0.25));
        }
        cellVertex[at(i, j, k)] = positions.length / 3;
        heights.push(p.y);
        positions.push(p.x, Math.min(p.y, trimY), p.z);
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
          if (quad.every((q) => heights[q] >= trimY)) return;
          const [a, b, c, d] = fa < 0 ? quad : [...quad].reverse();
          index.push(a, b, c, a, c, d);
        });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(index);
  return geo;
}

/** Maps a texture straight down onto a part. `area` is [x, z, width, depth] from its back-left corner. */
export function mapFromAbove(geometry, [x, z, w, d], [u0, v0, u1, v1] = [0, 0, 1, 1]) {
  const pos = geometry.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = u0 + ((pos.getX(i) - x) / w) * (u1 - u0);
    uv[i * 2 + 1] = v0 + ((pos.getZ(i) - z) / d) * (v1 - v0);
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geometry;
}

// -------------------------------------------------------------------- parts

/** A named node: geometry is merged into one mesh per material, children stay separate. */
export class Part {
  constructor(name, { center = false, position = [0, 0, 0], rotationX = 0 } = {}) {
    Object.assign(this, { name, center, position, rotationX });
    this.geometries = new Map();
    this.children = [];
  }

  add(material, geometry) {
    let geo = geometry;
    for (const name of Object.keys(geo.attributes)) {
      const keep =
        ["position", "normal"].includes(name) ||
        (name === "color" && material.vertexColors) ||
        (name === "uv" && material.userData.texture);
      if (!keep) geo.deleteAttribute(name);
    }
    if (!geo.index) geo = mergeVertices(geo, 1e-3);
    if (!this.geometries.has(material)) this.geometries.set(material, []);
    this.geometries.get(material).push(geo);
    return this;
  }

  child(name, options) {
    const part = new Part(name, options);
    this.children.push(part);
    return part;
  }

  bounds(box = new THREE.Box3()) {
    for (const geometries of this.geometries.values()) {
      for (const geo of geometries) {
        geo.computeBoundingBox();
        box.union(geo.boundingBox);
      }
    }
    this.children.forEach((c) => c.bounds(box));
    return box;
  }
}

const EXTENT = 300; // largest coordinate, in millimetres, that 16-bit positions can hold

const packed = (attribute, scale) =>
  new THREE.BufferAttribute(
    Int16Array.from(attribute.array, (n) => Math.round((n / scale) * 32767)),
    3,
    true
  );

/** `origin` is where this part's parent sits, in the coordinates the geometry was drawn in. */
function buildNode(part, origin, stats) {
  const node = new THREE.Group();
  node.name = part.name;
  const pivot = part.center ? part.bounds().getCenter(new THREE.Vector3()) : origin.clone();
  node.position.copy(pivot).sub(origin).add(new THREE.Vector3(...part.position)).multiplyScalar(0.001);
  node.rotation.x = part.rotationX;

  for (const [material, geometries] of part.geometries) {
    const merged = mergeGeometries(geometries);
    merged.translate(-pivot.x, -pivot.y, -pivot.z);
    // 16-bit positions and normals: a third smaller, accurate to 0.01 mm
    merged.setAttribute("position", packed(merged.attributes.position, EXTENT));
    merged.setAttribute("normal", packed(merged.attributes.normal, 1));
    stats.triangles += merged.index.count / 3;
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = part.meshName?.(material) ?? `${part.name}_${material.name}`;
    mesh.scale.setScalar(EXTENT / 1000);
    node.add(mesh);
  }
  part.children.forEach((c) => node.add(buildNode(c, pivot, stats)));
  return node;
}

// GLTFExporter expects the browser's FileReader
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buffer) => {
      this.result = buffer;
      this.onloadend();
    });
  }
};

const pad4 = (buffer, fill = 0) =>
  Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, fill)]);

/** The exporter needs a browser canvas for images, so WebP textures are attached afterwards. */
function attachTextures(glb, textures) {
  const jsonLength = glb.readUInt32LE(12);
  const gltf = JSON.parse(glb.subarray(20, 20 + jsonLength).toString("utf8"));
  const chunks = [pad4(glb.subarray(20 + jsonLength + 8))];
  let offset = chunks[0].length;

  Object.assign(gltf, { images: [], textures: [], samplers: [{ minFilter: 9987, magFilter: 9729 }] });
  const indexOf = {};
  for (const [name, data] of Object.entries(textures)) {
    indexOf[name] = gltf.textures.length;
    gltf.images.push({ name, mimeType: "image/webp", bufferView: gltf.bufferViews.length });
    gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.length });
    gltf.textures.push({
      sampler: 0,
      extensions: { EXT_texture_webp: { source: gltf.images.length - 1 } },
    });
    chunks.push(pad4(data));
    offset += chunks.at(-1).length;
  }
  for (const material of gltf.materials) {
    const name = material.extras?.texture;
    if (!name) continue;
    material.pbrMetallicRoughness.baseColorTexture = { index: indexOf[name] };
    delete material.extras;
  }
  for (const key of ["extensionsUsed", "extensionsRequired"]) {
    gltf[key] = [...new Set([...(gltf[key] ?? []), "EXT_texture_webp"])];
  }
  gltf.buffers[0].byteLength = offset;

  const json = pad4(Buffer.from(JSON.stringify(gltf)), 0x20);
  const header = Buffer.alloc(20);
  header.write("glTF", 0, "latin1");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + json.length + offset, 8);
  header.writeUInt32LE(json.length, 12);
  header.write("JSON", 16, "latin1");
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(offset, 0);
  binHeader.write("BIN\0", 4, "latin1");
  return Buffer.concat([header, json, binHeader, ...chunks]);
}

/** Writes a part tree as a compact GLB. `textures` maps names to WebP buffers. */
export async function writeGlb(root, file, textures = {}) {
  const stats = { triangles: 0 };
  const scene = buildNode(root, new THREE.Vector3(), stats);
  let glb = Buffer.from(await new GLTFExporter().parseAsync(scene, { binary: true }));
  if (Object.keys(textures).length) glb = attachTextures(glb, textures);
  await fs.writeFile(file, glb);
  console.log(`${file}: ${(glb.length / 1e6).toFixed(2)} MB, ${Math.round(stats.triangles)} triangles`);
}
