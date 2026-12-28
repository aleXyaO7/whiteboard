import katex from "/vendor/katex.mjs";
import MarkdownIt from "/vendor/markdown-it.mjs";
import { createRenderer } from "/render.js";
import { Lecture, pauseChip } from "/lecture.js";
import { Whiteboard } from "/whiteboard.js";
import { correctRuns, liveCorrect, toMarkdown } from "/latex-input.js";

const renderMarkdown = createRenderer({ MarkdownIt, katex });
// Math fonts load lazily, the first time a formula is shown: that swap is what flashes. Fetch them up front.
for (const f of ["normal 1em KaTeX_Main", "italic 1em KaTeX_Main", "bold 1em KaTeX_Main", "italic 1em KaTeX_Math", "1em KaTeX_Size1", "1em KaTeX_Size2", "1em KaTeX_Size3", "1em KaTeX_Size4", "1em KaTeX_AMS", "1em KaTeX_Caligraphic"]) document.fonts?.load(f).catch(() => {});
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
  dlg: $("dlg"), dlgClose: $("dlgClose"), courseList: $("courseList"), matList: $("matList"), matHead: $("matHead"), lecList: $("lecList"), lecHead: $("lecHead"),
  newCourse: $("newCourse"), newName: $("newCourseName"), file: $("fileInput"), addBtn: $("addBtn"), dlgMsg: $("dlgMsg"),
  families: $("families"), familyList: $("familyList"),
  talk: $("talk"), paper: $("paper"), talkBtn: $("talkBtn"),
  wb: $("wb"), wbWrap: $("wbWrap"), wbPaper: $("wbPaper"), wbEditor: $("wbEditor"), wbInput: $("wbInput"), wbPreview: $("wbPreview"), wbCancel: $("wbCancel"), wbAdd: $("wbAdd"),
  speed: $("speed"), trPane: $("trPane"), trClose: $("trClose"), chatPane: $("chatPane"), chatClose: $("chatClose"), side: $("side"), splitSide: $("splitSide"), trTab: $("trTab"), chatTab: $("chatTab"), transcript: $("transcript"), segPlay: $("segPlay"), segRedo: $("segRedo"), segReplay: $("segReplay"), segRegen: $("segRegen"), talkRegen: $("talkRegen"), segNext: $("segNext"), segStatus: $("segStatus"), autoNext: $("autoNext"),
};

const state = { expanded: new Set(), treeKey: null, outlineOpen: localStorage.getItem("outline") !== "0", ready: false, streaming: false, history: [], contextRefs: [], courses: [], activeId: null, shownPdf: null, lectures: [], lecture: null, liveId: null, planning: false, busy: [], families: [], teach: null, boardSeg: null, wbTop: 0, hasTalk: false, view: "material" };
const board = new Lecture(el.paper, el.talk, { katex });
pauseChip(board, el.surface);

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
  tree: { key: "w-tree", cssVar: "--tree-w", def: 270, min: 120, split: el.splitTree },
  chat: { key: "w-chat", cssVar: "--chat-w", def: 400, min: 220, split: el.splitChat },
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
  const rail = parseFloat(getComputedStyle(el.layout).getPropertyValue("--rail")) || 30;
  const rails = stacked() ? rail : rail * 2;
  const chatShown = !stacked() && !el.side.classList.contains("off");
  if (which === "chat") return total - rails - SPLIT - MIN_BOARD - (treeShown ? widths.tree + SPLIT : 0);
  return total - rails - SPLIT - MIN_BOARD - (chatShown ? widths.chat + SPLIT : 0);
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
addEventListener("resize", () => { applyWidths(); applyHeight(); });

/* ---------- right column: hide either window, drag the line between them ---------- */

const hidden = { tr: localStorage.getItem("hide-tr") === "1", chat: localStorage.getItem("hide-chat") === "1" };
const SIDE_MIN = 90; // shortest a window may get while both are shown
let trH = Number(localStorage.getItem("h-tr")) || 240;

