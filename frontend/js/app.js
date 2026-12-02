// App shell: state, hash router, sidebar, course switcher, theme.
import { api } from "./api.js";
import { $, esc, icon, modal, toast } from "./ui.js";
import home from "./views/home.js";
import ask from "./views/ask.js";
import quiz from "./views/quiz.js";
import exam from "./views/exam.js";
import cards from "./views/cards.js";
import viva from "./views/viva.js";
import map from "./views/map.js";
import progress from "./views/progress.js";

const VIEWS = {
  home: { label: "Desk", icon: "home", render: home },
  ask: { label: "Ask your notes", icon: "ask", render: ask },
  quiz: { label: "MCQ Quiz", icon: "quiz", render: quiz },
  exam: { label: "Exam Paper", icon: "paper", render: exam },
  cards: { label: "Flashcards", icon: "cards", render: cards },
  viva: { label: "Viva Voce", icon: "viva", render: viva, tag: "voice" },
  map: { label: "Constellation", icon: "map", render: map, tag: "new" },
  progress: { label: "Progress", icon: "progress", render: progress },
};
const GROUPS = [["Study", ["home", "ask"]], ["Practice", ["quiz", "exam", "cards", "viva"]], ["Insight", ["map", "progress"]]];
const EMOJIS = ["📘", "💻", "🧮", "⚙️", "🧪", "🧬", "📡", "🗄️", "🌐", "🤖", "📊", "🏛️"];

const state = { courses: [], courseId: null, course: null, status: null, cleanup: null };
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// ------------------------------------------------------------ theme
function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  const dark = t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  $("#theme-toggle").innerHTML = icon(dark ? "sun" : "moon");
}
$("#theme-toggle").addEventListener("click", () => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = cur === "dark" ? "light" : "dark";
  store.set("theme", next);
  applyTheme(next);
});
applyTheme(store.get("theme"));

// ------------------------------------------------------------ routing
function parseHash() {
  const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
  return { view: VIEWS[path] ? path : "home", params: Object.fromEntries(new URLSearchParams(query || "")) };
}
export function go(view, params = {}) {
  const q = new URLSearchParams(params).toString();
  location.hash = `#/${view}${q ? "?" + q : ""}`;
}

