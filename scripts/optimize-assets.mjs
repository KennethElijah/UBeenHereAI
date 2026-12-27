// Builds the web-ready copies of the hero frames.
// Originals are only read, never changed.
//
//   node scripts/optimize-assets.mjs
//
// The 3D models have their own scripts: build-*-model.mjs and build-laptop-internals.mjs.

import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const FRAMES_IN = "source-assets/frames";
const FRAMES_OUT = "public/frames-webp";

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

await optimizeFrames();
