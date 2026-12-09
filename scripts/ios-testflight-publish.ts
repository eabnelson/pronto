#!/usr/bin/env bun
/**
 * Waits for an uploaded iOS build to finish Apple processing, attaches What to Test notes,
 * enables automatic tester notifications, adds the build to the external TestFlight beta group
 * (`https://testflight.apple.com/join/MqxUvxr3`), and submits for Beta App Review if needed.
 *
 * Usage:
 *   bun run scripts/ios-testflight-publish.ts <build-number>
 */
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const API_ORIGIN = "https://api.appstoreconnect.apple.com";
const PUBLIC_LINK = process.env.TESTFLIGHT_PUBLIC_LINK ?? "https://testflight.apple.com/join/MqxUvxr3";

const DEFAULT_NOTES =
  process.env.TESTFLIGHT_NOTES ??
  "Pronto: a private social feed for your people and your agents. Sign in with Zo from pronto.ooo.";

type Resource = {
  id: string;
  type: string;
  attributes?: {
    version?: string;
    processingState?: string;
    expired?: boolean;
    isInternalGroup?: boolean;
    publicLinkEnabled?: boolean;
    publicLink?: string;
    autoNotifyEnabled?: boolean;
    externalBuildState?: string;
    betaReviewState?: string;
    locale?: string;
    whatsNew?: string;
  };
};
type Document = { data: Resource | Resource[] | null; included?: Resource[]; links?: { next?: string | null } };
type AppleAPI = (path: string, method?: "GET" | "POST" | "PATCH", body?: unknown) => Promise<Document>;

const list = (doc: Document): Resource[] => {
  if (!Array.isArray(doc.data)) throw new Error("Expected an Apple resource list.");
  return doc.data;
};
const one = (doc: Document): Resource => {
  if (!doc.data || Array.isArray(doc.data)) throw new Error("Expected one Apple resource.");
  return doc.data;
};
const relation = (type: string, id: string) => ({ data: { type, id } });

