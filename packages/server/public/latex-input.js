// Turns what a student types on the board into Markdown + LaTeX, forgivingly.
// Pure (no DOM), so the page and the tests share it.
//
//   toMarkdown("why is f(x)=x^2 convex?")  ->  "why is $f(x)=x^2$ convex?"
//   toMarkdown("x^10 <= 1/2")              ->  "$$x^{10} \le \frac{1}{2}$$"
//
// Text with its own $...$ is left alone except for fixes inside the math. Otherwise runs of
// math-looking tokens are found and wrapped; a message that is only math becomes display math.

const GREEK = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega".split(" ");
const GREEK_CAPS = "Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega".split(" ");
const FUNCS = "sin cos tan sec csc cot log ln exp min max sup inf lim det dim".split(" ");
const SYMBOLS = "sum prod int nabla partial forall exists infty cdot times cup cap subset leq geq neq approx".split(" ");
export const MATH_WORDS = new Set([...GREEK, ...GREEK_CAPS, ...FUNCS, ...SYMBOLS, "sqrt", "infinity", "argmin", "argmax"]);

const WORD_RE = new RegExp(String.raw`(?<![\\A-Za-z])(${[...GREEK_CAPS, ...GREEK, ...FUNCS, ...SYMBOLS].join("|")})(?![A-Za-z])`, "g");

// Longest first, so "<->" is not read as "<-" or "->". A command is followed by a space only
// when a letter comes next ("\le x" needs it, "\le1" and "\le \alpha" do not).
const OPERATORS = [
  [/<->/g, String.raw`\leftrightarrow`],
  [/->/g, String.raw`\to`],
  [/=>/g, String.raw`\Rightarrow`],
  [/<=/g, String.raw`\le`],
  [/>=/g, String.raw`\ge`],
  [/!=/g, String.raw`\ne`],
  [/\+-/g, String.raw`\pm`],
  [/~=|~~/g, String.raw`\approx`],
  [/\.\.\./g, String.raw`\ldots`],
].map(([re, cmd]) => [re, (m, at, str) => cmd + (/[A-Za-z]/.test(str[at + m.length] ?? "") ? " " : "")]);

// A token for a simple fraction side: a word/number, optionally with a power, or a parenthesised group.
const SIDE = String.raw`(?:\([^()]*\)|[\w.]+)(?:\^(?:\{[^{}]*\}|[\w.]+))?`;
const FRAC_RE = new RegExp(String.raw`(?<![\\\w.^_])(${SIDE})/(${SIDE})(?![\w.(])`, "g");
const unparen = (s) => (s.startsWith("(") && s.endsWith(")") ? s.slice(1, -1) : s);

/** Fixes one piece of LaTeX: symbols, command names, fractions, braces on long exponents. Idempotent. */
export function fixMath(m) {
  let s = m;
  for (const [re, fn] of OPERATORS) s = s.replace(re, fn);
  s = s.replace(/infinity/g, String.raw`\infty`);
  s = s.replace(/(?<![\\A-Za-z])arg(min|max)(?![A-Za-z])/g, String.raw`\arg\$1`);
  s = s.replace(/(?<![\\A-Za-z])([RNZQC])\1(?![A-Za-z])/g, String.raw`\mathbb{$1}`);
  s = s.replace(WORD_RE, String.raw`\$1`);
  s = s.replace(/(?<![\\A-Za-z])sqrt\(([^()]*)\)/g, String.raw`\sqrt{$1}`);
  s = s.replace(FRAC_RE, (_, a, b) => String.raw`\frac{${unparen(a)}}{${unparen(b)}}`);
  s = s.replace(/\^\(([^()]+)\)/g, "^{$1}").replace(/_\(([^()]+)\)/g, "_{$1}");
  s = s.replace(/\^(-?\d{2,})/g, "^{$1}").replace(/_(-?\d{2,})/g, "_{$1}");
  s = s.replace(/(?<=[\w)}])\s*\*\s*(?=[\w({\\])/g, String.raw` \cdot `);
  return s;
}

/* ---------- finding the math in a line of mixed text ---------- */