function applyHeight(save = false) {
  const both = !hidden.tr && !hidden.chat;
  el.trPane.style.flex = both ? `0 0 ${trH}px` : "";
  if (!both) return;
  const room = el.side.clientHeight - SPLIT;
  if (room <= 0) return;
  trH = Math.round(Math.max(SIDE_MIN, Math.min(trH, room - SIDE_MIN)));
  el.trPane.style.flex = `0 0 ${trH}px`;
  el.splitSide.setAttribute("aria-valuenow", String(trH));
  if (save) localStorage.setItem("h-tr", String(trH));
}

function paintSide() {
  for (const [key, pane, tab] of [["tr", el.trPane, el.trTab], ["chat", el.chatPane, el.chatTab]]) {
    pane.classList.toggle("off", hidden[key]);
    tab.setAttribute("aria-pressed", String(!hidden[key]));
    localStorage.setItem(`hide-${key}`, hidden[key] ? "1" : "0");
  }
  const none = hidden.tr && hidden.chat;
  el.side.classList.toggle("off", none);
  el.splitChat.classList.toggle("off", none);
  el.layout.classList.toggle("no-right", none);
  el.splitSide.classList.toggle("off", hidden.tr || hidden.chat);
  el.trPane.classList.toggle("top", !hidden.tr);
  el.chatPane.classList.toggle("top", hidden.tr && !hidden.chat);
  applyHeight();
  applyWidths();
}
for (const [key, ...btns] of [["tr", el.trClose, el.trTab], ["chat", el.chatClose, el.chatTab]]) {
  for (const b of btns) b.addEventListener("click", () => {
    hidden[key] = b === el.trClose || b === el.chatClose ? true : !hidden[key];
    paintSide();
  });
}
el.splitSide.setAttribute("aria-valuemin", String(SIDE_MIN));
el.splitSide.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  const startY = e.clientY, startH = trH;
  el.splitSide.setPointerCapture(e.pointerId);
  el.splitSide.classList.add("active");
  document.body.classList.add("dragging-row");
  const move = (ev) => { trH = startH + ev.clientY - startY; applyHeight(); };
  const stop = () => {
    el.splitSide.removeEventListener("pointermove", move);
    el.splitSide.removeEventListener("pointerup", stop);
    el.splitSide.removeEventListener("pointercancel", stop);
    el.splitSide.classList.remove("active");
    document.body.classList.remove("dragging-row");
    applyHeight(true);
  };
  el.splitSide.addEventListener("pointermove", move);
  el.splitSide.addEventListener("pointerup", stop);
  el.splitSide.addEventListener("pointercancel", stop);
});
el.splitSide.addEventListener("keydown", (e) => {
  const step = e.shiftKey ? 80 : 20;
  if (e.key === "ArrowUp") trH -= step;
  else if (e.key === "ArrowDown") trH += step;
  else if (e.key === "Home") trH = 240;
  else return;
  e.preventDefault();
  applyHeight(true);
});
el.splitSide.addEventListener("dblclick", () => { trH = 240; applyHeight(true); });
paintSide();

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
  el.outlineBtn.disabled = !c;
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

/** How a saved lecture is named in lists: the chapter it teaches, or what was asked of /lecture. */
const lectureName = (l) => l.source.chapterTitle || l.title;
function lectureDetail(l) {
  if (l.live) return `/lecture \u00B7 ${l.title}`;
  const pages = l.source.startPage === l.source.endPage ? `p${l.source.startPage}` : `pp. ${l.source.startPage}\u2013${l.source.endPage}`;
  return `${l.source.material.replace(/\.pdf$/i, "")} \u00B7 ${pages}`;
}

