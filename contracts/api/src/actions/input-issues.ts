import type { z } from "zod";

import { safeActionError, type ActionError, type ActionInputIssue } from "./errors";

const MAX_ISSUES = 12;
const MAX_TEXT = 200;
const MAX_VALUES = 12;

type Issue = z.core.$ZodIssue;

/**
 * The `invalid_input` error for a failed contract parse: it names each field
 * that is missing, invalid or not part of the input, and what the contract
 * expects there. `input` is only looked at to tell a missing field from an
 * invalid one; none of it is returned.
 */
export function invalidInputError(
  error: { readonly issues: readonly Issue[] },
  input?: unknown,
  schema?: z.ZodType,
): ActionError {
  const issues = describeInputIssues(error.issues, input, schema);
  const base = safeActionError("invalid_input");
  if (issues.length === 0) return base;
  const shown = issues.slice(0, MAX_ISSUES);
  const more = issues.length - shown.length;
  return {
    ...base,
    message: `${base.message}: ${shown.map(inputIssueSentence).join("; ")}${more > 0 ? `; and ${more} more` : ""}.`,
    issues: shown,
    remediation: "Fix the named fields and retry. describe_action gives the action's whole input schema.",
  };
}

/** An `invalid_input` error a handler raises for fields it checks itself, in the same shape. */
export function fieldInputError(issues: readonly ActionInputIssue[]): ActionError {
  const base = safeActionError("invalid_input");
  return { ...base, message: `${base.message}: ${issues.map(inputIssueSentence).join("; ")}.`, issues };
}

/** Each field a contract parse refused, deduplicated, in the order the contract found them. */
export function describeInputIssues(issues: readonly Issue[], input?: unknown, schema?: z.ZodType): ActionInputIssue[] {
  const described: ActionInputIssue[] = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    for (const item of describe(issue, [], input, schema)) {
      const key = `${item.path}\u0000${item.problem}\u0000${item.expected ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      described.push(item);
    }
  }
  return described;
}

/** One issue as a clause, like `payload.name is missing (expected a string)`. */
export function inputIssueSentence(issue: ActionInputIssue): string {
  const field = issue.path === "" ? "the input" : issue.path;
  switch (issue.problem) {
    case "missing":
      return `${field} is missing${issue.expected === undefined ? "" : ` (expected ${issue.expected})`}`;
    case "unexpected":
      return `${field} is not part of this action's input`;
    case "invalid":
      return `${field} is invalid${issue.expected === undefined ? "" : `: expected ${issue.expected}`}`;
  }
}

function describe(
  issue: Issue,
  prefix: readonly PropertyKey[],
  input: unknown,
  schema: z.ZodType | undefined,
): ActionInputIssue[] {
  const path = [...prefix, ...issue.path];
  switch (issue.code) {
    case "invalid_type": {
      const missing =
        input === undefined ? /received undefined$/u.test(issue.message) : valueAt(input, path) === undefined;
      return [{ path: formatPath(path), problem: missing ? "missing" : "invalid", expected: typeName(issue.expected) }];
    }
    case "too_small":
      return [
        {
          path: formatPath(path),
          problem: "invalid",
          expected: bound(issue.origin, "at least", "more than", issue.minimum, issue.inclusive, issue.exact),
        },
      ];
    case "too_big":
      return [
        {
          path: formatPath(path),
          problem: "invalid",
          expected: bound(issue.origin, "at most", "less than", issue.maximum, issue.inclusive, issue.exact),
        },
      ];
    case "invalid_format":
      return [{ path: formatPath(path), problem: "invalid", expected: format(issue) }];
    case "not_multiple_of":
      return [{ path: formatPath(path), problem: "invalid", expected: `a multiple of ${issue.divisor}` }];
    case "invalid_value":
      return [
        {
          path: formatPath(path),
          problem: valueAt(input, path) === undefined && input !== undefined ? "missing" : "invalid",
          expected: oneOf(issue.values),
        },
      ];
    case "unrecognized_keys":
      return issue.keys.map((key) => ({ path: formatPath([...path, clip(key, 64)]), problem: "unexpected" as const }));
    case "invalid_union":
      return union(issue, path, input, schema);
    case "invalid_key":
    case "invalid_element":
      return issue.issues.flatMap((nested) => describe(nested, path, input, schema));
    case "custom": {
      // Custom checks are written in the contract, so their words are the contract's.
      const text = issue.message.trim();
      return [
        {
          path: formatPath(path),
          problem: "invalid",
          ...(text === "" || text === "Invalid input" ? {} : { expected: clip(text, MAX_TEXT) }),
        },
      ];
    }
  }
}