async function render() {
  const { view, params } = parseHash();
  state.cleanup?.();
  state.cleanup = null;
  renderNav(view);
  const root = $("#view");
  root.innerHTML = "";
  root.style.animation = "none"; void root.offsetWidth; root.style.animation = "";
  if (!state.courseId) return renderWelcome(root);
  const ctx = {
    courseId: state.courseId, course: state.course, status: state.status, params, go,
    refresh: async () => { await loadCourse(); },
    onLeave: (fn) => { state.cleanup = fn; },
  };
  try {
    await VIEWS[view].render(root, ctx);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="card pad empty"><span class="hand">Oops.</span><p>${esc(e.message)}</p></div>`;
  }
}

function renderNav(active) {
  $("#nav").innerHTML = GROUPS.map(([label, keys]) =>
    `<div class="nav-label">${label}</div>` +
    keys.map((k) => `<a href="#/${k}" class="${k === active ? "active" : ""}">${icon(VIEWS[k].icon)}<span>${VIEWS[k].label}</span>${VIEWS[k].tag ? `<span class="tag">${VIEWS[k].tag}</span>` : ""}</a>`).join("")
  ).join("");
}

// ------------------------------------------------------------ courses
async function loadCourses() {
  state.courses = await api.courses();
  const saved = store.get("course");
  state.courseId = state.courses.find((c) => c.id === saved)?.id || state.courses[0]?.id || null;
  if (state.courseId) await loadCourse(); else renderSwitch();
}
async function loadCourse() {
  state.course = await api.course(state.courseId);
  store.set("course", state.courseId);
  const entry = state.courses.find((c) => c.id === state.courseId);
  if (entry) entry.docs = state.course.docs.length;
  renderSwitch();
}

function renderSwitch() {
  const el = $("#course-switch");
  const c = state.course;
  el.innerHTML = `<button class="course-btn" id="course-btn" aria-haspopup="true">
      <span class="emoji">${c ? esc(c.emoji) : "➕"}</span>
      <span class="meta"><b>${c ? esc(c.name) : "Create a course"}</b><small>${c ? `${c.docs.length} file${c.docs.length === 1 ? "" : "s"} · ${c.chunks} passages` : "Start here"}</small></span>
      ${icon("chevron")}
    </button>`;
  $("#course-btn svg").style.cssText = "width:16px;height:16px;color:var(--ink-3)";
  $("#course-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    if (!c) return newCourseModal();
    const existing = $(".course-menu", el);
    if (existing) return existing.remove();
    const menu = document.createElement("div");
    menu.className = "course-menu";
    menu.innerHTML = state.courses.map((x) =>
      `<button data-id="${x.id}" class="${x.id === state.courseId ? "active" : ""}"><span>${esc(x.emoji)}</span><span style="flex:1">${esc(x.name)}</span><small class="muted">${x.docs}</small></button>`).join("") +
      `<hr><button data-new>${icon("plus").replace("<svg", '<svg style="width:16px;height:16px"')} New course</button>`;
    el.append(menu);
    menu.addEventListener("click", async (ev) => {
      const b = ev.target.closest("button");
      if (!b) return;
      menu.remove();
      if (b.dataset.new !== undefined) return newCourseModal();
      state.courseId = b.dataset.id;
      await loadCourse();
      render();
    });
    document.addEventListener("click", () => menu.remove(), { once: true });
  });
}

export function newCourseModal() {
  let emoji = EMOJIS[0];
  modal(`
    <div class="eyebrow">New notebook</div>
    <h3>Create a course</h3>
    <p class="muted" style="margin:0 0 16px">One course per subject keeps answers focused on the right slides.</p>
    <div class="field"><label for="cname">Course name</label><input class="input" id="cname" placeholder="e.g. Operating Systems (CSE 2201)" maxlength="80"></div>
    <div class="field" style="margin-top:14px"><label>Cover</label><div class="emoji-pick">${EMOJIS.map((e, i) => `<button data-e="${e}" class="${i ? "" : "on"}">${e}</button>`).join("")}</div></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:22px">
      ${state.courseId ? '<button class="btn ghost" data-close>Cancel</button>' : ""}<button class="btn primary" id="create">Create course</button></div>`,
  (root, close) => {
    const input = $("#cname", root);
    input.focus();
    root.querySelectorAll("[data-e]").forEach((b) => b.addEventListener("click", () => {
      root.querySelectorAll("[data-e]").forEach((x) => x.classList.remove("on"));
      b.classList.add("on"); emoji = b.dataset.e;
    }));
    const submit = async () => {
      const name = input.value.trim();
      if (!name) { input.focus(); return toast("Give the course a name"); }
      const course = await api.createCourse(name, emoji);
      state.courses.unshift({ id: course.id, name: course.name, emoji: course.emoji, docs: 0 });
      state.courseId = course.id;
      close();
      await loadCourse();
      go("home");
      render();
    };
    $("#create", root).addEventListener("click", submit);
    input.addEventListener("keydown", (e) => e.key === "Enter" && submit());
  });
}

function renderWelcome(root) {
  root.innerHTML = `
    <div class="card pad empty" style="max-width:640px;margin:60px auto;padding:48px">
      <span class="hand">Hello, scholar ✎</span>
      <h1 class="title">Your notes, <em>but they talk back.</em></h1>
      <p class="lede" style="margin:10px auto 26px">Upload lecture slides and notes. Marginalia answers from them with citations, writes MCQs and exam papers, quizzes you out loud and maps how concepts connect.</p>
      <button class="btn primary" id="start">${icon("plus")} Create your first course</button>
    </div>`;
  $("#start").addEventListener("click", newCourseModal);
}

export async function deleteCurrentCourse() {
  await api.deleteCourse(state.courseId);
  store.set("course", "");
  await loadCourses();
  go("home");
  render();
}

// ------------------------------------------------------------ status
async function loadStatus() {
  try {
    state.status = await api.status();
    const s = state.status.llm;
    const pill = $("#status-pill");
    pill.classList.toggle("online", s.online);
    pill.innerHTML = `<i class="dot"></i><span>${s.online ? `${esc(s.provider)} · ${esc(s.model)}` : "Offline mode · no API key"}</span>`;
    pill.title = s.online ? "Answers are written by the language model, grounded in your notes."
      : "No LLM configured. Everything still works using built-in extractive generators. Add a key in .env for AI-written answers.";
  } catch { /* server down; views will show errors */ }
}

window.addEventListener("hashchange", render);
(async () => {
  await Promise.all([loadStatus(), loadCourses().catch((e) => toast(e.message, "error"))]);
  render();
})();
