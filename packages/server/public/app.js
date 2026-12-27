import katex from "/vendor/katex.mjs";
import MarkdownIt from "/vendor/markdown-it.mjs";
import { createRenderer } from "/render.js";
import { Lecture } from "/lecture.js";

const renderMarkdown = createRenderer({ MarkdownIt, katex });
// Lecture segments are buttons: model-written links inside them would navigate the app away.
const renderPlain = createRenderer({ MarkdownIt, katex, links: false });
const $ = (id) => document.getElementById(id);
const el = {
  banner: $("banner"), provider: $("provider"),
  layout: $("layout"), splitTree: $("splitTree"), splitChat: $("splitChat"), courseBtn: $("courseBtn"), outline: $("outline"), outlineBtn: $("outlineBtn"), matSelect: $("materialSelect"), name: $("courseName"),
  surface: $("surface"), empty: $("empty"), emptyTitle: $("emptyTitle"), emptyHint: $("emptyHint"),
  pdf: $("pdf"), busy: $("busy"),
  lecture: $("lecture"), lecTitle: $("lecTitle"), lecSource: $("lecSource"), lecBack: $("lecBack"), segments: $("segments"),
  messages: $("messages"), form: $("form"), input: $("input"), send: $("send"),
  dlg: $("dlg"), dlgClose: $("dlgClose"), courseList: $("courseList"), matList: $("matList"), matHead: $("matHead"),
  newCourse: $("newCourse"), newName: $("newCourseName"), file: $("fileInput"), addBtn: $("addBtn"), dlgMsg: $("dlgMsg"),
  families: $("families"), familyList: $("familyList"),
  talk: $("talk"), paper: $("paper"), talkBtn: $("talkBtn"),
};

const state = { expanded: new Set(), treeKey: null, outlineOpen: localStorage.getItem("outline") !== "0", ready: false, streaming: false, history: [], contextRefs: [], courses: [], activeId: null, shownPdf: null, lectures: [], lecture: null, planning: false, busy: [], families: [], delivery: null, hasTalk: false, view: "material" };
const board = new Lecture(el.paper, el.talk, { katex });

const activeCourse = () => state.courses.find((c) => c.id === state.activeId) ?? null;
const activeMaterial = () => {
  const c = activeCourse();
  return c?.materials.find((m) => m.id === c.activeMaterial) ?? c?.materials[0] ?? null;
};

