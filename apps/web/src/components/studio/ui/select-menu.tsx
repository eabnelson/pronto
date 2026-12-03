"use client";
import { useState, type ReactNode } from "react";
import { Menu } from "./menu";
import { Icon } from "../icons";
import s from "../studio-app.module.css";

export type SelectOption = {
  value: string;
  label: string;
  description?: string;
  leading?: ReactNode;
};
/** A shared value picker for destinations, conversations, and form fields. */
export function SelectMenu({
  label,
  options,
  value,
  defaultValue = "",
  onChange,
  name,
  disabled = false,
  searchPlaceholder,
  title,
  quiet = false,
}: {
  label: string;
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  disabled?: boolean;
  searchPlaceholder?: string;
  title?: string;
  quiet?: boolean;
}) {
  const [localValue, setLocalValue] = useState(defaultValue);
  const current = value ?? localValue;
  const selected = options.find((option) => option.value === current);
  return (
    <>
      {name && <input type="hidden" name={name} value={current} disabled={disabled} />}
      <Menu
        label={label}
        disabled={disabled}
        variant="picker"
        align="start"
        title={title}
        searchPlaceholder={searchPlaceholder}
        className={`${s.selectTrigger} ${quiet ? s.selectTriggerQuiet : ""}`}
        items={options.map((option) => ({
          label: option.label,
          ...(option.description ? { description: option.description } : {}),
          ...(option.leading ? { leading: option.leading } : {}),
          selected: option.value === current,
          onSelect: () => {
            setLocalValue(option.value);
            onChange?.(option.value);
          },
        }))}
      >
        <span>{selected?.label ?? label}</span>
        <Icon name="chevron" size={14} />
      </Menu>
    </>
  );
}