/** A union names the branch the input came closest to, or lists what each branch takes at the top. */
function union(
  issue: z.core.$ZodIssueInvalidUnion,
  path: readonly PropertyKey[],
  input: unknown,
  schema: z.ZodType | undefined,
): ActionInputIssue[] {
  if (issue.discriminator !== undefined) {
    // A discriminated union reports the discriminator's own path.
    const values = schema === undefined ? undefined : discriminatorValues(schema, path);
    return [
      {
        path: formatPath(path),
        problem: valueAt(input, path) === undefined && input !== undefined ? "missing" : "invalid",
        expected: values === undefined ? "one of the kinds describe_action lists" : oneOf(values),
      },
    ];
  }
  const branches = issue.errors.filter((branch) => branch.length > 0);
  if (branches.length === 0)
    return [{ path: formatPath(path), problem: "invalid", expected: "exactly one of the documented forms" }];
  const atTop = (branch: readonly Issue[]) =>
    branch.length === 1 && branch[0]!.code === "invalid_type" && branch[0]!.path.length === 0;
  if (branches.every(atTop)) {
    const types = [...new Set(branches.map((branch) => typeName((branch[0] as z.core.$ZodIssueInvalidType).expected)))];
    return [
      {
        path: formatPath(path),
        problem: valueAt(input, path) === undefined && input !== undefined ? "missing" : "invalid",
        expected: types.join(" or "),
      },
    ];
  }
  const closest = branches.filter((branch) => !atTop(branch)).sort((left, right) => left.length - right.length)[0]!;
  return closest.flatMap((nested) => describe(nested, path, input, undefined));
}

function typeName(expected: string): string {
  switch (expected) {
    case "string":
      return "a string";
    case "number":
      return "a number";
    case "int":
      return "an integer";
    case "boolean":
      return "true or false";
    case "bigint":
      return "an integer";
    case "object":
    case "record":
      return "an object";
    case "array":
    case "tuple":
      return "an array";
    case "date":
      return "a date";
    case "null":
      return "null";
    case "undefined":
    case "never":
    case "void":
      return "nothing (leave it out)";
    case "nonoptional":
      return "a value";
    default:
      return `a ${expected}`;
  }
}

function bound(
  origin: string,
  inclusiveWord: string,
  exclusiveWord: string,
  limit: number | bigint,
  inclusive: boolean | undefined,
  exact: boolean | undefined,
): string {
  const amount = String(limit);
  const unit =
    origin === "string"
      ? ` character${amount === "1" ? "" : "s"}`
      : origin === "array" || origin === "set"
        ? ` item${amount === "1" ? "" : "s"}`
        : origin === "file"
          ? " bytes"
          : "";
  if (exact === true) return `exactly ${amount}${unit}`;
  if (origin === "date") return `a date ${inclusive === false ? exclusiveWord : inclusiveWord} ${amount}`;
  return `${inclusive === false ? exclusiveWord : inclusiveWord} ${amount}${unit}`;
}

function format(issue: z.core.$ZodIssueInvalidStringFormat): string {
  const detail = issue as z.core.$ZodIssueInvalidStringFormat & { prefix?: string; suffix?: string; includes?: string };
  switch (issue.format) {
    case "regex":
      return issue.pattern === undefined
        ? "text in the documented format"
        : `text matching ${clip(issue.pattern, MAX_TEXT)}`;
    case "datetime":
      return "an ISO 8601 date and time, like 2026-11-07T18:00:00Z";
    case "date":
      return "an ISO 8601 date, like 2026-11-07";
    case "time":
      return "an ISO 8601 time, like 18:00:00";
    case "duration":
      return "an ISO 8601 duration";
    case "email":
      return "an email address";
    case "url":
      return "a URL";
    case "uuid":
    case "guid":
      return "a UUID";
    case "starts_with":
      return detail.prefix === undefined
        ? "text with the documented prefix"
        : `text starting with ${JSON.stringify(clip(detail.prefix, 64))}`;
    case "ends_with":
      return detail.suffix === undefined
        ? "text with the documented suffix"
        : `text ending with ${JSON.stringify(clip(detail.suffix, 64))}`;
    case "includes":
      return detail.includes === undefined
        ? "text in the documented format"
        : `text containing ${JSON.stringify(clip(detail.includes, 64))}`;
    default:
      return `a ${issue.format} string`;
  }
}

