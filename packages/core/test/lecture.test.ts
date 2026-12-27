import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePlan, LectureStore, parsePlan, PlanError, type CompleteRequest, type LLMProvider } from "../src/index.js";

const RANGE = { start: 10, end: 20 };
const seg = (title: string, start: number, end: number, extra: Record<string, unknown> = {}) => ({
  title,
  goal: `Understand ${title}`,
  pages: { start, end },
  board: [`$${title}$`],
  ...extra,
});
const json = (o: unknown) => JSON.stringify(o);
const good = { title: "Quadratics", segments: [seg("a", 10, 12), seg("b", 13, 16), seg("c", 17, 20)] };

/* ---------- parsePlan ---------- */

test("parses a valid plan and numbers the segments", () => {
  const p = parsePlan(json(good), RANGE);
  assert.equal(p.title, "Quadratics");
  assert.deepEqual(p.segments.map((s) => s.id), ["s1", "s2", "s3"]);
  assert.deepEqual(p.segments[1]!.pages, { start: 13, end: 16 });
  assert.deepEqual(p.segments[0]!.board, ["$a$"]);
});

test("accepts JSON wrapped in a code fence or prose", () => {
  assert.equal(parsePlan("Here is the plan:\n```json\n" + json(good) + "\n```", RANGE).segments.length, 3);
});

test("ignores model ids, so duplicates cannot clash", () => {
  const dup = { title: "t", segments: [seg("a", 10, 11, { id: "x" }), seg("b", 12, 13, { id: "x" }), seg("c", 14, 15, { id: "x" })] };
  assert.deepEqual(parsePlan(json(dup), RANGE).segments.map((s) => s.id), ["s1", "s2", "s3"]);
});

test("keeps single-backslash LaTeX commands intact", () => {
  // A model often writes "\frac" in JSON, which JSON.parse would read as a form feed + "rac".
  const raw = '{"title":"t","segments":[' +
    '{"title":"a","goal":"g","pages":{"start":10,"end":11},"board":["$\\frac{a}{b}$ and $\\theta$"]},' +
    '{"title":"b","goal":"g","pages":{"start":12,"end":13},"board":["$\\\\alpha$"]},' +
    '{"title":"c","goal":"g","pages":{"start":14,"end":15},"board":[]}]}';
  const p = parsePlan(raw, RANGE);
  assert.equal(p.segments[0]!.board[0], "$\\frac{a}{b}$ and $\\theta$");
  assert.equal(p.segments[1]!.board[0], "$\\alpha$");
});

test("clamps pages into the chapter range and orders start <= end", () => {
  const p = parsePlan(json({ title: "t", segments: [seg("a", 1, 12), seg("b", 15, 13), seg("c", 18, 99)] }), RANGE);
  assert.deepEqual(p.segments.map((s) => s.pages), [
    { start: 10, end: 12 },
    { start: 13, end: 15 },
    { start: 18, end: 20 },
  ]);
});

test("rejects unusable replies", () => {
  const cases: [string, string][] = [
    ["not json at all", "no JSON"],
    [json({ title: "t", segments: [seg("a", 10, 11), seg("b", 12, 13)] }), "too few"],
    [json({ title: "t", segments: Array.from({ length: 13 }, (_, i) => seg(`s${i}`, 10, 11)) }), "too many"],
    [json({ title: "", segments: good.segments }), "empty title"],
    [json({ title: "t", segments: [seg("a", 10, 11), seg("", 12, 13), seg("c", 14, 15)] }), "empty segment title"],
    [json({ title: "t", segments: [seg("a", 10, 11), seg("b", 12, 13, { goal: 5 }), seg("c", 14, 15)] }), "bad goal"],
    [json({ title: "t", segments: [seg("a", 10, 11), seg("b", 12, 13, { pages: { start: "x" } }), seg("c", 14, 15)] }), "bad pages"],
  ];
  for (const [raw, why] of cases) assert.throws(() => parsePlan(raw, RANGE), PlanError, why);
});

test("trims long fields and caps board items", () => {
  const long = seg("a".repeat(500), 10, 11, { board: Array.from({ length: 20 }, () => "x".repeat(2000)) });
  const p = parsePlan(json({ title: "t", segments: [long, seg("b", 12, 13), seg("c", 14, 15)] }), RANGE);
  assert.ok(p.segments[0]!.title.length <= 120);
  assert.ok(p.segments[0]!.board.length <= 8);
  assert.ok(p.segments[0]!.board.every((b) => b.length <= 500));
});

/* ---------- generatePlan ---------- */

function fakeProvider(replies: string[]): LLMProvider & { requests: CompleteRequest[] } {
  const requests: CompleteRequest[] = [];
  return {
    id: "fake",
    requests,
    async *stream() {},
    async complete(req) {
      requests.push(req);
      return replies.shift() ?? "";
    },
  };
}

const input = { chapterTitle: "Quadratics", startPage: 10, endPage: 20, material: "[Page 10]\nx^2" };

test("generatePlan sends the chapter and page range and returns the plan", async () => {
  const p = fakeProvider([json(good)]);
  const plan = await generatePlan(p, input);
  assert.equal(plan.segments.length, 3);
  const all = p.requests[0]!.messages.map((m) => m.content).join("\n");
  assert.match(all, /Quadratics/);
  assert.match(all, /10/);
  assert.match(all, /\[Page 10\]/);
});

test("generatePlan retries once after an unusable reply", async () => {
  const p = fakeProvider(["sorry, no", json(good)]);
  assert.equal((await generatePlan(p, input)).segments.length, 3);
  assert.equal(p.requests.length, 2);
  assert.match(p.requests[1]!.messages.at(-1)!.content, /JSON/);
});

