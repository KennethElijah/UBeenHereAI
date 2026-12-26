import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

// Shared by the inline viewers and the teardown modal, so the laptop looks
// identical when it is handed from one to the other.

const modelCache = new Map<string, Promise<GLTF>>();

/**
 * The laptop's flat panels were exported with normals tilted by their bevels,
 * which shows as a diagonal crease. Recomputing weights each normal by face area,
 * so the large flat faces win and stay flat.
 */
function repairPanelNormals(root: THREE.Object3D) {
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    if (/BaseChassis|AluminumLid|ScreenBezel/.test(child.name)) {
      child.geometry.computeVertexNormals();
    }
  });
}

/** Loads a GLB once per URL; a failed load can be retried. */
export function loadModel(url: string): Promise<GLTF> {
  let promise = modelCache.get(url);
  if (!promise) {
    promise = new GLTFLoader().loadAsync(url).then(
      (gltf) => {
        repairPanelNormals(gltf.scene);
        return gltf;
      },
      (err) => {
        modelCache.delete(url);
        throw err;
      }
    );
    modelCache.set(url, promise);
  }
  return promise;
}

/** A dark room with large softboxes: gives metal and glass something to reflect. */
function buildStudioRoom(): THREE.Scene {
  const room = new THREE.Scene();

  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(12, 32, 16),
    new THREE.MeshBasicMaterial({ color: 0x24262b, side: THREE.BackSide })
  );
  room.add(shell);

  const addSoftbox = (
    width: number,
    height: number,
    position: [number, number, number],
    intensity: number,
    tint = 0xffffff
  ) => {
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(tint).multiplyScalar(intensity),
        side: THREE.DoubleSide,
      })
    );
    panel.position.set(...position);
    panel.lookAt(0, 0, 0);
    room.add(panel);
  };

  addSoftbox(9, 6, [0, 8, 1.5], 2.6); // overhead
  addSoftbox(3, 9, [-8, 1.5, 3], 3.2, 0xf4f7ff); // left strip
  addSoftbox(2.4, 8, [8, 1, 2], 2.2, 0xfff6ec); // right strip
  addSoftbox(8, 3, [0, 4, -8], 3.2); // rear edge light
  addSoftbox(7, 4, [1, 1.5, 9], 0.45); // gentle front fill
  return room;
}

export interface Studio {
  dispose: () => void;
}

/** Adds reflections, lights and self-shadowing. `radius` is the lit area's half size. */
export function setupStudio(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  { radius, shadowMapSize = 1024 }: { radius: number; shadowMapSize?: number }
): Studio {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = buildStudioRoom();
  const envTarget = pmrem.fromScene(room, 0.035);
  pmrem.dispose();
  room.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.7;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x3b4048, 0.6));

  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.position.set(-3.2, 4.5, 4.2).normalize().multiplyScalar(radius * 4);
  key.castShadow = true;
  key.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  key.shadow.camera.left = key.shadow.camera.bottom = -radius;
  key.shadow.camera.right = key.shadow.camera.top = radius;
  key.shadow.camera.near = radius * 2;
  key.shadow.camera.far = radius * 6;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.025;
  key.shadow.radius = 4;
  scene.add(key);

  const rim = new THREE.DirectionalLight(0xffffff, 1.1);
  rim.position.set(0.5, 4.2, -4.5);
  scene.add(rim);

  return {
    dispose: () => {
      envTarget.dispose();
      key.dispose();
    },
  };
}

const LEDS: [match: string, color: number, intensity: number][] = [
  ["IR_LED", 0xb91c1c, 0.65],
  ["StatusLEDBlue", 0x38bdf8, 2.0],
  ["StatusLEDAmber", 0xf59e0b, 1.8],
  ["StatusLED", 0x10b981, 1.8],
];

function tuneMaterial(source: THREE.Material): THREE.Material {
  const name = source.name || "";

  if (name.includes("ClearPolycarbonateDome")) {
    // Alpha glass instead of transmission: far cheaper, and it blends with the page.
    return new THREE.MeshPhysicalMaterial({
      name,
      color: 0xdfe8f2,
      metalness: 0,
      roughness: 0.08,
      transparent: true,
      opacity: 0.17,
      depthWrite: false,
      envMapIntensity: 2.4,
    });
  }

  const mat = source.clone();
  if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;

  // Keep the finish authored in Blender, but soften mirror-like parts so large
  // surfaces get a broad sheen instead of hard glare. Lenses stay glossy.
  const isLens = /LensGlass|WebcamGlass|CMOSSensor|PianoBlackGlass/.test(name);
  mat.roughness = Math.max(mat.roughness, isLens ? 0.06 : 0.24);

  if (mat instanceof THREE.MeshPhysicalMaterial) mat.clearcoat *= 0.3;
  if (/PCB|Substrate|ICPackage|WhiteLabel|Battery/.test(name)) {
    // Matte parts: strong sheen would wash out their colour
    mat.roughness = Math.max(mat.roughness, 0.6);
    mat.envMapIntensity = 0.5;
  } else if (/Keyboard|CharcoalChassis|Touchpad|CharcoalAluminumLid/.test(name)) {
    // Seen at a grazing angle, so even a faint sheen turns the charcoal pale
    mat.roughness = name.includes("CharcoalAluminumLid") ? 0.55 : 0.68;
    mat.metalness = 0;
    mat.envMapIntensity = 0.8;
  } else if (/^Dome_|^CCTV_/.test(name) && mat.map) {
    // The camera's textures were baked without a finish; give it satin metal
    mat.metalness = 0.45;
    mat.roughness = 0.4;
  }

  const led = LEDS.find(([match]) => name.includes(match));
  if (led) {
    mat.emissive = new THREE.Color(led[1]);
    mat.emissiveIntensity = led[2];
  }
  return mat;
}

/** Gives a cloned model its own tuned materials and returns the standard ones. */
export function prepareModel(root: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const collected: THREE.MeshStandardMaterial[] = [];
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.material) return;
    const sources: THREE.Material[] = Array.isArray(child.material)
      ? child.material
      : [child.material];
    const tuned = sources.map(tuneMaterial);
    for (const mat of tuned) {
      if (mat instanceof THREE.MeshStandardMaterial) collected.push(mat);
    }
    child.material = Array.isArray(child.material) ? tuned : tuned[0];

    const seeThrough = tuned.some((mat) => mat.transparent);
    child.castShadow = !seeThrough;
    child.receiveShadow = !seeThrough;
    if (seeThrough) child.renderOrder = 2;
  });
  return collected;
}
