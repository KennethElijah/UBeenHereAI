"use client";

import React, { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { QuatTuple, SourceRect, SyncedQuat } from "./InteractiveModelViewer";
import { LAPTOP_URL, SHELL_URL, TEARDOWN_URL, WEBCAM_URL } from "./modelUrls";

// three.js and the models are only fetched once the visitor is close to this section
const DomeCctvViewer = dynamic(() => import("./DomeCctvViewer"), { ssr: false });
const InteractiveModelViewer = dynamic(() => import("./InteractiveModelViewer"), { ssr: false });
const importTeardown = () => import("./LaptopTeardownModal");
const LaptopTeardownModal = dynamic(importTeardown, { ssr: false });

/** Starts the teardown download when the visitor shows interest in the laptop. */
function preloadTeardown() {
  void importTeardown();
  void import("./studio3d").then(({ loadModel }) =>
    // A failure here is retried, and handled, when the teardown is opened
    Promise.allSettled([loadModel(TEARDOWN_URL), loadModel(SHELL_URL)])
  );
}

export default function ResearchDevicesSection() {
  const [teardownOpen, setTeardownOpen] = useState(false);
  const [teardownReady, setTeardownReady] = useState(false);
  const [capturedLaptopQuat, setCapturedLaptopQuat] = useState<QuatTuple | null>(null);
  const [capturedSourceRect, setCapturedSourceRect] = useState<SourceRect | null>(null);
  const [syncedLaptopQuat, setSyncedLaptopQuat] = useState<SyncedQuat | null>(null);
  const syncSeqRef = useRef(0);

  const sectionRef = useRef<HTMLElement | null>(null);
  const [showModels, setShowModels] = useState(false);

  // Load when the opening animation is half done, or as soon as the section is on screen
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const show = () => setShowModels(true);
    const observer = new IntersectionObserver((entries) => {
      // Merely touching the bottom of the screen also counts as intersecting
      if (entries.some((entry) => entry.intersectionRatio > 0)) show();
    });
    observer.observe(section);
    window.addEventListener("ubeenhere:hero-halfway", show, { once: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("ubeenhere:hero-halfway", show);
    };
  }, []);

  const handleOpenTeardown = (quat: QuatTuple, rect: SourceRect) => {
    if (teardownOpen) return;
    setCapturedLaptopQuat(quat);
    setCapturedSourceRect(rect);
    setTeardownReady(false);
    setTeardownOpen(true);
  };

  const handleTeardownReady = () => {
    setTeardownReady(true);
  };

  const handleCloseTeardown = (finalQuat?: QuatTuple) => {
    if (finalQuat) {
      syncSeqRef.current += 1;
      setSyncedLaptopQuat({ quat: finalQuat, seq: syncSeqRef.current });
    }
    setTeardownReady(false);
    setTeardownOpen(false);
  };

  return (
    <section
      ref={sectionRef}
      id="research-locale"
      className="relative w-full bg-[#060609] text-white py-16 sm:py-24"
    >
      <div className="w-full max-w-[1440px] mx-auto px-6 sm:px-14 lg:px-24">
        <h2 className="text-3xl sm:text-4xl lg:text-[2.5rem] font-bold tracking-tight text-white text-center mb-6 sm:mb-10">
          Setup for the Research Locale
        </h2>

        {/* Top row: 2 upside-down Ceiling Dome CCTVs placed near the left and right edges */}
        <div className="flex flex-col md:flex-row items-center justify-between gap-6">
          {showModels ? (
            <DomeCctvViewer
              label="Interactive 3D Ceiling Dome CCTV 1. Drag in any direction for unlimited 360-degree rotation; automatically returns after 2 seconds."
              initialYaw={-0.35}
              spinDirection={1}
              autoReturnDelayMs={2000}
              fillRatio={0.68}
              className="w-full max-w-[300px] md:w-[290px] lg:w-[320px] h-[250px] sm:h-[280px] lg:h-[300px]"
            />
          ) : (
            <div aria-hidden="true" className="w-full max-w-[300px] md:w-[290px] lg:w-[320px] h-[250px] sm:h-[280px] lg:h-[300px]" />
          )}
          {showModels ? (
            <DomeCctvViewer
              label="Interactive 3D Ceiling Dome CCTV 2. Drag in any direction for unlimited 360-degree rotation; automatically returns after 2 seconds."
              initialYaw={0.65}
              spinDirection={-1}
              autoReturnDelayMs={2000}
              fillRatio={0.68}
              className="w-full max-w-[300px] md:w-[290px] lg:w-[320px] h-[250px] sm:h-[280px] lg:h-[300px]"
            />
          ) : (
            <div aria-hidden="true" className="w-full max-w-[300px] md:w-[290px] lg:w-[320px] h-[250px] sm:h-[280px] lg:h-[300px]" />
          )}
        </div>

        {/* Middle row: Upright EMEET 4K AF Webcam tucked higher in the lower-center below the two CCTVs */}
        <div className="mt-0 md:-mt-36 lg:-mt-48 flex justify-center pointer-events-none">
          {showModels ? (
            <InteractiveModelViewer
              modelUrl={WEBCAM_URL}
              label="Interactive 3D EMEET 4K AF Webcam. Drag in any direction for unlimited 360-degree rotation; automatically returns after 2 seconds."
              flipUpsideDown={false}
              initialYaw={-0.30}
              defaultPitch={0.14}
              spinDirection={1}
              autoReturnDelayMs={2000}
              fillRatio={0.72}
              className="pointer-events-auto w-full max-w-[340px] h-[220px] sm:h-[250px] lg:h-[260px]"
            />
          ) : (
            <div aria-hidden="true" className="pointer-events-auto w-full max-w-[340px] h-[220px] sm:h-[250px] lg:h-[260px]" />
          )}
        </div>

        {/* Bottom row: Clickable Acer Aspire 7 AMD Laptop (click to disassemble motherboard & 16GB RAM) */}
        <div
          onPointerEnter={preloadTeardown}
          className={`mt-0 md:-mt-20 lg:-mt-28 flex justify-center pointer-events-none ${
            teardownReady ? "opacity-0" : "opacity-100"
          }`}
        >
          {showModels ? (
            <InteractiveModelViewer
              modelUrl={LAPTOP_URL}
              label="Interactive 3D Acer Aspire 7 Laptop. Drag to rotate 360 degrees or click to disassemble internal motherboard and components."
              flipUpsideDown={false}
              initialYaw={0.42}
              defaultPitch={0.22}
              spinDirection={-1}
              autoReturnDelayMs={2000}
              fillRatio={0.88}
              paused={teardownOpen}
              syncedQuat={syncedLaptopQuat}
              onClick={handleOpenTeardown}
              hoverHint="Click to disassemble"
              className="pointer-events-auto w-full max-w-[920px] h-[440px] sm:h-[520px] lg:h-[600px]"
            />
          ) : (
            <div aria-hidden="true" className="pointer-events-auto w-full max-w-[920px] h-[440px] sm:h-[520px] lg:h-[600px]" />
          )}
        </div>
      </div>

      {teardownOpen && (
        <LaptopTeardownModal
          initialLaptopQuat={capturedLaptopQuat}
          sourceRect={capturedSourceRect}
          onReady={handleTeardownReady}
          onClose={handleCloseTeardown}
        />
      )}
    </section>
  );
}

export { ResearchDevicesSection };
