"use client";
import { Select } from "./select";
import { nativeLocalTime, nativeTimeCandidates, nativeTimeOffset } from "@zo-feed/contracts";

export function NativeEventTime({
  label,
  value,
  timeZone,
  onChange,
}: {
  label: string;
  value: string;
  timeZone: string;
  onChange: (value: string) => void;
}) {
  const local = nativeLocalTime(value, timeZone);
  const candidates = nativeTimeCandidates(local, timeZone);
  const selected = candidates.find((candidate) => Date.parse(candidate) === Date.parse(value)) ?? "";
  const update = (next: string) => {
    if (next === local) return;
    const choices = nativeTimeCandidates(next, timeZone);
    onChange(choices.length === 1 ? choices[0]! : `local:${next}`);
  };
  return (
    <label>
      <span>{label}</span>
      <input
        type="datetime-local"
        aria-label={label}
        value={local}
        required
        onInput={(event) => update(event.currentTarget.value)}
        onChange={(event) => update(event.target.value)}
      />
      {candidates.length === 0 && (
        <span role="alert">
          Choose a valid date, time and time zone. This time may not exist because clocks change.
        </span>
      )}
      {candidates.length > 1 && (
        <Select
          aria-label={`${label} occurrence`}
          value={selected}
          required
          onChange={(event) => onChange(event.target.value || `local:${local}`)}
        >
          <option value="">Clocks repeat this time — choose an offset</option>
          {candidates.map((instant) => (
            <option key={instant} value={instant}>
              {nativeTimeOffset(instant, timeZone)}
            </option>
          ))}
        </Select>
      )}
    </label>
  );
}