/** The "Generated lectures" folder: every lecture made for this course, newest first. Click one to play it back. */
function lectureNodes() {
  if (!state.lectures.length) return [];
  const open = localStorage.getItem("gen-open") !== "0";
  const h = document.createElement("h4");
  const fold = Object.assign(document.createElement("button"), { type: "button", className: "tree-folder", textContent: `${open ? "\u25BE" : "\u25B8"} Generated lectures (${state.lectures.length})` });
  fold.setAttribute("aria-expanded", String(open));
  fold.addEventListener("click", () => {
    localStorage.setItem("gen-open", open ? "0" : "1");
    renderTree(activeCourse(), activeMaterial());
  });
  h.append(fold);
  if (!open) return [h];
  const list = Object.assign(document.createElement("ul"), { className: "tree-lectures" });
  for (const l of state.lectures) {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "tree-lecture" });
    const t = Object.assign(document.createElement("span"), { className: "t", textContent: lectureName(l) });
    const pg = Object.assign(document.createElement("span"), { className: "pg", textContent: l.live ? "" : `p${l.source.startPage}` });
    b.title = `${lectureName(l)}\n${lectureDetail(l)}`;
    b.setAttribute("aria-current", String(l.id === (state.lecture?.id ?? state.liveId)));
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
  el.talkRegen.hidden = !(state.hasTalk && state.view === "talk" && state.liveId && state.lectures.some((l) => l.id === state.liveId));
  el.talkBtn.setAttribute("aria-pressed", String(state.view === "talk"));
  const talking = state.hasTalk && state.view === "talk";
  el.talk.hidden = !talking;
  if (talking) {
    if (!el.lecture.hidden) state.wbTop = el.wb.scrollTop;
    el.lecture.hidden = true;
    wb.pause("away");
    el.empty.hidden = true;
    el.pdf.hidden = true;
    return;
  }

  // An open lecture covers the board; the PDF stays loaded underneath for "Back to PDF".
  const lec = c && state.lecture?.courseId === c.id ? state.lecture : null;
  // A hidden element forgets its scroll position, so keep it across Back to PDF and return.
  if (!el.lecture.hidden) state.wbTop = el.wb.scrollTop;
  const reopened = !!lec && el.lecture.hidden;
  el.lecture.hidden = !lec;
  if (reopened) { el.wb.scrollTop = state.wbTop; wb.expected = el.wb.scrollTop; }
  // Writing happens only while the student can see it.
  if (lec) wb.resume("away"); else wb.pause("away");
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
      return li;
    }),
  );
  paintControls();
}

/* ---------- the whiteboard: teaching a segment ---------- */

const wb = new Whiteboard(el.wbPaper, el.wb, {
  transcript: el.transcript,
  katex,
  render: renderPlain,
  onWritten: (block) => state.teach?.written.push(block),
  onTap: () => openEditor(),
  onState: () => { paintControls(); maybeFinished(); },
  onPause: () => paintControls(), // the chip's Resume changes the pause state too
});
pauseChip(wb, el.wbWrap);

const segIndex = (lec, id) => lec.segments.findIndex((x) => x.id === id);
const segHeading = (lec, i) => `${i + 1}. ${lec.segments[i].title}`;

/**
 * What the board shows for the open lecture: every earlier taught segment and the current one,
 * already written. `skipCurrent` leaves the current segment off, because it is about to be taught.
 */
function syncBoard({ skipCurrent = false } = {}) {
  stopTeaching();
  wb.start();
  closeEditor();
  const lec = state.lecture;
  state.teach = null;
  if (!lec) return;
  const cur = segIndex(lec, lec.current);
  let shown = null;
  for (let i = 0; i <= cur; i++) {
    const d = lec.delivered?.[lec.segments[i].id];
    if (!d || (skipCurrent && i === cur)) continue;
    wb.addNow({ kind: "heading", text: segHeading(lec, i) });
    for (const b of d.blocks) wb.addNow(b);
    if (i === cur) shown = d;
  }
  state.boardSeg = shown ? lec.current : null;
  state.teach = { lectureId: lec.id, sid: lec.current, written: shown ? [...shown.blocks] : [], status: shown ? "saved" : "idle", ac: null, error: "", finished: !!shown };
  paintControls();
}

