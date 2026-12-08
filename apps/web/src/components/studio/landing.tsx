"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { ProntoLogo } from "@/src/components/pronto/pronto-logo";
import { PRONTO_TAGLINE } from "@/src/shared/pronto-branding";

import { Icon, type Glyph } from "./icons";
import { LANDING_EXAMPLES } from "./landing-spaces";
import { type ThemePreference, useTheme, writeTheme } from "./theme";
import s from "./studio-app.module.css";
import l from "./landing.module.css";

/** The signed-out front door for Pronto on Zo: what it is, a way in, and the live Rust web demo. */
export function Landing({ problem }: { problem?: string | null }) {
  const { preference, light } = useTheme();
  const demoTheme = preference === "auto" ? (light ? "light" : "dark") : preference;
  const demoSrc = `/app/index.html?sample=1&theme=${demoTheme}`;

  return (
    <div className={`${s.app} ${l.page}`} data-slot="landing" data-theme={light ? "light" : "dark"}>
      <header className={l.header}>
        <Link className={l.brandLink} href="/" aria-label="Pronto home">
          <ProntoLogo size={38} />
          <span>Pronto</span>
        </Link>
        <div className={l.headerActions}>
          <a className={l.headerLink} href="/docs">
            Docs
          </a>
          <AppearanceSwitch preference={preference} />
        </div>
      </header>

      <main className={l.column}>
        <section className={l.hero} aria-labelledby="landing-heading">
          <h1 id="landing-heading" className={l.title}>
            {PRONTO_TAGLINE}
          </h1>
          <RotatingTagline />
        </section>

        {problem && (
          <p className={l.error} role="alert">
            {problem}
          </p>
        )}

        <section className={l.actions} aria-label="Get started">
          <a className={l.primaryButton} href="/api/auth/start">
            Sign in with Zo
          </a>
        </section>
      </main>

      <section className={l.demo} aria-label="Interactive Pronto preview">
        <iframe
          className={l.demoFrame}
          src={demoSrc}
          title="Interactive Pronto demo"
          sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups"
          allow="clipboard-write"
          loading="eager"
        />
      </section>
    </div>
  );
}

const APPEARANCES: readonly { value: ThemePreference; label: string; icon?: Glyph }[] = [
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "auto", label: "Auto" },
];

/** One button that steps through Light, Dark, and Auto. */
function AppearanceSwitch({ preference }: { preference: ThemePreference }) {
  const index = Math.max(
    0,
    APPEARANCES.findIndex((item) => item.value === preference),
  );
  const current = APPEARANCES[index]!;
  const next = APPEARANCES[(index + 1) % APPEARANCES.length]!;
  return (
    <button
      type="button"
      className={`${s.iconButton} ${l.appearance}`}
      aria-label={`Appearance: ${current.label}. Switch to ${next.label}`}
      title={`Appearance: ${current.label}`}
      onClick={() => writeTheme(next.value)}
    >
      {current.icon ? <Icon name={current.icon} size={22} /> : current.label}
    </button>
  );
}

const SPACE_PHRASES = LANDING_EXAMPLES;
const ROTATE_MS = 2400;

/** "for …" cycling through the kinds of Spaces people make. */
function RotatingTagline() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setIndex((current) => (current + 1) % SPACE_PHRASES.length), ROTATE_MS);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <p className={l.tagline}>
      <span className="sr-only">For {SPACE_PHRASES.join(", ")}, and more</span>
      <span aria-hidden="true">
        for{" "}
        <span key={index} className={l.rotating}>
          {SPACE_PHRASES[index]}
        </span>
      </span>
    </p>
  );
}
