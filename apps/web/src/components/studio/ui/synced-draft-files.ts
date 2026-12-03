import type { CloudDraftData, CloudDraftFile, PostPart } from "@zo-feed/contracts";
import type { StudioActions } from "../use-studio-actions";
import type { StudioClient } from "../studio-client";
import { pendingFileId } from "./post-parts-editor";
import { uploadableFile } from "./photo-metadata";

const cache = new WeakMap<File, Promise<CloudDraftFile>>();
async function digest(file: Blob) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
/**
 * Keeps a draft's files in the author's private storage, so the draft opens
 * on their other devices. What is kept is the copy that would be posted,
 * without its location (see uploadableFile), never the original.
 */
export async function syncDraftFiles(files: File[], actions: StudioActions, client: StudioClient) {
  return Promise.all(
    files.map((picked) => {
      const known = cache.get(picked);
      if (known) return known;
      const pending = (async () => {
        const file = await uploadableFile(picked);
        const descriptor: CloudDraftFile = {
          id: crypto.randomUUID(),
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          lastModified: file.lastModified,
          sha256: await digest(file),
        };
        const prepared = (await actions("studio.draft.file.prepare", { file: descriptor })).data as {
          exists: boolean;
          url: string;
          requiredHeaders: Record<string, string>;
        };
        if (!prepared.exists) {
          const headers = Object.fromEntries(
            Object.entries(prepared.requiredHeaders).filter(([name]) => name.toLowerCase() !== "content-length"),
          );
          const response = await client.request(prepared.url, {
            method: "PUT",
            headers,
            body: file,
          });
          if (!response.ok) throw new Error("Draft attachment could not sync");
        }
        return descriptor;
      })();
      cache.set(picked, pending);
      void pending.catch(() => cache.delete(picked));
      return pending;
    }),
  );
}
export async function restoreDraftFiles(
  files: CloudDraftFile[],
  actions: StudioActions,
  client: StudioClient,
): Promise<File[]> {
  return Promise.all(
    files.map(async (descriptor) => {
      const { url } = (await actions("studio.draft.file.read", { file: descriptor })).data as { url: string };
      const response = await client.request(url);
      if (!response.ok) throw new Error("Draft attachment could not load");
      const file = new File([await response.arrayBuffer()], descriptor.name, {
        type: descriptor.mimeType,
        lastModified: descriptor.lastModified,
      });
      if (file.size !== descriptor.size || (await digest(file)) !== descriptor.sha256)
        throw new Error("Draft attachment failed integrity check");
      cache.set(file, Promise.resolve(descriptor));
      return file;
    }),
  );
}
export function portableDraftParts(parts: PostPart[], files: File[], descriptors: CloudDraftFile[]) {
  return remapParts(parts, new Map(files.map((f, i) => [pendingFileId(f), `pending-file:${descriptors[i]!.id}`])));
}
export function localDraftParts(data: CloudDraftData, files: File[]) {
  return remapParts(data.parts, new Map(data.files.map((f, i) => [`pending-file:${f.id}`, pendingFileId(files[i]!)])));
}
function remapParts(parts: PostPart[], ids: Map<string, string>): PostPart[] {
  return parts.map((p) => ("artifactId" in p ? { ...p, artifactId: ids.get(p.artifactId) ?? p.artifactId } : p));
}
export function draftReferences(
  references: {
    kind: string;
    id: string;
    label: string;
    handle?: string;
    available?: boolean;
    artifactKind?: string;
    mimeType?: string | null;
  }[],
): CloudDraftData["references"] {
  return references.map(({ kind, id, label, handle, available, artifactKind, mimeType }) => ({
    kind: kind as CloudDraftData["references"][number]["kind"],
    id,
    label,
    available: available ?? true,
    ...(handle ? { handle } : {}),
    ...(artifactKind ? { artifactKind } : {}),
    ...(mimeType ? { mimeType } : {}),
  }));
}
