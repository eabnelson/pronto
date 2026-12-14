/** Stored once per environment and dependency, never once per pending operation. */
export interface RecoveryState {
  readonly firstFailedAt: number;
  readonly failures: number;
  readonly kind: "transient" | "quota" | "permanent";
  readonly nextProbeAt: number;
  readonly longProbes: number;
  readonly probingUntil?: number;
  readonly earlyProbeKey?: string;
}

export type DependencyFailure =
  | { readonly kind: "transient" }
  | { readonly kind: "quota"; readonly retryAt?: number | undefined }
  | { readonly kind: "permanent" };

const PROBE_LEASE_MS = 30_000;

/** Call only after an admitted attempt fails; persist before scheduling its alarm. */
export function recordDependencyFailure(
  prior: RecoveryState | undefined,
  failure: DependencyFailure,
  now: number,
  random: () => number = Math.random,
): RecoveryState {
  const failures = (prior?.failures ?? 0) + 1;
  const firstFailedAt = prior?.firstFailedAt ?? now;
  let longProbes = prior?.longProbes ?? 0;
  let delay: number;
  if (failure.kind === "permanent") {
    delay = 3_600_000;
  } else if (failure.kind === "quota") {
    delay = Math.max(0, (failure.retryAt ?? now + 900_000) - now);
  } else if (now - firstFailedAt < 180_000) {
    delay = Math.min(60_000, 2_000 * 2 ** Math.min(failures - 1, 5));
  } else {
    delay = longProbes === 0 ? 300_000 : 900_000;
    longProbes += 1;
    delay += Math.floor(delay * 0.1 * Math.min(1, Math.max(0, random())));
  }
  return {
    firstFailedAt,
    failures,
    kind: failure.kind,
    longProbes,
    nextProbeAt: Math.max(now + delay, prior?.kind === "quota" ? prior.nextProbeAt : 0),
    ...(prior?.earlyProbeKey === undefined ? {} : { earlyProbeKey: prior.earlyProbeKey }),
  };
}

/** Persist the returned lease atomically before I/O. Undefined denies admission. */
export function admitDependencyProbe(
  state: RecoveryState,
  now: number,
  earlyProbeKey?: string,
): RecoveryState | undefined {
  if ((state.probingUntil ?? 0) > now) return undefined;
  const early = earlyProbeKey !== undefined && earlyProbeKey !== state.earlyProbeKey;
  // Authoritative quota/reset deadlines cannot be bypassed, even by manual retry.
  if (state.nextProbeAt > now && (!early || state.kind === "quota")) return undefined;
  return {
    ...state,
    probingUntil: now + PROBE_LEASE_MS,
    ...(earlyProbeKey === undefined ? {} : { earlyProbeKey }),
  };
}

export function nextEligibleAttempt(dueAt: number, state?: RecoveryState): number {
  return Math.max(dueAt, state?.nextProbeAt ?? 0, state?.probingUntil ?? 0);
}

export function classifyDependencyResponse(status: number, retryAfter: string | null, now: number): DependencyFailure {
  if (status === 429 || retryAfter !== null) {
    const seconds = retryAfter !== null && /^\d+$/u.test(retryAfter.trim()) ? Number(retryAfter) : undefined;
    const date = retryAfter === null ? NaN : Date.parse(retryAfter);
    const retryAt = seconds !== undefined ? now + seconds * 1_000 : date;
    return { kind: "quota", ...(Number.isFinite(retryAt) && retryAt > now ? { retryAt } : {}) };
  }
  return status === 408 || status >= 500 ? { kind: "transient" } : { kind: "permanent" };
}
