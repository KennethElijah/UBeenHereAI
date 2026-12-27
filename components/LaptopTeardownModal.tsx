"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { loadModel, prepareModel, setupStudio } from "./studio3d";
import { LAPTOP_URL, TEARDOWN_URL } from "./modelUrls";
import type { QuatTuple, SourceRect } from "./InteractiveModelViewer";

interface PartChoreography {
  start: number;
  end: number;
  liftZ: number;
  ejectPitch: number;
}

type ViewTarget = "assembled" | "open_bay" | "exploded";
type AnimPhase = "disassembling" | "exploded" | "reassembling" | "assembled" | "open_bay" | "closing";

const PART_CHOREOGRAPHY: Record<string, PartChoreography> = {
  Part_BottomPanel: { start: 0.26, end: 0.42, liftZ: 1.55, ejectPitch: -0.22 },
  Part_CoolingSystem: { start: 0.43, end: 0.73, liftZ: 1.05, ejectPitch: 0.18 },
  Part_Speakers: { start: 0.44, end: 0.75, liftZ: 0.85, ejectPitch: -0.12 },
  Part_Battery: { start: 0.45, end: 0.76, liftZ: 0.85, ejectPitch: -0.14 },
  Part_RAM_Stick1: { start: 0.47, end: 0.79, liftZ: 0.95, ejectPitch: 0.44 },
  Part_RAM_Stick2: { start: 0.50, end: 0.81, liftZ: 0.95, ejectPitch: 0.44 },
  Part_NVMeSSD: { start: 0.52, end: 0.83, liftZ: 0.90, ejectPitch: 0.42 },
  Part_WifiCard: { start: 0.55, end: 0.85, liftZ: 0.90, ejectPitch: 0.42 },
  Part_CPU: { start: 0.60, end: 0.89, liftZ: 0.80, ejectPitch: 0.12 },
  Part_GPU: { start: 0.62, end: 0.90, liftZ: 0.80, ejectPitch: 0.12 },
  Part_Motherboard: { start: 0.66, end: 0.94, liftZ: 0.55, ejectPitch: 0.08 },
};

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function easeOutBackSubtle(t: number): number {
  const c = clamp01(t);
  const c1 = 0.85;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
}

interface PartMetadata {
  id: string;
  name: string;
  category: string;
  spec: string;
  description: string;
  slot: [number, number]; // [col, row]
  explodedScale: number;
  spinDirection: 1 | -1;
  assembledOnly?: boolean;
}

const TEARDOWN_PARTS: PartMetadata[] = [
  {
    id: "Part_Motherboard",
    name: "Main Logic Board",
    category: "MOTHERBOARD",
    spec: "Acer GH5VZ LA-K831P Rev 1.0 • Dual SO-DIMM + M.2 Slots",
    description:
      "Cobalt-blue system board housing CPU/GPU VRMs, dual memory channels, M.2 NVMe & Wi-Fi lanes, I/O controllers, and USB daughterboard interconnect.",
    slot: [0, 0],
    explodedScale: 0.44,
    spinDirection: 1,
  },
  {
    id: "Part_CoolingSystem",
    name: "Dual-Fan Copper Thermal Module",
    category: "COOLING",
    spec: "Twin Blower Fans • 3 Copper Heat Pipes • Dual Fin Stacks",
    description:
      "Brushed-aluminum twin blower shroud paired with three high-conductivity copper heat pipes cooling both the Ryzen 5 CPU and RTX 3050 GPU.",
    slot: [1, 0],
    explodedScale: 0.52,
    spinDirection: -1,
  },
  {
    id: "Part_CPU",
    name: "AMD Ryzen 5 5500U",
    category: "PROCESSOR (CPU)",
    spec: "6 Cores / 12 Threads • 2.1–4.0 GHz • Zen 2 Architecture",
    description:
      "Runs the Next.js server, background attendance logging pipeline, webcam frame decoding, and real-time AI query orchestration.",
    slot: [2, 0],
    explodedScale: 2.40,
    spinDirection: 1,
  },
  {
    id: "Part_GPU",
    name: "NVIDIA GeForce RTX 3050",
    category: "DEDICATED GPU",
    spec: "4 GB GDDR6 VRAM • Ampere CUDA Tensor Cores",
    description:
      "Accelerates facial landmark alignment, deep face embedding inference, and parallel multi-camera CCTV + webcam stream processing.",
    slot: [3, 0],
    explodedScale: 2.30,
    spinDirection: -1,
  },
  {
    id: "Part_RAM_Stick1",
    name: "8GB DDR4-3200 SO-DIMM (Slot 1)",
    category: "MEMORY • 16GB TOTAL",
    spec: "8 GB DDR4-3200 MHz • Dual-Channel Stick 1 of 2",
    description:
      "First of two 8GB memory modules giving this Aspire 7 16GB total RAM for simultaneous facial recognition models, browser UI, and database caching.",
    slot: [4, 0],
    explodedScale: 1.50,
    spinDirection: 1,
  },
  {
    id: "Part_RAM_Stick2",
    name: "8GB DDR4-3200 SO-DIMM (Slot 2)",
    category: "MEMORY • 16GB TOTAL",
    spec: "8 GB DDR4-3200 MHz • Dual-Channel Stick 2 of 2",
    description:
      "Second 8GB SO-DIMM populating the dual-channel slot to unlock 16GB total capacity and higher memory bandwidth for real-time AI attendance inference.",
    slot: [0, 1],
    explodedScale: 1.50,
    spinDirection: -1,
  },
  {
    id: "Part_NVMeSSD",
    name: "512GB PCIe NVMe M.2 SSD",
    category: "STORAGE",
    spec: "512 GB M.2 2280 PCIe Gen 3 x4 NVMe",
    description:
      "High-speed solid-state drive storing enrolled student facial embeddings, attendance logs, and captured verification snapshots.",
    slot: [1, 1],
    explodedScale: 1.45,
    spinDirection: 1,
  },
  {
    id: "Part_WifiCard",
    name: "Wi-Fi 6 + Bluetooth 5.1 Card",
    category: "WIRELESS",
    spec: "802.11ax Dual-Band 2×2 MU-MIMO • M.2 2230",
    description:
      "Provides low-latency wireless connectivity to sync live attendance logs and receive RTSP/IP camera streams across the research locale.",
    slot: [2, 1],
    explodedScale: 2.50,
    spinDirection: -1,
  },
  {
    id: "Part_Battery",
    name: "48 Wh 3-Cell Li-Ion Battery",
    category: "POWER",
    spec: "48 Wh • 3-Cell Lithium-Ion Pack",
    description:
      "Powers portable testing sessions and acts as built-in backup power during short classroom power drops.",
    slot: [3, 1],
    explodedScale: 0.48,
    spinDirection: 1,
  },
  {
    id: "Part_Speakers",
    name: "Stereo Speakers",
    category: "AUDIO",
    spec: "2 Down-Firing Drivers • Rubber-Isolated Mounts",
    description:
      "Left and right speaker boxes, mounted either side of the battery and firing through the slots in the bottom cover.",
    slot: [4, 1],
    explodedScale: 0.80,
    spinDirection: -1,
  },
  {
    id: "Part_BottomPanel",
    name: "Charcoal Black Bottom Cover",
    category: "CHASSIS SHELL",
    spec: "Dual Intake Vents • 4 Rubber Feet • 363.4 × 254.5 mm",
    description:
      "Removable underside enclosure protecting internal boards while feeding cool intake air directly into the dual blower fans.",
    slot: [0, 0],
    explodedScale: 0.001,
    spinDirection: -1,
    assembledOnly: true,
  },
];

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

