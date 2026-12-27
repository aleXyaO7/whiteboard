/* Lecture board: plays blocks one after another, writing text, equations and graphs as it goes. */

/* ---------- safe formula evaluation for graphs (no eval) ---------- */

const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, log: Math.log, ln: Math.log,
  log10: Math.log10, log2: Math.log2, sqrt: Math.sqrt, abs: Math.abs, tanh: Math.tanh,
  sinh: Math.sinh, cosh: Math.cosh, atan: Math.atan, max: Math.max, min: Math.min,
};
const CONSTS = { pi: Math.PI, e: Math.E };

/** Compiles "x^2 - 2*x + 1" into (x) => number. Throws on anything it does not understand. */
export function compile(src) {
  const text = String(src).replace(/\*\*/g, "^");
  if (text.length > 200) throw new Error("formula too long");
  const toks = [];
  const re = /\s*(?:(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)|([A-Za-z_]\w*)|(.))/y;
  for (let m; re.lastIndex < text.length && (m = re.exec(text)); ) {
    if (m[1] !== undefined) toks.push({ n: Number(m[1]) });
    else if (m[2] !== undefined) toks.push({ id: m[2].toLowerCase() });
    else if (m[3] !== undefined && /\S/.test(m[3])) toks.push({ op: m[3] });
  }
  let p = 0;
  const peekOp = (...ops) => (toks[p]?.op !== undefined && ops.includes(toks[p].op) ? toks[p].op : null);
  const expect = (op) => { if (toks[p]?.op !== op) throw new Error(`expected ${op}`); p++; };

  const expr = () => {
    let l = term();
    for (let o; (o = peekOp("+", "-")); ) {
      p++;
      const a = l, b = term();
      l = o === "+" ? (x) => a(x) + b(x) : (x) => a(x) - b(x);
    }
    return l;
  };
  const term = () => {
    let l = unary();
    for (;;) {
      const o = peekOp("*", "/");
      const implicit = !o && (toks[p]?.id !== undefined || peekOp("("));
      if (!o && !implicit) return l;
      if (o) p++;
      const a = l, b = unary();
      l = o === "/" ? (x) => a(x) / b(x) : (x) => a(x) * b(x);
    }
  };
  const unary = () => {
    if (peekOp("-")) { p++; const a = unary(); return (x) => -a(x); }
    if (peekOp("+")) { p++; return unary(); }
    return power();
  };
  const power = () => {
    const base = atom();
    if (!peekOp("^")) return base;
    p++;
    const e = unary();
    return (x) => Math.pow(base(x), e(x));
  };
  const atom = () => {
    const t = toks[p++];
    if (!t) throw new Error("unexpected end");
    if (t.n !== undefined) return () => t.n;
    if (t.op === "(") { const v = expr(); expect(")"); return v; }
    if (t.id === "x") return (x) => x;
    if (t.id in FUNCS && peekOp("(")) {
      p++;
      const args = [expr()];
      while (peekOp(",")) { p++; args.push(expr()); }
      expect(")");
      const f = FUNCS[t.id];
      return (x) => f(...args.map((a) => a(x)));
    }
    if (t.id in CONSTS) { const c = CONSTS[t.id]; return () => c; }
    throw new Error(`unknown "${t.id ?? t.op}"`);
  };
  const f = expr();
  if (p < toks.length) throw new Error("unexpected input");
  return f;
}

/* ---------- graph geometry ---------- */

function niceStep(range, target = 6) {
  const raw = range / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * pow;
}
const fmt = (v) => String(Number(v.toPrecision(6)));

