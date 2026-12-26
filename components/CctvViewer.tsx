"use client";

import React from "react";
import InteractiveModelViewer from "./InteractiveModelViewer";
import { CCTV_URL } from "./modelUrls";

export interface CctvViewerProps {
  label: string;
  initialYaw?: number;
  defaultPitch?: number;
  spinSpeed?: number;
  spinDirection?: 1 | -1;
  autoReturnDelayMs?: number;
  fillRatio?: number;
  className?: string;
}

export default function CctvViewer({
  label,
  initialYaw = -0.32,
  defaultPitch = -0.08,
  spinSpeed = 0.28,
  spinDirection = 1,
  autoReturnDelayMs = 2000,
  fillRatio = 0.95,
  className,
}: CctvViewerProps) {
  return (
    <InteractiveModelViewer
      modelUrl={CCTV_URL}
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

export { CctvViewer };
