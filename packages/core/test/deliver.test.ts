import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  deliverMessages,
  deliverSegment,
  LectureStore,
  Library,
  LibraryError,
  normalizeFamilies,
  SegmentParser,
  slicePages,
  styleInstructions,
  type BlockEvent,
  type LLMProvider,
} from "../src/index.js";

/** Feeds chunks one at a time and returns every event plus the final blocks. */
function parse(chunks: string[]) {
  const p = new SegmentParser();
  const events: BlockEvent[] = [];
  for (const c of chunks) events.push(...p.push(c));
  events.push(...p.end());
  return { events, blocks: p.blocks };
}

/* ---------- SegmentParser ---------- */

test("splits tagged blocks", () => {
  const { blocks } = parse(["::say\nHello there.\n::board\n$$x^2$$\n::check\nWhy?\n"]);
  assert.deepEqual(blocks, [
    { kind: "say", text: "Hello there." },
    { kind: "board", text: "$$x^2$$" },
    { kind: "check", text: "Why?" },
  ]);
});

test("gives the same blocks however the reply is chunked", () => {
  const reply = "Intro line.\n\n::board\n$$\\frac{a}{b}$$\nsecond line\n::say\nNow look.\n::check\nWhich one?";
  const whole = parse([reply]).blocks;
  for (let size = 1; size <= 7; size++) {
    const chunks: string[] = [];
    for (let i = 0; i < reply.length; i += size) chunks.push(reply.slice(i, i + size));
    assert.deepEqual(parse(chunks).blocks, whole, `chunk size ${size}`);
  }
  assert.deepEqual(whole, [
    { kind: "say", text: "Intro line." },
    { kind: "board", text: "$$\\frac{a}{b}$$\nsecond line" },
    { kind: "say", text: "Now look." },
    { kind: "check", text: "Which one?" },
  ]);
});

test("streams narration before its line ends, but never a half marker", () => {
  const { events } = parse(["::say\nThe deriv", "ative is", "\n::bo", "ard\n$x$"]);
  const deltas = events.filter((e) => e.t === "delta").map((e) => (e as { text: string }).text);
  assert.deepEqual(deltas.slice(0, 2), ["The deriv", "ative is"]);
  assert.ok(!deltas.some((d) => d.includes("::")));
});

test("treats untagged text as narration and keeps markers only on their own line", () => {
  const { blocks } = parse(["Plain text with ::board inside.\n::board extra\nstill board?\n"]);
  assert.deepEqual(blocks, [{ kind: "say", text: "Plain text with ::board inside.\n::board extra\nstill board?" }]);
});

test("drops empty blocks and a trailing marker; handles CRLF", () => {
  const { blocks, events } = parse(["::board\r\n\r\n::say\r\nHi\r\n::check"]);
  assert.deepEqual(blocks, [{ kind: "say", text: "Hi" }]);
  assert.equal(events.filter((e) => e.t === "start").length, 1);
});

test("every start is matched by one end", () => {
  const { events } = parse(["a\n::board\nb\n::say\nc"]);
  assert.deepEqual(events.filter((e) => e.t !== "delta").map((e) => e.t), ["start", "end", "start", "end", "start", "end"]);
});

/* ---------- prompt ---------- */

test("slicePages keeps only the segment's pages", () => {
  const text = "[Page 4]\nfour\n\n[Page 5]\nfive\n\n[Page 6]\nsix\n\n";
  assert.equal(slicePages(text, 5, 5), "[Page 5]\nfive\n\n");
  assert.equal(slicePages(text, 1, 3), "");
});

const segs = [
  { id: "s1", title: "Motivation", goal: "Why", pages: { start: 1, end: 2 }, board: ["slope"] },
  { id: "s2", title: "Definition", goal: "Define it", pages: { start: 3, end: 4 }, board: ["$f'(c)$"] },
  { id: "s3", title: "Recap", goal: "Sum up", pages: { start: 5, end: 5 }, board: [] },
];

test("the delivery prompt carries the segment, earlier board points and family rules", () => {
  const [system, user] = deliverMessages({
    lectureTitle: "Derivatives", chapterTitle: "Ch 5", segments: segs, index: 1, material: "[Page 3]\ntext\n", families: ["proof-maths"],
  });
  assert.match(system!.content, /::board/);
  assert.match(system!.content, /quantifiers/); // proof-maths rule
  assert.doesNotMatch(system!.content, /primary sources/); // humanities rule
  assert.match(user!.content, /Teach segment 2: Definition \(pages 3-4\)/);
  assert.match(user!.content, /Motivation: slope/);
  assert.doesNotMatch(user!.content, /Recap: /);
  assert.match(user!.content, /<segment_text>\n\[Page 3\]/);
});

test("styleInstructions: core rules always, family rules only when tagged", () => {
  const core = styleInstructions();
  assert.match(core, /Start with the question/);
  assert.doesNotMatch(core, /For sciences/);
  assert.match(styleInstructions(["sciences"]), /For sciences:/);
});

test("normalizeFamilies drops unknown ids and duplicates", () => {
  assert.deepEqual(normalizeFamilies(["humanities", "x", "sciences", "humanities"]), ["sciences", "humanities"]);
  assert.deepEqual(normalizeFamilies("sciences"), []);
});

test("deliverSegment streams events from the provider", async () => {
  const provider: LLMProvider = {
    id: "t",
    async complete() { return ""; },
    async *stream() { yield "::say\nHi\n::bo"; yield "ard\n$x$\n"; },
  };
  const events: BlockEvent[] = [];
  for await (const e of deliverSegment(provider, { lectureTitle: "L", chapterTitle: "C", segments: segs, index: 0, material: "" })) events.push(e);
  const ends = events.filter((e) => e.t === "end").map((e) => (e as { block: unknown }).block);
  assert.deepEqual(ends, [{ kind: "say", text: "Hi" }, { kind: "board", text: "$x$" }]);
});

/* ---------- storage ---------- */

test("saveDelivery stores blocks per segment and rejects unknown segments", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wb-deliver-"));
  try {
    const store = new LectureStore(dir);
    const plan = await store.create("c", { ref: "b:1", material: "b.pdf", chapterTitle: "C", startPage: 1, endPage: 5 }, { title: "T", segments: segs });
    await store.saveDelivery(plan.id, "s2", [{ kind: "say", text: "one" }]);
    const again = await store.saveDelivery(plan.id, "s2", [{ kind: "board", text: "two" }]);
    assert.deepEqual(again.delivered?.s2?.blocks, [{ kind: "board", text: "two" }]);
    assert.deepEqual((await store.get(plan.id))!.delivered?.s2?.blocks, [{ kind: "board", text: "two" }]);
    await assert.rejects(store.saveDelivery(plan.id, "s9", []), /No such segment/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("courses keep their subject families", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wb-fam-"));
  try {
    const lib = new Library(dir);
    const c = await lib.create("Analysis", ["proof-maths", "bogus"]);
    assert.deepEqual(c.families, ["proof-maths"]);
    assert.deepEqual((await lib.setFamilies(c.id, ["sciences", "computing"])).families, ["sciences", "computing"]);
    assert.deepEqual((await lib.get(c.id))!.families, ["sciences", "computing"]);
    await assert.rejects(lib.setFamilies(c.id, ["nope"]), LibraryError);
    await assert.rejects(lib.setFamilies(c.id, "sciences"), LibraryError);
    assert.deepEqual((await lib.setFamilies(c.id, [])).families, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