async function api(path, { method = "GET", json, body, headers } = {}) {
  const r = await fetch(path, {
    method,
    headers: { ...(json ? { "content-type": "application/json" } : {}), ...headers },
    body: json ? JSON.stringify(json) : body,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
}

/* The board's busy overlay can serve several jobs at once (an upload and a lecture plan). */
const BUSY_DEFAULT = el.busy.textContent;
function showBusy(text = BUSY_DEFAULT) {
  const job = { text };
  state.busy.push(job);
  el.busy.textContent = text;
  el.busy.hidden = false;
  return job;
}
function hideBusy(job) {
  state.busy = state.busy.filter((j) => j !== job);
  const last = state.busy.at(-1);
  el.busy.hidden = !last;
  el.busy.textContent = last?.text ?? BUSY_DEFAULT;
}

function setChatEnabled() {
  const on = state.ready && !state.streaming;
  el.input.disabled = !on;
  el.send.disabled = !on;
}

function showBanner(text) {
  el.banner.textContent = text;
  el.banner.hidden = !text;
}

function setDlgMsg(text, isErr = false) {
  el.dlgMsg.textContent = text;
  el.dlgMsg.className = isErr ? "err" : "";
}

async function loadStatus() {
  try {
    const r = await fetch("/api/status");
    const s = await r.json();
    if (!s.ok) throw new Error(s.error);
    state.ready = true;
    el.provider.textContent = s.provider;
    el.provider.className = "pill ok";
    showBanner("");
  } catch (e) {
    state.ready = false;
    el.provider.textContent = "no provider";
    el.provider.className = "pill err";
    showBanner(`LLM provider error: ${e.message}`);
  }
  setChatEnabled();
}

/* ---------- resizable panes ---------- */

const PANES = {
  tree: { key: "w-tree", cssVar: "--tree-w", def: 270, min: 180, split: el.splitTree },
  chat: { key: "w-chat", cssVar: "--chat-w", def: 400, min: 280, split: el.splitChat },
};
const MIN_BOARD = 320; // the board never shrinks below this
const SPLIT = 6;
const stacked = () => matchMedia("(max-width: 800px)").matches;
const widths = Object.fromEntries(
  Object.entries(PANES).map(([k, p]) => [k, Number(localStorage.getItem(p.key)) || p.def]),
);

/** Largest width `which` may take while the board keeps MIN_BOARD. */
function maxWidth(which) {
  const total = el.layout.clientWidth;
  const treeShown = !el.outline.hidden;
  if (which === "chat") return total - SPLIT - MIN_BOARD - (treeShown ? widths.tree + SPLIT : 0);
  return total - SPLIT - MIN_BOARD - (stacked() ? 0 : widths.chat + SPLIT);
}

function setWidth(which, px, save = false) {
  const p = PANES[which];
  widths[which] = Math.round(Math.max(p.min, Math.min(px, Math.max(p.min, maxWidth(which)))));
  document.documentElement.style.setProperty(p.cssVar, `${widths[which]}px`);
  p.split.setAttribute("aria-valuenow", String(widths[which]));
  if (save) localStorage.setItem(p.key, String(widths[which]));
}

/** Re-clamps both panes, e.g. after the window shrank or the tree was toggled. */
function applyWidths() {
  setWidth("chat", widths.chat);
  setWidth("tree", widths.tree);
}

for (const [which, p] of Object.entries(PANES)) {
  const dir = which === "chat" ? -1 : 1; // dragging right grows the tree, shrinks the chat
  p.split.setAttribute("aria-valuemin", String(p.min));
  p.split.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = widths[which];
    p.split.setPointerCapture(e.pointerId); // keeps events coming even over the PDF iframe
    p.split.classList.add("active");
    document.body.classList.add("dragging");
    const move = (ev) => setWidth(which, startW + dir * (ev.clientX - startX));
    const stop = () => {
      p.split.removeEventListener("pointermove", move);
      p.split.removeEventListener("pointerup", stop);
      p.split.removeEventListener("pointercancel", stop);
      p.split.classList.remove("active");
      document.body.classList.remove("dragging");
      setWidth(which, widths[which], true);
    };
    p.split.addEventListener("pointermove", move);
    p.split.addEventListener("pointerup", stop);
    p.split.addEventListener("pointercancel", stop);
  });
  p.split.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 80 : 20;
    if (e.key === "ArrowLeft") setWidth(which, widths[which] - dir * step, true);
    else if (e.key === "ArrowRight") setWidth(which, widths[which] + dir * step, true);
    else if (e.key === "Home") setWidth(which, p.def, true);
    else return;
    e.preventDefault();
  });
  p.split.addEventListener("dblclick", () => setWidth(which, p.def, true));
}
addEventListener("resize", applyWidths);

/* ---------- rendering ---------- */

/** Chapters of one textbook, grouped under their part headings. Each has a button that plans a lecture on it. */
function chapterNodes(outline, materialId) {
  const nodes = [];
  // Front and back matter (no chapter number) gets no Lecture button, unless nothing in the book is numbered.
  const numbered = outline.some((c) => c.number !== undefined);
  let part, list;
  for (const c of outline) {
    if (!list || c.part !== part) {
      part = c.part;
      if (part) {
        const h = document.createElement("h4");
        h.textContent = part;
        nodes.push(h);
      }
      list = document.createElement("ol");
      nodes.push(list);
    }
    const li = document.createElement("li");
    if (c.number === undefined) li.className = "front";
    const num = Object.assign(document.createElement("span"), { className: "num", textContent: c.number ?? "" });
    const t = Object.assign(document.createElement("span"), { className: "t", textContent: c.title });
    const pg = Object.assign(document.createElement("span"), { className: "pg", textContent: `p${c.startPage}` });
    pg.title = `Pages ${c.startPage}-${c.endPage}`;
    li.append(num, t, pg);
    if (c.number !== undefined || !numbered) {
      const lec = Object.assign(document.createElement("button"), { type: "button", className: "lec-btn", textContent: "Lecture" });
      lec.setAttribute("aria-label", `Lecture: ${c.title}`);
      lec.addEventListener("click", () => startLecture(materialId, c.id));
      li.append(lec);
    }
    list.append(li);
  }
  return nodes;
}

