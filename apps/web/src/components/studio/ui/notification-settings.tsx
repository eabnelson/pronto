"use client";
import {
  ACTIVITY_NOTIFICATIONS,
  type ActivityNotificationKind,
  type CloudNotificationSettings,
} from "@zo-feed/contracts";

import { NotificationVisual } from "./notifications";
import s from "../studio-app.module.css";
import n from "./notifications.module.css";

export type NotificationSettingChange = { kind: ActivityNotificationKind; enabled: boolean };

/** One switch for each thing Zo Feed tells a person about. A Space's own choice is on its page. */
export function NotificationSettingsSection({
  settings,
  busy,
  onChange,
}: {
  settings: CloudNotificationSettings;
  busy: boolean;
  onChange: (change: NotificationSettingChange) => void;
}) {
  return (
    <section className={s.settingsSection} aria-labelledby="settings-notifications">
      <h2 id="settings-notifications">Notifications</h2>
      <p className={s.muted}>
        Choose what you hear about. To hear about every new post in a space, or nothing from it, use the bell on that
        space’s page.
      </p>
      {settings.kinds.map(({ kind, enabled }) => {
        const definition = ACTIVITY_NOTIFICATIONS[kind];
        const labelId = `notification-${kind.replace(".", "-")}`;
        return (
          <div className={`${s.settingsRow} ${n.settingRow}`} key={kind} data-off={!enabled || undefined}>
            <NotificationVisual kind={kind} size={32} />
            <div>
              <strong id={labelId}>{definition.label}</strong>
              <span className={s.muted}>{definition.description}</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-labelledby={labelId}
              className={`${s.switch} ${enabled ? s.switchOn : ""} ${n.smallSwitch}`}
              disabled={busy}
              onClick={() => onChange({ kind, enabled: !enabled })}
            >
              <span />
            </button>
          </div>
        );
      })}
    </section>
  );
}
