const MAX_SLUG_LENGTH = 64;

export function normalizeLiveSlug(value: string, fallback: string): string {
  const normalized = value
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLocaleLowerCase("en-US")
    .replaceAll(/[’']/gu, "")
    .replaceAll("&", " and ")
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replaceAll(/-+$/gu, "");
  if (normalized !== "") return normalized;
  const safeFallback = fallback
    .toLocaleLowerCase("en-US")
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, MAX_SLUG_LENGTH);
  return safeFallback === "" ? "item" : safeFallback;
}

export function canonicalLivePath(input: {
  readonly studioName: string;
  readonly spaceNames: readonly string[];
  readonly artifactName: string;
}): string {
  return [
    normalizeLiveSlug(input.studioName, "studio"),
    ...input.spaceNames.map((name) => normalizeLiveSlug(name, "space")),
    normalizeLiveSlug(input.artifactName, "artifact"),
  ]
    .map((segment) => `/${segment}`)
    .join("");
}

export function collisionLivePath(path: string, stableIdentity: string): string {
  const suffix = fnv1a(stableIdentity).toString(36).padStart(7, "0").slice(-7);
  return `${path}-${suffix}`;
}

function fnv1a(value: string): number {
  let hash = 0x81_1c_9d_c5;
  for (const byte of new TextEncoder().encode(value)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01_00_01_93);
  }
  return hash >>> 0;
}
