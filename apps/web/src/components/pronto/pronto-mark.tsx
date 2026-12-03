"use client";

import { useId, type CSSProperties } from "react";
import {
  PRONTO_CARD,
  PRONTO_FEED_LINES,
  PRONTO_FEED_LINE_STROKE_WIDTH,
  PRONTO_FEED_REVEALS,
  PRONTO_FEED_REVEAL_WIDTH,
} from "@/src/shared/pronto-artwork";
import { PRONTO_LINE_DURATION_MS, PRONTO_DRAW_EASING } from "@/src/shared/pronto-motion";
import s from "./pronto-loader.module.css";

/** One card with two negative-space feed lines, static or revealed in sequence. */
export function ProntoMark({ size, animated = false }: { size: number; animated?: boolean }) {
  const id = useId();
  const lineColor = animated ? "var(--pronto-loader-background, #fff)" : "black";
  const lines = (
    <g
      fill={lineColor}
      stroke={lineColor}
      strokeWidth={PRONTO_FEED_LINE_STROKE_WIDTH}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {PRONTO_FEED_LINES.map((path, index) => (
        <path key={path} d={path} mask={animated ? `url(#${id}-line-${index})` : undefined} />
      ))}
    </g>
  );
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 256 256"
      className={animated ? s.loader : undefined}
      style={
        animated
          ? ({
              "--pronto-line-duration": `${PRONTO_LINE_DURATION_MS}ms`,
              "--pronto-draw-easing": `cubic-bezier(${PRONTO_DRAW_EASING.join(",")})`,
            } as CSSProperties)
          : undefined
      }
    >
      <defs>
        {animated &&
          PRONTO_FEED_REVEALS.map((path, index) => (
            <mask
              key={index}
              id={`${id}-line-${index}`}
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width="256"
              height="256"
            >
              <path
                d={path}
                fill="none"
                stroke="white"
                strokeWidth={PRONTO_FEED_REVEAL_WIDTH}
                strokeLinecap="round"
                pathLength="1"
                strokeDasharray="1"
                strokeDashoffset="1"
                className={`${s.reveal} ${index === 1 ? s.second : ""}`}
              />
            </mask>
          ))}
        {!animated && (
          <mask
            id={id}
            maskUnits="userSpaceOnUse"
            x="0"
            y="0"
            width="256"
            height="256"
            style={{ maskType: "luminance" }}
          >
            <rect width="256" height="256" fill="white" />
            {lines}
          </mask>
        )}
      </defs>
      <path d={PRONTO_CARD} fill="currentColor" mask={animated ? undefined : `url(#${id})`} />
      {/* Keep animated strokes out of the card's luminance mask so browsers repaint them. */}
      {animated && lines}
    </svg>
  );
}
