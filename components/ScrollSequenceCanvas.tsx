"use client";

import React, { useEffect, useRef, useState } from "react";
import { BASE_PATH } from "./basePath";

interface ScrollSequenceCanvasProps {
  containerRef: React.RefObject<HTMLElement | null>;
  /** Called when the opening animation finishes, and again if it is rewound */
  onDoneChange?: (done: boolean) => void;
}

const TOTAL_FRAMES = 240;

const getFramePath = (index: number): string => {
  const frameNumber = String(index + 1).padStart(5, "0");
  return `${BASE_PATH}/frames-webp/${frameNumber}.webp`;
};

/** Small screens load every other frame: half the download, with no visible difference. */
const getFrameStep = (): number =>
  window.matchMedia("(max-width: 767px)").matches ? 2 : 1;

export default function ScrollSequenceCanvas({ containerRef, onDoneChange }: ScrollSequenceCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const framesRef = useRef<(HTMLImageElement | null)[]>(new Array(TOTAL_FRAMES).fill(null));
  const loadedSetRef = useRef<Set<number>>(new Set());
  const targetFrameRef = useRef<number>(0);
  const currentFrameRef = useRef<number>(0);
  const isDoneRef = useRef<boolean>(false);
  const lastDrawnImageRef = useRef<HTMLImageElement | null>(null);
  const onDoneChangeRef = useRef(onDoneChange);
  const [firstFrameLoaded, setFirstFrameLoaded] = useState(false);

  useEffect(() => {
    onDoneChangeRef.current = onDoneChange;
  }, [onDoneChange]);

  // 1. Progressive Image Preloading Pipeline
  useEffect(() => {
    let isCancelled = false;

    const loadSingleFrame = (index: number): Promise<HTMLImageElement | null> => {
      if (framesRef.current[index]) {
        return Promise.resolve(framesRef.current[index]);
      }

      return new Promise((resolve) => {
        const img = new Image();
        img.src = getFramePath(index);
        img.onload = () => {
          if (isCancelled) return;
          framesRef.current[index] = img;
          loadedSetRef.current.add(index);
          if (index === 0) {
            setFirstFrameLoaded(true);
          }
          resolve(img);
        };
        img.onerror = () => {
          resolve(null);
        };
      });
    };

    // Reduced motion shows only the final frame
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      void loadSingleFrame(TOTAL_FRAMES - 1);
      return () => {
        isCancelled = true;
      };
    }

    // Priority 1: Load Frame 0 immediately
    loadSingleFrame(0).then(() => {
      if (isCancelled) return;

      // Priority 2: Load keyframes spaced evenly (every 10 frames)
      const keyframePromises: Promise<HTMLImageElement | null>[] = [];
      for (let i = 10; i < TOTAL_FRAMES; i += 10) {
        keyframePromises.push(loadSingleFrame(i));
      }
      keyframePromises.push(loadSingleFrame(TOTAL_FRAMES - 1));

      Promise.all(keyframePromises).then(() => {
        if (isCancelled) return;

        // Priority 3: Progressively preload remaining frames in small batches
        const remainingIndices: number[] = [];
        for (let i = getFrameStep(); i < TOTAL_FRAMES; i += getFrameStep()) {
          if (!loadedSetRef.current.has(i)) {
            remainingIndices.push(i);
          }
        }

        const batchSize = 6;
        let currentIndex = 0;

        const loadNextBatch = () => {
          if (isCancelled || currentIndex >= remainingIndices.length) return;
          const batch = remainingIndices.slice(currentIndex, currentIndex + batchSize);
          currentIndex += batchSize;

          Promise.all(batch.map((idx) => loadSingleFrame(idx))).then(() => {
            if (!isCancelled && currentIndex < remainingIndices.length) {
              setTimeout(loadNextBatch, 16);
            }
          });
        };

        loadNextBatch();
      });
    });

    return () => {
      isCancelled = true;
    };
  }, []);

  // 2. High-DPI Responsive Canvas Setup and Render Function
  const renderFrameToCanvas = (frameIndex: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    // Retrieve requested image or closest loaded neighbor
    let imageToDraw = framesRef.current[frameIndex];
    if (!imageToDraw) {
      if (loadedSetRef.current.size === 0) return;
      let minDistance = Infinity;
      let closestIndex = 0;
      for (const loadedIdx of loadedSetRef.current) {
        const dist = Math.abs(loadedIdx - frameIndex);
        if (dist < minDistance) {
          minDistance = dist;
          closestIndex = loadedIdx;
        }
      }
      imageToDraw = framesRef.current[closestIndex];
    }

    if (!imageToDraw || !imageToDraw.complete || imageToDraw.naturalWidth === 0) return;

    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;

    // Aspect-fit: cover math (seamless full-screen cover)
    const imgW = imageToDraw.naturalWidth || 1280;
    const imgH = imageToDraw.naturalHeight || 720;
    const scale = Math.max(width / imgW, height / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const drawX = (width - drawW) / 2;
    const drawY = (height - drawH) / 2;

    ctx.drawImage(imageToDraw, drawX, drawY, drawW, drawH);
    lastDrawnImageRef.current = imageToDraw;
  };

  // 3. Persistent Animation Loop with Strict Scroll Locking until Animation is Done
  useEffect(() => {
    let animId: number;
    let isRunning = true;
    const isReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Lock document scroll while animation is in progress
    const lockScroll = () => {
      document.documentElement.style.overflow = "hidden";
      document.body.style.overflow = "hidden";
    };

    const unlockScroll = () => {
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
    };

    // Initially lock scrolling unless navigating directly to a lower page anchor (e.g. #research-devices)
    const unlockForAnchorHash = () => {
      if (!window.location.hash) return false;
      const targetEl = document.querySelector(window.location.hash);
      if (!targetEl) return false;
      targetFrameRef.current = TOTAL_FRAMES - 1;
      currentFrameRef.current = TOTAL_FRAMES - 1;
      isDoneRef.current = true;
      unlockScroll();
      requestAnimationFrame(() => {
        targetEl.scrollIntoView({ behavior: isReducedMotion ? "auto" : "smooth" });
      });
      return true;
    };

    if (isReducedMotion) {
      // No animation to play, so never hold the page
      targetFrameRef.current = TOTAL_FRAMES - 1;
      currentFrameRef.current = TOTAL_FRAMES - 1;
      isDoneRef.current = true;
      unlockForAnchorHash();
    } else if (!unlockForAnchorHash()) {
      lockScroll();
    }

    // Scrolling up from the very top plays the animation backwards
    const canRewind = () => !isReducedMotion && isDoneRef.current && window.scrollY <= 0;

    const handleHashChange = () => {
      unlockForAnchorHash();
    };
    const handleCustomScrollTo = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (!detail) return;
      const targetEl = document.querySelector(detail);
      if (!targetEl) return;
      targetFrameRef.current = TOTAL_FRAMES - 1;
      currentFrameRef.current = TOTAL_FRAMES - 1;
      isDoneRef.current = true;
      unlockScroll();
      requestAnimationFrame(() => {
        targetEl.scrollIntoView({ behavior: isReducedMotion ? "auto" : "smooth" });
      });
    };
    window.addEventListener("hashchange", handleHashChange);
    window.addEventListener("ubeenhere:scroll-to", handleCustomScrollTo);

    // Handle high-DPI retina display resizing
    const updateCanvasSize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const width = window.innerWidth;
      const height = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const targetPixelWidth = Math.floor(width * dpr);
      const targetPixelHeight = Math.floor(height * dpr);

      if (canvas.width !== targetPixelWidth || canvas.height !== targetPixelHeight) {
        canvas.width = targetPixelWidth;
        canvas.height = targetPixelHeight;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;

        const ctx = canvas.getContext("2d", { alpha: false });
        if (ctx) {
          ctx.scale(dpr, dpr);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
        }
      }

      const currentIdx = Math.max(
        0,
        Math.min(TOTAL_FRAMES - 1, Math.round(currentFrameRef.current))
      );
      renderFrameToCanvas(currentIdx);
    };

    updateCanvasSize();
    window.addEventListener("resize", updateCanvasSize, { passive: true });

    // Wheel event handler: Strictly blocks page scroll while animation is unfinished
    const handleWheel = (e: WheelEvent) => {
      // If animation is NOT done, prevent any page scrolling and scrub animation frames
      if (!isDoneRef.current) {
        e.preventDefault();
        // Advance target frame based on wheel scroll delta
        const frameStep = (e.deltaY / 100) * 11;
        targetFrameRef.current = Math.min(
          TOTAL_FRAMES - 1,
          Math.max(0, targetFrameRef.current + frameStep)
        );
        return;
      }

      // If animation IS done, but user scrolls UP at the very top of the page, re-lock and reverse
      if (canRewind() && e.deltaY < 0) {
        e.preventDefault();
        isDoneRef.current = false;
        lockScroll();
        const frameStep = (e.deltaY / 100) * 11;
        targetFrameRef.current = Math.min(
          TOTAL_FRAMES - 1,
          Math.max(0, targetFrameRef.current + frameStep)
        );
      }
    };

    window.addEventListener("wheel", handleWheel, { passive: false });

    // Touch event handler: Blocks mobile scroll until animation is done
    let touchStartY = 0;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        touchStartY = e.touches[0].clientY;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 0) return;
      const currentY = e.touches[0].clientY;
      const deltaY = touchStartY - currentY; // positive = swipe up = scroll down

      if (!isDoneRef.current) {
        if (e.cancelable) e.preventDefault();
        const frameStep = deltaY * 0.45;
        targetFrameRef.current = Math.min(
          TOTAL_FRAMES - 1,
          Math.max(0, targetFrameRef.current + frameStep)
        );
        touchStartY = currentY;
        return;
      }

      if (canRewind() && deltaY < 0) {
        if (e.cancelable) e.preventDefault();
        isDoneRef.current = false;
        lockScroll();
        const frameStep = deltaY * 0.45;
        targetFrameRef.current = Math.min(
          TOTAL_FRAMES - 1,
          Math.max(0, targetFrameRef.current + frameStep)
        );
        touchStartY = currentY;
      }
    };

    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchmove", handleTouchMove, { passive: false });

    // Keyboard navigation with lock
    const handleKeyDown = (e: KeyboardEvent) => {
      // Space must still press a focused button or link
      if (e.code === "Space" && e.target instanceof Element && e.target.closest("a, button")) return;
      if (!isDoneRef.current) {
        if (["ArrowDown", "PageDown", "Space"].includes(e.code)) {
          e.preventDefault();
          targetFrameRef.current = Math.min(TOTAL_FRAMES - 1, targetFrameRef.current + 14);
        } else if (["ArrowUp", "PageUp"].includes(e.code)) {
          e.preventDefault();
          targetFrameRef.current = Math.max(0, targetFrameRef.current - 14);
        }
      } else if (canRewind() && ["ArrowUp", "PageUp"].includes(e.code)) {
        e.preventDefault();
        isDoneRef.current = false;
        lockScroll();
        targetFrameRef.current = Math.max(0, targetFrameRef.current - 14);
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    // Continuous Animation Loop with Lerp & Lock State Management
    let lastRenderedIndex = -1;
    let halfwayAnnounced = false;
    let reportedDone = false;

    const loop = () => {
      if (!isRunning) return;

      const target = targetFrameRef.current;
      const diff = target - currentFrameRef.current;

      if (isReducedMotion || Math.abs(diff) < 0.005) {
        currentFrameRef.current = target;
      } else {
        // Silky Apple-level smooth lerp momentum
        currentFrameRef.current += diff * 0.12;
      }

      // Check if animation has completely finished all 240 frames (frame index 239)
      if (
        targetFrameRef.current >= TOTAL_FRAMES - 1 &&
        currentFrameRef.current >= TOTAL_FRAMES - 1.5
      ) {
        if (!isDoneRef.current) {
          isDoneRef.current = true;
          unlockScroll(); // UNLOCK SCROLL ONLY WHEN ANIMATION IS DONE
        }
      } else if (targetFrameRef.current < TOTAL_FRAMES - 2) {
        if (isDoneRef.current) {
          isDoneRef.current = false;
          lockScroll(); // KEEP LOCKED WHILE ANIMATION IS UNFINISHED
        }
      }

      const frameIndex = Math.max(
        0,
        Math.min(TOTAL_FRAMES - 1, Math.round(currentFrameRef.current))
      );

      if (isDoneRef.current !== reportedDone) {
        reportedDone = isDoneRef.current;
        onDoneChangeRef.current?.(reportedDone);
      }

      // Lets the 3D section below start loading before it scrolls into view
      if (!halfwayAnnounced && frameIndex >= TOTAL_FRAMES / 2) {
        halfwayAnnounced = true;
        window.dispatchEvent(new Event("ubeenhere:hero-halfway"));
      }

      // Redraw frame when updated
      const requestedImage = framesRef.current[frameIndex];
      const needsImageUpgrade =
        requestedImage &&
        requestedImage.complete &&
        lastDrawnImageRef.current !== requestedImage;

      if (frameIndex !== lastRenderedIndex || needsImageUpgrade) {
        renderFrameToCanvas(frameIndex);
        lastRenderedIndex = frameIndex;
      }

      animId = requestAnimationFrame(loop);
    };

    animId = requestAnimationFrame(loop);

    return () => {
      isRunning = false;
      cancelAnimationFrame(animId);
      unlockScroll();
      window.removeEventListener("resize", updateCanvasSize);
      window.removeEventListener("hashchange", handleHashChange);
      window.removeEventListener("ubeenhere:scroll-to", handleCustomScrollTo);
      window.removeEventListener("wheel", handleWheel);
      window.removeEventListener("touchstart", handleTouchStart);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [containerRef]);

  // Initial draw when first frame is loaded
  useEffect(() => {
    if (firstFrameLoaded) {
      renderFrameToCanvas(0);
    }
  }, [firstFrameLoaded]);

  return (
    <div className="absolute inset-0 w-full h-full pointer-events-none overflow-hidden bg-[#060609]">
      {/* HTML5 Canvas for Full-Screen Render Sequence */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full object-cover block"
        style={{
          display: "block",
          transform: "translate3d(0, 0, 0)",
          willChange: "transform",
        }}
      />

      {/* Cinematic Deep Gold / Dark Luxury Vignette & Edge Blending */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(ellipse at 50% 50%, transparent 40%, rgba(6, 6, 9, 0.4) 75%, rgba(6, 6, 9, 0.88) 100%)",
        }}
      />
      {/* Top and Bottom soft atmospheric gradients */}
      <div className="absolute top-0 inset-x-0 h-40 bg-gradient-to-b from-[#060609] via-[#060609]/70 to-transparent pointer-events-none" />
      <div className="absolute bottom-0 inset-x-0 h-48 bg-gradient-to-t from-[#060609] via-[#060609]/75 to-transparent pointer-events-none" />
    </div>
  );
}

export { ScrollSequenceCanvas };
