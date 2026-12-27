import { Lecture } from "/lecture.js";

const $ = (id) => document.getElementById(id);
const el = {
  banner: $("banner"), provider: $("provider"),
  layout: $("layout"), splitTree: $("splitTree"), splitChat: $("splitChat"), courseBtn: $("courseBtn"), outline: $("outline"), outlineBtn: $("outlineBtn"), matSelect: $("materialSelect"), name: $("courseName"),
  surface: $("surface"), empty: $("empty"), emptyTitle: $("emptyTitle"), emptyHint: $("emptyHint"),
  pdf: $("pdf"), busy: $("busy"), lecture: $("lecture"), paper: $("paper"), lectureBtn: $("lectureBtn"),
  messages: $("messages"), form: $("form"), input: $("input"), send: $("send"),
  dlg: $("dlg"), dlgClose: $("dlgClose"), courseList: $("courseList"), matList: $("matList"), matHead: $("matHead"),
  newCourse: $("newCourse"), newName: $("newCourseName"), file: $("fileInput"), addBtn: $("addBtn"), dlgMsg: $("dlgMsg"),
};

const state = { expanded: new Set(), treeKey: null, outlineOpen: localStorage.getItem("outline") !== "0", ready: false, streaming: false, history: [], contextRefs: [], courses: [], activeId: null, shownPdf: null, hasLecture: false, view: "material" };
const board = new Lecture(el.paper, el.lecture);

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

/** Chapters of one textbook, grouped under their part headings. */
function chapterNodes(outline) {
  const nodes = [];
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
      kids.append(...chapterNodes(x.outline ?? []));
      li.append(kids);
    }
    books.append(li);
  }
  el.outline.replaceChildren(head, books);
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

  el.lectureBtn.hidden = !state.hasLecture;
  el.lectureBtn.setAttribute("aria-pressed", String(state.view === "lecture"));
  if (state.hasLecture && state.view === "lecture") {
    el.lecture.hidden = false;
    el.empty.hidden = true;
    el.pdf.hidden = true;
    return;
  }
  el.lecture.hidden = true;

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
}

function render() {
  renderBoard();
  renderDialog();
}

/* ---------- actions ---------- */

async function refresh() {
  const { courses, active } = await api("/api/courses");
  state.courses = courses;
  state.activeId = active;
  render();
}

function resetChatContext() {
  state.contextRefs = [];
}

async function selectCourse(id) {
  try {
    const { courses, active } = await api("/api/courses/select", { method: "POST", json: { id } });
    state.courses = courses;
    state.activeId = active;
    resetChatContext();
    setDlgMsg("");
    render();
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
    resetChatContext();
    render();
  } catch (e) {
    setDlgMsg(e.message, true);
  }
}

async function createCourse(name) {
  try {
    const { course } = await api("/api/courses", { method: "POST", json: { name } });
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
  el.busy.hidden = false;
  setDlgMsg(`Splitting ${file.name} into chapters…`);
  try {
    const { course } = await api(`/api/courses/${encodeURIComponent(c.id)}/materials`, {
      method: "POST",
      headers: { "x-filename": encodeURIComponent(file.name) },
      body: file,
    });
    state.courses = state.courses.map((x) => (x.id === course.id ? course : x));
    resetChatContext();
    render();
    setDlgMsg(`Added ${file.name}.`);
    if (state.ready) showBanner("");
  } catch (e) {
    setDlgMsg(`Upload failed: ${e.message}`, true);
    showBanner(`Upload failed: ${e.message}`);
  } finally {
    el.busy.hidden = true;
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

el.lectureBtn.addEventListener("click", () => {
  state.view = state.view === "lecture" ? "material" : "lecture";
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
  const bubble = addMessage("assistant");
  state.streaming = true;
  setChatEnabled();
  let answer = "";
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
        if (evt.t === "delta") { answer += evt.text; bubble.textContent = answer; }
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
    state.hasLecture = true;
    state.view = "lecture";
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
