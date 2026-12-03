"use client";
import type { ReactNode } from "react";

import { Icon, type Glyph } from "../icons";
import s from "../studio-app.module.css";

export interface SettingsSection {
  /** URL-safe, kept in ?section=. */
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly icon: Glyph;
  readonly render: () => ReactNode;
}

/**
 * Settings as a list of sections beside the open one. Where the panel is too
 * narrow for both, the list is its own page and each section opens over it.
 */
export function SettingsPage({
  sections,
  selected,
  onSelect,
  onSignOut,
  busy = false,
}: {
  sections: readonly SettingsSection[];
  selected: string | null;
  onSelect: (id: string) => void;
  onSignOut?: (() => void) | undefined;
  busy?: boolean;
}) {
  const open = sections.find((section) => section.id === selected);
  const shown = open ?? sections[0];
  return (
    <div className={s.settingsContainer}>
      <div className={s.settingsPage} data-open={open ? "" : undefined}>
        <nav className={s.settingsNav} aria-label="Settings sections">
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              className={s.settingsNavItem}
              aria-current={section.id === shown?.id ? "page" : undefined}
              onClick={() => onSelect(section.id)}
            >
              <Icon name={section.icon} size={24} />
              <span className={s.settingsNavText}>
                <span>{section.label}</span>
                {section.description && <small>{section.description}</small>}
              </span>
              <span className={s.settingsChevron} aria-hidden="true">
                <Icon name="arrow" size={18} />
              </span>
            </button>
          ))}
          {onSignOut && (
            <button type="button" className={s.settingsNavItem} disabled={busy} onClick={onSignOut}>
              <Icon name="logout" size={24} />
              <span className={s.settingsNavText}>
                <span>Sign out</span>
              </span>
            </button>
          )}
        </nav>
        {shown && <div className={s.settingsPane}>{shown.render()}</div>}
      </div>
    </div>
  );
}

/** One question with a few answers, as rows with a round choice on the right. */
export function ChoiceList<T extends string>({
  title,
  description,
  name,
  options,
  value,
  onChange,
}: {
  title: string;
  description?: string;
  name: string;
  options: readonly { value: T; label: string; description?: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className={s.settingsChoices}>
      <legend className={s.settingsGroupTitle}>{title}</legend>
      {description && <p className={s.settingsGroupDescription}>{description}</p>}
      {options.map((option) => (
        <label key={option.value} className={s.settingsChoice}>
          <span>
            {option.label}
            {option.description && <small>{option.description}</small>}
          </span>
          <input
            type="radio"
            name={name}
            className={s.choiceRadio}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
        </label>
      ))}
    </fieldset>
  );
}
