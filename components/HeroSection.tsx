"use client";

import React, { useRef, useState } from "react";
import NavbarCapsule from "./NavbarCapsule";
import ScrollSequenceCanvas from "./ScrollSequenceCanvas";

export default function HeroSection() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [introDone, setIntroDone] = useState(false);

  const goToSetup = () => {
    window.dispatchEvent(
      new CustomEvent("ubeenhere:scroll-to", { detail: "#research-locale" })
    );
  };

  return (
    <div ref={containerRef} className="relative w-full min-h-screen lg:h-screen bg-[#060609] overflow-hidden">
      {/* Full-Screen Pinned Hero Viewport */}
      <section className="relative w-full h-full min-h-screen flex flex-col justify-between overflow-hidden bg-[#060609] text-white">
        {/* Full-Screen Canvas with Active Scroll Locking until 240-frame animation is done */}
        <ScrollSequenceCanvas containerRef={containerRef} onDoneChange={setIntroDone} />

        {/* Background Radial Glow Accents (Subtle purple/violet, nothing loud) */}
        <div
          className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] lg:w-[900px] h-[500px] bg-gradient-to-b from-violet-900/15 via-purple-900/10 to-transparent blur-[140px] pointer-events-none z-[2]"
          aria-hidden="true"
        />
        <div
          className="absolute top-10 left-10 w-[350px] h-[350px] bg-purple-900/10 blur-[110px] pointer-events-none z-[2]"
          aria-hidden="true"
        />
        <div
          className="absolute bottom-10 right-10 w-[400px] h-[400px] bg-violet-800/10 blur-[120px] pointer-events-none z-[2]"
          aria-hidden="true"
        />

        {/* TOP HEADER: Pill Capsule (matches reference image's top-left placement) */}
        <div className="relative z-50 pointer-events-auto">
          <NavbarCapsule />
        </div>

        {/* MIDDLE SECTION: Editorial Left-Aligned Content */}
        <div className="relative z-20 w-full max-w-[1440px] mx-auto px-6 sm:px-10 lg:px-16 py-8 sm:py-12 lg:py-0 flex-1 flex flex-col justify-center pointer-events-none">
          <div className="flex flex-col items-start gap-5 sm:gap-6 max-w-2xl pointer-events-auto">
            {/* Badge (replacing 'Available for Work' badge) */}
            <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.09] border border-white/10 backdrop-blur-md transition-colors">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-gradient-to-tr from-orange-500 to-amber-400 shadow-[0_0_8px_rgba(249,115,22,0.8)]" />
              </span>
              <span className="text-[11px] sm:text-xs font-semibold tracking-wider uppercase text-zinc-300 font-mono">
                AI FACIAL RECOGNITION ATTENDANCE
              </span>
            </div>

            {/* Headline */}
            <h1 className="text-3xl sm:text-5xl md:text-6xl lg:text-[3.5rem] xl:text-[4rem] font-bold tracking-tight text-white leading-[1.08] max-w-xl">
              Attendance, taken the moment they walk in.
            </h1>

            <button
              type="button"
              onClick={goToSetup}
              className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/20 bg-zinc-950/70 px-5 text-sm font-medium text-white backdrop-blur-md transition-colors hover:border-white/40 hover:bg-zinc-900/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 cursor-pointer"
            >
              {introDone ? "See the setup" : "Skip intro"}
              <span aria-hidden="true">↓</span>
            </button>
          </div>
        </div>

        {/* BOTTOM OVERSIZED BRAND TEXT: UBEENHERE */}
        {/* Replaces Dominic in the exact same placement, weight, and editorial presence */}
        <div className="relative lg:absolute lg:bottom-0 lg:left-0 lg:right-0 w-full overflow-hidden select-none pointer-events-none z-10 pt-4 pb-2 sm:pb-3 lg:pb-0 flex justify-center items-end">
          <h2
            className="font-black uppercase tracking-tighter text-white text-center leading-[0.82] whitespace-nowrap opacity-[0.96]"
            style={{
              fontSize: "clamp(2.5rem, 13.5vw, 15.2rem)",
              letterSpacing: "-0.04em",
              textShadow: "0 10px 40px rgba(0,0,0,0.85)",
            }}
          >
            UBEENHERE
          </h2>
        </div>
      </section>
    </div>
  );
}

export { HeroSection };