/** File tree: course > textbooks > chapters. The textbook on the board is open; others expand on click. */
function renderTree(c, m) {
  el.outlineBtn.hidden = !c;
  el.outlineBtn.setAttribute("aria-pressed", String(state.outlineOpen));
  el.outline.hidden = !(c && state.outlineOpen);
  el.splitTree.hidden = el.outline.hidden;
  applyWidths();
  if (el.outline.hidden) return;

  const key = (x) => `${c.id}/${x.id}`;
  if (m && state.treeKey !== key(m)) {
    state.treeKey = key(m); // a newly shown textbook opens itself once
    state.expanded.add(key(m));
  }

  const head = Object.assign(document.createElement("div"), { className: "tree-course", textContent: c.name });
  const books = document.createElement("ul");
  books.className = "tree";
  if (!c.materials.length) {
    books.append(Object.assign(document.createElement("li"), { className: "none", textContent: "No textbooks yet" }));
  }
  for (const x of c.materials) {
    const open = state.expanded.has(key(x));
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tree-book";
    b.textContent = x.file;
    b.title = x.file;
    b.setAttribute("aria-expanded", String(open));
    b.setAttribute("aria-current", String(x.id === m?.id));
    b.addEventListener("click", () => {
      if (x.id !== m?.id) {
        state.expanded.add(key(x));
        selectMaterial(x.id); // puts it on the board; render() redraws the tree
      } else {
        state.expanded.has(key(x)) ? state.expanded.delete(key(x)) : state.expanded.add(key(x));
        renderTree(c, m);
      }
    });
    li.append(b);
    if (open) {
      const kids = Object.assign(document.createElement("div"), { className: "tree-chapters" });
      kids.append(...chapterNodes(x.outline ?? [], x.id));
      li.append(kids);
    }
    books.append(li);
  }
  el.outline.replaceChildren(head, books, ...lectureNodes());
}

/** Saved lectures of the open course, newest first. */
function lectureNodes() {
  if (!state.lectures.length) return [];
  const h = Object.assign(document.createElement("h4"), { textContent: "Lectures" });
  const list = Object.assign(document.createElement("ul"), { className: "tree-lectures" });
  for (const l of state.lectures) {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "tree-lecture" });
    const t = Object.assign(document.createElement("span"), { className: "t", textContent: l.title });
    const pg = Object.assign(document.createElement("span"), { className: "pg", textContent: `p${l.source.startPage}` });
    b.title = `${l.source.chapterTitle} · ${l.source.material}`;
    b.setAttribute("aria-current", String(l.id === state.lecture?.id));
    b.addEventListener("click", () => openLecture(l.id));
    b.append(t, pg);
    const li = document.createElement("li");
    li.append(b);
    list.append(li);
  }
  return [h, list];
}

el.outlineBtn.addEventListener("click", () => {
  state.outlineOpen = !state.outlineOpen;
  localStorage.setItem("outline", state.outlineOpen ? "1" : "0");
  renderTree(activeCourse(), activeMaterial());
});

function renderBoard() {
  const c = activeCourse();
  const m = activeMaterial();
  renderTree(c, m);
  el.courseBtn.textContent = c ? `Course: ${c.name}` : "Select course";

  el.matSelect.replaceChildren(
    ...(c?.materials ?? []).map((x) => {
      const o = document.createElement("option");
      o.value = x.id;
      o.textContent = x.file;
      o.selected = x.id === m?.id;
      return o;
    }),
  );
  el.matSelect.hidden = (c?.materials.length ?? 0) < 2;
  el.name.textContent = m ? `${m.pages} pages · ${m.chapters} sections` : "";

  // A /lecture written on the board takes the surface while "Board" is pressed.
  el.talkBtn.hidden = !state.hasTalk;
  el.talkBtn.setAttribute("aria-pressed", String(state.view === "talk"));
  const talking = state.hasTalk && state.view === "talk";
  el.talk.hidden = !talking;
  if (talking) {
    el.lecture.hidden = true;
    el.empty.hidden = true;
    el.pdf.hidden = true;
    return;
  }

  // An open lecture covers the board; the PDF stays loaded underneath for "Back to PDF".
  const lec = c && state.lecture?.courseId === c.id ? state.lecture : null;
  el.lecture.hidden = !lec;
  if (lec) {
    el.empty.hidden = true;
    el.pdf.hidden = true;
    renderLecture(lec);
    return;
  }

  const key = m?.hasPdf ? `${c.id}/${m.id}` : null;
  if (key) {
    el.empty.hidden = true;
    el.pdf.hidden = false;
    if (state.shownPdf !== key) {
      el.pdf.src = `/api/courses/${encodeURIComponent(c.id)}/materials/${encodeURIComponent(m.id)}/pdf`;
      state.shownPdf = key;
    }
    return;
  }
  state.shownPdf = null;
  el.pdf.hidden = true;
  el.pdf.removeAttribute("src");
  el.empty.hidden = false;
  if (!c) {
    el.emptyTitle.textContent = "Create a course to begin";
    el.emptyHint.textContent = "Use Select course";
  } else if (!m) {
    el.emptyTitle.textContent = `${c.name} has no material yet`;
    el.emptyHint.textContent = "Drop a PDF here, or use Select course → Add PDF";
  } else {
    el.emptyTitle.textContent = m.file;
    el.emptyHint.textContent = "Original PDF not stored. Chat still uses its text. Add it again to view it here.";
  }
}