/** Stops the stream in progress and any writing. What was already written stays on the board. */
function stopTeaching() {
  const t = state.teach;
  t?.ac?.abort();
  if (t && t.status === "streaming") t.status = "stopped";
  wb.streaming = false;
  wb.stop();
}

/** Stops everything for good: used when leaving the lecture or the course. */
function stopDelivery() {
  stopTeaching();
  state.teach = null;
}

function paintControls() {
  const lec = state.lecture;
  const t = state.teach;
  if (!lec || !el.segPlay) return;
  const i = segIndex(lec, lec.current);
  const next = lec.segments[i + 1];
  const streaming = t?.status === "streaming";
  const writing = wb.busy;
  const live = streaming || writing;
  const userPaused = wb.reasons.has("user");
  el.segPlay.hidden = !live && t?.status === "saved";
  const [icon, label] = live ? (userPaused ? ["\u25B6", "Play"] : ["\u23F8", "Pause"]) : ["\u25B6", "Teach"];
  el.segPlay.textContent = `${icon} ${label}`;
  el.segPlay.setAttribute("aria-label", label === "Teach" ? "Start teaching this segment" : `${label} the lecture`);
  el.segPlay.setAttribute("aria-pressed", String(live && userPaused));
  el.segRedo.hidden = live || t?.status !== "saved";
  el.segReplay.hidden = live || !hasSaved(lec);
  el.segNext.hidden = !next || live || !t?.finished;
  el.segStatus.classList.toggle("err", t?.status === "error");
  el.segStatus.textContent =
    t?.status === "error" ? `Could not teach this segment: ${t.error}` :
    streaming && !writing ? "Thinking…" :
    live ? "" :
    t?.finished && t.written.at(-1)?.kind === "check" ? "Your turn: tap the board to answer, or carry on." :
    t?.finished && !next ? "End of the lecture. Tap the board to ask anything." :
    t?.status === "saved" || t?.finished ? "Tap the board to write on it." :
    "";
}

el.segPlay.addEventListener("click", () => {
  const t = state.teach;
  if (t?.status === "streaming" || wb.busy) {
    wb.reasons.has("user") ? wb.resume("user") : wb.pause("user");
  } else {
    deliver(state.lecture.current);
  }
});
/** Is any segment of this lecture saved, so it can be played back without the model? */
const hasSaved = (lec) => lec.segments.some((s) => lec.delivered?.[s.id]);

/** Plays the saved lecture again from the first segment, written and "spoken" as it was the first time. */
function replay() {
  const lec = state.lecture;
  if (!lec) return;
  clearTimeout(advanceTimer);
  stopTeaching();
  wb.start();
  closeEditor();
  wb.streaming = true; // more blocks are coming: keeps the transcript from ending early
  let last = null;
  let lastIndex = 0;
  lec.segments.forEach((s, i) => {
    const d = lec.delivered?.[s.id];
    if (!d) return;
    wb.add({ kind: "heading", text: segHeading(lec, i) });
    for (const b of d.blocks) wb.add(b);
    last = d;
    lastIndex = i;
  });
  wb.streaming = false;
  state.boardSeg = lec.segments[lastIndex].id;
  state.teach = { lectureId: lec.id, sid: lec.segments[lastIndex].id, written: last ? [...last.blocks] : [], status: "saved", ac: null, error: "", finished: true };
  if (lec.current !== state.teach.sid) {
    api(`${lecturesUrl(lec.courseId)}/${encodeURIComponent(lec.id)}`, { method: "PATCH", json: { current: state.teach.sid } })
      .then(({ lecture }) => { if (state.lecture?.id === lecture.id) state.lecture.current = lecture.current; })
      .catch(() => {});
    lec.current = state.teach.sid;
  }
  wb.jumpToFrontier();
  paintControls();
}
el.segReplay.addEventListener("click", replay);
el.segRegen.addEventListener("click", () => {
  const lec = state.lecture;
  if (!lec || !confirm("Write this lecture again from scratch? The saved one is replaced.")) return;
  const [materialId, chapterId] = lec.source.ref.split(":");
  startLecture(materialId, Number(chapterId), { regenerate: true });
});
el.talkRegen.addEventListener("click", () => {
  const l = state.lectures.find((x) => x.id === state.liveId);
  if (!l || state.streaming || !confirm("Write this lecture again from scratch? The saved one is replaced.")) return;
  runLecture(l.source.chapterTitle, { regenerate: true });
});
el.segRedo.addEventListener("click", () => deliver(state.lecture.current));
el.segNext.addEventListener("click", () => nextSegment());
el.speed.value = localStorage.getItem("speed") ?? "1";
wb.rate = Number(el.speed.value) || 1;
el.speed.addEventListener("change", () => {
  localStorage.setItem("speed", el.speed.value);
  wb.rate = Number(el.speed.value) || 1; // applies from the next sentence on
});
el.autoNext.checked = localStorage.getItem("auto-next") !== "0";
el.autoNext.addEventListener("change", () => {
  localStorage.setItem("auto-next", el.autoNext.checked ? "1" : "0");
  maybeFinished();
});