const OP_ONLY = /^[-+*/=<>^|()]+$/;
const WORD_SLASH = /^[A-Za-z]{2,}\/[A-Za-z]{2,}$/; // "and/or" is not a fraction
const MARKDOWN_BOLD = /^\*+\S*\*+$/;
const SLASH_SIDES = /^[\w.()^{}+\-*]+\/[\w.()^{}+\-*]+$/;
const SUBSCRIPT = /(^|[^A-Za-z])[A-Za-z]{1,2}_|_[\d{\\]/; // x_1, a_{ij}; not snake_case
const trailing = /[.,;:!?]+$/;

/** "op" is a bare operator, "strong" is surely math, "weak" is math only next to those. */
function classify(tok) {
  const t = tok.replace(trailing, "");
  if (!t) return "text";
  if (OP_ONLY.test(t)) return "op";
  if (WORD_SLASH.test(t) || MARKDOWN_BOLD.test(t)) return "text";
  if (/[\\^=+<>]/.test(t) || SUBSCRIPT.test(t) || /\*/.test(t) && !/^\*/.test(t) || SLASH_SIDES.test(t)) return "strong";
  if (/^[A-Za-z][(\[].*[)\]]$/.test(t) || /^\|.+\|$/.test(t)) return "strong";
  if (/^[A-Za-z]$/.test(t) || /^\d+([.,]\d+)?$/.test(t) || MATH_WORDS.has(t)) return "weak";
  return "text";
}

/** Splits a line into [{math, text}]: math runs keep their inner spacing; trailing punctuation stays outside. */
export function segments(line) {
  const parts = line.split(/(\s+)/); // words at even positions, the whitespace before each at odd ones
  const words = [];
  for (let i = 0; i < parts.length; i += 2) {
    words.push({ text: parts[i], before: i ? parts[i - 1] : "", kind: classify(parts[i]) });
  }
  const sure = (w) => w && (w.kind === "strong" || w.kind === "op");
  words.forEach((w, i) => {
    w.inc = sure(w) || (w.kind === "weak" && (sure(words[i - 1]) || sure(words[i + 1])));
  });

  const out = [];
  const push = (math, text) => {
    if (!text) return;
    const last = out.at(-1);
    if (last && last.math === math) last.text += text;
    else out.push({ math, text });
  };
  let run = null;
  const close = () => {
    if (!run) return;
    const m = run.match(trailing);
    const body = m ? run.slice(0, m.index) : run;
    if (/[A-Za-z0-9]/.test(body) && !OP_ONLY.test(body.trim())) {
      push(true, body);
      push(false, m ? m[0] : "");
    } else {
      push(false, run);
    }
    run = null;
  };
  for (const w of words) {
    if (w.inc) {
      if (run === null) { push(false, w.before); run = w.text; }
      else run += w.before + w.text;
    } else {
      close();
      push(false, w.before + w.text);
    }
  }
  close();
  return out;
}

const HAS_DELIMS = /\$|\\\(|\\\[/;
const MATH_SPAN = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;

/** Raw text with its math fixed but no delimiters added: what the textarea may safely show. */
export function correctRuns(raw) {
  return raw
    .split("\n")
    .map((line) => {
      if (HAS_DELIMS.test(line)) return line.split(MATH_SPAN).map((p, i) => (i % 2 ? fixSpan(p) : p)).join("");
      return segments(line).map((s) => (s.math ? fixMath(s.text) : s.text)).join("");
    })
    .join("\n");
}

function fixSpan(span) {
  const d = span.startsWith("$$") ? 2 : 1;
  return span.slice(0, d) + fixMath(span.slice(d, span.length - d)) + span.slice(span.length - d);
}

/** Markdown + LaTeX ready for the board. Empty input gives "". */
export function toMarkdown(raw) {
  const text = raw.trim();
  if (!text) return "";
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (HAS_DELIMS.test(line)) return line.split(MATH_SPAN).map((p, i) => (i % 2 ? fixSpan(p) : p)).join("");
      const segs = segments(line);
      if (segs.length === 1 && segs[0].math) return `$$${fixMath(segs[0].text.trim())}$$`;
      return segs.map((s) => (s.math ? `$${fixMath(s.text.trim())}$` : s.text)).join("");
    })
    .join("\n\n");
}

const BOUNDARY = new Set([" ", ")", ",", ">", "=", ".", "}"]);

/**
 * Autocorrect while typing: when the character just typed ends a word or symbol, fix the math
 * before the caret. Returns the new value and caret, or null when nothing changed.
 */
export function liveCorrect(value, caret) {
  if (!BOUNDARY.has(value[caret - 1] ?? "")) return null;
  const before = value.slice(0, caret);
  const after = value.slice(caret);
  // Fix only the current line, so earlier lines the student already looked at do not shift.
  const nl = before.lastIndexOf("\n") + 1;
  const fixed = correctRuns(before.slice(nl));
  if (fixed === before.slice(nl)) return null;
  const next = before.slice(0, nl) + fixed;
  return { value: next + after, caret: next.length };
}
