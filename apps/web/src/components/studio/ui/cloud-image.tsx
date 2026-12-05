"use client";
import { cloudImageSrcSet, type CloudImageSources } from "@zo-feed/contracts";
import { useEffect, useState, type CSSProperties } from "react";

/** Swap in a read's newer URLs only this close to the held ones expiring. */
const RENEW_BEFORE_MS = 5 * 60 * 1000;

/**
 * An image shown from its resized CDN copies (ADR 0025), falling back to
 * `src` (`/artifacts/<id>`, checked against the session) when there are none
 * or a copy fails to load, for example after its URL expired.
 */
export function CloudImage({
  src,
  image,
  sizes,
  maxWidth,
  alt,
  className,
  loading,
  style,
  placeholder,
}: {
  src: string;
  image?: CloudImageSources | null | undefined;
  /** The `sizes` attribute: how wide the image is laid out. */
  sizes: string;
  /** Leave out larger copies, such as 2048 in the feed. */
  maxWidth?: number;
  alt: string;
  className?: string | undefined;
  loading?: "lazy" | "eager";
  style?: CSSProperties;
  /** A tiny blurred copy shown behind the image until it arrives. */
  placeholder?: string | null | undefined;
}) {
  const held = useHeldSources(image);
  const [failed, setFailed] = useState<string | null>(null);
  const fitting = held?.variants.filter((v) => maxWidth === undefined || v.width <= maxWidth) ?? [];
  // When every copy is wider than asked, the smallest still beats the original.
  const variants = fitting.length || !held?.variants.length ? fitting : held.variants.slice(0, 1);
  const [loaded, setLoaded] = useState(false);
  const srcSet = cloudImageSrcSet(variants.length ? { expiresAt: held!.expiresAt, variants } : null);
  const usable = srcSet !== undefined && failed !== srcSet;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={usable ? variants.at(-1)!.url : src}
      srcSet={usable ? srcSet : undefined}
      sizes={usable ? sizes : undefined}
      alt={alt}
      className={className}
      loading={loading}
      style={placeholder && !loaded ? { ...style, ...placeholderStyle(placeholder) } : style}
      decoding="async"
      onLoad={() => setLoaded(true)}
      onError={() => {
        if (usable) setFailed(srcSet);
      }}
    />
  );
}

/**
 * Feed polls return freshly signed URLs every 30 minutes. Keep showing the
 * ones already loaded until they are about to expire, so the browser doesn't
 * download the same photo again; a different photo replaces them at once.
 */
function useHeldSources(image: CloudImageSources | null | undefined): CloudImageSources | null {
  const next = image ?? null;
  const [held, setHeld] = useState(next);
  const [renewDue, setRenewDue] = useState(false);
  useEffect(() => {
    if (held === null) return;
    const timer = setTimeout(
      () => setRenewDue(true),
      Math.max(0, Date.parse(held.expiresAt) - Date.now() - RENEW_BEFORE_MS),
    );
    return () => clearTimeout(timer);
  }, [held]);
  if (held !== next && (held === null || next === null || renewDue || objectOf(held) !== objectOf(next))) {
    setHeld(next);
    setRenewDue(false);
    return next;
  }
  return held;
}

function objectOf(image: CloudImageSources): string {
  return image.variants.map((v) => v.url.split("?")[0]).join(" ");
}

/** A blurred stand-in, stretched over the frame a photo or video will fill. */
export function placeholderStyle(placeholder: string | null | undefined): CSSProperties {
  return placeholder?.startsWith("data:image/")
    ? { backgroundImage: `url("${placeholder}")`, backgroundSize: "cover", backgroundPosition: "center" }
    : {};
}
