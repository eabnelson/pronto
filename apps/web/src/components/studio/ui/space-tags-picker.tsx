"use client";
import { useId, useRef, useState } from "react";
import { IdentityBadge } from "./identity-badge";
import { Icon } from "../icons";
import s from "../studio-app.module.css";
import styles from "./space-tags-picker.module.css";

type Space = { id: string; name: string };

/** Select explicit destinations using the same interaction as @ mentions. */
export function SpaceTagsPicker({
  spaces,
  selected,
  onChange,
  disabled = false,
}: {
  spaces: Space[];
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const needle = query.replace(/^@/, "").trim().toLocaleLowerCase();
  const available = spaces.filter((space) => !selected.includes(space.id));
  const matches = available.filter((space) => space.name.toLocaleLowerCase().includes(needle)).slice(0, 6);
  const open = focused && !disabled && spaces.length > 0;
  const choose = (space: Space) => {
    if (selected.length >= 50) return;
    onChange([...selected, space.id]);
    setQuery("");
    setActive(0);
    field.current?.focus();
  };
  return (
    <div className={styles.spacePicker}>
      <label htmlFor={id}>Post to</label>
      <div className={styles.tagInput}>
        {selected.map((spaceId) => (
          <span key={spaceId} className={s.chip}>
            <span>@{spaces.find((space) => space.id === spaceId)?.name ?? spaceId}</span>
            <button
              type="button"
              disabled={disabled}
              aria-label={`Remove ${spaces.find((space) => space.id === spaceId)?.name ?? spaceId}`}
              onClick={() => {
                onChange(selected.filter((value) => value !== spaceId));
                field.current?.focus();
              }}
            >
              <Icon name="close" size={12} />
            </button>
          </span>
        ))}
        <input
          id={id}
          ref={field}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? `${id}-options` : undefined}
          aria-activedescendant={
            open && matches.length ? `${id}-option-${Math.min(active, matches.length - 1)}` : undefined
          }
          placeholder="Type a Space name…"
          autoComplete="off"
          value={query}
          disabled={disabled || spaces.length === 0 || selected.length >= 50}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setFocused(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              setFocused(false);
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setFocused(true);
              if (matches.length)
                setActive((index) => (index + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
            } else if (event.key === "Enter" || (event.key === "Tab" && open && matches.length > 0)) {
              event.preventDefault();
              if (open && matches.length) choose(matches[Math.min(active, matches.length - 1)]!);
            } else if (event.key === "Backspace" && !query && selected.length) onChange(selected.slice(0, -1));
          }}
        />
      </div>
      {open && (
        <div
          className={`${s.mentionList} ${styles.spaceOptions}`}
          id={`${id}-options`}
          role="listbox"
          aria-label="Spaces to enable"
        >
          {matches.map((space, index) => (
            <button
              key={space.id}
              id={`${id}-option-${index}`}
              type="button"
              role="option"
              aria-label={space.name}
              aria-selected={active === index}
              className={s.mentionOption}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(space)}
            >
              <IdentityBadge name={space.name} seed={space.id} size={28} />
              <span>{space.name}</span>
            </button>
          ))}
          {matches.length === 0 && (
            <p className={styles.noMatches} role="status">
              {available.length ? "No matching Spaces." : "All Spaces selected."}
            </p>
          )}
        </div>
      )}
      {spaces.length === 0 && <p>Create a Space before connecting an App.</p>}
    </div>
  );
}
