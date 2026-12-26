"use client";

import React from "react";
import InteractiveModelViewer from "./InteractiveModelViewer";
import { DOME_URL } from "./modelUrls";

export interface DomeCctvViewerProps {
  label: string;
  initialYaw?: number;
  defaultPitch?: number;
  spinSpeed?: number;
  spinDirection?: 1 | -1;
  autoReturnDelayMs?: number;
  fillRatio?: number;
  className?: string;
}

export default function DomeCctvViewer({
  label,
  initialYaw = -0.32,
  defaultPitch = -0.22,
  spinSpeed = 0.28,
  spinDirection = 1,
  autoReturnDelayMs = 2000,
  fillRatio = 0.68,
  className,
}: DomeCctvViewerProps) {
  return (
    <InteractiveModelViewer
      modelUrl={DOME_URL}
      label={label}
      flipUpsideDown={false}
      initialYaw={initialYaw}
      defaultPitch={defaultPitch}
      spinSpeed={spinSpeed}
      spinDirection={spinDirection}
      autoReturnDelayMs={autoReturnDelayMs}
      fillRatio={fillRatio}
      className={className}
    />
  );
}

export { DomeCctvViewer };
