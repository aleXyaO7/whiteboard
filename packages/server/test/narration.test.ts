import { test } from "node:test";
import assert from "node:assert/strict";

// public/narration.js is browser code; load it from the package root, not from dist-test.
const { narrationMs, sentencesOf } = (await import(new URL("../../public/narration.js", import.meta.url).href)) as {
  narrationMs(text: string): number;
  sentencesOf(text: string): { word?: string; math?: string }[][];
};
const texts = (s: string) => sentencesOf(s).map((x) => x.map((t) => t.word ?? `$${t.math}$`).join(" "));

test("splits at . ! ? but not inside math or after an abbreviation", () => {
  assert.deepEqual(texts("We start here. Is $x = 1.5$ small? Yes! See e.g. Fig. 3 for more."), [
    "We start here.",
    "Is $x = 1.5$ small?",
    "Yes!",
    "See e.g. Fig. 3 for more.",
  ]);
});

test("a sentence may end in a quote, bracket or citation", () => {
  assert.deepEqual(texts('He said "stop." Then we went on (see [p81].) Next.'), ['He said "stop."', "Then we went on (see [p81].)", "Next."]);
});

test("text without a final stop is one sentence, and empty text has none", () => {
  assert.deepEqual(texts("no stop here"), ["no stop here"]);
  assert.deepEqual(sentencesOf("   "), []);
});

test("speech takes longer for more words, at least a moment, and math counts as words", () => {
  assert.equal(narrationMs("Hi."), 700);
  const ten = narrationMs("one two three four five six seven eight nine ten");
  assert.ok(ten > 3500 && ten < 4500, String(ten)); // 150 words per minute
  assert.ok(narrationMs("Take $x$ and $y$") > narrationMs("Take it"));
});
