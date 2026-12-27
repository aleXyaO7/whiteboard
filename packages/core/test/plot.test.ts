import { test } from "node:test";
import assert from "node:assert/strict";
import { SegmentParser, deliverMessages } from "../src/lecture/deliver.js";

function parse(chunks: string[]) {
  const p = new SegmentParser();
  for (const c of chunks) p.push(c);
  p.end();
  return p.blocks;
}

test("a ::plot block holds a cleaned, compact graph", () => {
  const [b] = parse(['::plot\n{"xmin":-2,"xmax":2,"caption":"A parabola","curves":[{"f":"x^2"},{"f":5}],"evil":1}\n']);
  assert.equal(b!.kind, "plot");
  assert.deepEqual(JSON.parse(b!.text), { xmin: -2, xmax: 2, caption: "A parabola", curves: [{ f: "x^2", dash: false }], points: [], segments: [] });
});

test("a plot that cannot be drawn is dropped, with its neighbours kept", () => {
  const blocks = parse(["::say\nLook.\n::plot\n{not json}\n::board\n$$x$$\n::plot\n{\"xmin\":1,\"xmax\":0,\"curves\":[{\"f\":\"x\"}]}\n"]);
  assert.deepEqual(blocks.map((b) => b.kind), ["say", "board"]);
});

test("a plot marker split across chunks, and a fenced plot, still parse", () => {
  const blocks = parse(["::pl", 'ot\n```json\n{"xmin":0,"xmax":1,"curves":[{"f":"x"}]}\n```\n']);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0]!.kind, "plot");
});

test("the teaching prompt keeps commentary off the board and explains timing", () => {
  const [system] = deliverMessages({ lectureTitle: "L", chapterTitle: "C", segments: [{ id: "s1", title: "T", goal: "g", pages: { start: 1, end: 1 }, board: [] }], index: 0, material: "" });
  assert.match(system!.content, /::plot/);
  assert.match(system!.content, /ONLY what is written on the board/);
  assert.match(system!.content, /written on the board while you speak/);
});
