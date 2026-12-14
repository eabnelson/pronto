import { z } from "zod";

/** A tag: 1 to 40 letters, numbers or underscores, lowercased, without its `@` (ADR 0055). */
export const TAG_PATTERN = /^[a-z0-9_]{1,40}$/u;

export const TAG_RULE = "A tag is 1 to 40 letters, numbers or underscores.";

/** A tag as typed, with or without its `@`. */
export const tagInputSchema = z
  .string()
  .trim()
  .regex(/^@?[A-Za-z0-9_]{1,40}$/u, TAG_RULE);
