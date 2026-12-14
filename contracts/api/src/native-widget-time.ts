/** Wall-clock editing must distinguish missing and repeated daylight-saving times. */
export function nativeLocalTime(instant: string, timeZone: string): string {
  if (instant.startsWith("local:")) return instant.slice(6);
  if (!Number.isFinite(Date.parse(instant))) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(instant));
    const get = (type: string) => parts.find((p) => p.type === type)?.value;
    return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
  } catch {
    return "";
  }
}

export function nativeTimeCandidates(local: string, timeZone: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return [];
  const nominal = Date.parse(`${local}:00Z`);
  if (!Number.isFinite(nominal) || new Date(nominal).toISOString().slice(0, 16) !== local) return [];
  const offsets = new Set<number>();
  // Both offsets around a transition, including half-hour transitions and date-line changes.
  for (let hours = -48; hours <= 48; hours += 6) {
    const probe = nominal + hours * 3_600_000;
    const wall = nativeLocalTime(new Date(probe).toISOString(), timeZone);
    if (!wall) return [];
    offsets.add(Date.parse(`${wall}:00Z`) - probe);
  }
  return [...offsets]
    .map((offset) => new Date(nominal - offset).toISOString())
    .filter((instant) => nativeLocalTime(instant, timeZone) === local)
    .sort();
}

export function nativeTimeOffset(instant: string, timeZone: string): string {
  try {
    return (
      new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "longOffset" })
        .formatToParts(new Date(instant))
        .find((p) => p.type === "timeZoneName")?.value ?? "UTC"
    );
  } catch {
    return "";
  }
}
