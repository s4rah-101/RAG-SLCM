// "Files to use" picker shared by Quiz, Flashcards and Exam: choose which uploads
// the questions come from. The choice is remembered per course in localStorage.
import { $$, esc } from "./ui.js";

const KEY = (cid) => `files:${cid}`;

function load(ctx) {
  const all = ctx.course.docs.map((d) => d.id);
  try {
    const saved = JSON.parse(localStorage.getItem(KEY(ctx.courseId)) || "null");
    const kept = Array.isArray(saved) ? saved.filter((id) => all.includes(id)) : [];
    return kept.length ? kept : all; // nothing saved (or all deleted): use every file
  } catch {
    return all;
  }
}

function save(ctx, ids) {
  try { localStorage.setItem(KEY(ctx.courseId), JSON.stringify(ids)); } catch { /* private mode */ }
}

// The chosen file ids to send to the API. [] means "all files".
export function chosenDocIds(ctx) {
  const ids = load(ctx);
  return ids.length === ctx.course.docs.length ? [] : ids;
}

export function sourcePickerHTML(ctx) {
  const ids = load(ctx);
  const docs = ctx.course.docs;
  return `
    <div class="field src-pick">
      <label>Files to use <span class="muted" data-src-count>${ids.length} of ${docs.length}</span>
        ${docs.length > 1 ? `<button type="button" class="link" data-src-all>${ids.length === docs.length ? "Clear" : "Select all"}</button>` : ""}</label>
      <div class="src-list">${docs.map((d) => `
        <label class="src-item${ids.includes(d.id) ? " on" : ""}" title="${esc(d.name)}">
          <input type="checkbox" value="${d.id}" ${ids.includes(d.id) ? "checked" : ""}>
          <span class="ftype ${esc(d.ext)}">${esc(d.ext.toUpperCase())}</span>
          <span class="nm">${esc(d.name.replace(/\.[^.]+$/, ""))}</span>
        </label>`).join("")}</div>
    </div>`;
}

// Wire up the checkboxes after the picker's HTML is in the page.
export function mountSourcePicker(root, ctx) {
  const boxes = $$(".src-pick input[type=checkbox]", root);
  const allBtn = root.querySelector("[data-src-all]");
  const sync = () => {
    const ids = boxes.filter((b) => b.checked).map((b) => b.value);
    boxes.forEach((b) => b.closest(".src-item").classList.toggle("on", b.checked));
    root.querySelector("[data-src-count]").textContent = `${ids.length} of ${boxes.length}`;
    if (allBtn) allBtn.textContent = ids.length === boxes.length ? "Clear" : "Select all";
    if (ids.length) save(ctx, ids);
  };
  boxes.forEach((b) => b.addEventListener("change", () => {
    if (!boxes.some((x) => x.checked)) b.checked = true; // keep at least one file
    sync();
  }));
  allBtn?.addEventListener("click", () => {
    const selectAll = boxes.some((b) => !b.checked);
    // "Clear" leaves just the first file, since at least one is needed.
    boxes.forEach((b, i) => { b.checked = selectAll || i === 0; });
    sync();
  });
}
