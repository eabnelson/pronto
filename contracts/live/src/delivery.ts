export interface LiveArtifact {
  readonly publicationId: string;
  readonly versionId?: string;
  readonly studioId: string;
  readonly artifactId: string;
  readonly access: "public" | "authenticated";
  readonly requestedPath: string;
  readonly preferredPath: string;
  readonly kind: string;
  readonly name: string;
  readonly structuredContent: unknown;
  readonly objectKey?: string;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
  readonly searchIndexed: boolean;
  readonly dataPath?: string;
  readonly socialImage?: boolean;
}

export interface LiveObject {
  readonly body: ReadableStream<Uint8Array>;
  readonly contentType?: string;
  /** The whole object's size, even when only a range was read. */
  readonly size?: number;
  readonly etag?: string;
}

export interface LiveDataRecord {
  readonly id: string;
  readonly value: Readonly<Record<string, unknown>>;
  readonly revision: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface DataIdentity {
  readonly ownerPrincipalId?: string;
  readonly studioId: string;
  readonly artifactId: string;
}

/** Who wrote, for the Space's activity Post (ADR 0032); absent for public visitors. */
interface DataWriter {
  readonly principalId?: string;
}

export interface LiveDataStore {
  readonly revision?: (input: DataIdentity) => Promise<string>;
  readonly mutate?: (
    input: import("./widget-data").WidgetDataMutationRequest,
  ) => Promise<{ record: LiveDataRecord | null; revision: string }>;
  readonly list: (input: DataIdentity & { readonly collection: string }) => Promise<readonly LiveDataRecord[]>;
  readonly append: (
    input: DataIdentity &
      DataWriter & {
        readonly collection: string;
        readonly value: Readonly<Record<string, unknown>>;
        readonly maxRecords: number;
        readonly requestHash: string;
        readonly idempotencyKey: string;
        readonly clientHash: string;
      },
  ) => Promise<LiveDataRecord>;
  readonly update: (
    input: DataIdentity &
      DataWriter & {
        readonly collection: string;
        readonly recordId: string;
        readonly value: Readonly<Record<string, unknown>>;
        readonly requestHash: string;
        readonly idempotencyKey: string;
        readonly clientHash: string;
      },
  ) => Promise<LiveDataRecord | null>;
  readonly delete: (
    input: DataIdentity &
      DataWriter & {
        readonly collection: string;
        readonly recordId: string;
        readonly idempotencyKey: string;
        readonly clientHash: string;
      },
  ) => Promise<boolean>;
}

/** Provider-neutral seam implemented by the Cloudflare/Neon adapter and in-memory tests. */
export interface LiveDeliveryAdapter {
  readonly identifyGuest?: (
    request: Request,
    artifact: LiveArtifact,
  ) => Promise<{ id: string; name: string } | undefined>;
  readonly identify?: (request: Request, artifact: LiveArtifact) => Promise<string | undefined>;
  readonly principalName?: (principalId: string) => Promise<string>;
  readonly canonicalOrigin?: string;
  /**
   * The request is for one App's own host (ADR 0082): the host names the App,
   * so every path is the App's own and a grant may ride in the path for assets.
   */
  readonly appHost?: boolean;
  readonly embedOrigin?: string;
  readonly secondaryEmbedOrigin?: string;
  readonly resolve: (path: string) => Promise<LiveArtifact | null>;
  /** Reads an object, or only the inclusive byte range given. */
  readonly readObject: (
    objectKey: string,
    options?: { readonly range?: { readonly start: number; readonly end: number } },
  ) => Promise<LiveObject | null>;
  readonly authorize?: (request: Request, artifact: LiveArtifact) => Promise<boolean>;
  /**
   * Trades the ticket Zo Feed put in a frame's URL for a grant the App document
   * keeps (ADR 0082). Undefined when the ticket is not valid for this App now.
   */
  readonly exchangeTicket?: (ticket: string, artifact: LiveArtifact) => Promise<string | undefined>;
  /** The verified signed-in principal behind a request, if any; attribution only, never access. */
  readonly writer?: (request: Request, artifact: LiveArtifact) => Promise<string | undefined>;
  readonly data?: LiveDataStore;
}
