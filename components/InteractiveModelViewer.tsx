"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { loadModel, prepareModel, setupStudio } from "./studio3d";

export type QuatTuple = [number, number, number, number];

export interface SourceRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SyncedQuat {
  quat: QuatTuple;
  seq: number;
}

export interface InteractiveModelViewerProps {
  /** Public URL to the GLB model, e.g. "/models/web/webcam.glb" */
  modelUrl: string;
  /** Accessible aria-label for the interactive 3D hardware */
  label: string;
  /** Rotate 180 deg around Z for models that hang upside down */
  flipUpsideDown?: boolean;
  /** Starting horizontal yaw angle in radians */
  initialYaw?: number;
  /** Neutral showcase pitch tilt in radians */
  defaultPitch?: number;
  /** Idle spin angular speed in radians/second */
  spinSpeed?: number;
  /** Spin direction: 1 or -1 */
  spinDirection?: 1 | -1;
  /** Milliseconds to wait after release before auto-returning */
  autoReturnDelayMs?: number;
  /** Fraction of smaller canvas dimension filled by the exact 360-deg bounding sphere */
  fillRatio?: number;
  /** Optional click handler (fires only on short click, not drag) */
  onClick?: (currentQuat: QuatTuple, sourceRect: SourceRect) => void;
  /** Pause idle spin & auto-return while modal overlay is open */
  paused?: boolean;
  /** External quaternion synced back into viewer on modal close */
  syncedQuat?: SyncedQuat | null;
  /** Optional subtle hover hint pill shown on mouse hover */
  hoverHint?: string;
  /** Optional Tailwind sizing classes */
  className?: string;
}

type InteractionState = "idle" | "dragging" | "holding" | "returning";

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);

function buildIdleQuaternion(pitch: number, yaw: number, out: THREE.Quaternion): THREE.Quaternion {
  const qTilt = new THREE.Quaternion().setFromAxisAngle(AXIS_X, pitch);
  const qSpin = new THREE.Quaternion().setFromAxisAngle(AXIS_Y, yaw);
  return out.copy(qTilt).multiply(qSpin).normalize();
}