const LID_OPEN_RX = -0.31416; // 108 deg open
const LID_CLOSED_RX = Math.PI / 2 - 0.002; // Folded closed flush against palmrest
const OPEN_BAY_P = 0.42;
// Height of the open bay above the laptop's feet, in metres (scripts/lib/laptop-layout.mjs)
const BAY_CEILING = 0.015;

function buildIdleQuat(pitch: number, yaw: number, out: THREE.Quaternion): THREE.Quaternion {
  const qTilt = new THREE.Quaternion().setFromAxisAngle(AXIS_X, pitch);
  const qSpin = new THREE.Quaternion().setFromAxisAngle(AXIS_Y, yaw);
  return out.copy(qTilt).multiply(qSpin).normalize();
}

function getTimelineStatusLabel(phase: AnimPhase, p: number, targetP: number): string {
  if (phase === "disassembling") {
    if (p < 0.14) return "Closing laptop display...";
    if (p < 0.28) return "Rotating laptop to expose back cover...";
    if (p < 0.42) return "Removing bottom cover...";
    if (p < 0.85) return "Lifting components out of bottom bay...";
    return "Arranging teardown grid...";
  }
  if (phase === "reassembling" || phase === "closing") {
    if (targetP > 0.2 && targetP < 0.5) {
      return p > targetP ? "Seating components into bottom bay..." : "Opening back panel...";
    }
    if (p > 0.72) return "Positioning main laptop chassis...";
    if (p > 0.42) return "Inserting components inside bottom bay...";
    if (p > 0.26) return "Closing back panel over hardware...";
    if (p > 0.08) return "Rotating laptop back to angle...";
    return "Opening laptop display...";
  }
  return "";
}

export interface LaptopTeardownModalProps {
  initialLaptopQuat?: QuatTuple | null;
  sourceRect?: SourceRect | null;
  onReady?: () => void;
  onClose: (finalLaptopQuat?: QuatTuple) => void;
}

