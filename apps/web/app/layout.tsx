import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ProntoAppStartup } from "@/src/components/pronto/pronto-app-startup";

import "./globals.css";

export const metadata: Metadata = {
  title: "Pronto",
  description: "Your personal feed for your projects, plans, and the people in your life.",
  applicationName: "Pronto",
  icons: {
    icon: [
      { url: "/icon-light.png", media: "(prefers-color-scheme: light)" },
      { url: "/icon-dark.png", media: "(prefers-color-scheme: dark)" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ProntoAppStartup>{children}</ProntoAppStartup>
      </body>
    </html>
  );
}
