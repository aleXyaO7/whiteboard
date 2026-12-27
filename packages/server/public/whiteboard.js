/*
 * The lecture board and its transcript.
 *
 * Commentary (say / check blocks) is the transcript: it is "spoken" one sentence at a time, each
 * word marked as it goes, at a speaking pace. Only the essential mathematics (board / plot blocks)
 * is written on the whiteboard, and it is written WHILE the lecturer speaks the sentences just
 * before it, stretched to take as long as that speech. Both run on one pausable clock, so they
 * stay together. When real audio exists, narrationMs() is the one place to return its duration.
 */
import { CANCELLED, Lecture } from "/lecture.js";
import { narrationMs, sentencesOf } from "/narration.js";

const BOARD_CPS = 42; // characters per second when writing on the board
const HEADING_CPS = 40;
const MAX_STRETCH = 2.5; // never write more than this much slower than usual to fit the speech
const MATH = ".katex-display, .katex";
export class Whiteboard extends Lecture {
  /**
   * @param transcript element the commentary is written into (it scrolls)
   * @param render Markdown+LaTeX to HTML (must escape raw HTML)
   * @param onWritten(block) a block has been completely written or spoken
   * @param onTap(event) the student tapped the board
   */
  constructor(paper, scroller, { transcript, render, onWritten = () => {}, onTap = () => {}, ...opts }) {
    super(paper, scroller, opts);
    this.tr = transcript;
    this.render = render;
    this.onWritten = onWritten;
    this.onTap = onTap;
    this.trTouched = 0;
    for (const t of ["wheel", "touchstart", "pointerdown"]) transcript.addEventListener(t, () => (this.trTouched = performance.now()), { passive: true });
    scroller.addEventListener("click", (e) => {
      if (e.target.closest("button, a, textarea, input")) return;
      if (String(getSelection()).length) return; // selecting text to copy is not a tap
      this.onTap(e);
    });
  }

  get busy() { return this.running || this.queue.length > 0; }
  /** Also true while the model is still sending blocks, so scrolling away holds back the next one. */
  get active() { return this.busy || this.streaming === true; }

  start() {
    this.tr.replaceChildren();
    super.start();
  }

  /** Drops blocks not yet started and finishes what is being spoken and written at once. */
  async settle() {
    this.queue = [];
    this.fast = true;
    this.wake();
    await this.whenIdle();
    this.fast = false;
  }

  /* ---------- the transcript ---------- */

  headingEl(text) {
    const h = document.createElement("h2");
    h.className = "w-heading";
    h.textContent = text;
    return h;
  }

  /** A transcript paragraph for a say/check block, its words ready to be marked as they are spoken. */
  lineEl(block) {
    const el = document.createElement("p");
    el.className = `tr-line ${block.kind}`;
    const sentences = sentencesOf(block.text).map((toks) => {
      const s = document.createElement("span");
      s.className = "tr-s";
      const words = toks.map((t) => {
        const w = t.math !== undefined ? this.math(t.math, false) : document.createElement("span");
        w.classList.add("tr-w");
        if (t.word !== undefined) w.textContent = t.word;
        s.append(w, " ");
        return w;
      });
      el.append(s);
      return { el: s, words, ms: narrationMs(toks.map((t) => t.word ?? `$${t.math}$`).join(" ")) };
    });
    return { el, sentences };
  }

  trHeading(text) {
    const h = Object.assign(document.createElement("div"), { className: "tr-head", textContent: text });
    this.tr.append(h);
    this.followTranscript(h);
  }

  /** Keeps the sentence being spoken in view, unless the student is reading elsewhere in the transcript. */
  followTranscript(el) {
    if (performance.now() - this.trTouched < 5000 || !this.tr.clientHeight) return; // reading elsewhere, or minimized
    const r = el.getBoundingClientRect();
    const t = this.tr.getBoundingClientRect();
    if (r.bottom > t.bottom - 6 || r.top < t.top + 6) this.tr.scrollTop += r.top - t.top - t.height * 0.35;
  }