/** The plan as a numbered list of segments; the current one is highlighted and a click moves to another. */
function renderLecture(lec) {
  el.lecTitle.textContent = lec.title;
  const s = lec.source;
  el.lecSource.textContent = `${s.chapterTitle} · ${s.material} · p${s.startPage}-${s.endPage}`;
  el.segments.replaceChildren(
    ...lec.segments.map((seg, i) => {
      const li = document.createElement("li");
      const b = Object.assign(document.createElement("button"), { type: "button", className: "segment" });
      b.setAttribute("aria-current", String(seg.id === lec.current));
      b.dataset.id = seg.id;
      const num = Object.assign(document.createElement("span"), { className: "seg-num", textContent: String(i + 1) });
      const body = Object.assign(document.createElement("div"), { className: "seg-body" });
      const head = Object.assign(document.createElement("div"), { className: "seg-head" });
      const title = Object.assign(document.createElement("strong"), { textContent: seg.title });
      const pages = seg.pages.start === seg.pages.end ? `p${seg.pages.start}` : `p${seg.pages.start}-${seg.pages.end}`;
      head.append(title, Object.assign(document.createElement("span"), { className: "pg", textContent: pages }));
      // renderMarkdown escapes raw HTML, so model text is safe in innerHTML.
      const goal = Object.assign(document.createElement("div"), { className: "seg-goal md" });
      goal.innerHTML = renderPlain(seg.goal);
      body.append(head, goal);
      if (seg.board.length) {
        const board = Object.assign(document.createElement("div"), { className: "seg-board md" });
        board.innerHTML = renderPlain(seg.board.map((x) => `- ${x.replace(/\n/g, " ")}`).join("\n"));
        body.append(board);
      }
      b.append(num, body);
      b.addEventListener("click", () => moveToSegment(seg.id));
      li.append(b);
      if (seg.id === lec.current) li.append(livePanel(lec, i));
      return li;
    }),
  );
  paintLive();
}

/* ---------- teaching a segment ---------- */

/** Controls, blocks and status for the current segment. paintLive() fills them in. */
function livePanel(lec, i) {
  const panel = Object.assign(document.createElement("div"), { className: "seg-live", id: "segLive" });
  const controls = Object.assign(document.createElement("div"), { className: "seg-controls" });
  const btn = (id, text, onClick, cls = "btn") => {
    const b = Object.assign(document.createElement("button"), { type: "button", className: cls, id, textContent: text });
    b.addEventListener("click", onClick);
    return b;
  };
  const sid = lec.segments[i].id;
  const next = lec.segments[i + 1];
  controls.append(
    btn("segPlay", "Teach", () => (isStreaming(lec.id, sid) ? pauseDelivery() : deliver(sid)), "btn primary"),
    btn("segRedo", "Re-teach", () => deliver(sid)),
  );
  if (next) controls.append(btn("segNext", "Next segment", () => nextSegment(next.id)));
  controls.append(Object.assign(document.createElement("span"), { className: "seg-status", id: "segStatus" }));
  const blocks = Object.assign(document.createElement("div"), { className: "seg-blocks", id: "segBlocks" });
  blocks.setAttribute("aria-live", "polite");
  panel.append(controls, blocks);
  return panel;
}

const isStreaming = (lectureId, sid) => {
  const d = state.delivery;
  return !!d && d.lectureId === lectureId && d.sid === sid && d.status === "streaming";
};

/** Blocks to show for a segment: the teaching in progress (or paused), else the saved one. */
function shownDelivery(lec, sid) {
  const d = state.delivery;
  if (d && d.lectureId === lec.id && d.sid === sid) return { ...d, src: d };
  const saved = lec.delivered?.[sid];
  return saved ? { blocks: saved.blocks, live: null, status: "saved", src: saved } : null;
}

function blockNode(kind, text, fresh) {
  const div = document.createElement("div");
  div.className = `blk-${kind} md${fresh ? " blk-new" : ""}`;
  // renderPlain escapes raw HTML and drops links, so model text is safe in innerHTML.
  div.innerHTML = renderPlain(text);
  return div;
}

let liveFrame = 0;
function scheduleLive() {
  if (!liveFrame) liveFrame = requestAnimationFrame(() => { liveFrame = 0; paintLive(); });
}