/** The segment is on the board in full: wait for the student at a check-in, or move on by itself. */
let advanceTimer = 0;
function maybeFinished() {
  clearTimeout(advanceTimer);
  const lec = state.lecture;
  const t = state.teach;
  if (!lec || !t || t.finished || t.status !== "done" || wb.busy) return;
  t.finished = true;
  paintControls();
  const i = segIndex(lec, t.sid);
  const next = lec.segments[i + 1];
  if (!next || t.written.at(-1)?.kind === "check" || !el.autoNext.checked) return;
  advanceTimer = setTimeout(() => {
    // Not if the student paused, is writing, or has moved on since.
    if (state.teach === t && !wb.paused && !wb.busy && !editorOpen()) nextSegment();
  }, 1500);
}

async function nextSegment() {
  const lec = state.lecture;
  if (!lec) return;
  const next = lec.segments[segIndex(lec, lec.current) + 1];
  if (!next) return;
  await moveToSegment(next.id, { keepBoard: true });
  const now = state.lecture;
  if (now?.current === next.id) deliver(next.id, { keepBoard: true });
}

/** Reads NDJSON block events from a delivery or a response into the board. */
async function consume(r, t) {
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  wb.streaming = true;
  try {
    for (;;) {
      // A student who is looking elsewhere, or a board with blocks waiting, holds the model back:
      // not reading the stream backs it up, and the server stops pulling from the model.
      while (!t.ac.signal.aborted && (wb.paused || wb.queue.length >= 3)) await new Promise((res) => setTimeout(res, 150));
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const evt = JSON.parse(line);
        if (evt.t === "end" && state.teach === t) wb.add(evt.block);
        else if (evt.t === "done") {
          if (state.lecture?.id === t.lectureId) state.lecture.delivered = { ...state.lecture.delivered, [t.sid]: evt.delivery };
          t.status = "done";
        } else if (evt.t === "error") throw new Error(evt.message);
      }
    }
    if (t.status !== "done") throw new Error("The connection closed before the segment was finished");
  } finally {
    if (state.teach === t) wb.streaming = false;
  }
}

/** Runs a delivery or response request for the current segment and writes what comes back. */
async function stream(t, url, json) {
  t.status = "streaming";
  t.ac = new AbortController();
  paintControls();
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: json ? { "content-type": "application/json" } : {},
      body: json ? JSON.stringify(json) : undefined,
      signal: t.ac.signal,
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    await consume(r, t);
  } catch (e) {
    if (state.teach !== t || t.ac.signal.aborted) return; // stopped or replaced
    t.status = "error";
    t.error = e.message;
  }
  if (state.teach === t) {
    paintControls();
    maybeFinished();
  }
}

const segUrl = (lec, sid, what) => `${lecturesUrl(lec.courseId)}/${encodeURIComponent(lec.id)}/segments/${encodeURIComponent(sid)}/${what}`;

