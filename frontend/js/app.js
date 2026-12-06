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
import practice from "./views/practice.js";
import start from "./views/start.js";
import { resetPack } from "./pack.js";
import { enter, initMotion, moveTabInk, switchTheme } from "./motion.js";

// Every screen belongs to one of five tabs, so the top bar stays short and simple.
const VIEWS = {
  home: { tab: "home", render: home },
  new: { tab: "home", render: start },
  ask: { tab: "ask", render: ask },
  practice: { tab: "practice", render: practice },
  quiz: { tab: "practice", render: quiz },
  cards: { tab: "practice", render: cards },
  viva: { tab: "practice", render: viva },
  exam: { tab: "exam", render: exam },
  progress: { tab: "progress", render: progress },
  map: { tab: "progress", render: map },
};
const TABS = [
  ["home", "Home", "home"],
  ["ask", "Ask", "ask"],
  ["practice", "Practice", "quiz"],
  ["exam", "Exam", "paper"],
  ["progress", "Progress", "progress"],
];
const EMOJIS = ["📕", "📙", "📘", "📒", "💻", "🧮", "⚙️", "🧪", "🧬", "📡", "🗄️", "🌐", "🤖", "📊", "🏛️"];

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
$("#theme-toggle").addEventListener("click", (e) => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = cur === "dark" ? "light" : "dark";
  store.set("theme", next);
  switchTheme(() => applyTheme(next), e.currentTarget); // ink spreads from the button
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
  if (!state.courseId) { start(root, { courseId: null, status: state.status, connectAI }); return enter(root); }
  const ctx = {
    courseId: state.courseId, course: state.course, status: state.status, params, go,
    refresh: async () => { await loadCourse(); },
    connectAI,
    onLeave: (fn) => { state.cleanup = fn; },
  };
  try {
    await VIEWS[view].render(root, ctx);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="card pad empty"><span class="hand">Oops.</span><p>${esc(e.message)}</p></div>`;
  }
  enter(root); // animate the new screen in (js/motion.js)
}

function renderNav(view) {
  const active = VIEWS[view].tab;
  $("#nav").innerHTML = TABS.map(([k, label, ico]) =>
    `<a href="#/${k}" class="${k === active ? "active" : ""}" ${k === active ? 'aria-current="page"' : ""}>${icon(ico)}<span>${label}</span></a>`).join("");
  moveTabInk($("#nav"));
  window.scrollTo(0, 0);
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
  el.innerHTML = `<button class="course-btn" id="course-btn" aria-haspopup="true" title="Switch course">
      <span class="emoji">${c ? esc(c.emoji) : "➕"}</span>
      <span class="meta">${c ? esc(c.name) : "Create a course"}</span>
      ${icon("chevron")}
    </button>`;
  $("#course-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    if (!c) return go("new");
    const existing = $(".course-menu", el);
    if (existing) return existing.remove();
    const menu = document.createElement("div");
    menu.className = "course-menu";
    menu.innerHTML = state.courses.map((x) =>
      `<button data-id="${x.id}" class="${x.id === state.courseId ? "active" : ""}"><span>${esc(x.emoji)}</span><span style="flex:1">${esc(x.name)}</span><small class="muted">${x.docs}</small></button>`).join("") +
      `<hr><button data-rename>${icon("edit").replace("<svg", '<svg style="width:16px;height:16px"')} Rename this course</button>` +
      `<button data-new>${icon("upload").replace("<svg", '<svg style="width:16px;height:16px"')} Upload a new PDF</button>`;
    el.append(menu);
    menu.addEventListener("click", async (ev) => {
      const b = ev.target.closest("button");
      if (!b) return;
      menu.remove();
      if (b.dataset.new !== undefined) return go("new");
      if (b.dataset.rename !== undefined) return renameCourseModal();
      state.courseId = b.dataset.id;
      await loadCourse();
      render();
    });
    document.addEventListener("click", () => menu.remove(), { once: true });
  });
}

// Rename the current workspace (it starts out named after the first uploaded file).
export function renameCourseModal() {
  const existing = state.course;
  let emoji = EMOJIS.includes(existing.emoji) ? existing.emoji : EMOJIS[0];
  modal(`
    <div class="eyebrow">Course settings</div>
    <h3>Rename</h3>
    <p class="muted" style="margin:0 0 16px">Give it the subject name, so it's easy to find later.</p>
    <div class="field"><label for="cname">Name</label><input class="input" id="cname" placeholder="e.g. Data Structures" maxlength="80" value="${esc(existing.name)}"></div>
    <div class="field" style="margin-top:14px"><label>Cover</label><div class="emoji-pick">${EMOJIS.map((e) => `<button data-e="${e}" class="${e === emoji ? "on" : ""}">${e}</button>`).join("")}</div></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:22px">
      <button class="btn ghost" data-close>Cancel</button><button class="btn primary" id="create">Save</button></div>`,
  (root, close) => {
    const input = $("#cname", root);
    input.focus();
    root.querySelectorAll("[data-e]").forEach((b) => b.addEventListener("click", () => {
      root.querySelectorAll("[data-e]").forEach((x) => x.classList.remove("on"));
      b.classList.add("on"); emoji = b.dataset.e;
    }));
    const submit = async () => {
      const name = input.value.trim();
      if (!name) { input.focus(); return toast("Give it a name"); }
      await api.renameCourse(existing.id, name, emoji);
      const entry = state.courses.find((x) => x.id === existing.id);
      if (entry) Object.assign(entry, { name, emoji });
      close();
      await loadCourse();
      render();
      toast("Renamed");
    };
    $("#create", root).addEventListener("click", submit);
    input.addEventListener("keydown", (e) => e.key === "Enter" && submit());
  });
}

// Upload-first: a new workspace is named after the first file, then the files are read.
const prettyName = (file) => file.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "My notes";
const EXT_EMOJI = { pdf: "📕", pptx: "📙", docx: "📘", txt: "📒", md: "📒" };

export async function startFromFiles(files) {
  const ext = files[0].name.split(".").pop().toLowerCase();
  const course = await api.createCourse(prettyName(files[0].name), EXT_EMOJI[ext] || "📘");
  let results;
  try {
    ({ results } = await api.upload(course.id, files));
  } catch (e) {
    await api.deleteCourse(course.id).catch(() => {});
    throw e;
  }
  const ok = results.filter((r) => r.ok);
  if (!ok.length) {
    await api.deleteCourse(course.id).catch(() => {});
    throw new Error(results.map((r) => `${r.name}: ${r.error}`).join(" · "));
  }
  results.filter((r) => r.error).forEach((r) => toast(`${r.name}: ${r.error}`, "error"));
  toast(`Read ${ok.length} file${ok.length > 1 ? "s" : ""} ✓ Building your study pack…`);
  state.courses.unshift({ id: course.id, name: course.name, emoji: course.emoji, docs: ok.length });
  state.courseId = course.id;
  resetPack(course.id);
  await loadCourse();
  if (location.hash === "#/home") render(); else go("home");
}

export async function deleteCurrentCourse() {
  await api.deleteCourse(state.courseId);
  store.set("course", "");
  await loadCourses();
  go("home");
  render();
}

// ------------------------------------------------------------ AI status + "Connect AI" dialog
async function loadStatus() {
  try {
    state.status = await api.status();
    const s = state.status.llm;
    const pill = $("#status-pill");
    pill.classList.toggle("online", s.online);
    pill.innerHTML = `<i></i><span>${s.online ? "AI on" : "Connect AI"}</span>`;
    pill.title = s.online ? `AI connected: ${s.provider} · ${s.model}. Click to change.`
      : "No AI connected: answers are quoted straight from your notes. Click to add your API key.";
    renderAccount();
  } catch { /* server down; views will show errors */ }
}
$("#status-pill").addEventListener("click", () => connectAI());

// ------------------------------------------------------------ signed-in account (top right)
function renderAccount() {
  const el = $("#account");
  const u = state.status?.user;
  if (!u) { el.innerHTML = ""; return; }
  el.innerHTML = `<button class="account-btn" id="account-btn" title="${esc(u.name)} · ${esc(u.email)}"
      aria-haspopup="true" aria-label="Account">${esc((u.name || u.email).trim()[0].toUpperCase())}</button>`;
  $("#account-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const open = $(".course-menu", el);
    if (open) return open.remove();
    const menu = document.createElement("div");
    menu.className = "course-menu account-menu";
    menu.innerHTML = `<div class="who"><b>${esc(u.name)}</b><small class="muted">${esc(u.email)}</small></div><hr>
      <button data-logout>${icon("x").replace("<svg", '<svg style="width:16px;height:16px"')} Sign out</button>`;
    el.append(menu);
    menu.addEventListener("click", async (ev) => {
      if (!ev.target.closest("[data-logout]")) return;
      await api.logout();
      store.set("course", "");
      location.href = "/login.html";
    });
    document.addEventListener("click", () => menu.remove(), { once: true });
  });
}

export async function connectAI() {
  const s = await api.llmSettings();
  if (s.locked) return aiLockedModal(s);
  let provider = s.provider && s.providers[s.provider] ? s.provider : "gemini";
  modal(`
    <div class="eyebrow">AI connection</div>
    <h3>Connect your AI</h3>
    <p class="muted" style="margin:0 0 16px">Inkling still answers <b>only from your notes</b>; the AI just writes the answer in proper sentences. Pick a provider and paste your API key. Gemini and Groq have free keys.</p>
    <div class="field"><label>Provider</label><div class="prov-pick" id="prov"></div></div>
    <div class="field" style="margin-top:14px">
      <label for="akey" style="display:flex;justify-content:space-between">API key <a id="getkey" target="_blank" rel="noopener">Get a key ↗</a></label>
      <input class="input" id="akey" type="password" autocomplete="off" spellcheck="false">
      <small class="muted" id="keynote"></small>
    </div>
    <details class="adv"><summary>Advanced: choose a model</summary>
      <input class="input" id="amodel" placeholder="Leave empty for the default" value="${esc(s.model)}"></details>
    <div id="cstatus"></div>
    <div class="modal-actions">
      ${s.online ? '<button class="btn ghost danger" id="disc" style="margin-right:auto">Disconnect</button>' : ""}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn primary" id="go">${icon("sparkle")} Connect &amp; test</button></div>`,
  (root, close) => {
    const key = $("#akey", root), status = $("#cstatus", root);
    const draw = () => {
      $("#prov", root).innerHTML = Object.entries(s.providers).map(([id, p]) =>
        `<button data-p="${id}" class="${id === provider ? "on" : ""}">${esc(p.label)}${p.free ? '<small>free</small>' : ""}</button>`).join("");
      const info = s.providers[provider];
      $("#getkey", root).href = info.key_url;
      $("#getkey", root).textContent = provider === "ollama" ? "Install Ollama ↗" : "Get a key ↗";
      const keep = s.has_key && provider === s.provider;
      key.disabled = provider === "ollama";
      key.placeholder = provider === "ollama" ? "No key needed for Ollama" : keep ? `Saved key ${s.key_hint} · leave empty to keep it` : "Paste your API key here";
      $("#keynote", root).textContent = provider === "ollama" ? "Ollama must be running on this computer." : "Saved only in the .env file on this computer, never uploaded to GitHub.";
    };
    draw();
    $("#prov", root).addEventListener("click", (e) => { const b = e.target.closest("[data-p]"); if (b) { provider = b.dataset.p; draw(); key.focus(); } });
    const go = async () => {
      const btn = $("#go", root);
      btn.disabled = true; btn.innerHTML = '<span class="spin"></span> Testing your key…';
      status.innerHTML = "";
      try {
        const r = await api.connectLLM(provider, key.value, $("#amodel", root).value);
        close();
        toast(`AI connected: ${r.provider} · ${r.model} ✓`);
        await loadStatus(); render();
      } catch (e) {
        status.innerHTML = `<div class="guard" style="margin-top:14px">${esc(e.message)}</div>`;
        btn.disabled = false; btn.innerHTML = `${icon("sparkle")} Connect &amp; test`;
      }
    };
    $("#go", root).addEventListener("click", go);
    key.addEventListener("keydown", (e) => e.key === "Enter" && go());
    $("#disc", root)?.addEventListener("click", async () => {
      await api.disconnectLLM(); close(); toast("AI disconnected"); await loadStatus(); render();
    });
    key.focus();
  });
}

// On a shared server the key is set by the admin (LOCK_AI_SETTINGS=1), so it can't be changed here.
function aiLockedModal(s) {
  modal(`
    <div class="eyebrow">AI connection</div>
    <h3>${s.online ? "AI is connected" : "AI is not connected"}</h3>
    <p class="muted" style="margin:0 0 12px">${s.online
      ? `This site uses <b>${esc(s.providers[s.provider]?.label || s.provider)}</b> · ${esc(s.model)}. Answers still come only from your notes.`
      : "Answers are quoted straight from your notes until an AI key is added."}</p>
    <p class="muted" style="margin:0">The key on this site is managed by whoever runs it, in the server's settings, so nobody can see or change it from here.</p>
    <div class="modal-actions"><button class="btn primary" data-close>OK</button></div>`);
}

window.addEventListener("hashchange", render);
initMotion();
(async () => {
  await Promise.all([loadStatus(), loadCourses().catch((e) => toast(e.message, "error"))]);
  render();
})();