function paintLive() {
  const lec = state.lecture;
  const blocksEl = $("segBlocks");
  if (!lec || !blocksEl) return;
  const sid = lec.current;
  const shown = shownDelivery(lec, sid);
  const streaming = isStreaming(lec.id, sid);
  const nearBottom = el.lecture.scrollHeight - el.lecture.scrollTop - el.lecture.clientHeight < 80;

  // #segBlocks is a live region: keep finished blocks and only append new ones, so a screen
  // reader reads each block once. Start over only when the shown teaching changes.
  const blocks = shown?.blocks ?? [];
  const src = shown?.src ?? null;
  let animate = streaming; // only blocks finished while you watch get the entrance animation
  if (blocksEl._src !== src || (blocksEl._count ?? 0) > blocks.length) {
    blocksEl.replaceChildren();
    blocksEl._src = src;
    blocksEl._count = 0;
    animate = false;
  }
  blocksEl._live?.remove();
  blocksEl._live = null;
  for (let i = blocksEl._count; i < blocks.length; i++) blocksEl.append(blockNode(blocks[i].kind, blocks[i].text, animate));
  blocksEl._count = blocks.length;
  const live = shown?.live;
  if (live) {
    // The block being written is hidden from screen readers until it is finished.
    const node = live.kind === "say"
      ? blockNode("say", live.text, false)
      : Object.assign(document.createElement("div"), { className: "blk-writing", textContent: live.kind === "check" ? "Writing a question…" : "Writing on the board…" });
    node.setAttribute("aria-hidden", "true");
    blocksEl.append(node);
    blocksEl._live = node;
  }

  const play = $("segPlay");
  const redo = $("segRedo");
  const status = $("segStatus");
  const focused = document.activeElement;
  play.textContent = streaming ? "Pause" : shown?.status === "paused" ? "Resume" : "Teach";
  play.hidden = !streaming && shown?.status === "saved";
  redo.hidden = streaming || shown?.status !== "saved";
  status.classList.toggle("err", shown?.status === "error");
  status.textContent =
    streaming ? "Teaching…" :
    shown?.status === "paused" ? "Paused. Resume starts this segment again." :
    shown?.status === "error" ? `Could not teach this segment: ${shown.error}` : "";
  // Keep keyboard focus when the button it is on hides.
  if (focused === play && play.hidden && !redo.hidden) redo.focus();
  else if (focused === redo && redo.hidden && !play.hidden) play.focus();
  if (nearBottom && streaming) el.lecture.scrollTop = el.lecture.scrollHeight;
}

/** Stops any teaching in progress; what it wrote so far is discarded. */
function stopDelivery() {
  state.delivery?.ac.abort();
  state.delivery = null;
}

function pauseDelivery() {
  const d = state.delivery;
  if (!d || d.status !== "streaming") return;
  d.status = "paused";
  d.ac.abort();
  paintLive();
}

async function nextSegment(id) {
  await moveToSegment(id);
  const lec = state.lecture;
  if (lec?.current === id && !lec.delivered?.[id]) deliver(id);
}

/** Streams the teaching of one segment of the open lecture onto the board. */
async function deliver(sid) {
  const lec = state.lecture;
  if (!lec) return;
  if (!state.ready) return showBanner("No LLM provider is configured.");
  stopDelivery();
  const d = { lectureId: lec.id, sid, blocks: [], live: null, status: "streaming", error: "", ac: new AbortController() };
  state.delivery = d;
  paintLive();
  try {
    const url = `${lecturesUrl(lec.courseId)}/${encodeURIComponent(lec.id)}/segments/${encodeURIComponent(sid)}/deliver`;
    const r = await fetch(url, { method: "POST", signal: d.ac.signal });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const evt = JSON.parse(line);
        if (evt.t === "start") d.live = { kind: evt.kind, text: "" };
        else if (evt.t === "delta" && d.live) d.live.text += evt.text;
        else if (evt.t === "end") { d.blocks.push(evt.block); d.live = null; }
        else if (evt.t === "done") {
          if (state.lecture?.id === lec.id) state.lecture.delivered = { ...state.lecture.delivered, [sid]: evt.delivery };
          // The saved blocks are the ones already on screen: keep them rather than repaint.
          const shownEl = $("segBlocks");
          if (shownEl?._src === d) shownEl._src = evt.delivery;
          if (state.delivery === d) state.delivery = null;
        } else if (evt.t === "error") throw new Error(evt.message);
        if (state.delivery === d) scheduleLive();
      }
    }
    if (state.delivery === d) throw new Error("The connection closed before the segment was finished");
  } catch (e) {
    if (state.delivery !== d || d.ac.signal.aborted) return; // paused or replaced
    d.status = "error";
    d.error = e.message;
    d.live = null;
  }
  if (liveFrame) { cancelAnimationFrame(liveFrame); liveFrame = 0; }
  paintLive();
}