/** Teaches (or re-teaches) a segment: its heading, then each block as the model finishes it. */
async function deliver(sid, { keepBoard = false } = {}) {
  const lec = state.lecture;
  if (!lec) return;
  if (!state.ready) return showBanner("No LLM provider is configured.");
  clearTimeout(advanceTimer);
  if (keepBoard) {
    stopTeaching(); // moving on: the board keeps everything written so far
  } else {
    // Rebuild without this segment's earlier teaching, which is about to be replaced.
    syncBoard({ skipCurrent: true });
  }
  const t = { lectureId: lec.id, sid, written: [], status: "idle", ac: null, error: "", finished: false };
  state.teach = t;
  state.boardSeg = sid;
  wb.add({ kind: "heading", text: segHeading(lec, segIndex(lec, sid)) });
  if (!keepBoard) wb.jumpToFrontier();
  await stream(t, segUrl(lec, sid, "deliver"));
}

/* ---------- writing on the board ---------- */

const editorOpen = () => !el.wbEditor.hidden;

function openEditor() {
  if (!state.lecture || editorOpen()) return;
  el.wbEditor.hidden = false;
  el.wbInput.focus();
  paintEditor();
}

function closeEditor() {
  if (!editorOpen()) return;
  el.wbEditor.hidden = true;
  el.wbInput.value = "";
}

function paintEditor() {
  const md = toMarkdown(correctRuns(el.wbInput.value));
  el.wbPreview.innerHTML = md ? renderPlain(md) : "";
  el.wbAdd.disabled = !md;
}

el.wbInput.addEventListener("input", (e) => {
  const fix = e.inputType === "insertText" ? liveCorrect(el.wbInput.value, el.wbInput.selectionStart) : null;
  if (fix) {
    el.wbInput.value = fix.value;
    el.wbInput.setSelectionRange(fix.caret, fix.caret);
  }
  paintEditor();
});
el.wbInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeEditor();
  else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addNote(); }
});
el.wbCancel.addEventListener("click", closeEditor);
el.wbAdd.addEventListener("click", addNote);

/**
 * The student's note goes on the board where the writing has got to, and the model answers it
 * and carries on with the segment, knowing what is already written.
 */
async function addNote() {
  const md = toMarkdown(correctRuns(el.wbInput.value));
  const lec = state.lecture;
  if (!md || !lec) return;
  if (!state.ready) return showBanner("No LLM provider is configured.");
  clearTimeout(advanceTimer);
  const old = state.teach;
  old?.ac?.abort();
  wb.streaming = false;
  closeEditor();
  await wb.settle(); // finish the line being written; blocks not yet started are dropped and regenerated

  const sid = lec.current;
  const i = segIndex(lec, sid);
  const written = old?.sid === sid ? old.written : [];
  if (state.boardSeg !== sid) {
    wb.addNow({ kind: "heading", text: segHeading(lec, i) });
    state.boardSeg = sid;
  }
  const t = { lectureId: lec.id, sid, written: [...written, { kind: "student", text: md }], status: "idle", ac: null, error: "", finished: false };
  state.teach = t;
  wb.addNow({ kind: "student", text: md });
  wb.jumpToFrontier();
  await stream(t, segUrl(lec, sid, "respond"), { blocks: written, note: md });
}