  async speak(sentence, ms, gen) {
    const { el, words } = sentence;
    el.classList.add("now");
    this.followTranscript(el);
    await this.tween(ms, (t) => {
      const n = Math.floor(t * words.length);
      for (let i = 0; i < words.length; i++) words[i].classList.toggle("spoken", i < n || t >= 1);
    }, gen, true);
    el.classList.remove("now");
    el.classList.add("done");
  }

  /* ---------- content that is already finished (earlier segments, saved teaching, the student's notes) ---------- */

  /** Puts finished content on the board and transcript at once. */
  addNow(block) {
    if (block.kind === "heading") {
      this.paper.append(this.headingEl(block.text));
      this.trHeading(block.text);
    } else if (block.kind === "say" || block.kind === "check") {
      const { el, sentences } = this.lineEl(block);
      for (const s of sentences) { s.el.classList.add("done"); for (const w of s.words) w.classList.add("spoken"); }
      this.tr.append(el);
    } else if (block.kind === "student") {
      const box = this.boxEl(block);
      this.paper.append(box);
      const line = Object.assign(document.createElement("div"), { className: "tr-line student md" });
      line.innerHTML = this.render(block.text);
      this.tr.append(line);
      this.followTranscript(line);
    } else if (block.kind === "plot") {
      const g = JSON.parse(block.text);
      this.staticGraph(g);
    } else {
      this.paper.append(this.boxEl(block));
    }
  }

  boxEl(block) {
    const box = document.createElement("div");
    box.className = `w-${block.kind} md`;
    box.dataset.kind = block.kind;
    box.innerHTML = this.render(block.text); // render() escapes raw HTML and drops links
    return box;
  }

  /** A graph without the drawing animation. */
  staticGraph(g) {
    const prev = this.fast;
    this.fast = true;
    // graph() only awaits timers, which fast mode skips, so it finishes before the next task.
    this.graph({ label: g.caption, graph: g }, this.gen).catch(() => {}).finally(() => { this.fast = prev; });
  }

  /* ---------- playing ---------- */

  async pump() {
    const gen = this.gen;
    this.running = true;
    this.onState();
    try {
      for (;;) {
        const head = this.queue[0];
        if (!head) break;
        const talks = head.kind === "say" || head.kind === "check";
        // A say block is spoken together with the board item that follows it, so wait until
        // that has arrived (or the model has finished) before starting.
        if (talks && this.queue.length < 2 && this.streaming && !this.fast) {
          await this.sleep(120, gen);
          continue;
        }
        this.queue.shift();
        if (talks) {
          const visuals = [];
          while (this.queue[0]?.kind === "board" || this.queue[0]?.kind === "plot") visuals.push(this.queue.shift());
          await this.playTalk(head, visuals, gen);
        } else {
          await this.playVisual(head, gen);
        }
        await this.sleep(300 / this.rate, gen);
      }
    } catch (e) {
      if (e !== CANCELLED) throw e;
      return;
    }
    if (gen === this.gen) {
      this.running = false;
      this.settled();
      this.onState();
    }
  }

  /** Speaks a block while writing the board items that go with its last sentences. */
  async playTalk(block, visuals, gen) {
    const { el, sentences } = this.lineEl(block);
    this.tr.append(el);
    this.followTranscript(el);
    const items = visuals.map((v) => this.prepare(v));
    const speech = sentences.map((s) => s.ms / this.rate);

    // Start writing at the earliest sentence that leaves enough speech to cover the writing.
    const need = items.reduce((t, it) => t + it.natural, 0) / this.rate;
    let start = sentences.length - 1;
    let window = speech[start];
    while (start > 0 && window < need) window += speech[--start];
    const stretch = Math.min(MAX_STRETCH, Math.max(1, window / (need || 1)));

    let writing = null;
    for (let i = 0; i < sentences.length; i++) {
      if (items.length && i === start) {
        writing = this.writeAll(items, stretch, gen);
        writing.catch(() => {}); // a cancellation is raised by the speech below
      }
      await this.speak(sentences[i], speech[i], gen);
    }
    if (writing) await writing; // writing that outlasts the speech finishes before the next block
    this.onWritten(block);
    for (const v of visuals) this.onWritten(v);
  }

