// Builds the web-ready copies of the hero frames and 3D models.
// Originals are only read, never changed.
//
//   node scripts/optimize-assets.mjs            (everything)
//   node scripts/optimize-assets.mjs frames     (hero frames only)
//   node scripts/optimize-assets.mjs models     (3D models only)

import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const FRAMES_IN = "source-assets/frames";
const FRAMES_OUT = "public/frames-webp";
const MODELS_IN = "source-assets/3d_models";
const MODELS_OUT = "public/models/web";
const MODELS = [
  "acer-aspire7.glb",
  "acer-aspire7-shell.glb",
  "acer-aspire7-teardown.glb",
  "dome-cctv-textured.glb",
  "webcam.glb",
];

const mb = (bytes) => `${(bytes / 1e6).toFixed(2)} MB`;

async function optimizeFrames() {
  await fs.mkdir(FRAMES_OUT, { recursive: true });
  const files = (await fs.readdir(FRAMES_IN)).filter((f) => f.endsWith(".png"));
  let before = 0;
  let after = 0;
  const queue = [...files];
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const input = path.join(FRAMES_IN, file);
      before += (await fs.stat(input)).size;
      const { size } = await sharp(input)
        .webp({ quality: 72, effort: 4 })
        .toFile(path.join(FRAMES_OUT, file.replace(/\.png$/, ".webp")));
      after += size;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  console.log(`frames: ${files.length} files, ${mb(before)} -> ${mb(after)}`);
}

const pad4 = (n) => (n + 3) & ~3;

/** Re-encodes a GLB's embedded textures as WebP; geometry is copied untouched. */
async function optimizeModel(file) {
  const source = await fs.readFile(path.join(MODELS_IN, file));
  const jsonLength = source.readUInt32LE(12);
  const gltf = JSON.parse(source.subarray(20, 20 + jsonLength).toString("utf8"));
  const bin = source.subarray(20 + jsonLength + 8);

  const views = gltf.bufferViews.map((v) =>
    bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)
  );

  for (const image of gltf.images ?? []) {
    if (image.bufferView == null) continue;
    const original = views[image.bufferView];
    const webp = await sharp(original).webp({ quality: 86, effort: 5 }).toBuffer();
    if (webp.length >= original.length) continue;
    views[image.bufferView] = webp;
    image.mimeType = "image/webp";
  }

  let usesWebp = false;
  for (const texture of gltf.textures ?? []) {
    if (gltf.images[texture.source]?.mimeType !== "image/webp") continue;
    texture.extensions = {
      ...texture.extensions,
      EXT_texture_webp: { source: texture.source },
    };
    delete texture.source;
    usesWebp = true;
  }
  if (usesWebp) {
    for (const key of ["extensionsUsed", "extensionsRequired"]) {
      gltf[key] = [...new Set([...(gltf[key] ?? []), "EXT_texture_webp"])];
    }
  }

  let offset = 0;
  const chunks = [];
  gltf.bufferViews.forEach((view, i) => {
    view.byteOffset = offset;
    view.byteLength = views[i].length;
    const padded = Buffer.alloc(pad4(views[i].length));
    views[i].copy(padded);
    chunks.push(padded);
    offset += padded.length;
  });
  const outBin = Buffer.concat(chunks);
  gltf.buffers[0].byteLength = outBin.length;

  const jsonRaw = Buffer.from(JSON.stringify(gltf));
  const outJson = Buffer.alloc(pad4(jsonRaw.length), 0x20);
  jsonRaw.copy(outJson);

  const header = Buffer.alloc(20);
  header.write("glTF", 0, "latin1");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + outJson.length + outBin.length, 8);
  header.writeUInt32LE(outJson.length, 12);
  header.write("JSON", 16, "latin1");
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(outBin.length, 0);
  binHeader.write("BIN\0", 4, "latin1");

  const output = Buffer.concat([header, outJson, binHeader, outBin]);
  await fs.writeFile(path.join(MODELS_OUT, file), output);
  console.log(`${file}: ${mb(source.length)} -> ${mb(output.length)}`);
}

const only = process.argv[2];
if (only !== "models") await optimizeFrames();
if (only !== "frames") {
  await fs.mkdir(MODELS_OUT, { recursive: true });
  for (const file of MODELS) await optimizeModel(file);
}
