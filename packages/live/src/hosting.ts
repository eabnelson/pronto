import { z } from "zod";

import { canonicalLivePath, collisionLivePath } from "./path";
import { APP_DESIGN_GUIDANCE } from "./app-design";
import { APP_DATA_OPERATIONS } from "./data-operations";
import { widgetPresentationSchema } from "./media";
import { widgetWritePolicySchema } from "./widget-data";

export const APP_RUNTIME_CONTRACT =
  "App runtime: provide inline HTML, CSS, and browser JavaScript. The document has a stable base URL, so use relative paths. Network access is same-origin only; external scripts, styles, and API requests are unavailable.";

export const APP_ASSET_RUNTIME_CONTRACT =
  "Declared assets are copied into the App and are available at their declared relative path, such as ./photos/cover.jpg.";

export const APP_DATA_RUNTIME_CONTRACT =
  "App scripts run in isolated browser contexts. localStorage and sessionStorage last only for the current visit, and cookies and IndexedDB are unavailable, so keep anything worth keeping in App data. Shared collections are readable by authorized people and Agents; audience=personal binds records to the verified caller, including their own Personal MCP Agent session, and requires sign-in. Use fetch with App-relative URLs for persistent App data; the runtime supplies the scoped authorization. GET ./_data/{collection} returns { records: [{ id, value, revision, createdAt, updatedAt }] }; application fields are inside value. POST ./_data/{collection} appends the supplied JSON object and returns { record }. PATCH ./_data/{collection}/{recordId} replaces one record with the supplied JSON object and returns { record }. DELETE ./_data/{collection}/{recordId} returns 204. Send Content-Type: application/json for POST and PATCH. Send a unique idempotency-key header on every POST, PATCH, and DELETE; reuse a key only when retrying that same mutation. Declare every operation in operations, and include unauthenticated operations in publicOperations. Visitors to a public App can use only publicOperations, so make public what they need to use the App and never make personal details people submit (emails, phone numbers, addresses) publicly readable; Space access and Edit access never expose another caller's personal records. Public operations on a conditional writePolicy are read-only; use ./_data/{collection}/_mutate with revision and retry keys for protected writes. Give each collection and non-obvious field a short description.";

/**
 * Descriptions document App data for people and agents. They never change a
 * collection's behavior, so pinned App Action and notification schemas compare
 * declarations without them.
 */
export function withoutDataDescriptions<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => withoutDataDescriptions(item)) as T;
  if (typeof value !== "object" || value === null) return value;
  const { description: _description, ...rest } = value as Record<string, unknown>;
  void _description;
  return Object.fromEntries(
    Object.entries(rest).map(([key, item]) => [key, key === "fields" ? withoutDataDescriptions(item) : item]),
  ) as T;
}

const identifierSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const appAssetPathSchema = z
  .string()
  .min(1)
  .max(240)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*(\/[a-zA-Z0-9][a-zA-Z0-9._-]*)*$/u);
const appAssetSourceSchema = z
  .object({
    path: appAssetPathSchema,
    sourceArtifactId: identifierSchema,
  })
  .strict()
  .describe(APP_ASSET_RUNTIME_CONTRACT);