function oneOf(values: readonly unknown[]): string {
  const listed = values
    .slice(0, MAX_VALUES)
    .map((value) => (typeof value === "string" ? JSON.stringify(clip(value, 64)) : String(value)));
  const more = values.length > MAX_VALUES ? ", …" : "";
  return listed.length === 1 ? listed[0]! : `one of ${listed.join(", ")}${more}`;
}

function formatPath(path: readonly PropertyKey[]): string {
  let text = "";
  for (const segment of path) {
    if (typeof segment === "number") text += `[${segment}]`;
    else text += text === "" ? String(segment) : `.${String(segment)}`;
  }
  return text;
}

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let current = input;
  for (const segment of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<PropertyKey, unknown>)[segment];
  }
  return current;
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

interface SchemaDef {
  readonly type?: string;
  readonly innerType?: z.ZodType;
  readonly in?: z.ZodType;
  readonly out?: z.ZodType;
  readonly shape?: Readonly<Record<string, z.ZodType>>;
  readonly element?: z.ZodType;
  readonly options?: readonly z.ZodType[];
  readonly discriminator?: string;
  readonly values?: readonly unknown[];
  readonly entries?: Readonly<Record<string, unknown>>;
  readonly getter?: () => z.ZodType;
}

function defOf(schema: z.ZodType | undefined): SchemaDef | undefined {
  return (schema as { _zod?: { def?: SchemaDef } } | undefined)?._zod?.def;
}

/** Wrappers that don't change what a field holds. */
function unwrap(schema: z.ZodType | undefined): z.ZodType | undefined {
  let current = schema;
  for (let depth = 0; depth < 20; depth += 1) {
    const def = defOf(current);
    if (def === undefined) return undefined;
    if (
      def.innerType !== undefined &&
      ["optional", "nullable", "default", "prefault", "readonly", "catch", "nonoptional", "success"].includes(
        def.type ?? "",
      )
    ) {
      current = def.innerType;
    } else if (def.type === "pipe" && def.in !== undefined) {
      // z.preprocess pipes a transform into the schema; .transform() pipes the schema into one.
      current = defOf(def.in)?.type === "transform" ? def.out : def.in;
    } else if (def.type === "lazy" && def.getter !== undefined) {
      current = def.getter();
    } else {
      return current;
    }
  }
  return current;
}

/** The values a discriminated union at `path`'s parent takes for the discriminator `path` ends in. */
function discriminatorValues(schema: z.ZodType, path: readonly PropertyKey[]): readonly unknown[] | undefined {
  try {
    const parent = path.slice(0, -1);
    const key = path[path.length - 1];
    let current: z.ZodType | undefined = schema;
    for (const segment of parent) {
      const def = defOf(unwrap(current));
      if (def?.type === "object" && typeof segment === "string") current = def.shape?.[segment];
      else if (def?.type === "array" && typeof segment === "number") current = def.element;
      else return undefined;
    }
    const def = defOf(unwrap(current));
    if (def?.type !== "union" || def.options === undefined || typeof key !== "string") return undefined;
    const values = def.options.flatMap((option) => {
      const literal = defOf(unwrap(defOf(unwrap(option))?.shape?.[key]));
      if (literal?.type === "literal") return [...(literal.values ?? [])];
      if (literal?.type === "enum") return Object.values(literal.entries ?? {});
      return [];
    });
    return values.length === 0 ? undefined : [...new Set(values)];
  } catch {
    return undefined;
  }
}
