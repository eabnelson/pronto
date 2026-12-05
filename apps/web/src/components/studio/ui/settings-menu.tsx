"use client";
import { Icon } from "../icons";
import { Menu, type MenuItem } from "./menu";
import type { ThemePreference } from "../theme";
import s from "../studio-app.module.css";
export function SettingsMenu({
  theme,
  onTheme,
  onSettings,
  navigation = [],
  mobile = false,
  dot = false,
}: {
  theme: ThemePreference;
  onTheme: (theme: ThemePreference) => void;
  onSettings: () => void;
  navigation?: MenuItem[];
  mobile?: boolean;
  /** Something in the menu wants attention, such as an update. */
  dot?: boolean;
}) {
  return (
    <Menu
      label="Settings and appearance"
      align="start"
      variant="settings"
      className={`${s.iconButton} ${mobile ? s.mobileSettings : s.railSettings}`}
      items={[
        {
          label: "Appearance",
          icon: "arrow",
          layout: "segments",
          items: [
            {
              label: "Light",
              icon: "sun",
              selected: theme === "light",
              keepOpen: true,
              onSelect: () => onTheme("light"),
            },
            {
              label: "Dark",
              icon: "moon",
              selected: theme === "dark",
              keepOpen: true,
              onSelect: () => onTheme("dark"),
            },
            {
              label: "Auto",
              selected: theme === "auto",
              keepOpen: true,
              onSelect: () => onTheme("auto"),
            },
          ],
        },
        { label: "Settings", onSelect: onSettings },
        { label: "Docs", onSelect: () => window.open("/docs", "_blank", "noopener") },
        ...navigation.map((item, index) => ({
          ...item,
          separator: index === 0,
        })),
      ]}
    >
      <Icon name="menu" size={24} />
      {dot && <span className={s.navDot} />}
      <span className={s.navLabel}>Settings</span>
    </Menu>
  );
}
