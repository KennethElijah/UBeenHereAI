"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("professor.sterling@university.edu");
  const [password, setPassword] = useState("••••••••••••");
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setTimeout(() => {
      router.push("/dashboard");
    }, 500);
  };

  return (
    <div className="min-h-screen bg-[#060609] text-white flex flex-col justify-center items-center px-4 relative overflow-hidden">
      {/* Ambient background glow */}
      <div
        className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-gradient-to-tr from-purple-900/20 via-violet-800/10 to-transparent blur-[120px] pointer-events-none -z-10"
        aria-hidden="true"
      />

      <div className="w-full max-w-md p-8 rounded-3xl bg-zinc-950/80 border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.85)] backdrop-blur-2xl">
        {/* Brand header */}
        <div className="text-center mb-8">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/[0.04] border border-white/10 hover:border-white/20 transition-colors mb-4"
          >
            <div className="w-5 h-5 rounded-full bg-gradient-to-tr from-orange-500 to-purple-600 flex items-center justify-center text-[10px] font-bold">
              U
            </div>
            <span className="text-xs font-semibold text-zinc-300">UBeenHere</span>
          </Link>

          <h1 className="text-2xl font-bold tracking-tight text-white">
            Professor Portal
          </h1>
          <p className="text-zinc-400 text-xs sm:text-sm mt-1">
            Access your course attendance streams & AI logs
          </p>
        </div>

        {/* Login Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-mono text-zinc-400 uppercase tracking-wider mb-1.5">
              University Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full bg-black/50 border border-white/15 focus:border-violet-500 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none transition-colors"
            />
          </div>

          <div>
            <label className="block text-xs font-mono text-zinc-400 uppercase tracking-wider mb-1.5">
              Faculty Password
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full bg-black/50 border border-white/15 focus:border-violet-500 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none transition-colors"
            />
          </div>

          <div className="flex items-center justify-between text-xs text-zinc-400 pt-1">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                defaultChecked
                className="rounded bg-black/50 border-white/20 text-violet-600 focus:ring-0"
              />
              <span>Remember biometric credentials</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full mt-2 py-3 rounded-xl bg-gradient-to-r from-orange-500 via-fuchsia-500 to-purple-600 hover:opacity-90 text-white font-semibold text-sm transition-opacity shadow-[0_0_20px_rgba(224,64,251,0.3)] disabled:opacity-50 cursor-pointer"
          >
            {isLoading ? "Signing in..." : "Sign In to Dashboard"}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-white/10 text-center">
          <Link
            href="/"
            className="text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
          >
            ← Back to UBeenHere Homepage
          </Link>
        </div>
      </div>
    </div>
  );
}
