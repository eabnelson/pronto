"use client";
import { useEffect, useState } from "react";
import { StudioApp } from "../studio-app";
import { StudioClientProvider } from "../studio-client";
import { createDemoClient } from "./client";
import { testFlightUrl } from "@/src/shared/testflight";

export function DemoStudio({ now }: { now: number }) {
  const [demo] = useState(() => createDemoClient(now));
  useEffect(() => () => demo.dispose(), [demo]);
  // Keep outside account links inactive inside this local session.
  useEffect(() => {
    const guard = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const url = new URL(anchor.href, location.href);
      if (url.href === testFlightUrl) return;
      if (
        url.protocol === "blob:" ||
        (url.origin === location.origin &&
          (url.pathname.startsWith("/demo/artifacts/") || url.pathname === "/demo/garden.svg"))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("click", guard, true);
    return () => document.removeEventListener("click", guard, true);
  }, []);
  return (
    <StudioClientProvider client={demo.client}>
      <StudioApp initial={demo.initial} />
    </StudioClientProvider>
  );
}