test("generatePlan fails after two unusable replies", async () => {
  await assert.rejects(generatePlan(fakeProvider(["no", "still no"]), input), PlanError);
});

/* ---------- LectureStore ---------- */

test("store saves, lists newest first, gets, and moves the current segment", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wb-lec-"));
  try {
    const store = new LectureStore(dir);
    assert.deepEqual(await store.list(), []);
    const source = { ref: "book:3", material: "book.pdf", chapterTitle: "Quadratics", startPage: 10, endPage: 20 };
    const a = await store.create("course", source, parsePlan(json(good), RANGE));
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.create("course", { ...source, ref: "book:4" }, parsePlan(json(good), RANGE));
    assert.equal(a.current, "s1");
    assert.notEqual(a.id, b.id);
    assert.deepEqual((await store.list()).map((l) => l.id), [b.id, a.id]);
    assert.equal((await store.get(a.id))?.title, "Quadratics");

    const moved = await store.setCurrent(a.id, "s3");
    assert.equal(moved.current, "s3");
    assert.equal((await store.get(a.id))?.current, "s3");
    await assert.rejects(store.setCurrent(a.id, "s9"), /segment/i);
    assert.equal(await store.get("../../etc"), null);
    assert.equal(await store.get("nope"), null);
    assert.deepEqual(await readdir(dir), [".lectures"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/* ---------- regressions from review ---------- */

const planWithBoard = (boardJson: string) =>
  '{"title":"t","segments":[' +
  `{"title":"a","goal":"g","pages":{"start":10,"end":11},"board":[${boardJson}]},` +
  '{"title":"b","goal":"g","pages":{"start":12,"end":13},"board":[]},' +
  '{"title":"c","goal":"g","pages":{"start":14,"end":15},"board":[]}]}';

test("JSON escapes \\n \\t stay newline and tab when followed by words", () => {
  const p = parsePlan(planWithBoard('"line\\nNext", "tab\\tName"'), RANGE);
  assert.deepEqual(p.segments[0]!.board, ["line\nNext", "tab\tName"]);
});

test("LaTeX macros that start with n t r b f are still repaired", () => {
  const p = parsePlan(planWithBoard('"$\\nabla f \\neq \\theta \\to \\rho \\beta \\frac{1}{2}$"'), RANGE);
  assert.equal(p.segments[0]!.board[0], "$\\nabla f \\neq \\theta \\to \\rho \\beta \\frac{1}{2}$");
});

test("unicode escapes, uppercase and surrogate pairs, survive", () => {
  const p = parsePlan(planWithBoard('"\\uD83D\\uDE00 smile", "\\uFF21x", "caf\\u00e9"'), RANGE);
  assert.deepEqual(p.segments[0]!.board, [String.fromCodePoint(0x1f600) + " smile", String.fromCharCode(0xff21) + "x", "caf" + String.fromCharCode(0xe9)]);
});

test("an escaped backslash followed by a lone LaTeX backslash is repaired", () => {
  // JSON text: "a \\\frac{1}{2}" = LaTeX line break "\\" then "\frac".
  const p = parsePlan(planWithBoard('"a \\\\\\frac{1}{2}"'), RANGE);
  // JSON "\\" is one backslash, then the repaired "\frac": no form feed.
  assert.equal(p.segments[0]!.board[0], "a \\\\frac{1}{2}");
  assert.ok(!p.segments[0]!.board[0]!.includes("\f"));
});

test("braces in prose before the JSON do not break parsing", () => {
  assert.equal(parsePlan(`Plan for {ch 3}: ${json(good)} done`, RANGE).segments.length, 3);
});

test("concurrent segment moves from separate store instances all succeed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wb-lec-"));
  try {
    const source = { ref: "book:3", material: "book.pdf", chapterTitle: "Q", startPage: 10, endPage: 20 };
    const plan = await new LectureStore(dir).create("course", source, parsePlan(json(good), RANGE));
    const results = await Promise.allSettled(
      Array.from({ length: 60 }, (_, i) => new LectureStore(dir).setCurrent(plan.id, `s${(i % 3) + 1}`)),
    );
    assert.deepEqual(results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason)), []);
    assert.match((await new LectureStore(dir).get(plan.id))!.current, /^s[123]$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("one lecture per chapter or request: a new one replaces, old duplicates are set aside, not deleted", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wb-lec-"));
  try {
    const store = new LectureStore(dir);
    const source = { ref: "book:3", material: "book.pdf", chapterTitle: "Quadratics", startPage: 10, endPage: 20 };
    const a = await store.create("course", source, parsePlan(json(good), RANGE));
    await store.saveDelivery(a.id, "s1", [{ kind: "say", text: "hi" }]);
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.create("course", source, parsePlan(json(good), RANGE)); // regenerate
    assert.deepEqual((await store.list()).map((l) => l.id), [b.id]);
    assert.equal((await store.findByKey("ref:book:3"))?.id, b.id);
    assert.equal(await store.get(a.id), null);

    const x = await store.createLive("course", "Convexity, please", [{ kind: "title", body: "Convexity" }]);
    const y = await store.createLive("course", "convexity please!", [{ kind: "title", body: "Convexity 2" }]);
    const keys = (await store.list()).filter((l) => l.live);
    assert.deepEqual(keys.map((l) => l.id), [y.id]);
    assert.notEqual(x.id, y.id);
    assert.ok((await readdir(join(dir, ".lectures", "replaced"))).length >= 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
