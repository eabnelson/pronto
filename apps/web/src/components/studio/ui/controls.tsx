"use client";
import type { ReactNode, ButtonHTMLAttributes, InputHTMLAttributes } from "react";
import { Icon, type Glyph } from "../icons";
import s from "../studio-app.module.css";

// Plain controls with no app state, kept apart from primitives so the MCP
// views and workspace adapter can bundle them without Next.js modules.

export function Empty({
  icon,
  title,
  text,
  children,
}: {
  icon: Glyph;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  return (
    <div className={s.empty}>
      <div className={s.emptyIcon}>
        <Icon name={icon} size={36} />
      </div>
      <h2>{title}</h2>
      <p>{text}</p>
      {children}
    </div>
  );
}

export function Button({
  variant = "outline",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "outline" | "primary" | "quiet";
}) {
  return (
    <button
      type="button"
      className={`${s.button} ${variant === "primary" ? s.primary : variant === "quiet" ? s.quietButton : ""} ${className}`}
      {...props}
    />
  );
}

export function IconButton({
  icon,
  label,
  size = 24,
  filled = false,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: Glyph;
  label: string;
  size?: number;
  filled?: boolean;
}) {
  return (
    <button type="button" aria-label={label} title={label} className={`${s.iconButton} ${className}`} {...props}>
      <Icon name={icon} size={size} filled={filled} />
    </button>
  );
}

export function SearchField({
  label = "Search",
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: string }) {
  return (
    <label className={`${s.searchBox} ${className}`}>
      <Icon name="search" size={20} />
      <input type="search" aria-label={label} {...props} />
    </label>
  );
}