function appleToken(keyId: string, issuer: string, privateKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const input = `${encode({ alg: "ES256", kid: keyId, typ: "JWT" })}.${encode({
    iss: issuer,
    iat: now - 30,
    exp: now + 300,
    aud: "appstoreconnect-v1",
  })}`;
  const sig = sign("sha256", Buffer.from(input), {
    key: createPrivateKey(privateKey),
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  return `${input}.${sig}`;
}

async function publishBuild(
  api: AppleAPI,
  buildNumber: string,
): Promise<{ state: "processing" | "review" | "available"; message: string }> {
  if (!/^[1-9]\d*$/.test(buildNumber)) throw new Error("Use a positive TestFlight build number.");

  const group = one(await api(`/v1/betaGroups/${PUBLIC_GROUP_ID}`));
  if (group.attributes?.isInternalGroup !== false || !group.attributes.publicLinkEnabled) {
    throw new Error("Configured external TestFlight group must remain enabled with its public link.");
  }

  const query = new URLSearchParams({
    "filter[app]": APP_ID,
    "filter[version]": buildNumber,
    include: "buildBetaDetail,betaAppReviewSubmission",
    limit: "2",
  });
  const doc = await api(`/v1/builds?${query}`);
  const builds = list(doc);
  if (!builds.length) {
    return { state: "processing", message: `Build ${buildNumber} has not appeared in App Store Connect yet.` };
  }
  if (builds.length !== 1) {
    throw new Error(`Build ${buildNumber} matched multiple builds; refusing to publish ambiguously.`);
  }
  const build = builds[0]!;
  if (build.attributes?.processingState === "PROCESSING") {
    return { state: "processing", message: `Apple is still processing build ${buildNumber}…` };
  }
  if (build.attributes?.processingState !== "VALID" || build.attributes.expired) {
    throw new Error(`Build ${buildNumber} is invalid or expired (${build.attributes?.processingState ?? "unknown"}).`);
  }

  const detail =
    doc.included?.find((r) => r.type === "buildBetaDetails") ??
    one(await api(`/v1/builds/${build.id}/buildBetaDetail`));
  if (!detail) throw new Error("Apple did not return buildBetaDetails for the build.");
  const review = doc.included?.find((r) => r.type === "betaAppReviewSubmissions");
  if (review?.attributes?.betaReviewState === "REJECTED") {
    throw new Error(`Apple rejected build ${buildNumber}; resolve review feedback before releasing.`);
  }

  const state = detail.attributes?.externalBuildState ?? "";
  if (
    ![
      "READY_FOR_BETA_SUBMISSION",
      "WAITING_FOR_BETA_REVIEW",
      "IN_BETA_REVIEW",
      "BETA_APPROVED",
      "READY_FOR_BETA_TESTING",
      "IN_BETA_TESTING",
    ].includes(state)
  ) {
    throw new Error(`Build ${buildNumber} needs attention in App Store Connect (${state || "unknown"}).`);
  }

  // Ensure en-US "What to Test" notes are present.
  const localizations = list(await api(`/v1/builds/${build.id}/betaBuildLocalizations?limit=200`));
  const enUs = localizations.find((r) => r.attributes?.locale === "en-US");
  if (!enUs) {
    await api("/v1/betaBuildLocalizations", "POST", {
      data: {
        type: "betaBuildLocalizations",
        attributes: { locale: "en-US", whatsNew: DEFAULT_NOTES },
        relationships: { build: relation("builds", build.id) },
      },
    });
  } else if (!enUs.attributes?.whatsNew?.trim()) {
    await api(`/v1/betaBuildLocalizations/${enUs.id}`, "PATCH", {
      data: { type: "betaBuildLocalizations", id: enUs.id, attributes: { whatsNew: DEFAULT_NOTES } },
    });
  }

  // Enable automatic tester notification once approved/ready.
  if (!detail.attributes?.autoNotifyEnabled) {
    await api(`/v1/buildBetaDetails/${detail.id}`, "PATCH", {
      data: { type: "buildBetaDetails", id: detail.id, attributes: { autoNotifyEnabled: true } },
    });
  }

  // Attach build to the public external TestFlight group if not already attached.
  const groupBuildsPath = `/v1/betaGroups/${PUBLIC_GROUP_ID}/builds`;
  let pagePath: string | null = `${groupBuildsPath}?limit=200&fields%5Bbuilds%5D=version`;
  let grouped = false;
  while (pagePath) {
    const page = await api(pagePath);
    if (list(page).some((r) => r.id === build.id)) {
      grouped = true;
      break;
    }
    if (!page.links?.next) break;
    const next = new URL(page.links.next, API_ORIGIN);
    pagePath = next.pathname + next.search;
  }
  if (!grouped) {
    await api(`/v1/betaGroups/${PUBLIC_GROUP_ID}/relationships/builds`, "POST", {
      data: [{ type: "builds", id: build.id }],
    });
  }

  if (state === "IN_BETA_TESTING") {
    return { state: "available", message: `Build ${buildNumber} is live for external testers at ${PUBLIC_LINK}.` };
  }
  if (state === "READY_FOR_BETA_TESTING" || state === "BETA_APPROVED") {
    return {
      state: "available",
      message: `Build ${buildNumber} is approved and assigned to external testers (${PUBLIC_LINK}) with auto-notify enabled.`,
    };
  }
  if (state !== "WAITING_FOR_BETA_REVIEW" && state !== "IN_BETA_REVIEW") {
    await api("/v1/betaAppReviewSubmissions", "POST", {
      data: { type: "betaAppReviewSubmissions", relationships: { build: relation("builds", build.id) } },
    });
  }
  return {
    state: "review",
    message: `Build ${buildNumber} is assigned to external testers (${PUBLIC_LINK}) and awaiting Apple Beta App Review.`,
  };
}

function loadEnvFile(filePath: string) {
  try {
    const raw = readFileSync(filePath, "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const k = trimmed.slice(0, eq).trim();
      let v = trimmed.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      v = v.replace(/\$HOME/gu, homedir());
      if (!process.env[k]) process.env[k] = v;
    }
  } catch {
    // Environment variables may already be set directly.
  }
}

loadEnvFile(process.env.PRONTO_RELEASE_ENV ?? `${homedir()}/.appstoreconnect/pronto-release.env`);
if (process.env.ASC_CONFIG) loadEnvFile(process.env.ASC_CONFIG);

const APP_ID = process.env.ASC_APP_ID ?? "";
const PUBLIC_GROUP_ID = process.env.ASC_BETA_GROUP_ID ?? "";
if (!APP_ID || !PUBLIC_GROUP_ID) {
  throw new Error("Missing ASC_APP_ID or ASC_BETA_GROUP_ID (set them in env or ~/.appstoreconnect/pronto-release.env).");
}
const buildNumber = process.argv[2];
if (!buildNumber) {
  console.error("Usage: bun run scripts/ios-testflight-publish.ts <build-number>");
  process.exit(2);
}

const keyId = process.env.ASC_KEY_ID;
const issuer = process.env.ASC_ISSUER_ID;
if (!keyId || !issuer) {
  throw new Error("Missing ASC_KEY_ID or ASC_ISSUER_ID.");
}
const keyPath = process.env.ASC_KEY_PATH ?? `${homedir()}/.appstoreconnect/private_keys/AuthKey_${keyId}.p8`;
const privateKey = readFileSync(keyPath, "utf8");

const api: AppleAPI = async (path, method = "GET", body) => {
  const res = await fetch(`${API_ORIGIN}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${appleToken(keyId, issuer, privateKey)}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
    redirect: "error",
  });
  if (!res.ok) {
    throw new Error(`Apple ${method} ${path.split("?")[0]} returned ${res.status}: ${(await res.text()).slice(0, 1500)}`);
  }
  return res.status === 204 ? { data: null } : ((await res.json()) as Document);
};

const deadline = Date.now() + 20 * 60_000;
while (true) {
  const result = await publishBuild(api, buildNumber);
  console.log(result.message);
  if (result.state !== "processing") break;
  if (Date.now() >= deadline) {
    throw new Error(`Timed out waiting for Apple to finish processing build ${buildNumber}.`);
  }
  await new Promise((r) => setTimeout(r, 20_000));
}