function item(text, sub, current, onClick) {
  const li = document.createElement("li");
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  if (sub) {
    const s = document.createElement("span");
    s.className = "sub";
    s.textContent = sub;
    b.append(s);
  }
  b.setAttribute("aria-current", String(current));
  b.addEventListener("click", onClick);
  li.append(b);
  return li;
}

function none(text) {
  const li = document.createElement("li");
  li.className = "none";
  li.textContent = text;
  return li;
}

function renderDialog() {
  const c = activeCourse();
  el.courseList.replaceChildren(
    ...(state.courses.length
      ? state.courses.map((x) =>
          item(x.name, `${x.materials.length} PDF${x.materials.length === 1 ? "" : "s"}`, x.id === state.activeId, () => selectCourse(x.id)),
        )
      : [none("No courses yet. Create one below.")]),
  );
  el.matHead.textContent = c ? `Materials in ${c.name}` : "Materials";
  el.matList.replaceChildren(
    ...(c
      ? c.materials.length
        ? c.materials.map((m) => item(m.file, `${m.pages} pages · ${m.chapters} sections`, m.id === activeMaterial()?.id, () => selectMaterial(m.id)))
        : [none("No PDFs yet.")]
      : [none("Select or create a course first.")]),
  );
  el.addBtn.setAttribute("aria-disabled", String(!c));

  el.families.hidden = !c || !state.families.length;
  el.familyList.replaceChildren(
    ...(c ? state.families : []).map((f) => {
      const label = document.createElement("label");
      const box = Object.assign(document.createElement("input"), { type: "checkbox", value: f.id, checked: (c.families ?? []).includes(f.id) });
      box.addEventListener("change", () => setFamilies(c.id));
      label.append(box, document.createTextNode(f.label));
      return label;
    }),
  );
}

// One save at a time. Clicks made during a save collapse into the newest set, sent next,
// so the last click is what the server keeps.
let familiesBusy = false;
let familiesNext = null;
async function setFamilies(courseId) {
  familiesNext = { courseId, families: [...el.familyList.querySelectorAll("input:checked")].map((x) => x.value) };
  if (familiesBusy) return;
  familiesBusy = true;
  try {
    while (familiesNext) {
      const job = familiesNext;
      familiesNext = null;
      await saveFamilies(job.courseId, job.families);
    }
  } finally {
    familiesBusy = false;
  }
}

async function saveFamilies(courseId, families) {
  try {
    const { course } = await api(`/api/courses/${encodeURIComponent(courseId)}`, { method: "PATCH", json: { families } });
    state.courses = state.courses.map((x) => (x.id === course.id ? course : x));
    if (!familiesNext) setDlgMsg("Teaching style saved. It applies to segments taught from now on.");
  } catch (e) {
    setDlgMsg(e.message, true);
    if (!familiesNext) renderDialog(); // a newer click is waiting to be sent: keep its boxes
  }
}

function render() {
  renderBoard();
  renderDialog();
}

/* ---------- actions ---------- */

async function refresh() {
  const { courses, active, families } = await api("/api/courses");
  state.families = families ?? [];
  state.courses = courses;
  state.activeId = active;
  render();
  await loadLectures();
}

/* ---------- lectures ---------- */

const lecturesUrl = (courseId) => `/api/courses/${encodeURIComponent(courseId)}/lectures`;

/** Loads the open course's saved lectures into the file tree. */
async function loadLectures() {
  const id = state.activeId;
  if (!id) {
    state.lectures = [];
    return render();
  }
  try {
    const { lectures } = await api(lecturesUrl(id));
    if (state.activeId !== id) return; // the course changed while loading
    state.lectures = lectures;
  } catch (e) {
    state.lectures = [];
    showBanner(`Could not load lectures: ${e.message}`);
  }
  render();
}

async function startLecture(materialId, chapterId) {
  const c = activeCourse();
  if (!c || !state.ready) return showBanner(state.ready ? "Select a course first." : "No LLM provider is configured.");
  if (state.planning) return; // one plan at a time: each is a long model call
  state.planning = true;
  const job = showBusy("Planning lecture…");
  try {
    const { lecture } = await api(lecturesUrl(c.id), { method: "POST", json: { ref: `${materialId}:${chapterId}` } });
    showBanner("");
    // Open it only if the student is still in that course; it is saved either way.
    if (state.activeId === c.id) {
      stopDelivery();
      state.view = "material";
      state.lecture = lecture;
      await loadLectures();
    }
  } catch (e) {
    showBanner(`Could not plan the lecture: ${e.message}`);
  } finally {
    state.planning = false;
    hideBusy(job);
  }
}

