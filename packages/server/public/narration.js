// Splitting narration into sentences and timing it. Pure, so the page and the tests share it.

const WORDS_PER_MINUTE = 150; // speaking pace until there is audio
const TOKEN = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)|(\S+)/g;
const ABBREV = /^(?:e\.g|i\.e|etc|vs|Fig|Eq|Eqs|cf|p|pp|Thm|Def|Prop|Lem|Cor|Ch|Sec|No)\.$/i;

/** How long `text` takes to say, in ms. Replace with the audio's length when there is audio. */
export function narrationMs(text) {
  const words = text.replace(/\$[^$]*\$/g, "x x").split(/\s+/).filter(Boolean).length;
  return Math.max(700, (words / WORDS_PER_MINUTE) * 60000);
}

/** Splits narration into sentences of tokens: {math} or {word}. Math is never cut in half. */
export function sentencesOf(text) {
  const sentences = [[]];
  for (const m of text.matchAll(TOKEN)) {
    const tok = m[1] !== undefined ? { math: m[1].replace(/^\$+|\$+$/g, "").trim() } : { word: m[2] };
    const cur = sentences.at(-1);
    cur.push(tok);
    // A sentence ends at . ! ? (maybe followed by a quote or bracket), unless it is an abbreviation.
    if (tok.word && /[.!?]["')\]]*$/.test(tok.word) && !ABBREV.test(tok.word)) sentences.push([]);
  }
  return sentences.filter((s) => s.length);
}

