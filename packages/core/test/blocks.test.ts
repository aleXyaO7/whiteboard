import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LectureParser, sanitizeGraph, type LectureBlock } from "../src/lecture/blocks.js";

function parse(chunks: string[]) {
  const out: LectureBlock[] = [];
  const p = new LectureParser((b) => out.push(b));
  for (const c of chunks) p.push(c);
  p.end();
  return { out, dropped: p.dropped };
}

describe("LectureParser (/lecture board blocks)", () => {
  it("keeps LaTeX backslashes intact and handles chunk boundaries mid-line", () => {
    const { out } = parse(["@title Conv", "ex\n@text Use $\\theta$ and $\\frac{1}{2}$.\n@equa", "tion\n\\nabla f(x) \\ge 0\n"]);
    assert.deepEqual(out, [
      { kind: "title", label: undefined, body: "Convex" },
      { kind: "text", label: undefined, body: "Use $\\theta$ and $\\frac{1}{2}$." },
      { kind: "equation", label: undefined, body: "\\nabla f(x) \\ge 0" },
    ]);
  });

  it("uses same-line text as the label for named kinds and as body otherwise", () => {
    const { out } = parse(["@theorem Jensen\nStatement.\n@intuition Chord above graph.\n@definition\nA set.\n"]);
    assert.deepEqual(out.map((b) => [b.kind, (b as any).label, (b as any).body]), [
      ["theorem", "Jensen", "Statement."],
      ["intuition", undefined, "Chord above graph."],
      ["definition", undefined, "A set."],
    ]);
  });

  it("strips $$ and \\[ \\] around equations, code fences, and text before the first block", () => {
    const { out } = parse(["Sure! Here is the lecture:\n```\n@equation\n$$x^2$$\n@equation\n\\[ y \\]\n```\n"]);
    assert.deepEqual(out.map((b) => (b as any).body), ["x^2", "y"]);
  });

  it("drops empty blocks and unparseable graphs, and counts them", () => {
    const { out, dropped } = parse(['@text\n@graph bad\n{nope}\n@graph ok\n{"xmin":0,"xmax":1,"curves":[{"f":"x"}]}\n']);
    assert.equal(out.length, 1);
    assert.equal(out[0]!.kind, "graph");
    assert.equal(dropped, 2);
  });

  it("does not treat unknown @words as blocks", () => {
    const { out } = parse(["@text Email me @home or @here\n@mention is not a block\n"]);
    assert.equal(out.length, 1);
    assert.match((out[0] as any).body, /@mention is not a block/);
  });

  it("caps the number of blocks", () => {
    const { out, dropped } = parse([Array.from({ length: 250 }, (_, i) => `@text n${i}\n`).join("")]);
    assert.equal(out.length, 200);
    assert.equal(dropped, 50);
  });
});

describe("sanitizeGraph", () => {
  it("rejects bad ranges and empty graphs, and trims extras", () => {
    assert.equal(sanitizeGraph({ xmin: 1, xmax: 1, curves: [{ f: "x" }] }), null);
    assert.equal(sanitizeGraph({ xmin: 0, xmax: 1 }), null);
    assert.equal(sanitizeGraph({ xmin: 0, xmax: 1, curves: [{ f: 5 }] }), null);
    const g = sanitizeGraph({ xmin: 0, xmax: 1, ymin: 3, ymax: 2, curves: Array.from({ length: 20 }, () => ({ f: "x" })) })!;
    assert.equal(g.curves.length, 6);
    assert.equal(g.ymin, undefined);
  });
});
