import { unsupported } from "./error";

/** Random access to a file's bytes, so a large file is read only where it matters. */
export interface ByteSource {
  readonly size: number;
  /** Up to `length` bytes from `offset`; fewer only at the end of the file. */
  read(offset: number, length: number): Promise<Uint8Array>;
}

export function bytesSource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.length,
    read: (offset, length) => Promise.resolve(bytes.subarray(offset, offset + length)),
  };
}

export interface ReadLimits {
  /** How much one read of the underlying source fetches; small reads are served from it. */
  readonly windowBytes?: number;
  /** Reads of the underlying source allowed before the file counts as unparseable. */
  readonly maxReads?: number;
}

const DEFAULT_WINDOW_BYTES = 1024 * 1024;

/**
 * A source read through a buffered window: the many small reads of a parser
 * cost one read of the underlying source per window. Reads larger than the
 * window go straight through. Past `maxReads` it throws `too_many_reads`,
 * so a file built to need endless reads counts as unparseable.
 */
export class BufferedSource implements ByteSource {
  readonly size: number;
  reads = 0;
  #start = 0;
  #window: Uint8Array = new Uint8Array(0);

  constructor(
    private readonly source: ByteSource,
    private readonly limits: ReadLimits = {},
  ) {
    this.size = source.size;
  }

  /**
   * A small read that doesn't move the window: served from it when it holds
   * the bytes, else read straight from the source, without counting towards
   * `maxReads`. For headers spread across a large file, such as a movie's
   * top-level boxes, which would otherwise each cost a window.
   */
  async readDirect(offset: number, length: number): Promise<Uint8Array> {
    const end = Math.min(this.size, offset + Math.max(0, length));
    if (end <= offset) return new Uint8Array(0);
    if (offset >= this.#start && end <= this.#start + this.#window.length) {
      return this.#window.subarray(offset - this.#start, end - this.#start);
    }
    // Through another buffer, still directly: its window isn't moved either.
    return this.source instanceof BufferedSource
      ? await this.source.readDirect(offset, end - offset)
      : await this.source.read(offset, end - offset);
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    const end = Math.min(this.size, offset + Math.max(0, length));
    if (end <= offset) return new Uint8Array(0);
    if (offset >= this.#start && end <= this.#start + this.#window.length) {
      return this.#window.subarray(offset - this.#start, end - this.#start);
    }
    if (++this.reads > (this.limits.maxReads ?? Infinity)) throw unsupported("too_many_reads");
    const windowBytes = this.limits.windowBytes ?? DEFAULT_WINDOW_BYTES;
    if (end - offset > windowBytes) return await this.source.read(offset, end - offset);
    this.#window = await this.source.read(offset, Math.min(windowBytes, this.size - offset));
    this.#start = offset;
    return this.#window.subarray(0, end - offset);
  }
}