async function openLecture(id) {
  const c = activeCourse();
  if (!c) return;
  try {
    const { lecture } = await api(`${lecturesUrl(c.id)}/${encodeURIComponent(id)}`);
    stopDelivery();
    state.view = "material";
    state.lecture = lecture;
    render();
  } catch (e) {
    showBanner(`Could not open the lecture: ${e.message}`);
  }
}

async function moveToSegment(segmentId) {
  const lec = state.lecture;
  if (!lec || lec.current === segmentId) return;
  stopDelivery();
  try {
    const { lecture } = await api(`${lecturesUrl(lec.courseId)}/${encodeURIComponent(lec.id)}`, {
      method: "PATCH",
      json: { current: segmentId },
    });
    if (state.lecture?.id === lecture.id) state.lecture = lecture;
    // Teach may have been pressed on the old segment while this move was in flight.
    if (state.delivery && state.delivery.sid !== state.lecture?.current) stopDelivery();
    render();
    // render() rebuilt the list, so put keyboard focus back on the segment just chosen.
    el.segments.querySelector(`[data-id="${CSS.escape(segmentId)}"]`)?.focus();
  } catch (e) {
    showBanner(`Could not move to that segment: ${e.message}`);
    paintLive();
  }
}

el.lecBack.addEventListener("click", () => {
  stopDelivery();
  state.lecture = null;
  render();
});

function resetChatContext() {
  state.contextRefs = [];
}

async function selectCourse(id) {
  try {
    const { courses, active } = await api("/api/courses/select", { method: "POST", json: { id } });
    if (active !== state.activeId) {
      stopDelivery();
      state.lecture = null;
    }
    state.courses = courses;
    state.activeId = active;
    state.lectures = [];
    resetChatContext();
    setDlgMsg("");
    render();
    await loadLectures();
  } catch (e) {
    setDlgMsg(e.message, true);
  }
}

async function selectMaterial(id) {
  const c = activeCourse();
  if (!c) return;
  try {
    const { course } = await api(`/api/courses/${encodeURIComponent(c.id)}/materials/${encodeURIComponent(id)}/select`, { method: "POST" });
    state.courses = state.courses.map((x) => (x.id === course.id ? course : x));
    stopDelivery();
    state.lecture = null; // show the chosen textbook, not the open lecture
    resetChatContext();
    render();
  } catch (e) {
    setDlgMsg(e.message, true);
  }
}

async function createCourse(name) {
  try {
    const { course } = await api("/api/courses", { method: "POST", json: { name } });
    stopDelivery();
    state.lecture = null; // the new course becomes the active one
    await refresh();
    state.activeId = course.id;
    resetChatContext();
    render();
    el.newName.value = "";
    setDlgMsg(`Created "${course.name}". Add a PDF to it.`);
  } catch (e) {
    setDlgMsg(e.message, true);
  }
}

async function upload(file) {
  const c = activeCourse();
  if (!file) return;
  if (!c) {
    openDialog();
    return setDlgMsg("Create or select a course first.", true);
  }
  if (!/\.pdf$/i.test(file.name)) {
    showBanner("Only PDF files can be uploaded.");
    return setDlgMsg("Only PDF files can be uploaded.", true);
  }
  const job = showBusy();
  setDlgMsg(`Splitting ${file.name} into chapters…`);
  try {
    const { course } = await api(`/api/courses/${encodeURIComponent(c.id)}/materials`, {
      method: "POST",
      headers: { "x-filename": encodeURIComponent(file.name) },
      body: file,
    });
    state.courses = state.courses.map((x) => (x.id === course.id ? course : x));
    stopDelivery();
    state.lecture = null; // show the new textbook
    resetChatContext();
    render();
    setDlgMsg(`Added ${file.name}.`);
    if (state.ready) showBanner("");
  } catch (e) {
    setDlgMsg(`Upload failed: ${e.message}`, true);
    showBanner(`Upload failed: ${e.message}`);
  } finally {
    hideBusy(job);
    el.file.value = "";
  }
}

function openDialog() {
  setDlgMsg("");
  renderDialog();
  if (!el.dlg.open) el.dlg.showModal();
}

el.courseBtn.addEventListener("click", openDialog);
el.dlgClose.addEventListener("click", () => el.dlg.close());
el.newCourse.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = el.newName.value.trim();
  if (name) createCourse(name);
});
el.file.addEventListener("change", () => upload(el.file.files[0]));
el.matSelect.addEventListener("change", () => selectMaterial(el.matSelect.value));
for (const t of ["dragenter", "dragover"]) el.surface.addEventListener(t, (e) => { e.preventDefault(); el.surface.classList.add("drag"); });
for (const t of ["dragleave", "drop"]) el.surface.addEventListener(t, (e) => { e.preventDefault(); el.surface.classList.remove("drag"); });
el.surface.addEventListener("drop", (e) => upload(e.dataTransfer.files[0]));

