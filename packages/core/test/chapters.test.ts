import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectChapters, hasExplicitRef, retrieve, routeChapters, type ContextSource, type LLMProvider, type PdfSource } from "../src/index.js";

function mk(pages: string[], outline: PdfSource["outline"] = []): PdfSource {
  return { path: "x.pdf", pages, outline, chars: pages.join("").length, likelyScanned: false };
}
const filler = (n: number, prefix = "page") => Array.from({ length: n }, (_, i) => `${prefix} ${i} body text`);

describe("detectChapters", () => {
  it("uses top-level outline entries", () => {
    const src = mk(filler(30), [
      { title: "Intro", pageIndex: 0, depth: 0 },
      { title: "Limits", pageIndex: 10, depth: 0 },
      { title: "Sub", pageIndex: 12, depth: 1 },
      { title: "Derivatives", pageIndex: 20, depth: 0 },
    ]);
    const { method, chapters } = detectChapters(src);
    assert.equal(method, "outline");
    assert.deepEqual(chapters.map((c) => [c.title, c.startPage, c.endPage]), [
      ["Intro", 1, 10], ["Limits", 11, 20], ["Derivatives", 21, 30],
    ]);
  });

  it("descends a level when depth 0 is a single book title", () => {
    const src = mk(filler(9), [
      { title: "Book", pageIndex: 0, depth: 0 },
      { title: "A", pageIndex: 0, depth: 1 },
      { title: "B", pageIndex: 3, depth: 1 },
      { title: "C", pageIndex: 6, depth: 1 },
    ]);
    assert.equal(detectChapters(src).chapters.length, 3);
  });

  it("falls back to 'Chapter N' headings, ignoring a table of contents", () => {
    const pages = filler(12);
    pages[0] = "Contents\nChapter 1 Limits\nChapter 2 Derivatives";
    pages[1] = "Chapter 1 Limits\nChapter 2 Derivatives\nChapter 3 Integrals";
    pages[3] = "Chapter 1: Limits\nintro";
    pages[6] = "Chapter 2: Derivatives\nintro";
    pages[9] = "Chapter 3: Integrals\nintro";
    const { method, chapters } = detectChapters(mk(pages));
    assert.equal(method, "headings");
    assert.deepEqual(chapters.map((c) => [c.title, c.startPage]), [
      ["Front matter", 1], ["Chapter 1: Limits", 4], ["Chapter 2: Derivatives", 7], ["Chapter 3: Integrals", 10],
    ]);
    assert.equal(chapters.at(-1)!.endPage, 12);
  });

  it("falls back to 25-page windows", () => {
    const { method, chapters } = detectChapters(mk(filler(60)));
    assert.equal(method, "windows");
    assert.deepEqual(chapters.map((c) => [c.startPage, c.endPage]), [[1, 25], [26, 50], [51, 60]]);
  });
});

describe("detectChapters on a book with Parts (Boyd & Vandenberghe layout)", () => {
  const o = (title: string, pageIndex: number, depth: number) => ({ title, pageIndex, depth });
  const src = mk(filler(120), [
    o("Preface", 2, 0),
    o("Introduction", 5, 0), o("Mathematical optimization", 5, 1), o("Notation", 8, 1), o("Bibliography", 9, 1),
    o("I Theory", 10, 0), o("Convex sets", 11, 1), o("Convex functions", 30, 1),
    o("II Applications", 50, 0), o("Approximation and fitting", 51, 1),
    o("III Algorithms", 70, 0), o("Unconstrained minimization", 71, 1), o("Interior-point methods", 90, 1),
    o("Appendices", 100, 0), o("Mathematical background", 101, 1), o("References", 110, 1),
  ]);
  const { chapters } = detectChapters(src);
  const byTitle = (t: string) => chapters.find((c) => c.title === t)!;

  it("uses chapters under Parts, not the Parts themselves", () => {
    assert.ok(!chapters.some((c) => c.title === "I Theory"));
    assert.equal(byTitle("Convex functions").part, "I Theory");
    assert.equal(byTitle("Interior-point methods").part, "III Algorithms");
  });

  it("does not treat Introduction subsections as chapters", () => {
    assert.ok(!chapters.some((c) => c.title === "Mathematical optimization"));
  });

  it("numbers body chapters in order, skipping Preface and appendices", () => {
    assert.equal(byTitle("Preface").number, undefined);
    assert.equal(byTitle("Introduction").number, 1);
    assert.equal(byTitle("Convex sets").number, 2);
    assert.equal(byTitle("Convex functions").number, 3);
    assert.equal(byTitle("Unconstrained minimization").number, 5);
    assert.equal(byTitle("Mathematical background").number, undefined);
  });

  it("finds chapter 3 and part III; never guesses on a missing reference", () => {
    const texts = chapters.map(() => "words fifty summarize");
    assert.equal(retrieve(chapters, texts, "Please summarize chapter 3 in 50 words")[0]!.chapter.title, "Convex functions");
    assert.deepEqual(
      retrieve(chapters, texts, "teach part III").map((h) => h.chapter.title),
      ["Unconstrained minimization", "Interior-point methods"],
    );
    assert.deepEqual(retrieve(chapters, texts, "summarize chapter 40 in 50 words"), []);
    assert.ok(hasExplicitRef("chapter 40"));
  });

  it("treats 'Civil Engineering' as a chapter, not a part", () => {
    const s = mk(filler(30), [o("Civil Engineering", 0, 0), o("Intro", 0, 1), o("Beams", 10, 0), o("Loads", 20, 0)]);
    assert.deepEqual(detectChapters(s).chapters.map((c) => c.title), ["Civil Engineering", "Beams", "Loads"]);
  });
});

