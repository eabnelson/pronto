import { zoInvoke, type ZoClient } from "./db";

/** The largest file a Post can carry. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/**
 * Where the bytes of a Post's files live. The server keeps each file's name,
 * type and Post in its database and only an id here, so whoever can read a
 * file is decided by its Post's Space, never by the store.
 */
export interface FileStore {
  /** The folder new files are kept in, recorded with each so files kept elsewhere can be moved here. */
  readonly place: string;
  /** Reserves room for a file. Its bytes are then PUT to `uploadUrl`, which stops working after a while. */
  prepare(file: { id: string; size: number; mimeType: string }): Promise<{ uploadId: string; uploadUrl: string }>;
  /** Keeps a finished upload. Throws `UploadNotFinished` when the bytes have not all arrived. */
  save(uploadId: string): Promise<{ fileId: string }>;
  /** An address the bytes can be fetched from for a few minutes. */
  address(fileId: string): Promise<string>;
  /** Both the temporary bytes address and the file's Zo workspace URL, when available. */
  locate?(fileId: string): Promise<{ url: string; appUrl: string | null }>;
  remove(fileId: string): Promise<void>;
  /** A kept file's bytes, wherever this store can read them from. */
  read(fileId: string): Promise<Uint8Array>;
  /** Keeps bytes this server already has as a new file here. */
  write(file: { id: string; size: number; mimeType: string }, bytes: Uint8Array): Promise<{ fileId: string }>;
}

export class UploadNotFinished extends Error {
  override readonly name = "UploadNotFinished";
}

/** Zo types a file by its extension, so the stored name carries one for the common kinds. */
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/heic": "heic",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
  "application/zip": "zip",
};

/**
 * Files in one Zo Knowledge folder. The folder belongs to the workspace, so it
 * outlasts whoever set Zo Feed up, but setup forbids it to everyone except
 * workspace owners and this server: a file from a Space with its own people is
 * not laid open to the rest of the workspace.
 */
export function zoFiles(zo: ZoClient, folderId: string): FileStore {
  const store: FileStore = {
    place: folderId,
    async prepare(file) {
      const mime = file.mimeType.split(";")[0]!.trim().toLowerCase();
      const made = await zoInvoke<{ upload_id: string; upload_url: string }>(zo, "zo.file.prepare_create", {
        parent_folder_id: folderId,
        name: `${file.id}.${EXTENSIONS[mime] ?? "bin"}`,
        byte_length: file.size,
        media_type: mime || "application/octet-stream",
      });
      return { uploadId: made.upload_id, uploadUrl: made.upload_url };
    },
    async save(uploadId) {
      try {
        const saved = await zoInvoke<{ id: string }>(zo, "zo.file.create", { upload_id: uploadId });
        return { fileId: saved.id };
      } catch (error) {
        // Zo answers `conflict` (upload_not_ready) while bytes are missing; how that reaches here is the runtime's choice.
        const failure = error as { code?: unknown; message?: unknown };
        if (/upload_not_ready|conflict/i.test(`${String(failure?.code)} ${String(failure?.message)}`))
          throw new UploadNotFinished("The upload has not finished.");
        throw error;
      }
    },
    async locate(fileId) {
      const read = await zoInvoke<{ content?: { url?: string }; app_url?: string | null }>(zo, "zo.file.read", {
        file_id: fileId,
        format: "url",
      });
      if (!read.content?.url) throw new Error("Zo gave no address for the file.");
      const appUrl = typeof read.app_url === "string" && read.app_url.startsWith("https://") ? read.app_url : null;
      return { url: read.content.url, appUrl };
    },
    async address(fileId) {
      return (await store.locate!(fileId)).url;
    },
    async remove(fileId) {
      await zoInvoke(zo, "zo.file.delete", { file_id: fileId });
    },
    async read(fileId) {
      const response = await fetch(await store.address(fileId));
      if (!response.ok) throw new Error(`Zo did not give the file's bytes (${response.status}).`);
      return new Uint8Array(await response.arrayBuffer());
    },
    async write(file, bytes) {
      const reserved = await store.prepare(file);
      const response = await fetch(reserved.uploadUrl, {
        method: "PUT",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array(bytes),
      });
      if (!response.ok) throw new Error(`Zo did not take the file's bytes (${response.status}).`);
      return store.save(reserved.uploadId);
    },
  };
  return store;
}