export default function LaptopTeardownModal({
  initialLaptopQuat = null,
  sourceRect = null,
  onReady,
  onClose,
}: LaptopTeardownModalProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const chromeRef = useRef<HTMLDivElement | null>(null);
  const viewTargetRef = useRef<ViewTarget>("assembled");
  const targetPRef = useRef(0);
  const closeRequestedRef = useRef(false);
  const closingStartedRef = useRef(false);
  const animPhaseRef = useRef<AnimPhase>("assembled");
  const statusTextRef = useRef("");
  const clearActiveDragsRef = useRef<(() => void) | null>(null);
  const snapshotAssembledAngleRef = useRef<(() => void) | null>(null);
  const initialQuatRef = useRef<QuatTuple | null>(initialLaptopQuat ?? null);
  const sourceRectRef = useRef<SourceRect | null>(sourceRect ?? null);
  const onReadyRef = useRef(onReady);
  const onCloseRef = useRef(onClose);

  const [viewMode, setViewMode] = useState<ViewTarget>("assembled");
  const [animPhase, setAnimPhase] = useState<AnimPhase>("assembled");
  const [hudStatusText, setHudStatusText] = useState("");
  const [stageState, setStageState] = useState<"idle" | "dragging" | "holding" | "returning">("idle");
  const [hoveredPart, setHoveredPart] = useState<PartMetadata | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const syncAnimPhase = (next: AnimPhase, label = "") => {
    if (animPhaseRef.current !== next) {
      animPhaseRef.current = next;
      setAnimPhase(next);
    }
    if (statusTextRef.current !== label) {
      statusTextRef.current = label;
      setHudStatusText(label);
    }
  };

  const setAnimationTarget = (next: ViewTarget) => {
    if (next !== "assembled") {
      snapshotAssembledAngleRef.current?.();
    }
    clearActiveDragsRef.current?.();
    viewTargetRef.current = next;
    targetPRef.current = next === "exploded" ? 1.0 : next === "open_bay" ? OPEN_BAY_P : 0.0;
    setViewMode(next);
    setHoveredPart(null);
  };

  const handleToggleExploded = () => {
    if (closeRequestedRef.current) return;
    setAnimationTarget(viewMode === "exploded" ? "assembled" : "exploded");
  };

  const handleToggleOpenBay = () => {
    if (closeRequestedRef.current) return;
    setAnimationTarget(viewMode === "open_bay" ? "assembled" : "open_bay");
  };

  const handleReassembleAndClose = () => {
    if (closeRequestedRef.current) return;
    closeRequestedRef.current = true;
    clearActiveDragsRef.current?.();
    viewTargetRef.current = "assembled";
    targetPRef.current = 0.0;
    setViewMode("assembled");
    setHoveredPart(null);
  };

  useEffect(() => {
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleReassembleAndClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let closeRafId = 0;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ANIM_DURATION_SEC = prefersReducedMotion ? 0.35 : 2.55;
    const MORPH_DURATION_SEC = prefersReducedMotion ? 0.14 : 0.48;
    let animProgress = 0;
    let animVelocity = 0;
    let heroMorph = 0;
    let modelReady = false;
    let readyEmitted = false;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 60);
    camera.position.set(0, 0, 6.4);
    camera.lookAt(0, 0, 0);

    const studio = setupStudio(renderer, scene, { radius: 4.4, shadowMapSize: 2048 });

    // The open bay faces the camera, away from the studio's overhead lights
    const bayLight = new THREE.DirectionalLight(0xffffff, 0);
    bayLight.position.set(-1.5, 2, 6);
    scene.add(bayLight);

    const stageGroup = new THREE.Group();
    scene.add(stageGroup);

    // Home orientations:
    // 1) uprightHomeQuat: cancels shellWrapper Rz(pi), matches clicked main laptop orientation (front, backwards lid, or dragged angle)
    const identityQuat = new THREE.Quaternion();
    const qRollPi = new THREE.Quaternion().setFromAxisAngle(AXIS_Z, Math.PI);
    const startLaptopQuat = initialQuatRef.current
      ? new THREE.Quaternion(
          initialQuatRef.current[0],
          initialQuatRef.current[1],
          initialQuatRef.current[2],
          initialQuatRef.current[3]
        ).normalize()
      : buildIdleQuat(0.22, 0.42, new THREE.Quaternion());
    const uprightHomeQuat = startLaptopQuat.clone().multiply(qRollPi).normalize();
    // 2) undersideHomeQuat: Rx(+90 deg) points shell open bottom (+Y) directly at +Z camera (shortest arc)
    const undersideHomeQuat = new THREE.Quaternion().setFromAxisAngle(AXIS_X, Math.PI / 2);
    const alignUndersideHemisphere = () => {
      undersideHomeQuat.setFromAxisAngle(AXIS_X, Math.PI / 2);
      if (uprightHomeQuat.dot(undersideHomeQuat) < 0) {
        undersideHomeQuat.set(
          -undersideHomeQuat.x,
          -undersideHomeQuat.y,
          -undersideHomeQuat.z,
          -undersideHomeQuat.w
        );
      }
    };
    alignUndersideHemisphere();

    const stageCurrentQuat = uprightHomeQuat.clone();
    const stageTargetQuat = uprightHomeQuat.clone();
    stageGroup.quaternion.copy(stageCurrentQuat);

    let stageMode: "idle" | "dragging" | "holding" | "returning" = "idle";
    const uprightLocalCenter = new THREE.Vector3(0, 0.72, 0);
    const rotatedCenterOffset = new THREE.Vector3();
    let uprightRadius = 2.15;
    let bayHalfW = 1.49;
    let bayHalfH = 1.05;
    let bayRadius = 1.84;
    let stageScale = 0.66;
    let targetUprightScale = 0.66;
    let targetBayScale = 1.15;
    let originWorldX = 0;
    let originWorldY = 0;
    let originStageScale = 0.66;
    let explodedScaleFactor = 1.0;
    let stageVelYaw = 0;
    let stageVelPitch = 0;
    let stageReturnTimer: ReturnType<typeof setTimeout> | null = null;

    const scaleFactor = 8.2;
    const shellSeatedPos = new THREE.Vector3(0, BAY_CEILING * scaleFactor, 0);
    const panelSeatedQuat = new THREE.Quaternion().setFromAxisAngle(AXIS_Z, Math.PI);
    const panelTiltQuat = new THREE.Quaternion();

    let shellWrapper: THREE.Group | null = null;
    let lidPivot: THREE.Object3D | null = null;
    let shellMaterials: THREE.MeshStandardMaterial[] = [];
    const bottomPanelMaterials: THREE.MeshStandardMaterial[] = [];

    const ejectQuat = new THREE.Quaternion();
    const arcPos = new THREE.Vector3();
    const choreoTargetQuat = new THREE.Quaternion();

    const setStageModeSync = (next: "idle" | "dragging" | "holding" | "returning") => {
      if (stageMode !== next) {
        stageMode = next;
        setStageState(next);
      }
    };

    type PartState = {
      meta: PartMetadata;
      wrapper: THREE.Group;
      assembledPos: THREE.Vector3;
      explodedPos: THREE.Vector3;
      currentPos: THREE.Vector3;
      currentScale: number;
      mode: "idle" | "dragging" | "holding" | "returning";
      idleYaw: number;
      currentQuat: THREE.Quaternion;
      targetQuat: THREE.Quaternion;
      homeQuat: THREE.Quaternion;
      velYaw: number;
      velPitch: number;
      returnTimer: ReturnType<typeof setTimeout> | null;
      /** Pieces that sit apart in the laptop but side by side in the grid */
      pieces: { node: THREE.Object3D; seatedX: number; gatheredX: number }[];
    };

    const partStates: PartState[] = [];
    const meshToPart = new Map<THREE.Object3D, PartState>();
    const raycastMeshes: THREE.Object3D[] = [];

    const computeLayoutPositions = () => {
      const aspect = Math.max(camera.aspect, 0.35);
      const vHalf = THREE.MathUtils.degToRad(camera.fov * 0.5);
      const hHalf = Math.atan(Math.tan(vHalf) * aspect);
      const halfWidthAtZ = Math.tan(hHalf) * camera.position.z;
      const halfHeightAtZ = Math.tan(vHalf) * camera.position.z;
      const limitingHalfSpan = Math.sin(Math.min(vHalf, hHalf)) * camera.position.z;

      const uprightFill = aspect < 1.0 ? 0.78 : 0.72;
      targetUprightScale = Math.min(
        1.0,
        Math.max(0.28, (limitingHalfSpan * uprightFill) / uprightRadius)
      );

      const vw = container.clientWidth || window.innerWidth || 1;
      const vh = container.clientHeight || window.innerHeight || 1;
      const sr = sourceRectRef.current;
      if (sr && sr.width > 0 && sr.height > 0) {
        const srcCx = sr.left + sr.width * 0.5;
        const srcCy = sr.top + sr.height * 0.5;
        originWorldX = ((srcCx / vw) * 2 - 1) * halfWidthAtZ;
        originWorldY = (-(srcCy / vh) * 2 + 1) * halfHeightAtZ;
        const targetRadiusPx = Math.min(sr.width, sr.height) * 0.88 * 0.5;
        const pxPerWorld = vh / (2 * Math.sin(vHalf) * camera.position.z);
        originStageScale = Math.min(
          1.2,
          Math.max(0.22, targetRadiusPx / (uprightRadius * pxPerWorld))
        );
      } else {
        originWorldX = 0;
        originWorldY = 0;
        originStageScale = targetUprightScale;
      }

      targetBayScale = Math.min(
        1.32,
        Math.max(
          0.32,
          Math.min(
            (halfWidthAtZ * 0.80) / bayHalfW,
            (halfHeightAtZ * 0.74) / bayHalfH,
            (limitingHalfSpan * 0.90) / bayRadius
          )
        )
      );

      if (aspect >= 1.15) {
        const colSpacing = Math.min((halfWidthAtZ * 1.38) / 4.0, 1.44);
        const rowSpacing = Math.min(halfHeightAtZ * 0.78, 1.54);
        explodedScaleFactor = Math.min(
          1.0,
          Math.max(
            0.35,
            Math.min((halfWidthAtZ - 2.0 * colSpacing) / 0.92, colSpacing / 1.34, rowSpacing / 1.46)
          )
        );

        for (const ps of partStates) {
          if (ps.meta.assembledOnly) continue;
          const [col, row] = ps.meta.slot;
          const ex = (col - 2.0) * colSpacing;
          const ey = (0.5 - row) * rowSpacing + 0.04;
          ps.explodedPos.set(ex, ey, 0);
        }
      } else {
        const colSpacing = Math.min((halfWidthAtZ * 1.24) / 2.0, 1.32);
        const gridParts = partStates.filter((ps) => !ps.meta.assembledOnly);
        const rowSpan = Math.max(Math.ceil(gridParts.length / 3) - 1, 1);
        // Rows fit between the buttons, which wrap here, and the part details card
        const rowSpacing = Math.min((halfHeightAtZ * 1.02) / rowSpan, 1.22);
        explodedScaleFactor = Math.min(
          1.0,
          Math.max(
            0.24,
            Math.min((halfWidthAtZ - colSpacing) / 0.82, colSpacing / 1.58, rowSpacing / 1.46)
          )
        );

        gridParts.forEach((ps, i) => {
          const row = Math.floor(i / 3);
          // A last row that isn't full is centred
          const inRow = Math.min(gridParts.length - row * 3, 3);
          const ex = ((i % 3) - (inRow - 1) / 2) * colSpacing;
          const ey = (rowSpan / 2 - row) * rowSpacing + halfHeightAtZ * 0.04;
          ps.explodedPos.set(ex, ey, 0);
        });
      }
    };

    const handleResize = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.position.z = 6.4;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      computeLayoutPositions();
    };

    Promise.all([loadModel(TEARDOWN_URL), loadModel(LAPTOP_URL)]).then(([tdGltf, shGltf]) => {
      if (disposed) return;

      // 1. Mount the same Acer Aspire 7 the visitor clicked inside stageGroup
      const shScene = shGltf.scene.clone(true);
      shScene.scale.setScalar(scaleFactor);

      shellWrapper = new THREE.Group();
      shellWrapper.rotation.z = Math.PI;
      shellWrapper.position.copy(shellSeatedPos);
      shellWrapper.add(shScene);

      lidPivot = shScene.getObjectByName("Aspire7_LidPivot") ?? null;
      if (lidPivot) {
        lidPivot.rotation.x = LID_OPEN_RX;
      }

      // Measure exact open-lid center & bounding sphere in stageGroup local space before parenting
      shellWrapper.updateMatrixWorld(true);
      const openBox = new THREE.Box3().setFromObject(shellWrapper);
      openBox.getCenter(uprightLocalCenter);
      let maxOpenR = 0;
      const measureVertex = new THREE.Vector3();
      shellWrapper.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.geometry) {
          const pos = obj.geometry.attributes.position;
          if (!pos) return;
          for (let i = 0; i < pos.count; i++) {
            measureVertex.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
            const d = measureVertex.distanceTo(uprightLocalCenter);
            if (d > maxOpenR) maxOpenR = d;
          }
        }
      });
      uprightRadius = (maxOpenR > 0 ? maxOpenR : 2.1) + 0.06;

      // Measure closed-lid footprint for Open Back Panel bay framing
      if (lidPivot) {
        lidPivot.rotation.x = LID_CLOSED_RX;
        shellWrapper.updateMatrixWorld(true);
      }
      const closedBox = new THREE.Box3().setFromObject(shellWrapper);
      const closedSize = new THREE.Vector3();
      closedBox.getSize(closedSize);
      bayHalfW = Math.max(closedSize.x * 0.5, 0.5);
      bayHalfH = Math.max(closedSize.z * 0.5, 0.5);
      bayRadius = Math.hypot(bayHalfW, bayHalfH, closedSize.y * 0.5) + 0.06;

      if (lidPivot) {
        lidPivot.rotation.x = LID_OPEN_RX;
        shellWrapper.updateMatrixWorld(true);
      }

      stageGroup.add(shellWrapper);

      // 2. Take the bottom cover off the laptop and mount it with the internals, so each
      // part can move on its own. Every part's position is where it sits in the open bay.
      const tdScene = tdGltf.scene.clone(true);
      const bottomPanel = shScene.getObjectByName("Part_BottomPanel");
      if (bottomPanel) {
        tdScene.add(bottomPanel);
        bottomPanel.position.y = BAY_CEILING - bottomPanel.position.y;
      }
      shellMaterials = prepareModel(shScene);
      prepareModel(tdScene);

      for (const meta of TEARDOWN_PARTS) {
        const found = tdScene.getObjectByName(meta.id);
        if (!found) continue;

        const wrapper = new THREE.Group();
        const assembledPos = found.position.clone().multiplyScalar(scaleFactor);

        if (meta.assembledOnly) {
          found.traverse((obj) => {
            if (obj instanceof THREE.Mesh && obj.material) {
              const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
              for (const mat of ms) {
                if (mat instanceof THREE.MeshStandardMaterial) {
                  bottomPanelMaterials.push(mat);
                }
              }
            }
          });
        }

        const pieces: PartState["pieces"] = [];
        if (meta.id === "Part_Speakers") {
          for (const node of found.children) {
            const side = Math.sign(node.position.x);
            pieces.push({ node, seatedX: node.position.x, gatheredX: side * 0.031 });
          }
        }

        found.position.set(0, 0, 0);
        found.scale.setScalar(scaleFactor);
        wrapper.add(found);
        wrapper.position.copy(assembledPos);
        wrapper.quaternion.copy(meta.assembledOnly ? panelSeatedQuat : identityQuat);
        stageGroup.add(wrapper);

        const defaultPitch = 0.85;
        const homeQuat = buildIdleQuat(defaultPitch, 0.18 * meta.spinDirection, new THREE.Quaternion());

        const state: PartState = {
          meta,
          wrapper,
          assembledPos,
          explodedPos: assembledPos.clone(),
          currentPos: assembledPos.clone(),
          currentScale: 1.0,
          mode: "idle",
          idleYaw: 0.18 * meta.spinDirection,
          currentQuat: (meta.assembledOnly ? panelSeatedQuat : identityQuat).clone(),
          targetQuat: (meta.assembledOnly ? panelSeatedQuat : identityQuat).clone(),
          homeQuat,
          velYaw: 0,
          velPitch: 0,
          returnTimer: null,
          pieces,
        };

        found.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            meshToPart.set(obj, state);
            raycastMeshes.push(obj);
          }
        });

        partStates.push(state);
      }

      computeLayoutPositions();
      stageScale = originStageScale;
      stageGroup.scale.setScalar(stageScale);
      stageGroup.quaternion.copy(stageCurrentQuat);
      rotatedCenterOffset
        .copy(uprightLocalCenter)
        .applyQuaternion(stageCurrentQuat)
        .multiplyScalar(-stageScale);
      stageGroup.position.set(
        originWorldX + rotatedCenterOffset.x,
        originWorldY + rotatedCenterOffset.y,
        rotatedCenterOffset.z
      );
      renderer.render(scene, camera);

      modelReady = true;
      setIsLoaded(true);
      if (!readyEmitted) {
        readyEmitted = true;
        onReadyRef.current?.();
      }
      if (!closeRequestedRef.current) {
        setAnimationTarget("exploded");
      }
    }).catch((err) => {
      // Never leave the visitor behind an empty, scroll-locked overlay
      console.error("Could not load the laptop teardown", err);
      if (!disposed) onCloseRef.current();
    });

    handleResize();
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const stepYawQuat = new THREE.Quaternion();
    const stepPitchQuat = new THREE.Quaternion();

    let activeDragPart: PartState | null = null;
    let isStageDragging = false;
    let activePointerId: number | null = null;
    let lastX = 0;
    let lastY = 0;
    let hoveredState: PartState | null = null;

    const updateRaycaster = (clientX: number, clientY: number): PartState | null => {
      const rect = container.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(raycastMeshes, false);
      for (const hit of hits) {
        const ps = meshToPart.get(hit.object);
        if (!ps || !ps.wrapper.visible) continue;
        if (viewTargetRef.current !== "assembled" && ps.meta.assembledOnly) continue;
        return ps;
      }
      return null;
    };

    const schedulePartReturn = (ps: PartState) => {
      if (ps.returnTimer) clearTimeout(ps.returnTimer);
      ps.returnTimer = setTimeout(() => {
        if (disposed || ps.mode === "dragging") return;
        ps.mode = "returning";
      }, 2000);
    };

    const scheduleStageReturn = () => {
      if (stageReturnTimer) clearTimeout(stageReturnTimer);
      stageReturnTimer = setTimeout(() => {
        if (disposed || stageMode === "dragging") return;
        setStageModeSync("returning");
      }, 2000);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;

      if (viewTargetRef.current !== "exploded") {
        if (stageReturnTimer) {
          clearTimeout(stageReturnTimer);
          stageReturnTimer = null;
        }
        isStageDragging = true;
        activePointerId = e.pointerId;
        lastX = e.clientX;
        lastY = e.clientY;
        stageVelYaw = 0;
        stageVelPitch = 0;
        stageTargetQuat.copy(stageCurrentQuat);
        setStageModeSync("dragging");
        container.style.cursor = "grabbing";
        try {
          container.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
        return;
      }

      const hit = updateRaycaster(e.clientX, e.clientY);
      if (!hit) return;

      if (hit.returnTimer) {
        clearTimeout(hit.returnTimer);
        hit.returnTimer = null;
      }
      activeDragPart = hit;
      activePointerId = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
      hit.velYaw = 0;
      hit.velPitch = 0;
      hit.targetQuat.copy(hit.currentQuat);
      hit.mode = "dragging";
      hoveredState = hit;
      setHoveredPart(hit.meta);
      container.style.cursor = "grabbing";

      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isStageDragging && activePointerId === e.pointerId) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;

        const sens = 0.009;
        const dYaw = dx * sens;
        const dPitch = dy * sens;

        stepYawQuat.setFromAxisAngle(AXIS_Y, dYaw);
        stepPitchQuat.setFromAxisAngle(AXIS_X, dPitch);
        stageTargetQuat.premultiply(stepYawQuat).premultiply(stepPitchQuat).normalize();
        stageVelYaw = dYaw * 0.45;
        stageVelPitch = dPitch * 0.45;
        return;
      }

      if (activeDragPart && activePointerId === e.pointerId) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;

        const sens = 0.01;
        const dYaw = dx * sens;
        const dPitch = dy * sens;

        stepYawQuat.setFromAxisAngle(AXIS_Y, dYaw);
        stepPitchQuat.setFromAxisAngle(AXIS_X, dPitch);
        activeDragPart.targetQuat.premultiply(stepYawQuat).premultiply(stepPitchQuat).normalize();
        activeDragPart.velYaw = dYaw * 0.45;
        activeDragPart.velPitch = dPitch * 0.45;
        return;
      }

      const hit = updateRaycaster(e.clientX, e.clientY);
      if (hit !== hoveredState) {
        hoveredState = hit;
        setHoveredPart(hit ? hit.meta : null);
      }
      if (viewTargetRef.current !== "exploded") {
        container.style.cursor = "grab";
      } else {
        container.style.cursor = hit ? "grab" : "default";
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      try {
        if (container.hasPointerCapture(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      activePointerId = null;

      if (isStageDragging) {
        isStageDragging = false;
        setStageModeSync("holding");
        scheduleStageReturn();
        container.style.cursor = "grab";
        return;
      }

      if (activeDragPart) {
        const ps = activeDragPart;
        activeDragPart = null;
        ps.mode = "holding";
        schedulePartReturn(ps);
        container.style.cursor = hoveredState ? "grab" : "default";
      }
    };

    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerup", onPointerUp);
    container.addEventListener("pointercancel", onPointerUp);

    snapshotAssembledAngleRef.current = () => {
      if (animProgress <= 0.01) {
        uprightHomeQuat.copy(stageCurrentQuat).normalize();
        alignUndersideHemisphere();
      }
    };

    clearActiveDragsRef.current = () => {
      activeDragPart = null;
      isStageDragging = false;
      activePointerId = null;
      if (stageReturnTimer) {
        clearTimeout(stageReturnTimer);
        stageReturnTimer = null;
      }
      stageVelYaw = 0;
      stageVelPitch = 0;
      setStageModeSync("idle");
      for (const ps of partStates) {
        if (ps.returnTimer) {
          clearTimeout(ps.returnTimer);
          ps.returnTimer = null;
        }
        ps.velYaw = 0;
        ps.velPitch = 0;
        ps.mode = "idle";
      }
    };

    let prevTime = performance.now();

    const animate = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      const dt = Math.min((now - prevTime) / 1000, 0.05);
      prevTime = now;

      const targetP = targetPRef.current;
      if (modelReady) {
        const diff = targetP - animProgress;
        if (Math.abs(diff) < 0.0005) {
          animProgress = targetP;
          animVelocity = 0;
        } else {
          const maxSpeed = 1 / ANIM_DURATION_SEC;
          const desiredVel = Math.sign(diff) * Math.min(maxSpeed, Math.abs(diff) * 14);
          animVelocity += (desiredVel - animVelocity) * (1 - Math.exp(-14 * dt));
          animProgress = clamp01(animProgress + animVelocity * dt);
          if ((diff > 0 && animProgress > targetP) || (diff < 0 && animProgress < targetP)) {
            animProgress = targetP;
            animVelocity = 0;
          }
        }
      }

      if (closeRequestedRef.current) {
        if (animProgress > 0.001) {
          const targetMorph = clamp01(animProgress / 0.24);
          heroMorph += (targetMorph - heroMorph) * (1 - Math.exp(-12 * dt));
          if (animProgress < 0.02) {
            heroMorph = Math.min(heroMorph, targetMorph);
          }
        } else {
          heroMorph = Math.max(0, heroMorph - dt / MORPH_DURATION_SEC);
        }
      } else if (modelReady) {
        heroMorph = Math.min(1, heroMorph + dt / MORPH_DURATION_SEC);
      }

      const morphEase = easeInOutCubic(heroMorph);
      if (backdropRef.current) {
        backdropRef.current.style.opacity = (0.94 * morphEase).toFixed(4);
      }
      if (chromeRef.current) {
        chromeRef.current.style.opacity = morphEase.toFixed(4);
      }

      const p = animProgress;

      if (closeRequestedRef.current && p <= 0.0005 && heroMorph <= 0.002) {
        animProgress = 0;
        animVelocity = 0;
        heroMorph = 0;
        if (!closingStartedRef.current) {
          closingStartedRef.current = true;
          syncAnimPhase("closing", "");
          if (lidPivot) lidPivot.rotation.x = LID_OPEN_RX;
          stageScale = originStageScale;
          stageGroup.scale.setScalar(stageScale);
          stageGroup.quaternion.copy(stageCurrentQuat);
          rotatedCenterOffset
            .copy(uprightLocalCenter)
            .applyQuaternion(stageCurrentQuat)
            .multiplyScalar(-stageScale);
          stageGroup.position.set(
            originWorldX + rotatedCenterOffset.x,
            originWorldY + rotatedCenterOffset.y,
            rotatedCenterOffset.z
          );
          renderer.render(scene, camera);

          const finalLaptopQuat = stageCurrentQuat.clone().multiply(qRollPi).normalize();
          const finalTuple: QuatTuple = [
            finalLaptopQuat.x,
            finalLaptopQuat.y,
            finalLaptopQuat.z,
            finalLaptopQuat.w,
          ];
          closeRafId = requestAnimationFrame(() => {
            if (!disposed) onCloseRef.current(finalTuple);
          });
        }
        return;
      } else if (p < targetP - 0.0005) {
        syncAnimPhase("disassembling", getTimelineStatusLabel("disassembling", p, targetP));
      } else if (p > targetP + 0.0005) {
        syncAnimPhase("reassembling", getTimelineStatusLabel("reassembling", p, targetP));
      } else if (targetP === 1.0) {
        syncAnimPhase("exploded");
      } else if (Math.abs(targetP - OPEN_BAY_P) < 0.02) {
        syncAnimPhase("open_bay");
      } else {
        syncAnimPhase("assembled");
      }

      // 1. Animate display lid closing (p: 0.02 -> 0.16) / opening (0.16 -> 0.02)
      if (lidPivot) {
        const lidT = easeInOutCubic(clamp01((p - 0.02) / 0.14));
        lidPivot.rotation.x = LID_OPEN_RX + (LID_CLOSED_RX - LID_OPEN_RX) * lidT;
      }

      // 2. Animate stage orientation & scale across Main Page Slot -> Center Stage -> Open Bay -> Exploded Grid
      const isTransitioning = Math.abs(p - targetP) > 0.0005;
      const settledTargetQuat =
        Math.abs(targetP - OPEN_BAY_P) < 0.02 ? undersideHomeQuat : uprightHomeQuat;
      const activeUprightScale = originStageScale + (targetUprightScale - originStageScale) * morphEase;

      if (p <= 0.28) {
        const flipT = easeInOutCubic(clamp01((p - 0.08) / 0.20));
        stageScale = activeUprightScale + (targetBayScale - activeUprightScale) * flipT;
        if (isTransitioning || p > 0.001) {
          stageCurrentQuat.copy(uprightHomeQuat).slerp(undersideHomeQuat, flipT);
          stageTargetQuat.copy(stageCurrentQuat);
        }
      } else if (p <= 0.56) {
        stageScale = targetBayScale;
        if (isTransitioning) {
          stageCurrentQuat.copy(undersideHomeQuat);
          stageTargetQuat.copy(undersideHomeQuat);
        }
      } else {
        const levelT = easeInOutCubic(clamp01((p - 0.56) / 0.30));
        stageScale = targetBayScale + (1.0 - targetBayScale) * levelT;
        stageCurrentQuat.copy(undersideHomeQuat).slerp(identityQuat, levelT);
        stageTargetQuat.copy(stageCurrentQuat);
        if (stageMode !== "idle") {
          setStageModeSync("idle");
        }
      }

      // Interactive 360° stage drag when settled in Assembled or Open Bay view
      if (!isTransitioning && (p <= 0.001 || Math.abs(p - OPEN_BAY_P) < 0.02)) {
        if (stageMode === "idle") {
          stageCurrentQuat.slerp(settledTargetQuat, 1 - Math.exp(-7.0 * dt));
        } else if (stageMode === "dragging") {
          stageCurrentQuat.slerp(stageTargetQuat, 1 - Math.exp(-20.0 * dt));
        } else if (stageMode === "holding") {
          if (Math.abs(stageVelYaw) > 1e-4 || Math.abs(stageVelPitch) > 1e-4) {
            stepYawQuat.setFromAxisAngle(AXIS_Y, stageVelYaw);
            stepPitchQuat.setFromAxisAngle(AXIS_X, stageVelPitch);
            stageTargetQuat.premultiply(stepYawQuat).premultiply(stepPitchQuat).normalize();
            const friction = Math.exp(-7 * dt);
            stageVelYaw *= friction;
            stageVelPitch *= friction;
          }
          stageCurrentQuat.slerp(stageTargetQuat, 1 - Math.exp(-12.0 * dt));
        } else if (stageMode === "returning") {
          stageCurrentQuat.slerp(settledTargetQuat, 1 - Math.exp(-4.2 * dt));
          stageTargetQuat.copy(stageCurrentQuat);
          if (stageCurrentQuat.angleTo(settledTargetQuat) < 0.012) {
            stageCurrentQuat.copy(settledTargetQuat);
            stageTargetQuat.copy(settledTargetQuat);
            setStageModeSync("idle");
          }
        }
      }

      bayLight.intensity =
        2.1 *
        easeInOutCubic(clamp01((p - 0.1) / 0.18)) *
        (1 - easeInOutCubic(clamp01((p - 0.56) / 0.3)));

      stageGroup.scale.setScalar(stageScale);
      stageGroup.quaternion.copy(stageCurrentQuat);
      // Smoothly glide geometric center from main page slot into full-stage center, then blend to bay origin
      const centerWeight = 1 - easeInOutCubic(clamp01(p / 0.24));
      const originWeight = (1 - morphEase) * centerWeight;
      rotatedCenterOffset
        .copy(uprightLocalCenter)
        .applyQuaternion(stageCurrentQuat)
        .multiplyScalar(-stageScale * centerWeight);
      stageGroup.position.set(
        originWorldX * originWeight + rotatedCenterOffset.x,
        originWorldY * originWeight + rotatedCenterOffset.y + 0.03 * morphEase * centerWeight,
        rotatedCenterOffset.z
      );

      // 3. Animate main laptop shell receding smoothly after components exit bottom bay (0.76 -> 0.96)
      if (shellWrapper) {
        const shellFadeT = easeInOutCubic(clamp01((p - 0.76) / 0.20));
        const shellOpacity = 1 - shellFadeT;
        for (const sm of shellMaterials) {
          sm.opacity = shellOpacity;
          const isOpaque = shellOpacity >= 0.99;
          sm.transparent = !isOpaque;
          sm.depthWrite = isOpaque;
        }
        shellWrapper.visible = shellOpacity > 0.01;
        shellWrapper.position.set(0, shellSeatedPos.y, shellSeatedPos.z - shellFadeT * 1.4);
      }

      // 4. Animate Part_BottomPanel & all 10 internal components into/out of bottom cavity bay
      for (const ps of partStates) {
        const choreo = PART_CHOREOGRAPHY[ps.meta.id] ?? {
          start: 0.42,
          end: 0.85,
          liftZ: 0.85,
          ejectPitch: 0.15,
        };
        const rawT = clamp01((p - choreo.start) / (choreo.end - choreo.start));

        if (ps.meta.assembledOnly) {
          const panelEase = easeInOutCubic(rawT);
          const opacity = 1 - panelEase;
          for (const mat of bottomPanelMaterials) {
            mat.opacity = opacity;
            const isOpaque = opacity >= 0.99;
            mat.transparent = !isOpaque;
            mat.depthWrite = isOpaque;
          }
          ps.wrapper.visible = opacity > 0.01;
          ps.currentPos.copy(ps.assembledPos);
          // Lift outward (+Y in stageGroup, directly toward camera when upside-down!)
          ps.currentPos.y += panelEase * choreo.liftZ;
          panelTiltQuat.setFromAxisAngle(AXIS_X, choreo.ejectPitch * panelEase);
          ps.currentQuat.copy(panelSeatedQuat).multiply(panelTiltQuat);
          ps.wrapper.position.copy(ps.currentPos);
          ps.wrapper.scale.setScalar(1.0);
          ps.wrapper.quaternion.copy(ps.currentQuat);
          continue;
        }

        // Seat components cleanly inside laptop cavity when p <= 0.38; fan out via curved 3D arc after
        const posT = easeOutBackSubtle(rawT);
        const arcWave = Math.sin(Math.PI * easeInOutCubic(rawT));
        const arcLift = arcWave * choreo.liftZ;
        const worldLevelBlend = easeInOutCubic(clamp01((p - 0.56) / 0.30));

        arcPos.copy(ps.assembledPos).lerp(ps.explodedPos, posT);
        arcPos.y += arcLift * (1 - worldLevelBlend);
        arcPos.z += arcLift * worldLevelBlend;
        ps.currentPos.copy(arcPos);

        const targetExplodedScale = ps.meta.explodedScale * explodedScaleFactor;
        const baseScale = 1.0 + (targetExplodedScale - 1.0) * easeInOutCubic(rawT);
        const hoverBoost = rawT >= 0.999 && hoveredState === ps ? 1.12 : 1.0;
        const targetScale = baseScale * hoverBoost;
        ps.currentScale += (targetScale - ps.currentScale) * (1 - Math.exp(-12.0 * dt));

        if (rawT < 0.999) {
          const rotEase = easeInOutCubic(rawT);
          choreoTargetQuat.copy(identityQuat).slerp(ps.homeQuat, rotEase);
          ejectQuat.setFromAxisAngle(AXIS_X, arcWave * choreo.ejectPitch);
          choreoTargetQuat.multiply(ejectQuat).normalize();
          ps.currentQuat.copy(choreoTargetQuat);
          ps.targetQuat.copy(choreoTargetQuat);
          ps.idleYaw = 0.18 * ps.meta.spinDirection;
        } else if (ps.mode === "idle") {
          const spinRate = hoveredState === ps ? 0.08 : 0.30;
          ps.idleYaw += spinRate * ps.meta.spinDirection * dt;
          buildIdleQuat(0.85, ps.idleYaw, ps.targetQuat);
          ps.currentQuat.slerp(ps.targetQuat, 1 - Math.exp(-8.0 * dt));
        } else if (ps.mode === "dragging") {
          ps.currentQuat.slerp(ps.targetQuat, 1 - Math.exp(-20.0 * dt));
        } else if (ps.mode === "holding") {
          if (Math.abs(ps.velYaw) > 1e-4 || Math.abs(ps.velPitch) > 1e-4) {
            stepYawQuat.setFromAxisAngle(AXIS_Y, ps.velYaw);
            stepPitchQuat.setFromAxisAngle(AXIS_X, ps.velPitch);
            ps.targetQuat.premultiply(stepYawQuat).premultiply(stepPitchQuat).normalize();
            const friction = Math.exp(-7 * dt);
            ps.velYaw *= friction;
            ps.velPitch *= friction;
          }
          ps.currentQuat.slerp(ps.targetQuat, 1 - Math.exp(-12.0 * dt));
        } else if (ps.mode === "returning") {
          ps.currentQuat.slerp(ps.homeQuat, 1 - Math.exp(-4.2 * dt));
          ps.targetQuat.copy(ps.currentQuat);
          if (ps.currentQuat.angleTo(ps.homeQuat) < 0.015) {
            ps.currentQuat.copy(ps.homeQuat);
            ps.idleYaw = 0.18 * ps.meta.spinDirection;
            ps.mode = "idle";
          }
        }

        for (const { node, seatedX, gatheredX } of ps.pieces) {
          node.position.x = seatedX + (gatheredX - seatedX) * easeInOutCubic(rawT);
        }

        ps.wrapper.position.copy(ps.currentPos);
        ps.wrapper.scale.setScalar(ps.currentScale);
        ps.wrapper.quaternion.copy(ps.currentQuat);
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      snapshotAssembledAngleRef.current = null;
      clearActiveDragsRef.current = null;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(closeRafId);
      if (stageReturnTimer) clearTimeout(stageReturnTimer);
      for (const ps of partStates) {
        if (ps.returnTimer) clearTimeout(ps.returnTimer);
      }
      resizeObserver.disconnect();
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointercancel", onPointerUp);
      studio.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Acer Aspire 7 Internal Hardware Teardown"
      data-teardown-mode={viewMode}
      data-anim-phase={animPhase}
      data-stage-state={stageState}
      data-hovered-part={hoveredPart?.id ?? ""}
      className="fixed inset-0 z-[100] h-[100dvh] w-screen overflow-hidden"
    >
      {/* Smooth in-place Research Locale atmospheric veil */}
      <div
        ref={backdropRef}
        className="pointer-events-none absolute inset-0 bg-[#060609] backdrop-blur-md"
        style={{ opacity: 0 }}
      />

      {/* Full-Viewport Single-Context 3D Stage */}
      <div
        ref={mountRef}
        className="absolute inset-0 h-full w-full"
        style={{ touchAction: "none" }}
      >
        {!isLoaded && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="font-mono text-xs uppercase tracking-widest text-zinc-400">
              Preparing 3D Hardware...
            </span>
          </div>
        )}
      </div>

      {/* Floating Minimal Overlay Chrome (no bordered popup navbar) */}
      <div
        ref={chromeRef}
        className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between"
        style={{ opacity: 0 }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-8 pt-4 sm:pt-6">
          {/* Left padding clears the pinned site logo */}
          <div className="flex min-h-[44px] items-center pl-[114px] sm:min-h-[48px] sm:pl-[136px]">
            <div className="px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/[0.08] backdrop-blur-md font-mono text-[10px] sm:text-[11px] uppercase tracking-widest text-zinc-300">
              Acer Aspire 7 • 16GB RAM
            </div>
          </div>

          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={handleToggleOpenBay}
              className={`px-3 py-1.5 sm:px-4 sm:py-2 rounded-full border backdrop-blur-md text-[10px] sm:text-xs font-mono uppercase tracking-wider transition-colors cursor-pointer ${
                viewMode === "open_bay"
                  ? "bg-orange-500/20 border-orange-400/60 text-orange-200 hover:bg-orange-500/30"
                  : "bg-white/[0.05] hover:bg-white/[0.12] border-white/15 text-zinc-200"
              }`}
            >
              {viewMode === "open_bay" ? "Close Back Panel" : "Open Back Panel"}
            </button>
            <button
              type="button"
              onClick={handleToggleExploded}
              className="px-3 py-1.5 sm:px-4 sm:py-2 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/15 backdrop-blur-md text-[10px] sm:text-xs font-mono uppercase tracking-wider text-zinc-200 transition-colors cursor-pointer"
            >
              {viewMode === "exploded" ? "Assembled Laptop" : "Exploded View"}
            </button>
            <button
              type="button"
              onClick={handleReassembleAndClose}
              className="px-3 py-1.5 sm:px-4 sm:py-2 rounded-full bg-white text-black hover:bg-zinc-200 text-[10px] sm:text-xs font-mono uppercase tracking-wider font-semibold transition-colors cursor-pointer"
            >
              Reassemble & Close
            </button>
          </div>
        </div>

        {/* Floating Hardware Info / Status HUD (Bottom Center) */}
        <div className="px-4 sm:px-6 pb-4 sm:pb-5 flex justify-center items-end">
          {hoveredPart ? (
            <div className="w-full max-w-2xl rounded-2xl bg-zinc-950/90 border border-white/15 px-4 py-3 sm:px-5 sm:py-4 backdrop-blur-xl shadow-2xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="h-2 w-2 rounded-full bg-orange-400" />
                  <span className="font-mono text-[10px] uppercase tracking-widest text-orange-300">
                    {hoveredPart.category}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-zinc-400">
                  {hoveredPart.spec}
                </span>
              </div>
              <h4 className="mt-1.5 text-base sm:text-lg font-semibold text-white">
                {hoveredPart.name}
              </h4>
              <p className="mt-1 text-xs sm:text-sm text-zinc-400 leading-relaxed">
                {hoveredPart.description}
              </p>
            </div>
          ) : hudStatusText ? (
            <div className="flex items-center gap-2.5 px-4 py-2 rounded-full bg-white/[0.06] border border-white/15 backdrop-blur-md font-mono text-xs text-zinc-200">
              <span className="h-2 w-2 rounded-full bg-orange-400 animate-pulse" />
              <span>{hudStatusText}</span>
            </div>
          ) : (
            <div className="px-4 py-2 rounded-full bg-white/[0.04] border border-white/[0.08] backdrop-blur-md font-mono text-xs text-zinc-400">
              {viewMode === "exploded"
                ? "Hover any component for specs • Drag any part to rotate 360°"
                : viewMode === "open_bay"
                ? "Drag anywhere to rotate open bay 360° • Hover any component for specs"
                : "Drag anywhere to rotate Acer Aspire 7 360° • Click Open Back Panel to inspect"}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export { LaptopTeardownModal };
