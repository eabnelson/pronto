"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";

import { ProntoLogo } from "@/src/components/pronto/pronto-logo";
import { Icon } from "../icons";
import { useTheme } from "../theme";
import tokens from "./tokens.module.css";
import d from "./native-app-dialog.module.css";

export const PRONTO_MAC_DOWNLOAD_URL = "https://pronto.ooo/download";
export const PRONTO_IOS_TESTFLIGHT_URL = "https://testflight.apple.com/join/MqxUvxr3";

export function NativeAppDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { light } = useTheme({ syncDocument: false });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className={`${tokens.theme} ${d.scrim}`}
      data-theme={light ? "light" : "dark"}
      role="dialog"
      aria-modal="true"
      aria-labelledby="native-app-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={d.dialog}>
        <div className={d.header}>
          <div className={d.titleRow}>
            <ProntoLogo size={22} />
            <h2 id="native-app-dialog-title" className={d.title}>
              Native app
            </h2>
          </div>
          <button type="button" className={d.closeBtn} aria-label="Close" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className={d.body}>
          <p className={d.intro}>
            Download Pronto natively on Mac or iPhone. Sign in with Zo on either device or pair with a one-time
            approval code.
          </p>

          <div className={d.card}>
            <div className={d.iconTile}>
              <Icon name="mac" size={22} />
            </div>
            <div className={d.cardText}>
              <span className={d.cardTitle}>Pronto for Mac</span>
              <span className={d.cardSub}>macOS 14+ · Built-in iMessage &amp; WhatsApp channels</span>
            </div>
            <a className={d.primaryBtn} href={PRONTO_MAC_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
              <Icon name="download" size={15} />
              <span>Download</span>
            </a>
          </div>

          <div className={d.card}>
            <div className={d.iconTile}>
              <Icon name="phone" size={22} />
            </div>
            <div className={d.cardText}>
              <span className={d.cardTitle}>Pronto for iOS</span>
              <span className={d.cardSub}>iPhone &amp; iPad via TestFlight · Includes Share Extension</span>
            </div>
            <a className={d.secondaryBtn} href={PRONTO_IOS_TESTFLIGHT_URL} target="_blank" rel="noopener noreferrer">
              <Icon name="download" size={15} />
              <span>TestFlight</span>
            </a>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
