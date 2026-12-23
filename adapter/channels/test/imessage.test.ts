import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import {
  appleDateToUnixMs,
  cleanMessageText,
  decodeAttributedBody,
  inferAttachmentMime,
  matchesTagLocally,
  watchMessages,
} from "../src/imessage";

describe("iMessage channel relay helpers", () => {
  test("cleanMessageText strips macOS object replacement characters and matches trigger tags", () => {
    const raw = "\uFFFC@cloud add this picture to my design space";
    expect(cleanMessageText(raw)).toBe("@cloud add this picture to my design space");
    expect(matchesTagLocally(raw, "@cloud", true, false)).toBe(true);
    expect(matchesTagLocally("@cloud\uFFFC", "@cloud", true, false)).toBe(true);
    expect(matchesTagLocally("\uFFFC", "@cloud", false, true)).toBe(false);
  });

  test("inferAttachmentMime resolves null chat.db mime_type via UTI and extension", () => {
    expect(inferAttachmentMime(null, "public.jpeg", "IMG_0001.JPG")).toBe("image/jpeg");
    expect(inferAttachmentMime(null, "public.heic", "IMG_0002.HEIC")).toBe("image/heic");
    expect(inferAttachmentMime("", "com.apple.quicktime-movie", "clip.mov")).toBe("video/quicktime");
    expect(inferAttachmentMime(null, null, "poster.png")).toBe("image/png");
    expect(inferAttachmentMime("application/octet-stream", null, "report.pdf")).toBe("application/pdf");
    expect(inferAttachmentMime("image/webp; charset=binary", null, "pic.bin")).toBe("image/webp");
  });

  test("appleDateToUnixMs handles nanosecond and second timestamps", () => {
    const ns = 700_000_000 * 1_000_000_000;
    expect(appleDateToUnixMs(ns)).toBe(978_307_200_000 + 700_000_000 * 1_000);
    expect(appleDateToUnixMs(700_000_000)).toBe(978_307_200_000 + 700_000_000 * 1_000);
  });
});

function messagesDb(edits = true) {
  const db = new Database(":memory:");
  db.exec(`
    create table message (
      guid text, text text, attributedBody blob, date integer, is_from_me integer default 0,
      handle_id integer, associated_message_type integer default 0
      ${edits ? ", date_edited integer default 0, date_retracted integer default 0, thread_originator_guid text" : ""}
    );
    create index message_date on message(date);
    create table chat (guid text, display_name text, chat_identifier text, last_addressed_handle text, account_login text);
    insert into chat (guid) values ('group');
    create table handle (id text);
    create table chat_message_join (message_id integer, chat_id integer);
    create trigger link_chat after insert on message begin
      insert into chat_message_join values (new.rowid, 1);
    end;
  `);
  return db;
}

function insertMessage(db: Database, guid: string, text: string, ageMinutes = 0) {
  const date = (Date.now() - 978_307_200_000 - ageMinutes * 60_000) * 1_000_000;
  db.run("insert into message (guid, text, date) values (?, ?, ?)", [guid, text, date]);
}

describe("iMessage edit detection", () => {
  test("an edit adds a trigger on the original row, without skipping new messages or triggering twice", () => {
    using db = messagesDb();
    const messages = watchMessages(db);
    insertMessage(db, "one", "make a list");
    const original = messages.read()[0]!;
    expect(matchesTagLocally(original.text!, "@helper", true, false)).toBe(false);
    messages.advance(original);
    const text = "@helper make a list";
    const body = Buffer.concat([Buffer.from("NSString+"), Buffer.from([text.length]), Buffer.from(text)]);
    db.run("update message set text = null, attributedBody = ?, date_edited = 12, thread_originator_guid = 'parent'", [body]);
    insertMessage(db, "two", "unrelated");
    const [edit, next] = messages.read();
    expect(edit).toMatchObject({ guid: "one", rowid: original.rowid, threadGuid: "parent" });
    expect(matchesTagLocally(decodeAttributedBody(edit!.attributedBody), "@helper", true, false)).toBe(true);
    expect(next?.guid).toBe("two");
    // A failed settings refresh leaves the edit available for retry.
    expect(messages.read()[0]?.guid).toBe("one");
    messages.advance(edit!);
    messages.markTriggered(edit!);
    messages.advance(next!);
    db.run("update message set text = '@helper make two lists', date_edited = 13 where guid = 'one'");
    expect(messages.read()).toEqual([]);
  });

  test("baselines existing edits, handles equal and late revisions, and ignores unsent or old messages", () => {
    using db = messagesDb();
    for (const guid of ["one", "two", "unsent"]) insertMessage(db, guid, "first draft");
    insertMessage(db, "old", "first draft", 60);
    db.run("update message set date_edited = 750000000000000000");
    const messages = watchMessages(db);
    expect(messages.read()).toEqual([]);
    db.run("update message set date_retracted = 1 where guid = 'unsent'");
    db.run("update message set text = 'second draft', date_edited = 750000000000000001");
    const revisions = messages.read();
    expect(revisions.map(r => r.guid).sort()).toEqual(["one", "two"]);
    for (const row of revisions) messages.advance(row);
    expect(messages.read()).toEqual([]);
    db.run("update message set text = '@helper hello', date_edited = 749999999999999999 where guid = 'two'");
    expect(messages.read().map(r => r.text)).toEqual(["@helper hello"]);
  });

  test("older databases still deliver new messages without edit or thread columns", () => {
    using db = messagesDb(false);
    insertMessage(db, "old", "existing message");
    const messages = watchMessages(db);
    insertMessage(db, "new", "@helper hello");
    const rows = messages.read();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ guid: "new", edited: null, threadGuid: null });
    messages.advance(rows[0]!);
    expect(messages.read()).toEqual([]);
  });
});
