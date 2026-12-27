import { test } from "node:test";
import assert from "node:assert/strict";

// public/latex-input.js is browser code; load it from the package root, not from dist-test.
const { toMarkdown, correctRuns, liveCorrect, fixMath } = (await import(new URL("../../public/latex-input.js", import.meta.url).href)) as {
  toMarkdown(raw: string): string;
  correctRuns(raw: string): string;
  liveCorrect(value: string, caret: number): { value: string; caret: number } | null;
  fixMath(m: string): string;
};

test("a message that is only math becomes display math, with commands fixed", () => {
  assert.equal(toMarkdown("alpha + beta"), "$$\\alpha + \\beta$$");
  assert.equal(toMarkdown("x^10 <= 1/2"), "$$x^{10} \\le \\frac{1}{2}$$");
  assert.equal(toMarkdown("(a+b)/(c+d) >= 0"), "$$\\frac{a+b}{c+d} \\ge 0$$");
  assert.equal(toMarkdown("sqrt(x+1) -> y"), "$$\\sqrt{x+1} \\to y$$");
});

test("math inside a sentence is wrapped inline, prose is left alone", () => {
  assert.equal(toMarkdown("why is f(x)=x^2 convex?"), "why is $f(x)=x^2$ convex?");
  assert.equal(toMarkdown("i think x = 2 a solution"), "i think $x = 2$ a solution");
  assert.equal(toMarkdown("f(x)=x^2 is convex because f''(x)=2>0."), "$f(x)=x^2$ is convex because $f''(x)=2>0$.");
  assert.equal(toMarkdown("use and/or here"), "use and/or here");
  assert.equal(toMarkdown("Wait - what"), "Wait - what");
  assert.equal(toMarkdown("the cost is 5 dollars"), "the cost is 5 dollars");
});

test("text with its own $ is kept, with the math inside fixed", () => {
  assert.equal(toMarkdown("let $a->b$ then"), "let $a\\to b$ then");
  assert.equal(toMarkdown("$$x^12$$"), "$$x^{12}$$");
});

test("lines become paragraphs, and empty input gives nothing", () => {
  assert.equal(toMarkdown("  \n "), "");
  assert.equal(toMarkdown("x^2\nwhy?"), "$$x^2$$\n\nwhy?");
});

test("fixMath is idempotent and does not touch finished LaTeX", () => {
  for (const s of ["\\alpha + \\frac{1}{2}", "x^{10}", "\\le 1", "a_{ij} \\to b"]) assert.equal(fixMath(s), s);
  const once = fixMath("alpha -> 1/2 * x^10");
  assert.equal(fixMath(once), once);
  assert.equal(once, "\\alpha \\to \\frac{1}{2} \\cdot x^{10}");
});

test("subscripts and ordinary words are not mistaken for each other", () => {
  assert.equal(toMarkdown("so x_1 = 3."), "so $x_1 = 3$.");
  assert.equal(toMarkdown("read file_name now"), "read file_name now");
});

test("liveCorrect fixes the current line when a word or symbol is finished, else does nothing", () => {
  assert.deepEqual(liveCorrect("alpha + beta ", 13), { value: "\\alpha + \\beta ", caret: 15 });
  assert.deepEqual(liveCorrect("a -> ", 5), { value: "a \\to ", caret: 6 });
  assert.equal(liveCorrect("hello world ", 12), null);
  assert.equal(liveCorrect("alpha + beta", 12), null); // no boundary typed yet
  // Text after the caret and earlier lines stay as they were.
  assert.deepEqual(liveCorrect("keep alpha+beta\nx <= y tail", 20), { value: "keep alpha+beta\nx \\le y tail", caret: 21 });
  assert.equal(correctRuns("plain words only"), "plain words only");
});