// A tap on the board opens the editor; Escape anywhere closes it.
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && editorOpen()) closeEditor(); });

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

  // Every lecture made under this course, newest first; picking one plays it back.
  el.lecHead.hidden = el.lecList.hidden = !c;
  el.lecList.replaceChildren(
    ...(state.lectures.length
      ? state.lectures.map((l) => {
          const when = new Date(l.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
          return item(lectureName(l), `${lectureDetail(l)} \u00B7 ${when}`, l.id === (state.lecture?.id ?? state.liveId), () => { el.dlg.close(); openLecture(l.id); });
        })
      : [none("No lectures yet. Try /lecture in the chat, or start one from a chapter.")]),
  );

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

async function startLecture(materialId, chapterId, { regenerate = false } = {}) {
  const c = activeCourse();
  if (!c || !state.ready) return showBanner(state.ready ? "Select a course first." : "No LLM provider is configured.");
  if (state.planning) return; // one plan at a time: each is a long model call
  state.planning = true;
  const job = showBusy(regenerate ? "Planning a new lecture…" : "Opening lecture…");
  try {
    const { lecture } = await api(lecturesUrl(c.id), { method: "POST", json: { ref: `${materialId}:${chapterId}`, regenerate } });
    showBanner("");
    // Open it only if the student is still in that course; it is saved either way.
    if (state.activeId === c.id) {
      stopDelivery();
      state.liveId = null;
      state.view = "material";
      state.lecture = lecture;
      syncBoard();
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
    if (lecture.live) return playLive(lecture);
    state.liveId = null;
    state.view = "material";
    state.lecture = lecture;
    syncBoard();
    render();
  } catch (e) {
    showBanner(`Could not open the lecture: ${e.message}`);
  }
}

/** A saved /lecture: back on the Board surface, written out again block by block. */
function playLive(lecture) {
  state.lecture = null;
  state.liveId = lecture.id;
  syncBoard();
  board.start();
  state.hasTalk = true;
  state.view = "talk";
  for (const b of lecture.live.blocks) board.add(b);
  board.close();
  render();
}

async function moveToSegment(segmentId, { keepBoard = false } = {}) {
  const lec = state.lecture;
  if (!lec || lec.current === segmentId) return;
  if (!keepBoard) stopDelivery();
  try {
    const { lecture } = await api(`${lecturesUrl(lec.courseId)}/${encodeURIComponent(lec.id)}`, {
      method: "PATCH",
      json: { current: segmentId },
    });
    if (state.lecture?.id === lecture.id) state.lecture = lecture;
    if (!keepBoard) syncBoard();
    render();
    // render() rebuilt the list, so put keyboard focus back on the segment just chosen.
    if (!keepBoard) el.segments.querySelector(`[data-id="${CSS.escape(segmentId)}"]`)?.focus();
  } catch (e) {
    showBanner(`Could not move to that segment: ${e.message}`);
    paintControls();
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
    const existing = r.headers.get("x-existing") ? { id: r.headers.get("x-existing"), title: decodeURIComponent(r.headers.get("x-existing-title") || "") } : null;
    if (existing) {
      status.textContent = `Opened the saved lecture "${existing.title}". Use the Regenerate button, or /lecture --new <topic>, to write it again.`;
      await loadLectures();
      return openLecture(existing.id);
    }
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
async function runLecture(topic, { regenerate = false } = {}) {
  addMessage("user", `/lecture ${regenerate ? "--new " : ""}${topic}`);
  const status = addMessage("assistant", "Preparing the lecture…");
  state.streaming = true;
  setChatEnabled();
  let blocks = 0;
  let saved = false;
  try {
    const r = await fetch("/api/lecture", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: topic, courseId: state.activeId, regenerate }),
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
      else if (evt.t === "done" && evt.saved) { state.liveId = evt.saved; saved = true; }
    });
    if (!blocks) throw new Error("The model returned no lecture content. Try again.");
  } catch (e) {
    status.remove();
    addMessage("assistant error", `Error: ${e.message}`);
  } finally {
    board.close();
    if (saved) await loadLectures();
    state.streaming = false;
    setChatEnabled();
    el.input.focus();
  }
}

function command(text) {
  const m = /^\/(\w+)\s*([\s\S]*)$/.exec(text);
  const name = m[1].toLowerCase();
  if (name === "lecture") {
    const arg = m[2].trim();
    const fresh = /^(--new|--regenerate)\s+/.exec(arg);
    if (arg) return runLecture(fresh ? arg.slice(fresh[0].length).trim() : arg, { regenerate: !!fresh });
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