const dataDescriptionSchema = z.string().trim().min(1).max(500);
export const widgetGuestNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((name) => !/\p{Cc}/u.test(name), "Use a display name without control characters");
export const widgetGuestNamesSchema = z.array(widgetGuestNameSchema).max(100);
const appDataSchema = z
  .object({
    collections: z
      .array(
        z
          .object({
            name: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u),
            description: dataDescriptionSchema
              .optional()
              .describe(
                "One short sentence saying what this collection holds, for people and agents reading the App's data.",
              ),
            operations: z.array(z.enum(APP_DATA_OPERATIONS)).min(1).max(APP_DATA_OPERATIONS.length),
            publicOperations: z.array(z.enum(APP_DATA_OPERATIONS)).max(APP_DATA_OPERATIONS.length).default([]),
            audience: z.enum(["space", "public", "personal"]).optional(),
            maxRecords: z.number().int().min(1).max(10_000).default(1_000),
            writePolicy: widgetWritePolicySchema.optional(),
            guestOperations: z
              .array(z.enum(["upsert", "append", "update", "delete", "claim", "release"]))
              .max(6)
              .optional(),
            fields: z
              .array(
                z
                  .object({
                    name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/u),
                    type: z.enum(["string", "number", "boolean"]),
                    required: z.boolean().default(false),
                    maxLength: z.number().int().min(1).max(10_000).optional(),
                    description: dataDescriptionSchema
                      .optional()
                      .describe("Short description of this field's meaning or units."),
                  })
                  .strict(),
              )
              .min(1)
              .max(50),
          })
          .strict()
          .superRefine((collection, context) => {
            if (collection.writePolicy) {
              const policy = collection.writePolicy;
              const named = [
                policy.principalField,
                policy.nameField,
                ...(policy.kind === "participant" ? policy.targetFields : [policy.claimField, policy.claimNameField]),
              ].filter((name): name is string => name !== undefined);
              if (
                new Set(named).size !== named.length ||
                named.some((name) => !collection.fields.some((field) => field.name === name && field.type === "string"))
              )
                context.addIssue({ code: "custom", message: "Policy fields must be distinct declared string fields" });
              if (collection.publicOperations.some((operation) => operation !== "read"))
                context.addIssue({
                  code: "custom",
                  message: "Conditional attributed writes require verified identity",
                });
            }
            if (
              collection.guestOperations?.length &&
              (collection.audience !== "public" ||
                !collection.writePolicy ||
                !collection.publicOperations.includes("read"))
            )
              context.addIssue({
                code: "custom",
                message: "Guest writes require an attributed public collection with public reads",
              });
            const operations = new Set(collection.operations);
            if (collection.publicOperations.some((operation) => !operations.has(operation))) {
              context.addIssue({ code: "custom", message: "Public operations must also be declared operations" });
            }
            if (new Set(collection.fields.map(({ name }) => name)).size !== collection.fields.length) {
              context.addIssue({ code: "custom", message: "Collection field names must be unique" });
            }
          }),
      )
      .max(20),
  })
  .strict()
  .superRefine((data, context) => {
    if (new Set(data.collections.map(({ name }) => name)).size !== data.collections.length) {
      context.addIssue({ code: "custom", message: "Collection names must be unique" });
    }
    for (const [index, collection] of data.collections.entries()) {
      if (new Set(collection.operations).size !== collection.operations.length) {
        context.addIssue({
          code: "custom",
          path: ["collections", index, "operations"],
          message: "Operations must be unique",
        });
      }
      if (new Set(collection.publicOperations).size !== collection.publicOperations.length) {
        context.addIssue({
          code: "custom",
          path: ["collections", index, "publicOperations"],
          message: "Public operations must be unique",
        });
      }
    }
  })
  .describe(APP_DATA_RUNTIME_CONTRACT);
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const appIconSchema = z
  .string()
  .trim()
  .max(32)
  .refine(
    (icon) =>
      [...graphemes.segment(icon)].length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(icon),
    "Icon must be a single emoji",
  );
const appBaseStyleSchema = z.enum(["studio", "none"]);
const appArtifactContentShape = {
  description: dataDescriptionSchema
    .optional()
    .describe(
      "A short, plain or playful one-liner (under 12 words) saying what this App is for. It is the link preview description and tells people and agents what the App does without reading its code.",
    ),
  icon: appIconSchema
    .optional()
    .describe(
      "One emoji that captures this App, shown as its browser tab icon. Omit for a letter icon from the App name.",
    ),
  html: z.string().max(500_000).describe("HTML inserted into the App body."),
  css: z.string().max(250_000).default("").describe("Mobile-friendly CSS inserted into the App document."),
  javascript: z
    .string()
    .max(250_000)
    .default("")
    .describe(
      "Browser JavaScript inserted after the App HTML. Use the relative asset and persistent-data URLs documented by this schema.",
    ),
  data: appDataSchema.optional(),
  guestNames: widgetGuestNamesSchema
    .optional()
    .describe(
      "Enable guest participation on a public Widget. Include only display names approved for this public link, or pass an empty list to offer Other name only.",
    ),
  presentation: widgetPresentationSchema.optional(),
  previewImage: appAssetPathSchema
    .regex(/\.(png|jpe?g|webp)$/iu)
    .optional()
    .describe(
      "Optional declared image asset path for a user-requested custom social preview. Omit for the default app-name preview using the app's typography and background.",
    ),
};

export const appArtifactContentSchema = z
  .object({
    ...appArtifactContentShape,
    presentation: widgetPresentationSchema.default({ version: 1, shape: "square" }),
    baseStyle: appBaseStyleSchema
      .default("studio")
      .describe(
        '"studio" (default) supplies the Zo Feed base style beneath the App CSS; "none" leaves the App fully custom.',
      ),
    assets: z.array(appAssetSourceSchema).max(50).default([]).describe(APP_ASSET_RUNTIME_CONTRACT),
  })
  .strict()
  .describe(`${APP_RUNTIME_CONTRACT}\n${APP_DESIGN_GUIDANCE}`);