export default function InteractiveModelViewer({
  modelUrl,
  label,
  flipUpsideDown = false,
  initialYaw = -0.32,
  defaultPitch = 0.14,
  spinSpeed = 0.28,
  spinDirection = 1,
  autoReturnDelayMs = 2000,
  fillRatio = 0.68,
  onClick,
  paused = false,
  syncedQuat = null,
  hoverHint,
  className = "w-full h-[260px] sm:h-[300px] lg:h-[320px]",
}: InteractiveModelViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onClickRef = useRef(onClick);
  const pausedRef = useRef(paused);
  const applySyncedQuatRef = useRef<((q: QuatTuple) => void) | null>(null);
  const [status, setStatus] = useState<InteractionState>("idle");

  useEffect(() => {
    onClickRef.current = onClick;
  }, [onClick]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    if (syncedQuat && applySyncedQuatRef.current) {
      applySyncedQuatRef.current(syncedQuat.quat);
    }
  }, [syncedQuat]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let isVisible = true;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.opacity = "0";
    renderer.domElement.style.transition = prefersReducedMotion ? "" : "opacity 600ms ease-out";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
    let boundingRadius = 1.0;

    const fitCameraToSphere = () => {
      const vHalf = THREE.MathUtils.degToRad(camera.fov * 0.5);
      const hHalf = Math.atan(Math.tan(vHalf) * Math.max(camera.aspect, 0.25));
      const limitingHalf = Math.min(vHalf, hHalf);
      const dist = boundingRadius / (Math.sin(limitingHalf) * fillRatio);
      camera.position.set(0, 0, dist);
      camera.lookAt(0, 0, 0);
    };
    fitCameraToSphere();

    const studio = setupStudio(renderer, scene, { radius: 1.35 });

    // Pivot Group driven by unlimited 360-degree Quaternions
    const pivotGroup = new THREE.Group();
    const currentQuat = buildIdleQuaternion(defaultPitch, initialYaw, new THREE.Quaternion());
    const targetQuat = currentQuat.clone();
    const returnTargetQuat = currentQuat.clone();
    const stepYawQuat = new THREE.Quaternion();
    const stepPitchQuat = new THREE.Quaternion();

    pivotGroup.quaternion.copy(currentQuat);
    scene.add(pivotGroup);

    const orientationGroup = new THREE.Group();
    if (flipUpsideDown) {
      orientationGroup.rotation.z = Math.PI;
    }
    pivotGroup.add(orientationGroup);

    let modelInstance: THREE.Object3D | null = null;
    loadModel(modelUrl)
      .then((gltf) => {
        if (disposed) return;
        const clone = gltf.scene.clone(true);
        prepareModel(clone);

        const box = new THREE.Box3().setFromObject(clone);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const scale = 1.8 / maxDim;
        clone.scale.setScalar(scale);
        clone.position.set(-center.x * scale, -center.y * scale, -center.z * scale);

        // Measure true maximum vertex distance from pivot origin so 360-degree rotation never clips.
        // Done before joining the scene, so the idle motion can't change the result.
        clone.updateMatrixWorld(true);
        let maxR = 0;
        const v = new THREE.Vector3();
        clone.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.geometry) {
            const pos = obj.geometry.attributes.position;
            if (!pos) return;
            for (let i = 0; i < pos.count; i++) {
              v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
              const d = v.length();
              if (d > maxR) maxR = d;
            }
          }
        });
        orientationGroup.add(clone);
        modelInstance = clone;
        boundingRadius = (maxR > 0 ? maxR : 0.96) + 0.04;
        fitCameraToSphere();
        renderer.domElement.style.opacity = "1";
      })
      .catch((err) => {
        console.error(`Could not load 3D model ${modelUrl}`, err);
      });

    const handleResize = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      fitCameraToSphere();
    };
    handleResize();
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    intersectionObserver.observe(container);

    // Unlimited 360-degree Quaternion Drag + Auto-Return State Machine
    let mode: InteractionState = "idle";
    let idleYaw = initialYaw;
    let velYaw = 0;
    let velPitch = 0;
    let returnTimer: ReturnType<typeof setTimeout> | null = null;

    let activePointerId: number | null = null;
    let downX = 0;
    let downY = 0;
    let maxMoveDist = 0;
    let lastPointerX = 0;
    let lastPointerY = 0;

    const setMode = (next: InteractionState) => {
      if (mode !== next) {
        mode = next;
        setStatus(next);
      }
    };

    const clearReturnTimer = () => {
      if (returnTimer !== null) {
        clearTimeout(returnTimer);
        returnTimer = null;
      }
    };

    const scheduleAutoReturn = () => {
      clearReturnTimer();
      returnTimer = setTimeout(() => {
        if (disposed || mode === "dragging" || pausedRef.current) return;
        buildIdleQuaternion(defaultPitch, initialYaw, returnTargetQuat);
        setMode("returning");
      }, autoReturnDelayMs);
    };

    applySyncedQuatRef.current = (quatTuple: QuatTuple) => {
      const q = new THREE.Quaternion(
        quatTuple[0],
        quatTuple[1],
        quatTuple[2],
        quatTuple[3]
      ).normalize();
      currentQuat.copy(q);
      targetQuat.copy(q);
      velYaw = 0;
      velPitch = 0;
      clearReturnTimer();

      const qNoPitch = new THREE.Quaternion()
        .setFromAxisAngle(AXIS_X, -defaultPitch)
        .multiply(q)
        .normalize();
      const euler = new THREE.Euler().setFromQuaternion(qNoPitch, "YXZ");
      idleYaw = euler.y;

      const expected = buildIdleQuaternion(defaultPitch, idleYaw, new THREE.Quaternion());
      if (currentQuat.angleTo(expected) > 0.08) {
        setMode("holding");
        scheduleAutoReturn();
      } else {
        setMode("idle");
      }
      pivotGroup.quaternion.copy(currentQuat);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      clearReturnTimer();
      activePointerId = e.pointerId;
      downX = e.clientX;
      downY = e.clientY;
      maxMoveDist = 0;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      velYaw = 0;
      velPitch = 0;
      targetQuat.copy(currentQuat);
      setMode("dragging");
      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId || mode !== "dragging") return;
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      maxMoveDist = Math.max(maxMoveDist, Math.hypot(e.clientX - downX, e.clientY - downY));
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;

      const sensitivity = 0.009;
      const dYaw = dx * sensitivity;
      const dPitch = dy * sensitivity;

      stepYawQuat.setFromAxisAngle(AXIS_Y, dYaw);
      stepPitchQuat.setFromAxisAngle(AXIS_X, dPitch);
      targetQuat.premultiply(stepYawQuat).premultiply(stepPitchQuat).normalize();

      velYaw = dYaw * 0.45;
      velPitch = dPitch * 0.45;
    };

    const endDrag = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      try {
        if (container.hasPointerCapture(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      activePointerId = null;
      if (e.type === "pointerup" && maxMoveDist < 6 && onClickRef.current) {
        clearReturnTimer();
        velYaw = 0;
        velPitch = 0;
        targetQuat.copy(currentQuat);
        const r = container.getBoundingClientRect();
        onClickRef.current(
          [currentQuat.x, currentQuat.y, currentQuat.z, currentQuat.w],
          { left: r.left, top: r.top, width: r.width, height: r.height }
        );
        return;
      }
      if (mode === "dragging") {
        setMode("holding");
        scheduleAutoReturn();
      }
    };

    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerup", endDrag);
    container.addEventListener("pointercancel", endDrag);

    let prevTime = performance.now();

    const animate = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);

      const dt = Math.min((now - prevTime) / 1000, 0.05);
      prevTime = now;

      if (!isVisible) return;

      if (pausedRef.current) {
        clearReturnTimer();
        pivotGroup.quaternion.copy(currentQuat);
        renderer.render(scene, camera);
        return;
      }

      if (mode === "idle") {
        if (!prefersReducedMotion) {
          idleYaw += spinSpeed * spinDirection * dt;
        }
        buildIdleQuaternion(defaultPitch, idleYaw, targetQuat);
        const smooth = 1 - Math.exp(-8 * dt);
        currentQuat.slerp(targetQuat, smooth);
      } else if (mode === "dragging") {
        const dragSmooth = 1 - Math.exp(-20 * dt);
        currentQuat.slerp(targetQuat, dragSmooth);
      } else if (mode === "holding") {
        if (Math.abs(velYaw) > 1e-4 || Math.abs(velPitch) > 1e-4) {
          stepYawQuat.setFromAxisAngle(AXIS_Y, velYaw);
          stepPitchQuat.setFromAxisAngle(AXIS_X, velPitch);
          targetQuat.premultiply(stepYawQuat).premultiply(stepPitchQuat).normalize();
          const friction = Math.exp(-7 * dt);
          velYaw *= friction;
          velPitch *= friction;
        }
        const holdSmooth = 1 - Math.exp(-12 * dt);
        currentQuat.slerp(targetQuat, holdSmooth);
      } else if (mode === "returning") {
        const returnFactor = 1 - Math.exp(-4.2 * dt);
        currentQuat.slerp(returnTargetQuat, returnFactor);
        targetQuat.copy(currentQuat);

        if (currentQuat.angleTo(returnTargetQuat) < 0.012) {
          currentQuat.copy(returnTargetQuat);
          targetQuat.copy(returnTargetQuat);
          idleYaw = initialYaw;
          setMode("idle");
        }
      }

      const breathOffset =
        !prefersReducedMotion && mode === "idle" ? Math.sin(now * 0.0014 + initialYaw) * 0.028 : 0;
      pivotGroup.position.y += (breathOffset - pivotGroup.position.y) * (1 - Math.exp(-5 * dt));
      pivotGroup.quaternion.copy(currentQuat);

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      applySyncedQuatRef.current = null;
      cancelAnimationFrame(rafId);
      clearReturnTimer();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", endDrag);
      container.removeEventListener("pointercancel", endDrag);

      if (modelInstance) {
        modelInstance.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((m) => m?.dispose());
          }
        });
      }
      studio.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [
    autoReturnDelayMs,
    defaultPitch,
    fillRatio,
    flipUpsideDown,
    initialYaw,
    modelUrl,
    spinDirection,
    spinSpeed,
  ]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={label}
      data-model-state={status}
      className={`group relative select-none ${className} ${
        status === "dragging" ? "cursor-grabbing" : onClick ? "cursor-pointer" : "cursor-grab"
      }`}
      // Vertical swipes scroll the page; sideways swipes turn the model
      style={{ touchAction: "pan-y" }}
    >
      {hoverHint && status !== "dragging" && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 z-10 opacity-0 group-hover:opacity-100 transition-opacity duration-200 px-3 py-1 rounded-full bg-zinc-950/85 border border-white/15 backdrop-blur-md font-mono text-[11px] tracking-wider text-zinc-300 whitespace-nowrap">
          {hoverHint}
        </div>
      )}
    </div>
  );
}

export { InteractiveModelViewer };
