"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { ProntoLogo } from "@/src/components/pronto/pronto-logo";
import { Icon, type Glyph } from "@/src/components/studio/icons";
import { type ThemePreference, useTheme, writeTheme } from "@/src/components/studio/theme";
import { NativeAppDialog } from "@/src/components/studio/ui/native-app-dialog";
import tokens from "@/src/components/studio/ui/tokens.module.css";

import { DOC_ORDER, DOCS, type DocName, type DocSearchEntry, type DocSection } from "./docs-meta";
import s from "./docs.module.css";

const APPEARANCES: readonly { value: ThemePreference; label: string; icon: Glyph }[] = [
  { value: "auto", label: "Auto", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "light", label: "Light", icon: "sun" },
];

function nextAppearance(current: ThemePreference): ThemePreference {
  const i = APPEARANCES.findIndex((a) => a.value === current);
  return APPEARANCES[(i + 1 + APPEARANCES.length) % APPEARANCES.length]!.value;
}

export function DocCodeBlock({ language, code }: { language?: string | undefined; code: string }) {
  const [copied, setCopied] = useState(false);

  const onCopy = () => {
    navigator.clipboard?.writeText(code).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      },
      () => {},
    );
  };

  return (
    <div className={s.codeBlock}>
      <div className={s.codeHeader}>
        <span className={s.codeLang}>{language || "text"}</span>
        <button
          type="button"
          className={`${s.codeCopy} ${copied ? s.codeCopyDone : ""}`}
          onClick={onCopy}
          aria-label="Copy code"
        >
          <Icon name={copied ? "check" : "copy"} size={14} />
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className={s.codePre}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function DocShell({
  name,
  rawMarkdown,
  sections,
  searchIndex,
  children,
}: {
  name: DocName;
  rawMarkdown: string;
  sections: DocSection[];
  searchIndex: DocSearchEntry[];
  children: ReactNode;
}) {
  const { preference, light } = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [nativeAppOpen, setNativeAppOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [copiedDoc, setCopiedDoc] = useState(false);
  const [activeId, setActiveId] = useState<string>(sections[0]?.id ?? "");
  const searchInputRef = useRef<HTMLInputElement>(null);

  const currentDoc = DOCS[name];
  const orderIdx = DOC_ORDER.indexOf(name);
  const prevDoc = orderIdx > 0 ? DOCS[DOC_ORDER[orderIdx - 1]!] : null;
  const nextDoc = orderIdx >= 0 && orderIdx + 1 < DOC_ORDER.length ? DOCS[DOC_ORDER[orderIdx + 1]!] : null;

  // Cmd/Ctrl+K opens quick docs search; Esc closes dialogs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((open) => !open);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 20);
    } else {
      setQuery("");
    }
  }, [searchOpen]);

  // Active section highlight as the reader scrolls through the doc.
  useEffect(() => {
    const h2Sections = sections.filter((sec) => sec.level === 2);
    if (h2Sections.length === 0) return;
    setActiveId(h2Sections[0]!.id);
    const elements = h2Sections
      .map((sec) => document.getElementById(sec.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: "-76px 0px -70% 0px", threshold: 0 },
    );
    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [sections]);

  const filteredResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return searchIndex.slice(0, 12);
    const terms = q.split(/\s+/u).filter(Boolean);
    return searchIndex
      .filter((entry) => {
        const hay = `${entry.docLabel} ${entry.title} ${entry.excerpt}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 16);
  }, [query, searchIndex]);

  const copyMarkdown = () => {
    navigator.clipboard?.writeText(rawMarkdown).then(
      () => {
        setCopiedDoc(true);
        window.setTimeout(() => setCopiedDoc(false), 1800);
      },
      () => {},
    );
  };

  const appearanceLabel = preference === "auto" ? "Auto" : preference === "dark" ? "Dark" : "Light";
  const appearanceIcon: Glyph = light ? "sun" : "moon";
  const h2Sections = sections.filter((sec) => sec.level === 2);

  const navContent = (onNavigate?: () => void) => {
    const linkProps = onNavigate ? { onClick: onNavigate } : {};
    return (
      <>
        <button
          type="button"
          className={s.searchButton}
          onClick={() => {
            onNavigate?.();
            setSearchOpen(true);
          }}
        >
          <Icon name="search" size={16} />
          <span>Search docs…</span>
          <kbd className={s.searchKbd}>⌘K</kbd>
        </button>

        <div className={s.navSectionLabel}>Documentation</div>
        <nav className={s.navList} aria-label="Documentation pages">
          {DOC_ORDER.map((key) => {
            const doc = DOCS[key];
            return (
              <Link
                key={key}
                href={doc.href}
                className={s.navItem}
                aria-current={key === name ? "page" : undefined}
                {...linkProps}
              >
                <Icon name={doc.icon} size={18} />
                <span>{doc.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className={s.sidebarSpacer} />

        <div className={s.navSectionLabel}>Pronto</div>
        <div className={s.navList}>
          <Link href="/" className={s.navItem} {...linkProps}>
            <Icon name="home" size={18} />
            <span>Open app</span>
          </Link>
          <Link href="/demo" className={s.navItem} {...linkProps}>
            <Icon name="play" size={18} />
            <span>Try demo</span>
          </Link>
          <button
            type="button"
            className={s.navItem}
            onClick={() => {
              onNavigate?.();
              setNativeAppOpen(true);
            }}
          >
            <Icon name="download" size={18} />
            <span>Native app</span>
          </button>
          <button
            type="button"
            className={s.navItem}
            onClick={() => writeTheme(nextAppearance(preference))}
            aria-label={`Appearance: ${appearanceLabel}. Switch theme`}
          >
            <Icon name={appearanceIcon} size={18} />
            <span>Appearance</span>
            <span className={s.navItemMeta}>{appearanceLabel}</span>
          </button>
        </div>
      </>
    );
  };

  return (
    <div className={`${tokens.theme} ${s.shell}`} data-theme={light ? "light" : "dark"}>
      {/* Mobile top bar */}
      <header className={s.mobileBar}>
        <button
          type="button"
          className={s.iconBtn}
          aria-label="Open docs menu"
          onClick={() => setDrawerOpen(true)}
        >
          <Icon name="menu" size={20} />
        </button>
        <Link href="/" className={s.mobileBrand}>
          <ProntoLogo size={24} />
          <span>Pronto</span>
          <span className={s.brandBadge}>Docs</span>
        </Link>
        <button
          type="button"
          className={s.iconBtn}
          aria-label="Search docs"
          onClick={() => setSearchOpen(true)}
        >
          <Icon name="search" size={19} />
        </button>
        <button
          type="button"
          className={s.iconBtn}
          aria-label={`Appearance: ${appearanceLabel}`}
          onClick={() => writeTheme(nextAppearance(preference))}
        >
          <Icon name={appearanceIcon} size={19} />
        </button>
      </header>

      <div className={s.layout}>
        {/* Left native sidebar */}
        <aside className={s.sidebar} aria-label="Docs sidebar">
          <Link href="/" className={s.brandRow}>
            <ProntoLogo size={26} />
            <span className={s.brandName}>Pronto</span>
            <span className={s.brandBadge}>Docs</span>
          </Link>
          {navContent()}
        </aside>

        {/* Center framed document */}
        <main className={s.centerColumn}>
          <div className={s.docFrame}>
            <div className={s.frameHeader}>
              <Icon name={currentDoc.icon} size={17} />
              <span className={s.frameTitle}>{currentDoc.label}</span>
              <span className={s.frameSubtitle}>· {currentDoc.subtitle}</span>
              <div className={s.frameActions}>
                <button
                  type="button"
                  className={`${s.pillButton} ${copiedDoc ? s.pillButtonSuccess : ""}`}
                  onClick={copyMarkdown}
                >
                  <Icon name={copiedDoc ? "check" : "copy"} size={13} />
                  <span>{copiedDoc ? "Copied .md" : "Copy .md"}</span>
                </button>
                <a className={s.pillButton} href={currentDoc.raw}>
                  <Icon name="markdown" size={13} />
                  <span>Raw</span>
                </a>
              </div>
            </div>

            <article className={s.article}>{children}</article>

            {(prevDoc || nextDoc) && (
              <nav className={s.pager} aria-label="Previous and next pages">
                {prevDoc && (
                  <Link href={prevDoc.href} className={s.pagerCard}>
                    <span className={s.pagerDir}>Previous</span>
                    <span className={s.pagerTitle}>{prevDoc.label}</span>
                    <span className={s.pagerSub}>{prevDoc.subtitle}</span>
                  </Link>
                )}
                {nextDoc && (
                  <Link href={nextDoc.href} className={`${s.pagerCard} ${s.pagerCardNext}`}>
                    <span className={s.pagerDir}>Next</span>
                    <span className={s.pagerTitle}>{nextDoc.label}</span>
                    <span className={s.pagerSub}>{nextDoc.subtitle}</span>
                  </Link>
                )}
              </nav>
            )}
          </div>
        </main>

        {/* Right sticky card rail (matches native Recently used panel) */}
        <aside className={s.rightRail} aria-label="On this page">
          {h2Sections.length > 0 && (
            <div className={s.railCard}>
              <h2 className={s.railTitle}>On this page</h2>
              <ul className={s.tocList}>
                {h2Sections.map((section) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className={`${s.tocLink} ${activeId === section.id ? s.tocLinkActive : ""}`}
                    >
                      {section.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className={s.railCard}>
            <h2 className={s.railTitle}>For agents</h2>
            <p className={s.agentCardText}>
              Every docs page is available as clean Markdown for pasting into agent instructions.
            </p>
            <div className={s.agentCardActions}>
              <button type="button" className={s.railButton} onClick={copyMarkdown}>
                <Icon name={copiedDoc ? "check" : "copy"} size={15} />
                <span>{copiedDoc ? "Copied Markdown" : "Copy page Markdown"}</span>
              </button>
              <a className={s.railButton} href={currentDoc.raw}>
                <Icon name="markdown" size={15} />
                <span>{currentDoc.raw}</span>
              </a>
            </div>
          </div>
        </aside>
      </div>

      {/* Mobile slide-over drawer */}
      {drawerOpen && (
        <div
          className={s.drawerBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="Docs navigation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <div className={s.drawer}>
            <div className={s.drawerTop}>
              <Link href="/" className={s.brandRow} style={{ padding: "4px 6px" }} onClick={() => setDrawerOpen(false)}>
                <ProntoLogo size={24} />
                <span className={s.brandName}>Pronto</span>
                <span className={s.brandBadge}>Docs</span>
              </Link>
              <button
                type="button"
                className={s.iconBtn}
                aria-label="Close docs menu"
                onClick={() => setDrawerOpen(false)}
              >
                <Icon name="close" size={19} />
              </button>
            </div>
            {navContent(() => setDrawerOpen(false))}
            {h2Sections.length > 0 && (
              <>
                <div className={s.navSectionLabel}>On this page</div>
                <div className={s.navList}>
                  {h2Sections.map((sec) => (
                    <a
                      key={sec.id}
                      href={`#${sec.id}`}
                      className={s.navItem}
                      onClick={() => setDrawerOpen(false)}
                    >
                      <span>{sec.title}</span>
                    </a>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Cmd+K Search dialog */}
      <NativeAppDialog open={nativeAppOpen} onClose={() => setNativeAppOpen(false)} />
      {searchOpen && (
        <div
          className={s.scrim}
          role="dialog"
          aria-modal="true"
          aria-label="Search documentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSearchOpen(false);
          }}
        >
          <div className={s.searchDialog}>
            <div className={s.searchInputRow}>
              <Icon name="search" size={18} />
              <input
                ref={searchInputRef}
                type="search"
                className={s.searchInput}
                placeholder="Search spaces, channels, MCP tools, sign-in…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button
                type="button"
                className={s.iconBtn}
                aria-label="Close search"
                onClick={() => setSearchOpen(false)}
              >
                <Icon name="close" size={17} />
              </button>
            </div>
            <div className={s.searchResults}>
              {filteredResults.length === 0 ? (
                <div className={s.searchEmpty}>No matching sections for “{query}”.</div>
              ) : (
                filteredResults.map((entry) => (
                  <Link
                    key={`${entry.doc}-${entry.href}`}
                    href={entry.href}
                    className={s.searchResult}
                    onClick={() => setSearchOpen(false)}
                  >
                    <div className={s.searchResultTop}>
                      <span>{entry.title}</span>
                      <span className={s.searchResultDoc}>{entry.docLabel}</span>
                    </div>
                    {entry.excerpt && <span className={s.searchResultExcerpt}>{entry.excerpt}</span>}
                  </Link>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
