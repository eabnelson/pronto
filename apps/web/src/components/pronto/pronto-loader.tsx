"use client";

import { ProntoMark } from "./pronto-mark";

/** Show the card immediately, then trace each squiggle once along its curve. */
export function ProntoLoader({ size = 80 }: { size?: number }) {
  return <ProntoMark size={size} animated />;
}
