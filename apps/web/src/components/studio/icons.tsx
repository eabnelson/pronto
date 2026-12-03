import { createElement, useId, type ReactElement } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { brandMarkElements, brandMarks, isBrandGlyph, type BrandElement, type BrandGlyph } from "./brand-marks";
import { filledGlyphs, glyphs, type Glyph } from "./glyphs";
export type { Glyph };

function drawn([tag, attributes, children]: BrandElement, key: number): ReactElement {
  return createElement(tag, { ...attributes, key }, children?.map(drawn));
}

/**
 * A channel's own mark in its own colors (`brand-marks.ts`): the same size
 * as any glyph, and never tinted by the text around it.
 */
function BrandMarkIcon({ name, size }: { name: BrandGlyph; size: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" data-brand={name}>
      {brandMarkElements(brandMarks[name], `brand-${name}-${id}`).map(drawn)}
    </svg>
  );
}

export function Icon({ name, size = 24, filled = false }: { name: Glyph; size?: number; filled?: boolean }) {
  // iMessage, WhatsApp and Slack are drawn in their own colors wherever they are used.
  if (isBrandGlyph(name)) return <BrandMarkIcon name={name} size={size} />;
  return (
    <HugeiconsIcon
      icon={(filled && filledGlyphs[name]) || glyphs[name]}
      size={size}
      strokeWidth={1.8}
      color="currentColor"
      fill={filled ? "currentColor" : "none"}
      aria-hidden="true"
    />
  );
}
