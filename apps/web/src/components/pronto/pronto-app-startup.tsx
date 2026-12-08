"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ProntoStartup } from "./pronto-startup";

export function ProntoAppStartup({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // Root (`/`), demo, and static docs pages render immediately without a full-screen React splash delay.
  const skip =
    pathname === "/" ||
    pathname === "/demo" ||
    pathname?.startsWith("/demo/") ||
    pathname === "/docs" ||
    pathname?.startsWith("/docs/");
  return <ProntoStartup enabled={!skip}>{children}</ProntoStartup>;
}