/** Samples every curve and picks a y range that ignores wild asymptote spikes. */
export function plan(g) {
  const N = 320;
  const curves = [];
  for (const c of g.curves) {
    let f;
    try { f = compile(c.f); } catch { continue; }
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const x = g.xmin + ((g.xmax - g.xmin) * i) / N;
      let y = NaN;
      try { y = f(x); } catch { /* leaves NaN */ }
      pts.push([x, Number.isFinite(y) && Math.abs(y) < 1e9 ? y : NaN]);
    }
    curves.push({ ...c, pts });
  }
  let { ymin, ymax } = g;
  if (ymin === undefined) {
    const ys = curves.flatMap((c) => c.pts.map((p) => p[1]).filter(Number.isFinite)).sort((a, b) => a - b);
    let lo = ys.length ? ys[Math.floor(ys.length * 0.02)] : 0;
    let hi = ys.length ? ys[Math.min(ys.length - 1, Math.ceil(ys.length * 0.98))] : 1;
    for (const p of g.points) { lo = Math.min(lo, p.y); hi = Math.max(hi, p.y); }
    for (const s of g.segments) { lo = Math.min(lo, s.y1, s.y2); hi = Math.max(hi, s.y1, s.y2); }
    if (!(hi - lo > 1e-9)) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.1;
    ymin = lo - pad;
    ymax = hi + pad;
  }
  return { curves, ymin, ymax };
}

/* ---------- the board ---------- */

const NS = "http://www.w3.org/2000/svg";
const COLORS = ["#2a5db0", "#c0392b", "#1f7a4d", "#b7791f", "#7b3fa0", "#2a8a9a"];
export const CANCELLED = Symbol("cancelled");
const LABELS = { definition: "Definition", theorem: "Theorem", proof: "Proof", example: "Example", takeaway: "Key idea", intuition: "Intuition" };

export class Lecture {
  /**
   * @param paper element that receives blocks  @param scroller element that scrolls
   * Playback pauses by reasons ("user" only, from the pause button; "away" while another view is shown): it runs only while there are none. onPause(board) is told of changes.
   */
  constructor(paper, scroller, { katex = null, cps = 55, onState = () => {}, onPause = () => {} } = {}) {
    this.katex = katex;
    this.paper = paper;
    this.scroller = scroller;
    this.cps = cps; // characters written per second
    this.onState = onState;
    this.onPause = onPause;
    this.gen = 0;
    this.queue = [];
    this.running = false;
    this.closed = true;
    this.fast = false; // finish whatever is being written at once
    this.rate = 1; // playback speed chosen by the student
    this.stretch = 1; // >1 slows the writing of the current item to fit the speech it goes with
    this.reasons = new Set();
    this.waiters = []; // resolved when playback may continue
    this.idleWaiters = [];
    this.skew = 0; // time spent paused, so animations do not jump ahead afterwards
    this.looking = false; // the student scrolled away from the writing
    this.expected = 0; // scrollTop we last set ourselves, to tell our scrolling from the student's
    this.caret = Object.assign(document.createElement("span"), { className: "caret" });
    scroller.style.overflowAnchor = "none";
    scroller.addEventListener("scroll", () => {
      if (Math.abs(scroller.scrollTop - this.expected) < 2.5) return; // our own slow scroll
      this.expected = scroller.scrollTop;
      if (!this.active) return;
      // Looking at something that was already written: wait until they come back to the writing.
      // Playback keeps going; the view just stops following until they scroll back.
      this.looking = !this.frontierVisible();
    });
  }

  get busy() { return this.running || this.queue.length > 0 || !this.closed; }
  /** Something is being or about to be written, so interrupting it means something. */
  get active() { return this.busy; }
  get paused() { return this.reasons.size > 0; }

  pause(reason) {
    if (this.reasons.has(reason)) return;
    this.reasons.add(reason);
    this.onPause(this);
  }

  resume(reason) {
    if (!this.reasons.delete(reason)) return;
    if (!this.reasons.size) this.wake();
    this.onPause(this);
  }

  wake() {
    const w = this.waiters;
    this.waiters = [];
    for (const r of w) r();
  }

  /** Resolves when playback is next idle (nothing running). */
  whenIdle() {
    return this.running ? new Promise((r) => this.idleWaiters.push(r)) : Promise.resolve();
  }

  settled() {
    const w = this.idleWaiters;
    this.idleWaiters = [];
    for (const r of w) r();
  }

  /** Start of a fresh board: stops the old playback and clears the paper. */
  start() {
    this.gen++;
    this.queue = [];
    this.running = false;
    this.closed = false;
    this.fast = false;
    this.reasons.clear();
    this.wake();
    this.settled();
    this.caret.remove();
    this.paper.replaceChildren();
    this.scroller.scrollTop = 0;
    this.expected = 0;
    this.onPause(this);
    this.onState();
  }

