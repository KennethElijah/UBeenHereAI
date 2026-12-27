"use client";

import React, { useState } from "react";
import Link from "next/link";

interface AttendanceRecord {
  id: string;
  name: string;
  studentId: string;
  course: string;
  timestamp: string;
  status: "Present" | "Late" | "Absent";
  confidence: string;
}

const INITIAL_RECORDS: AttendanceRecord[] = [
  {
    id: "1",
    name: "Maya Lin",
    studentId: "STU-2026-081",
    course: "CS 301 • Advanced AI",
    timestamp: "09:02:14 AM",
    status: "Present",
    confidence: "99.8%",
  },
  {
    id: "2",
    name: "Alex Rivera",
    studentId: "STU-2026-114",
    course: "CS 301 • Advanced AI",
    timestamp: "09:04:31 AM",
    status: "Present",
    confidence: "99.4%",
  },
  {
    id: "3",
    name: "Sophia Zhang",
    studentId: "STU-2026-042",
    course: "CS 301 • Advanced AI",
    timestamp: "09:05:08 AM",
    status: "Present",
    confidence: "99.9%",
  },
  {
    id: "4",
    name: "Marcus Vance",
    studentId: "STU-2026-190",
    course: "CS 301 • Advanced AI",
    timestamp: "09:12:44 AM",
    status: "Late",
    confidence: "98.7%",
  },
  {
    id: "5",
    name: "Elena Rostova",
    studentId: "STU-2026-067",
    course: "CS 301 • Advanced AI",
    timestamp: "09:01:50 AM",
    status: "Present",
    confidence: "99.6%",
  },
];

