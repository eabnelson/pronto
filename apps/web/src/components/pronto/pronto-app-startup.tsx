"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ProntoStartup } from "./pronto-startup";

export function ProntoAppStartup({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // Demo and static docs pages render immediately without a full-screen splash delay.
  const skip =
    pathname === "/demo" ||
    pathname?.startsWith("/demo/") ||
    pathname === "/docs" ||
    pathname?.startsWith("/docs/");
  return <ProntoStartup enabled={!skip}>{children}</ProntoStartup>;
}
