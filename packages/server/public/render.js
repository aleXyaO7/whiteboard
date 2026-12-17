// Markdown + LaTeX for model replies. Pure: the caller passes the libraries in,
// so the browser (vendored ES modules) and the tests (npm packages) share this code.
//
// Math delimiters: $...$ and \(...\) inline; $$...$$ and \[...\] display.
// - A $ opens math only if the next char is not a space, and closes it only if the
//   previous char is not a space and the next is not a digit, so "$5 and $10" stays text.
//   A $ right after a space starts something new, so "costs $5. Let $x$" keeps $5 as text.
// - A line starting with $$ or \[ opens a display block that may span lines (blank
//   lines and lines starting "-" included). \[ elsewhere in a line is an escaped bracket.
// - Unclosed delimiters (mid-stream) stay literal text until the closing one arrives.

const INLINE_PAIRS = [
  { open: "$$", close: "$$", display: true },
  { open: "\\[", close: "\\]", display: true, lineStart: true },
  { open: "\\(", close: "\\)", display: false },
  { open: "$", close: "$", display: false },
];
const BLOCK_PAIRS = [
  { open: "$$", close: "$$" },
  { open: "\\[", close: "\\]" },
];
const CACHE_MAX = 2000;

const isSpace = (ch) => ch === " " || ch === "\t" || ch === "\n" || ch === "\r";

const STOPPED = -1; // hit a $ that rules out a close: no math here
const EXHAUSTED = -2; // scanned to the end: no close from here or from any later start

/** Index of the `$` closing inline math whose content starts at `from`, or STOPPED / EXHAUSTED. */
function closingDollar(src, from, max) {
  for (let i = from; i < max; i++) {
    const ch = src[i];
    if (ch === "\\") { i++; continue; }
    if (ch !== "$") continue;
    if (src[i + 1] === "$") return STOPPED; // "$a$$" is not a clean close
    if (isSpace(src[i - 1])) return STOPPED; // " $x": an opener, so the earlier $ was not math
    if (/\d/.test(src[i + 1] ?? "")) continue; // "a$5": not a close
    return i;
  }
  return EXHAUSTED;
}

/**
 * Remembers, per inline pass and search bound, the first start position from which a
 * delimiter was searched to the bound without a close. Any later start with the same
 * bound is a suffix of that search, so it fails too: this keeps many unclosed openers
 * linear instead of quadratic. The bound is part of the key because markdown-it reuses
 * the state with a shorter posMax for link text.
 */
function noCloseFrom(state) {
  return (state.mathNoClose ??= new Map());
}

function mathInline(state, silent) {
  const { src, pos, posMax } = state;
  const ch = src[pos];
  if (ch !== "$" && ch !== "\\") return false;

  for (const p of INLINE_PAIRS) {
    if (!src.startsWith(p.open, pos)) continue;
    if (p.lineStart && pos > 0 && src[pos - 1] !== "\n") return false;
    const start = pos + p.open.length;
    const memoKey = `${p.open}@${posMax}`;
    const failed = noCloseFrom(state).get(memoKey);
    if (failed !== undefined && start >= failed) return false;

    let end;
    if (p.open === "$") {
      if (start >= posMax || isSpace(src[start])) return false;
      end = closingDollar(src, start, posMax);
      // Only a scan that ran to the end proves later starts fail; one that stopped early does not.
      if (end === EXHAUSTED) noCloseFrom(state).set(memoKey, start);
    } else {
      end = src.indexOf(p.close, start);
      if (end < 0 || end >= posMax) {
        noCloseFrom(state).set(memoKey, start);
        end = -1;
      }
    }
    if (end < 0 || end === start) return false;
    if (!silent) {
      const token = state.push("math", "", 0);
      token.content = src.slice(start, end);
      token.meta = { display: p.display };
    }
    state.pos = end + p.close.length;
    return true;
  }
  return false;
}

/** A display block: a line starting with $$ or \[, up to the line holding the close. */
function mathBlock(state, startLine, endLine, silent) {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false; // indented code
  const lineAt = (n) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
  const first = lineAt(startLine);
  const pair = BLOCK_PAIRS.find((p) => first.startsWith(p.open));
  if (!pair) return false;

  const rest = first.slice(pair.open.length);
  let body;
  let last = startLine;
  const sameLine = rest.indexOf(pair.close);
  if (sameLine >= 0) {
    if (rest.slice(sameLine + pair.close.length).trim()) return false; // "$$x$$ text": inline
    body = rest.slice(0, sameLine);
  } else {
    const lines = [rest];
    for (last = startLine + 1; last < endLine; last++) {
      if (state.isEmpty(last)) { lines.push(""); continue; } // blank lines have no indent
      if (state.sCount[last] < state.blkIndent) return false; // left the enclosing block
      const line = lineAt(last);
      const at = line.indexOf(pair.close);
      if (at >= 0) {
        if (line.slice(at + pair.close.length).trim()) return false;
        lines.push(line.slice(0, at));
        break;
      }
      lines.push(line);
    }
    if (last >= endLine) return false; // unclosed: leave it as text until the close arrives
    body = lines.join("\n");
  }
  if (!body.trim()) return false;
  if (silent) return true;

  const token = state.push("math_block", "", 0);
  token.block = true;
  token.content = body;
  token.map = [startLine, last + 1];
  state.line = last + 1;
  return true;
}

/**
 * @param {{ MarkdownIt: any, katex: any, links?: boolean }} libs `links: false` renders link text
 *   without an anchor, for text shown inside buttons or anywhere a click must not navigate away.
 * @returns {(text: string) => string} HTML. Raw HTML and images in the text are not rendered.
 */
export function createRenderer({ MarkdownIt, katex, links = true }) {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: true });
  // Images would make the browser fetch any URL the model writes.
  md.disable("image");
  if (!links) md.disable(["link", "autolink"]);
  // Before "escape", so "\(" is not eaten as an escaped "(", and before emphasis, so "a_1" stays math.
  md.inline.ruler.before("escape", "math", mathInline);
  md.block.ruler.before("paragraph", "math_block", mathBlock, { alt: ["paragraph", "reference", "blockquote", "list"] });

  // Streaming repaints the whole reply each frame; formulas already drawn come from here.
  const cache = new Map();
  const tex = (content, display) => {
    const key = (display ? "D" : "I") + content;
    let html = cache.get(key);
    if (html === undefined) {
      html = katex.renderToString(content, { displayMode: display, throwOnError: false, output: "htmlAndMathml" });
      if (cache.size >= CACHE_MAX) cache.clear();
      cache.set(key, html);
    }
    return html;
  };
  md.renderer.rules.math = (tokens, i) => tex(tokens[i].content, tokens[i].meta.display);
  md.renderer.rules.math_block = (tokens, i) => tex(tokens[i].content, true) + "\n";
  return (text) => md.render(text);
}