  async playVisual(block, gen) {
    if (block.kind === "student") return void this.addNow(block);
    if (block.kind === "heading") this.trHeading(block.text);
    const it = this.prepare(block);
    await this.writeAll([it], 1, gen);
    if (block.kind === "board" || block.kind === "plot") this.onWritten(block);
  }

  async writeAll(items, stretch, gen) {
    try {
      for (const it of items) {
        this.stretch = stretch;
        await this.writeItem(it, gen);
      }
    } finally {
      this.stretch = 1;
      this.caret.remove();
    }
  }

  /** Builds an item for the board and works out how long it takes to write at the normal pace. */
  prepare(block) {
    if (block.kind === "heading") return { block, natural: (block.text.length / HEADING_CPS) * 1000 };
    if (block.kind === "plot") {
      const g = JSON.parse(block.text);
      const natural = 400 + g.curves.length * Math.min(1600, 700 + g.curves.length * 100) + g.segments.length * 500 + g.points.length * 250 + 300 + ((g.caption?.length ?? 0) / 70) * 1000;
      return { block, graph: g, natural };
    }
    const box = this.boxEl(block);
    this.hideAll(box);
    return { block, box, natural: this.estimate(box) };
  }

  async writeItem(it, gen) {
    const { block } = it;
    if (block.kind === "heading") {
      const h = this.headingEl("");
      this.paper.append(h);
      await this.type(h, block.text, gen, HEADING_CPS);
    } else if (block.kind === "plot") {
      await this.graph({ label: it.graph.caption, graph: it.graph }, gen);
    } else {
      this.paper.append(it.box);
      this.follow();
      await this.go(it.box, gen, BOARD_CPS);
    }
  }

  /** Empties every text node and hides every element, remembering the text to write back. */
  hideAll(node) {
    for (const c of node.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) {
        c._text = c.data;
        c.data = "";
      } else if (c.nodeType === Node.ELEMENT_NODE) {
        c.classList.add("w-hide");
        if (!c.matches(MATH)) this.hideAll(c);
      }
    }
  }

  /** Milliseconds go() takes on a hidden tree at the base pace. */
  estimate(node) {
    let ms = 0;
    for (const c of node.childNodes) {
      if (c.nodeType === Node.TEXT_NODE) ms += ((c._text?.length ?? 0) / BOARD_CPS) * 1000;
      else if (c.nodeType === Node.ELEMENT_NODE) {
        if (c.matches(".katex-display")) ms += Math.min(3000, 600 + c.textContent.length * 14);
        else if (c.matches(".katex")) ms += 200;
        else ms += this.estimate(c);
      }
    }
    return ms;
  }

  /** Writes the hidden tree in reading order: letters one by one, formulas when reached. */
  async go(node, gen, cps) {
    for (const c of [...node.childNodes]) {
      if (c.nodeType === Node.TEXT_NODE) {
        if (c._text) await this.typeInto(c, c._text, gen, cps);
      } else if (c.nodeType === Node.ELEMENT_NODE) {
        if (c.matches(".katex-display")) {
          c.style.clipPath = "inset(-30% 100% -30% 0)"; // fully clipped before it is shown, or one frame of the whole formula flashes
          c.classList.remove("w-hide");
          this.follow();
          await this.tween(Math.min(3000, 600 + c.textContent.length * 14), (t) => { c.style.clipPath = `inset(-30% ${100 - 100 * t}% -30% 0)`; }, gen);
          c.style.clipPath = "";
        } else if (c.matches(".katex")) {
          c.classList.add("pop");
          c.classList.remove("w-hide");
          this.follow();
          await this.sleep(200 / this.factor(), gen);
        } else {
          c.classList.remove("w-hide");
          await this.go(c, gen, cps);
        }
      }
    }
  }
}