export const appArtifactUpdateContentSchema = z
  .object({
    ...appArtifactContentShape,
    // Apps created before the base style have no baseStyle and keep their own look.
    baseStyle: appBaseStyleSchema
      .optional()
      .describe(
        '"studio" supplies the Zo Feed base style beneath the App CSS; "none" or omitted leaves the App fully custom. Keep an existing App\'s value unless asked to restyle it.',
      ),
    assets: z
      .array(z.union([appAssetPathSchema, appAssetSourceSchema]))
      .max(50)
      .default([])
      .describe(APP_ASSET_RUNTIME_CONTRACT),
  })
  .strict()
  .describe(`${APP_RUNTIME_CONTRACT}\n${APP_DESIGN_GUIDANCE}`);

export type AppAssetDeclaration = z.output<typeof appArtifactUpdateContentSchema>["assets"][number];

export interface PreparedStaticAppContent {
  readonly content: {
    readonly description?: string;
    readonly icon?: string;
    readonly baseStyle?: "studio" | "none";
    readonly presentation?: import("./media").WidgetPresentation;
    readonly html: string;
    readonly css: string;
    readonly javascript: string;
    readonly assets: readonly string[];
    readonly data?: z.output<typeof appDataSchema>;
    readonly previewImage?: string;
    readonly guestNames?: readonly string[];
  };
  readonly assets: readonly AppAssetDeclaration[];
}

export function prepareStaticAppContent(content: unknown): PreparedStaticAppContent {
  const parsed = appArtifactUpdateContentSchema.safeParse(content);
  if (!parsed.success) throw new Error("invalid_artifact_content");
  const paths = parsed.data.assets.map(appAssetPath);
  if (new Set(paths).size !== paths.length) throw new Error("duplicate_app_asset_path");
  if (parsed.data.previewImage !== undefined && !paths.includes(parsed.data.previewImage)) {
    throw new Error("invalid_app_preview_asset");
  }
  return {
    content: {
      ...(parsed.data.description === undefined ? {} : { description: parsed.data.description }),
      ...(parsed.data.icon === undefined ? {} : { icon: parsed.data.icon }),
      ...(parsed.data.baseStyle === undefined ? {} : { baseStyle: parsed.data.baseStyle }),
      ...(parsed.data.presentation === undefined ? {} : { presentation: parsed.data.presentation }),
      html: parsed.data.html,
      css: parsed.data.css,
      javascript: parsed.data.javascript,
      assets: paths,
      ...(parsed.data.data === undefined ? {} : { data: parsed.data.data }),
      ...(parsed.data.guestNames === undefined ? {} : { guestNames: parsed.data.guestNames }),
      ...(parsed.data.previewImage === undefined ? {} : { previewImage: parsed.data.previewImage }),
    },
    assets: parsed.data.assets,
  };
}

export function appAssetPath(asset: AppAssetDeclaration): string {
  return typeof asset === "string" ? asset : asset.path;
}

export interface LivePublicationInput {
  readonly studioId: string;
  readonly artifactId: string;
  readonly principalId: string;
  readonly access: "public" | "authenticated";
  readonly searchIndexed: boolean;
}

export interface LivePublicationSource {
  readonly studioName: string;
  readonly spaceNames: readonly string[];
  readonly artifactName: string;
  readonly currentVersionId: string;
}

export interface LivePublicationCommit extends LivePublicationInput {
  readonly currentVersionId: string;
  readonly pathCandidates: readonly string[];
}

export interface LivePublicationResult {
  readonly publicationId: string;
  readonly path: string;
  readonly revision: number;
}

export interface LivePublicationAdapter {
  readonly load: (
    input: Pick<LivePublicationInput, "studioId" | "artifactId">,
  ) => Promise<LivePublicationSource | null>;
  readonly commit: (input: LivePublicationCommit) => Promise<LivePublicationResult>;
}

export interface LivePublisher {
  readonly publish: (input: LivePublicationInput) => Promise<LivePublicationResult>;
}

export function createLivePublisher(adapter: LivePublicationAdapter): LivePublisher {
  return {
    publish: async (input) => {
      const source = await adapter.load(input);
      if (source === null) throw new Error("artifact_unavailable");
      const desiredPath = canonicalLivePath({
        studioName: source.studioName,
        spaceNames: source.spaceNames,
        artifactName: source.artifactName,
      });
      const collisionPath = collisionLivePath(desiredPath, `${input.studioId}:${input.artifactId}`);
      const pathCandidates = [desiredPath, collisionPath];
      for (let attempt = 2; attempt <= 100; attempt += 1) {
        pathCandidates.push(`${collisionPath}-${attempt}`);
      }
      return await adapter.commit({
        ...input,
        currentVersionId: source.currentVersionId,
        pathCandidates,
      });
    },
  };
}