el.talkBtn.addEventListener("click", () => {
  state.view = state.view === "talk" ? "material" : "talk";
  renderBoard();
});

/** Reads the NDJSON body of a streaming POST and calls onEvent for each line. */
async function readEvents(r, onEvent) {
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += value;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
}

/* ---------- chat ---------- */

function addMessage(role, text = "") {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text;
  el.messages.append(div);
  el.messages.scrollTop = el.messages.scrollHeight;
  return div;
}

async function sendMessage(text) {
  state.history.push({ role: "user", content: text });
  addMessage("user", text);
  const bubble = addMessage("assistant md");
  state.streaming = true;
  setChatEnabled();
  let answer = "";
  // Re-render the whole reply at most once per frame; renderMarkdown escapes raw HTML.
  let frame = 0;
  const paint = () => {
    frame = 0;
    bubble.innerHTML = renderMarkdown(answer);
    el.messages.scrollTop = el.messages.scrollHeight;
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
  try {
    const r = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: state.history, courseId: state.activeId, contextRefs: state.contextRefs }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);

    const ctx = decodeURIComponent(r.headers.get("x-context") || "");
    const refs = (r.headers.get("x-context-refs") || "").split(",").filter(Boolean);
    if (refs.length) state.contextRefs = refs;
    if (ctx) {
      const note = document.createElement("div");
      note.className = "ctx";
      note.textContent = `Using: ${ctx}`;
      bubble.after(note);
    }

    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const evt = JSON.parse(line);
        if (evt.t === "delta") { answer += evt.text; schedule(); }
        else if (evt.t === "error") throw new Error(evt.message);
        el.messages.scrollTop = el.messages.scrollHeight;
      }
    }
    if (answer) state.history.push({ role: "assistant", content: answer });
    else bubble.remove();
  } catch (e) {
    if (answer) state.history.push({ role: "assistant", content: answer });
    const err = addMessage("assistant error", `Error: ${e.message}`);
    if (!answer) bubble.remove();
    err.scrollIntoView();
  } finally {
    if (frame) { cancelAnimationFrame(frame); paint(); }
    state.streaming = false;
    setChatEnabled();
    el.input.focus();
  }
}

/** /lecture <topic>: the model writes a lecture that the board plays back block by block. */
async function runLecture(topic) {
  addMessage("user", `/lecture ${topic}`);
  const status = addMessage("assistant", "Preparing the lecture…");
  state.streaming = true;
  setChatEnabled();
  let blocks = 0;
  try {
    const r = await fetch("/api/lecture", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: topic, courseId: state.activeId }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    const ctx = decodeURIComponent(r.headers.get("x-context") || "");
    status.textContent = ctx ? `Writing the lecture on the board. Using: ${ctx}` : "Writing the lecture on the board.";

    board.start();
    state.hasTalk = true;
    state.view = "talk";
    renderBoard();
    await readEvents(r, (evt) => {
      if (evt.t === "block") { blocks++; board.add(evt.block); }
      else if (evt.t === "warning") addMessage("assistant error", evt.message);
      else if (evt.t === "error") throw new Error(evt.message);
    });
    if (!blocks) throw new Error("The model returned no lecture content. Try again.");
  } catch (e) {
    status.remove();
    addMessage("assistant error", `Error: ${e.message}`);
  } finally {
    board.close();
    state.streaming = false;
    setChatEnabled();
    el.input.focus();
  }
}

function command(text) {
  const m = /^\/(\w+)\s*([\s\S]*)$/.exec(text);
  const name = m[1].toLowerCase();
  if (name === "lecture") {
    if (m[2].trim()) return runLecture(m[2].trim());
    addMessage("user", text);
    return addMessage("assistant error", "Say what to lecture on, e.g. /lecture chapter 7 of the textbook");
  }
  addMessage("user", text);
  addMessage("assistant error", `Unknown command /${name}. Available: /lecture <topic>`);
}

el.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = el.input.value.trim();
  if (!text || !state.ready || state.streaming) return;
  el.input.value = "";
  if (/^\/\w/.test(text)) command(text);
  else sendMessage(text);
});
el.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); el.form.requestSubmit(); }
});

applyWidths();
await loadStatus();
try {
  await refresh();
} catch (e) {
  showBanner(`Could not load courses: ${e.message}`);
}
