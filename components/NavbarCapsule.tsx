"use client";

import React, { useState } from "react";
import Link from "next/link";

export default function NavbarCapsule() {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="relative z-50 w-full pt-6 md:pt-8 px-6 sm:px-10 lg:px-16 flex items-center justify-between pointer-events-none">
      {/* Top Left Capsule Pill (matches reference image layout exactly) */}
      <div className="relative pointer-events-auto">
        <div className="inline-flex items-center gap-3.5 px-4 py-2.5 rounded-full bg-zinc-900/85 hover:bg-zinc-900 border border-white/10 hover:border-white/20 shadow-2xl backdrop-blur-xl transition-all duration-200">
          {/* Logo Mark: Biometric Iris / Scanner glyph with orange-violet accent */}
          <Link href="/" className="flex items-center gap-3 group" aria-label="UBeenHere Home">
            <div className="relative flex items-center justify-center w-7 h-7 rounded-full bg-gradient-to-tr from-orange-500 via-fuchsia-500 to-purple-600 p-[1.5px] shadow-[0_0_12px_rgba(249,115,22,0.4)]">
              <div className="w-full h-full rounded-full bg-zinc-950 flex items-center justify-center overflow-hidden">
                <svg
                  className="w-4 h-4 text-orange-400 group-hover:text-purple-300 transition-colors duration-300"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="9" />
                  <line x1="9" y1="6" x2="9" y2="18" />
                  <line x1="12" y1="4" x2="12" y2="20" />
                  <line x1="15" y1="6" x2="15" y2="18" />
                </svg>
              </div>
            </div>

            {/* Brand Text */}
            <span className="text-white text-[15px] font-semibold tracking-tight">
              UBeenHere
            </span>
          </Link>

          {/* Vertical Divider */}
          <div className="w-[1px] h-4 bg-white/15 mx-0.5" />

          {/* Hamburger Menu Toggle Button */}
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            className="flex flex-col items-center justify-center gap-[4.5px] w-6 h-6 text-zinc-300 hover:text-white transition-colors cursor-pointer"
            aria-label="Toggle navigation menu"
            aria-expanded={menuOpen}
          >
            <span
              className={`block w-4 h-[1.75px] bg-current rounded-full transition-all duration-200 ${
                menuOpen ? "rotate-45 translate-y-[6px]" : ""
              }`}
            />
            <span
              className={`block w-4 h-[1.75px] bg-current rounded-full transition-all duration-200 ${
                menuOpen ? "opacity-0" : ""
              }`}
            />
            <span
              className={`block w-4 h-[1.75px] bg-current rounded-full transition-all duration-200 ${
                menuOpen ? "-rotate-45 -translate-y-[6px]" : ""
              }`}
            />
          </button>
        </div>

        {/* Dropdown Menu Modal */}
        {menuOpen && (
          <div className="absolute left-0 mt-3 w-64 rounded-2xl bg-zinc-950/95 border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.8)] backdrop-blur-2xl p-3 flex flex-col gap-1 animate-in fade-in slide-in-from-top-2 duration-150">
            <div className="px-3 py-2 text-[11px] font-mono uppercase tracking-widest text-zinc-500 border-b border-white/5 mb-1">
              Navigation
            </div>
            <Link
              href="/"
              onClick={() => setMenuOpen(false)}
              className="flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-zinc-200 hover:text-white hover:bg-white/[0.08] transition-colors"
            >
              <span>Live Attendance View</span>
              <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300">
                Live
              </span>
            </Link>
            <Link
              href="/#research-locale"
              onClick={(e) => {
                setMenuOpen(false);
                if (typeof window !== "undefined" && window.location.pathname === "/") {
                  e.preventDefault();
                  window.dispatchEvent(
                    new CustomEvent("ubeenhere:scroll-to", { detail: "#research-locale" })
                  );
                }
              }}
              className="flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-zinc-200 hover:text-white hover:bg-white/[0.08] transition-colors"
            >
              <span>Research Locale Setup</span>
              <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-300">
                3D
              </span>
            </Link>
            <Link
              href="/dashboard"
              onClick={() => setMenuOpen(false)}
              className="flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-zinc-200 hover:text-white hover:bg-white/[0.08] transition-colors"
            >
              <span>Professor Dashboard</span>
              <span className="text-zinc-500">→</span>
            </Link>
            <Link
              href="/dashboard#ai-query"
              onClick={() => setMenuOpen(false)}
              className="flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-zinc-200 hover:text-white hover:bg-white/[0.08] transition-colors"
            >
              <span>AI Attendance Query</span>
              <span className="text-zinc-500">✦</span>
            </Link>
            <Link
              href="/login"
              onClick={() => setMenuOpen(false)}
              className="flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-orange-300 hover:text-orange-200 hover:bg-orange-500/10 transition-colors mt-1 border-t border-white/5 pt-2"
            >
              <span>Faculty Sign In</span>
              <span>↗</span>
            </Link>
          </div>
        )}
      </div>

      {/* Subtle Right-side Live Status Pill */}
      <div className="hidden sm:inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/10 backdrop-blur-md text-xs font-mono text-zinc-400 pointer-events-auto">
        <span className="inline-block w-2 h-2 rounded-full bg-violet-500 animate-pulse" />
        <span className="text-zinc-300">SYSTEM ONLINE</span>
        <span className="text-zinc-600">•</span>
        <span className="text-zinc-400">v2.4</span>
      </div>
    </header>
  );
}

export { NavbarCapsule };

