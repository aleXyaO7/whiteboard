import { test } from "node:test";
import assert from "node:assert/strict";
import { blocksToMarkers, deliverMessages, respondMessages, type DeliverInput } from "../src/lecture/deliver.js";

const input: DeliverInput = {
  lectureTitle: "Convexity",
  chapterTitle: "Convex sets",
  segments: [
    { id: "s1", title: "Sets", goal: "Define convex sets", pages: { start: 1, end: 2 }, board: ["$C$ convex"] },
    { id: "s2", title: "Functions", goal: "Define convex functions", pages: { start: 3, end: 4 }, board: [] },
  ],
  index: 1,
  material: "[Page 3]\ntext\n",
  notes: ["why is $C$ closed?"],
};

test("the brief includes the student's earlier notes, and none when there are none", () => {
  assert.match(deliverMessages(input)[1]!.content, /student wrote this on the board earlier[\s\S]*- why is \$C\$ closed\?/);
  assert.doesNotMatch(deliverMessages({ ...input, notes: [] })[1]!.content, /wrote this on the board earlier/);
});

test("respondMessages replays the board as turns and ends with the note", () => {
  const written = [
    { kind: "say", text: "Intro." },
    { kind: "board", text: "$$f$$" },
    { kind: "student", text: "is f convex?" },
    { kind: "say", text: "Yes." },
  ] as const;
  const m = respondMessages(input, written, "and $g$?");
  assert.deepEqual(m.map((x) => x.role), ["system", "user", "assistant", "user", "assistant", "user"]);
  assert.equal(m[2]!.content, "::say\nIntro.\n::board\n$$f$$");
  assert.equal(m[3]!.content, "[The student wrote on the board]\nis f convex?");
  assert.equal(m[4]!.content, "::say\nYes.");
  assert.match(m[5]!.content, /^\[The student wrote on the board\]\nand \$g\$\?/);
  assert.match(m[5]!.content, /carry on teaching the rest/);
  assert.doesNotMatch(m[5]!.content, /answers your check-in/);
});

test("a note after a check-in question is treated as the answer", () => {
  const m = respondMessages(input, [{ kind: "say", text: "Look." }, { kind: "check", text: "Why?" }], "because $x$");
  assert.match(m.at(-1)!.content, /answers your check-in question/);
});

test("with nothing written yet the note is just a question about the segment", () => {
  const m = respondMessages(input, [], "what is this?");
  assert.deepEqual(m.map((x) => x.role), ["system", "user", "user"]);
});

test("blocksToMarkers keeps the marker syntax the parser reads", () => {
  assert.equal(blocksToMarkers([{ kind: "say", text: "a" }, { kind: "check", text: "b" }]), "::say\na\n::check\nb");
});