export default function DashboardPage() {
  const [query, setQuery] = useState("");
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  const handleAskAI = (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;

    setIsAsking(true);
    setTimeout(() => {
      const lower = query.toLowerCase();
      if (lower.includes("maya")) {
        setAiAnswer(
          "Yes. Maya Lin attended CS 301 today and was recognized at 09:02:14 AM (99.8% match confidence). Current course attendance rate: 100%."
        );
      } else if (lower.includes("marcus")) {
        setAiAnswer(
          "Marcus Vance logged attendance at 09:12:44 AM (marked Late, 12 minutes after lecture start). Verified with 98.7% confidence."
        );
      } else {
        setAiAnswer(
          `UBeenHere AI query result for "${query}": 4 students marked Present, 1 marked Late for today's lecture. All facial recognition hashes cryptographically verified.`
        );
      }
      setIsAsking(false);
    }, 600);
  };

  return (
    <div className="min-h-screen bg-[#060609] text-white flex flex-col">
      {/* Top Navigation */}
      <header className="sm:sticky sm:top-0 z-40 border-b border-white/10 bg-zinc-950/80 backdrop-blur-xl pl-6 pr-6 pt-[72px] pb-4 sm:min-h-24 sm:pl-[180px] sm:pr-12 sm:pt-4 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link
            href="/"
            className="flex items-center gap-2.5 text-zinc-400 hover:text-white transition-colors"
          >
            <span className="text-sm">← Back to Hero</span>
          </Link>
          <div className="h-4 w-[1px] bg-white/15" />
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-full bg-gradient-to-tr from-orange-500 to-purple-600 flex items-center justify-center text-[11px] font-bold">
              U
            </div>
            <span className="font-semibold text-white text-sm">
              UBeenHere Professor Dashboard
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            Scanner Active
          </span>
          <Link
            href="/login"
            className="text-xs text-zinc-400 hover:text-white px-3 py-1.5 rounded-lg border border-white/10 hover:border-white/20 transition-colors"
          >
            Sign Out
          </Link>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-6 sm:p-10 space-y-8">
        {/* Section Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              CS 301: Advanced Artificial Intelligence
            </h1>
            <p className="text-zinc-400 text-sm mt-1">
              Live automated attendance stream • Lecture Hall 4 • Dr. Sterling
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-zinc-400 bg-white/5 border border-white/10 px-3 py-1.5 rounded-xl">
              Total Enrolled: 32 • Present Today: 28 (87.5%)
            </span>
          </div>
        </div>

        {/* Ask AI Section */}
        <div
          id="ai-query"
          className="rounded-2xl bg-gradient-to-br from-violet-950/40 via-zinc-950/80 to-zinc-950 border border-violet-500/30 p-6 shadow-xl backdrop-blur-xl"
        >
          <div className="flex items-center gap-2 mb-3">
            <span className="w-6 h-6 rounded-lg bg-gradient-to-tr from-purple-500 to-violet-400 flex items-center justify-center text-xs">
              ✦
            </span>
            <h2 className="text-base font-semibold text-white">
              Ask AI Attendance Assistant
            </h2>
            <span className="text-xs font-mono text-violet-300 bg-violet-500/20 px-2 py-0.5 rounded">
              Natural Language Search
            </span>
          </div>
          <p className="text-zinc-400 text-xs sm:text-sm mb-4">
            Ask any natural language question such as{" "}
            <span className="text-violet-300">
              &quot;Did Maya Lin attend on Tuesday?&quot;
            </span>{" "}
            or{" "}
            <span className="text-violet-300">
              &quot;Show late arrivals for this week&quot;
            </span>
            .
          </p>

          <form onSubmit={handleAskAI} className="flex gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Did Maya Lin attend class today?"
              className="flex-1 bg-black/60 border border-white/15 focus:border-violet-500 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none transition-colors"
            />
            <button
              type="submit"
              disabled={isAsking}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-orange-500 via-fuchsia-500 to-purple-600 hover:opacity-90 text-white font-medium text-sm transition-opacity shrink-0 cursor-pointer disabled:opacity-50"
            >
              {isAsking ? "Querying AI..." : "Ask AI"}
            </button>
          </form>

          {aiAnswer && (
            <div className="mt-4 p-4 rounded-xl bg-violet-950/30 border border-violet-500/40 text-sm text-violet-200 flex items-start gap-3">
              <span className="text-violet-400 font-bold">AI:</span>
              <div className="flex-1">{aiAnswer}</div>
            </div>
          )}
        </div>

        {/* Live Attendance Table */}
        <div className="rounded-2xl border border-white/10 bg-zinc-950/60 overflow-hidden shadow-xl">
          <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
            <h3 className="font-semibold text-sm text-zinc-200">
              Real-time Facial Recognition Logs
            </h3>
            <span className="text-xs font-mono text-zinc-500">
              Sorted by latest check-in
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-zinc-300">
              <thead className="bg-white/[0.02] text-xs font-mono text-zinc-400 uppercase border-b border-white/5">
                <tr>
                  <th className="px-6 py-3">Student</th>
                  <th className="px-6 py-3">Student ID</th>
                  <th className="px-6 py-3">Timestamp</th>
                  <th className="px-6 py-3">Match Confidence</th>
                  <th className="px-6 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {INITIAL_RECORDS.map((item) => (
                  <tr key={item.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="px-6 py-4 font-medium text-white flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-violet-600/30 border border-violet-400/40 flex items-center justify-center text-xs font-bold text-violet-200">
                        {item.name
                          .split(" ")
                          .map((n) => n[0])
                          .join("")}
                      </div>
                      <span>{item.name}</span>
                    </td>
                    <td className="px-6 py-4 font-mono text-xs text-zinc-400">
                      {item.studentId}
                    </td>
                    <td className="px-6 py-4 font-mono text-xs text-zinc-300">
                      {item.timestamp}
                    </td>
                    <td className="px-6 py-4 font-mono text-xs text-violet-300">
                      {item.confidence}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono font-medium ${
                          item.status === "Present"
                            ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                            : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                        }`}
                      >
                        ● {item.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}