  /** The model finished sending blocks; playback may continue for a while. */
  close() {
    this.closed = true;
    if (!this.running) this.onState();
  }

  /** Stops playback and leaves what is drawn so far. */
  stop() {
    this.gen++;
    this.queue = [];
    this.running = false;
    this.closed = true;
    this.fast = false;
    this.reasons.clear();
    this.wake();
    this.settled();
    this.caret.remove();
    this.onPause(this);
    this.onState();
  }

  add(block) {
    this.queue.push(block);
    if (!this.running) this.pump();
  }

  async pump() {
    const gen = this.gen;
    this.running = true;
    this.onState();
    try {
      while (this.queue.length) {
        const block = this.queue.shift();
        try {
          await this.play(block, gen);
        } catch (e) {
          if (e === CANCELLED) return;
          console.error(e); // a bad block must not stop the lecture
        }
        await this.sleep(block.kind === "title" || block.kind === "section" || block.kind === "heading" ? 600 : 350, gen);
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

  /* --- timing --- */

  now() { return performance.now() - this.skew; }

  /** Holds here while paused. The time spent is not counted by now(). */
  async untilRunning(gen) {
    while (this.paused && !this.fast && gen === this.gen) {
      const t = performance.now();
      await new Promise((r) => this.waiters.push(r));
      this.skew += performance.now() - t;
    }
  }

  sleep(ms, gen) {
    return new Promise((res, rej) =>
      setTimeout(async () => {
        await this.untilRunning(gen);
        return gen === this.gen ? res() : rej(CANCELLED);
      }, this.fast ? 0 : ms),
    );
  }

  /** How much faster than the base speeds the board is written right now. */
  factor() { return this.rate / this.stretch; }

  /** Calls draw(t) for t in 0..1 over ms milliseconds (at the current speed, unless `raw`). */
  async tween(ms, draw, gen, raw = false) {
    if (!raw) ms /= this.factor();
    if (this.fast) return void draw(1);
    const t0 = this.now();
    for (;;) {
      await this.sleep(16, gen);
      if (this.fast) return void draw(1);
      const t = Math.min(1, (this.now() - t0) / ms);
      draw(t);
      this.follow();
      if (t >= 1) return;
    }
  }

  /** The element at the writing frontier: the caret while typing, else the last thing drawn. */
  frontier() {
    return this.caret.isConnected ? this.caret : this.paper.lastElementChild;
  }

  frontierVisible() {
    const f = this.frontier();
    if (!f) return true;
    const r = f.getBoundingClientRect();
    const s = this.scroller.getBoundingClientRect();
    return r.bottom > s.top && r.top < s.bottom;
  }

  /** Scrolls down slowly, only as far as keeps the line being written in the upper part of the view. */
  follow() {
    if (this.looking) return;
    // The student moved the view and the scroll event has not been handled yet: leave it to that.
    if (Math.abs(this.scroller.scrollTop - this.expected) >= 2.5) return;
    const f = this.frontier();
    if (!f) return;
    const r = f.getBoundingClientRect();
    const s = this.scroller.getBoundingClientRect();
    const over = r.bottom - (s.bottom - Math.min(150, s.height * 0.25));
    if (over <= 0) return;
    this.scroller.scrollTop += Math.min(over, Math.max(2, over * 0.08));
    this.expected = this.scroller.scrollTop;
  }

  /** Brings the writing back into view (after the student looked around). */
  jumpToFrontier() {
    this.looking = false;
    const f = this.frontier();
    if (!f) return;
    const r = f.getBoundingClientRect();
    const s = this.scroller.getBoundingClientRect();
    this.scroller.scrollTo({ top: this.scroller.scrollTop + r.bottom - s.bottom + Math.min(150, s.height * 0.25) + 20, behavior: "smooth" });
  }

  /* --- writing --- */

  /** Types `text` into an existing text node, with the caret after it. */
  async typeInto(node, text, gen, cps = this.cps) {
    node.after(this.caret);
    cps *= this.factor();
    const t0 = this.now();
    for (let n = 0; n < text.length; ) {
      if (this.fast) break;
      await this.sleep(16, gen);
      n = Math.min(text.length, Math.floor(((this.now() - t0) / 1000) * cps));
      node.data = text.slice(0, n);
      this.follow();
    }
    node.data = text;
  }

  async type(parent, text, gen, cps = this.cps) {
    const node = document.createTextNode("");
    parent.append(node, this.caret);
    await this.typeInto(node, text, gen, cps);
  }

  math(tex, display) {
    const span = document.createElement("span");
    span.className = display ? "math display" : "math";
    if (this.katex) {
      this.katex.render(tex, span, { displayMode: display, throwOnError: false, strict: "ignore", trust: false, output: "html", maxExpand: 500 });
    } else {
      span.textContent = tex;
    }
    return span;
  }

  /** Writes prose containing $inline math$: letters type out, formulas appear when reached. */
  async write(parent, text, gen, cps) {
    const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
    let last = 0;
    parent.append(this.caret);
    for (let m; (m = re.exec(text)); ) {
      if (m.index > last) await this.type(parent, text.slice(last, m.index), gen, cps);
      const el = this.math((m[1] ?? m[2]).trim(), false);
      el.classList.add("pop");
      this.caret.before(el);
      this.follow();
      await this.sleep(220, gen);
      last = m.index + m[0].length;
    }
    if (last < text.length) await this.type(parent, text.slice(last), gen, cps);
  }

  el(tag, cls, parent = this.paper) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    parent.append(e);
    this.follow();
    return e;
  }

  async play(b, gen) {
    try {
      switch (b.kind) {
        case "title": await this.write(this.el("h1", "b-title"), b.body, gen, 30); break;
        case "section": await this.write(this.el("h2", "b-section"), b.body, gen, 40); break;
        case "text": await this.write(this.el("p", "b-text"), b.body, gen); break;
        case "equation": await this.equation(b.body, gen); break;
        case "graph": await this.graph(b, gen); break;
        default: {
          const card = this.el("div", `b-card ${b.kind}`);
          const head = this.el("div", "b-head", card);
          const name = LABELS[b.kind] ?? b.kind;
          await this.type(head, b.label ? `${name}. ${b.label}` : name, gen, 60);
          await this.write(this.el("div", "b-body", card), b.body, gen);
        }
      }
    } finally {
      this.caret.remove();
    }
  }

  async equation(tex, gen) {
    const box = this.el("div", "b-eq");
    const m = this.math(tex, true);
    m.style.clipPath = "inset(-30% 100% -30% 0)"; // clipped before it is in the page: no frame of the whole formula
    box.append(m);
    const ms = Math.min(3200, Math.max(700, 400 + tex.length * 22));
    await this.tween(ms, (t) => { m.style.clipPath = `inset(-30% ${100 - 100 * t}% -30% 0)`; }, gen);
    m.style.clipPath = "";
  }

  /* --- graphs --- */

  async graph(b, gen) {
    const g = b.graph;
    const fig = this.el("figure", "b-graph");
    const W = 560, H = 320, L = 44, R = 16, T = 14, B = 30;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", b.label ?? "Graph");
    fig.append(svg);
    const { curves, ymin, ymax } = plan(g);
    const sx = (x) => L + ((x - g.xmin) / (g.xmax - g.xmin)) * (W - L - R);
    const sy = (y) => H - B - ((y - ymin) / (ymax - ymin)) * (H - T - B);

    const mk = (tag, attrs, parent = svg) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
      parent.append(e);
      return e;
    };
    const defs = mk("defs", {});
    const clip = mk("clipPath", { id: `c${gen}-${Math.random().toString(36).slice(2, 8)}` }, defs);
    mk("rect", { x: L, y: T, width: W - L - R, height: H - T - B }, clip);

    // grid, ticks, axes
    const axes = mk("g", { opacity: 0 });
    const xs = niceStep(g.xmax - g.xmin), ys = niceStep(ymax - ymin);
    for (let v = Math.ceil(g.xmin / xs) * xs; v <= g.xmax + 1e-9; v += xs) {
      mk("line", { x1: sx(v), x2: sx(v), y1: T, y2: H - B, class: "grid" }, axes);
      mk("text", { x: sx(v), y: H - B + 16, class: "tick", "text-anchor": "middle" }, axes).textContent = fmt(v);
    }
    for (let v = Math.ceil(ymin / ys) * ys; v <= ymax + 1e-9; v += ys) {
      mk("line", { x1: L, x2: W - R, y1: sy(v), y2: sy(v), class: "grid" }, axes);
      mk("text", { x: L - 6, y: sy(v) + 4, class: "tick", "text-anchor": "end" }, axes).textContent = fmt(v);
    }
    const ax = g.xmin <= 0 && g.xmax >= 0 ? sx(0) : L;
    const ay = ymin <= 0 && ymax >= 0 ? sy(0) : H - B;
    mk("line", { x1: L, x2: W - R, y1: ay, y2: ay, class: "axis" }, axes);
    mk("line", { x1: ax, x2: ax, y1: T, y2: H - B, class: "axis" }, axes);
    await this.tween(350, (t) => axes.setAttribute("opacity", t), gen);

    // curves, drawn left to right
    const legend = [];
    for (const [i, c] of curves.entries()) {
      const color = COLORS[i % COLORS.length];
      let d = "", pen = false;
      for (const [x, y] of c.pts) {
        if (!Number.isFinite(y)) { pen = false; continue; }
        d += `${pen ? "L" : "M"}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`;
        pen = true;
      }
      const rect = mk("rect", { x: L, y: T, width: 0, height: H - T - B }, mk("clipPath", { id: `r${gen}-${i}-${Math.random().toString(36).slice(2, 8)}` }, defs));
      const holder = mk("g", { "clip-path": `url(#${rect.parentNode.id})` });
      const outer = mk("g", { "clip-path": `url(#${clip.id})` }, holder);
      mk("path", { d, class: "curve", stroke: color, ...(c.dash ? { "stroke-dasharray": "7 6" } : {}) }, outer);
      await this.tween(Math.min(1600, 700 + curves.length * 100), (t) => rect.setAttribute("width", (W - L - R) * t), gen);
      if (c.label) legend.push({ color, label: c.label, dash: c.dash });
    }

    // segments, then points
    for (const s of g.segments) {
      const line = mk("line", { x1: sx(s.x1), y1: sy(s.y1), x2: sx(s.x1), y2: sy(s.y1), class: "seg" });
      await this.tween(500, (t) => {
        line.setAttribute("x2", sx(s.x1 + (s.x2 - s.x1) * t));
        line.setAttribute("y2", sy(s.y1 + (s.y2 - s.y1) * t));
      }, gen);
      if (s.label) mk("text", { x: (sx(s.x1) + sx(s.x2)) / 2 + 4, y: (sy(s.y1) + sy(s.y2)) / 2 - 6, class: "plabel" }).textContent = s.label;
    }
    for (const p of g.points) {
      const dot = mk("circle", { cx: sx(p.x), cy: sy(p.y), r: 0, class: "pt" });
      await this.tween(250, (t) => dot.setAttribute("r", 4.5 * t), gen);
      if (p.label) mk("text", { x: sx(p.x) + 8, y: sy(p.y) - 8, class: "plabel" }).textContent = p.label;
    }

    if (legend.length) {
      const ul = this.el("ul", "b-legend", fig);
      for (const l of legend) {
        const li = this.el("li", "", ul);
        const sw = this.el("span", `swatch${l.dash ? " dash" : ""}`, li);
        sw.style.setProperty("--c", l.color);
        li.append(l.label);
      }
    }
    if (b.label) {
      const cap = this.el("figcaption", "", fig);
      await this.write(cap, b.label, gen, 70);
    }
  }
}

const WHY = {
  user: "Paused.",
};

/** A small "Paused. Resume" chip over `host`, kept in step with the board's pause reasons. */
export function pauseChip(board, host) {
  const chip = Object.assign(document.createElement("div"), { className: "wb-chip", hidden: true });
  chip.setAttribute("role", "status");
  const text = document.createElement("span");
  const btn = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Resume" });
  chip.append(text, btn);
  host.append(chip);
  btn.addEventListener("click", () => {
    for (const r of [...board.reasons]) board.resume(r);
  });
  const prev = board.onPause;
  board.onPause = (b) => {
    prev(b);
    const why = [...b.reasons][0];
    chip.hidden = !(b.paused && b.active);
    text.textContent = WHY[why] ?? "Paused.";
    btn.hidden = why === "away";
  };
  return chip;
}
