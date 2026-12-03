"use client";
import { ProntoLogo } from "../../pronto/pronto-logo";
import { Icon } from "../icons";
import { Menu, type MenuItem } from "./menu";
import type { ThemePreference } from "../theme";
import { testFlightUrl } from "@/src/shared/testflight";
import s from "../studio-app.module.css";
export function SettingsMenu({
  theme,
  onTheme,
  onSettings,
  navigation = [],
  mobile = false,
}: {
  theme: ThemePreference;
  onTheme: (theme: ThemePreference) => void;
  onSettings: () => void;
  navigation?: MenuItem[];
  mobile?: boolean;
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
        ...navigation.map((item, index) => ({
          ...item,
          separator: index === 0,
        })),
        ...(mobile
          ? [
              {
                label: "Get the app",
                leading: <ProntoLogo size={24} />,
                separator: true,
                onSelect: () => window.open(testFlightUrl, "_blank", "noopener,noreferrer"),
              },
            ]
          : []),
      ]}
    >
      <Icon name="menu" size={24} />
      <span className={s.navLabel}>Settings</span>
    </Menu>
  );
}
