import { zoInvoke, type ZoClient } from "./db";

/** A tag of the Zo workspace. Zo keeps its id for good; its name can change. */
export type WorkspaceTag = { id: string; name: string };

/**
 * The Zo workspace's tags: the one set of tags the feed uses. The server reads
 * them with its own identity, so a person, an agent and a member with no role
 * in Zo are all offered the same list. A tag's name is not private.
 */
export interface TagSource {
  list(): Promise<WorkspaceTag[]>;
}

export function zoTags(zo: ZoClient, workspaceId: string): TagSource {
  return {
    async list() {
      const tags: WorkspaceTag[] = [];
      let cursor: string | undefined;
      // Zo lists 200 at a time; 25 pages is far past any workspace's tags and still ends.
      for (let page = 0; page < 25; page++) {
        const result = await zoInvoke<{ tags?: WorkspaceTag[]; next_cursor?: string | null }>(
          zo,
          "zo.tag.list",
          { workspace_id: workspaceId },
          { limit: 200, ...(cursor ? { cursor } : {}) },
        );
        tags.push(...(result.tags ?? []));
        if (!result.next_cursor) break;
        cursor = result.next_cursor;
      }
      return tags;
    },
  };
}

/** A tag as a Post's text writes it, after the `#`. */
export type KnownTag = WorkspaceTag & { token: string };

/**
 * The workspace's tags, each with the word that writes it in a Post. A Zo tag
 * can hold spaces and punctuation ("Brand refresh", "type:note"), and a Post's
 * text needs one unbroken word, so the word is the name in lower case with
 * anything else turned into `_`: `#brand_refresh`, `#type_note`.
 */
export type Vocabulary = {
  tags: KnownTag[];
  byId: Map<string, KnownTag>;
  /** By the word, and by the whole name in lower case. */
  byWord: Map<string, KnownTag>;
};

export const tagWord = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);

export function vocabularyOf(tags: readonly WorkspaceTag[]): Vocabulary {
  const byId = new Map<string, KnownTag>();
  const byWord = new Map<string, KnownTag>();
  const known: KnownTag[] = [];
  // Two names can come to the same word. A name that already is that word keeps it, then the
  // first by name, and the next is numbered.
  const plain = (tag: WorkspaceTag) => (tag.name.trim().toLowerCase() === tagWord(tag.name) ? 0 : 1);
  const ordered = [...tags].sort(
    (a, b) => plain(a) - plain(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  for (const tag of ordered) {
    if (byId.has(tag.id)) continue;
    // A name with no letter or number in it is written by its id.
    const wanted = tagWord(tag.name) || tag.id.toLowerCase();
    let token = wanted;
    for (let n = 2; byWord.has(token); n++) token = `${wanted.slice(0, 60)}_${n}`;
    const entry = { id: tag.id, name: tag.name, token };
    known.push(entry);
    byId.set(tag.id, entry);
    byWord.set(token, entry);
  }
  // The whole name finds a tag too, where no word already took it.
  for (const tag of known) {
    const name = tag.name.trim().toLowerCase();
    if (!byWord.has(name)) byWord.set(name, tag);
  }
  return { tags: known, byId, byWord };
}

/** The tag a word, a name or a Zo tag id means, with or without a `#` in front. */
export const findTag = (vocabulary: Vocabulary, value: string): KnownTag | undefined => {
  const wanted = value.trim().replace(/^#/, "");
  return vocabulary.byId.get(wanted) ?? vocabulary.byWord.get(wanted.toLowerCase());
};