describe("retrieve", () => {
  const chapters = [
    { id: 1, title: "Chapter 1: Limits", startPage: 1, endPage: 5, chars: 0, number: 1 },
    { id: 2, title: "Chapter 2: Derivatives", startPage: 6, endPage: 10, chars: 0, number: 2 },
    { id: 3, title: "Chapter 10: Series", startPage: 11, endPage: 15, chars: 0, number: 10 },
  ];
  const texts = [
    "epsilon delta continuity limit approaches",
    "derivative slope tangent power rule chain rule",
    "convergence of infinite series ratio test",
  ];

  it("ranks by keyword match", () => {
    const hit = retrieve(chapters, texts, "How does the chain rule work?")[0]!;
    assert.equal(hit.chapter.id, 2);
  });

  it("honors explicit chapter numbers without confusing 1 and 10", () => {
    assert.equal(retrieve(chapters, texts, "teach chapter 10")[0]!.chapter.id, 3);
    assert.equal(retrieve(chapters, texts, "teach chapter 1")[0]!.chapter.id, 1);
  });

  it("returns nothing when no term matches", () => {
    assert.deepEqual(retrieve(chapters, texts, "zebra"), []);
  });
});

describe("number words, ordinals and several chapters", () => {
  const chapters = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, title: `T${i + 1}`, startPage: i * 10 + 1, endPage: i * 10 + 10, chars: 0, number: i + 1 }));
  const texts = chapters.map(() => "");
  const ids = (q: string) => retrieve(chapters, texts, q).map((h) => h.chapter.id);

  it("parses them", () => {
    assert.deepEqual(ids("summarize the first chapter"), [1]);
    assert.deepEqual(ids("what is in chapter ten"), [10]);
    assert.deepEqual(ids("the third chapter please"), [3]);
    assert.deepEqual(ids("Chapter 1 and chapter 10"), [1, 10]);
    assert.deepEqual(ids("compare ch. 2 with ch 4, and chapter 2 again"), [2, 4]);
  });

  it("counts them as explicit, so a miss never falls back to keywords", () => {
    assert.ok(hasExplicitRef("the first chapter"));
    assert.ok(hasExplicitRef("chapter twelve"));
    assert.deepEqual(ids("the twentieth chapter"), []);
    assert.ok(!hasExplicitRef("what is the first derivative"));
  });
});

describe("routeChapters", () => {
  const mkSource = (): ContextSource => ({
    id: "bk",
    label: "bk.pdf",
    source: {
      dir: "",
      text: async () => "",
      index: {
        file: "bk.pdf", pages: 9, chars: 0, method: "outline",
        chapters: [1, 2, 3].map((n) => ({ id: n, number: n, title: `T${n}`, startPage: n, endPage: n, chars: 0 })),
      },
    },
  });
  const llm = (reply: string | Error, seen: { prompt?: string } = {}): LLMProvider => ({
    id: "t",
    async *stream() {},
    async complete(req) {
      seen.prompt = req.messages.map((m) => m.content).join("\n");
      if (reply instanceof Error) throw reply;
      return reply;
    },
  });
  const hist = [{ role: "user" as const, content: "what about the slope idea?" }];

  it("returns valid refs only, at most two", async () => {
    assert.deepEqual(await routeChapters(llm('Sure: ["bk:2", "bk:9", "nope", "bk:1", "bk:3"]'), [mkSource()], hist), ["bk:2", "bk:1"]);
    assert.deepEqual(await routeChapters(llm("[]"), [mkSource()], hist), []);
  });

  it("returns null when the model is unusable, so callers fall back", async () => {
    assert.equal(await routeChapters(llm("no idea"), [mkSource()], hist), null);
    assert.equal(await routeChapters(llm("[not json]"), [mkSource()], hist), null);
    assert.equal(await routeChapters(llm(new Error("down")), [mkSource()], hist), null);
  });

  it("shows the model the table of contents and the recent conversation", async () => {
    const seen: { prompt?: string } = {};
    await routeChapters(llm("[]", seen), [mkSource()], [
      { role: "user", content: "teach me limits" },
      { role: "assistant", content: "Limits describe..." },
      { role: "user", content: "and the next one?" },
    ], undefined);
    assert.match(seen.prompt!, /bk:2 \| ch 2 \| T2 \| p2-2/);
    assert.match(seen.prompt!, /Student: teach me limits/);
    assert.match(seen.prompt!, /Latest message: and the next one\?/);
  });
});
