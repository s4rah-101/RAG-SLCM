// Flashcards: 3D flip deck with "again / got it" self-rating that feeds mastery.
import { api } from "../api.js";
import { emptyCourse } from "./home.js";
import { packPart } from "../pack.js";
import { chosenDocIds, mountSourcePicker, sourcePickerHTML } from "../sources.js";
import { $, esc, icon, showSource, sourceLabel, toast } from "../ui.js";

export default function cards(root, ctx) {
  if (!ctx.course.docs.length) {
    return emptyCourse(root);
  }
  let deck = [], i = 0, results = [], flipped = false;

  function setup() {
    root.innerHTML = `
      <div class="view-head"><div><a class="back" href="#/practice">← Practice</a><h1 class="title">Flash<em>cards.</em></h1>
      <p class="lede">Read the term, recall the idea, flip to check. Cards you miss come back.</p></div></div>
      <div class="card pad setup" style="grid-template-columns:1fr 1fr auto">
        ${sourcePickerHTML(ctx)}
        <div class="field"><label>Cards: <b id="cv">12</b></label><input type="range" id="count" min="5" max="30" value="12"></div>
        <div class="field"><label>Focus topic (optional)</label><input class="input" id="topic" list="fc-topics" placeholder="Whole course">
          <datalist id="fc-topics">${ctx.course.keyterms.map((t) => `<option value="${esc(t.term)}">`).join("")}</datalist></div>
        <button class="btn primary" id="go">${icon("cards")} Deal the deck</button>
      </div>`;
    mountSourcePicker(root, ctx);
    $("#count", root).addEventListener("input", (e) => ($("#cv", root).textContent = e.target.value));
    $("#go", root).addEventListener("click", async (e) => {
      e.currentTarget.disabled = true; e.currentTarget.innerHTML = '<span class="spin"></span> Shuffling…';
      try {
        ({ cards: deck } = await api.flashcards(ctx.courseId, { count: +$("#count", root).value, topic: $("#topic", root).value.trim(), doc_ids: chosenDocIds(ctx) }));
        if (!deck.length) throw new Error("Couldn't find enough definitions for cards. Try another topic.");
        i = 0; results = []; flipped = false; show();
      } catch (err) { toast(err.message, "error"); setup(); }
    });
  }

  function show() {
    if (i >= deck.length) return done();
    const c = deck[i];
    root.innerHTML = `
      <div class="view-head"><div><div class="eyebrow">Card ${i + 1} of ${deck.length}</div><h1 class="title" style="font-size:30px">Flashcards</h1></div>
        <button class="btn ghost small" id="end">End session</button></div>
      <div class="deck">
        <div class="flip ${flipped ? "flipped" : ""}" id="flip" tabindex="0" role="button" aria-label="Flip card">
          <div class="face front"><span class="corner">Question</span><h3>${esc(c.front)}</h3><span class="hint">Click or press Space to flip</span></div>
          <div class="face back"><span class="corner">Answer</span><div>${esc(c.back)}</div>
            ${c.source ? `<button class="btn small ghost" id="src" style="margin-top:6px;color:inherit">${icon("book")} ${sourceLabel(c.source)}</button>` : ""}</div>
        </div>
        <div class="deck-actions">
          <button class="btn again" id="again" ${flipped ? "" : "disabled"}>✗ Again <span class="kbd">1</span></button>
          <button class="btn got" id="got" ${flipped ? "" : "disabled"}>✓ Got it <span class="kbd">2</span></button>
        </div>
        <div class="dots">${deck.map((_, k) => `<i class="${k === i ? "cur" : results[k] === true ? "ok" : results[k] === false ? "no" : ""}"></i>`).join("")}</div>
      </div>`;
    $("#flip", root).addEventListener("click", (e) => { if (e.target.closest("#src")) return; flip(); });
    $("#src", root)?.addEventListener("click", () => showSource(ctx.courseId, c.source, c.front));
    $("#again", root).addEventListener("click", () => rate(false));
    $("#got", root).addEventListener("click", () => rate(true));
    $("#end", root).addEventListener("click", done);
  }

  function flip() {
    flipped = !flipped;
    $("#flip", root).classList.toggle("flipped", flipped);
    $("#again", root).disabled = $("#got", root).disabled = !flipped;
  }
  function rate(ok) { if (!flipped) return; results[i] = ok; i++; flipped = false; show(); }

  function done() {
    const rated = deck.map((c, k) => ({ c, ok: results[k] })).filter((x) => x.ok !== undefined);
    if (rated.length) api.record(ctx.courseId, rated.map((x) => ({ topic: x.c.topic, correct: x.ok, kind: "flashcards" }))).catch(() => {});
    const missed = rated.filter((x) => !x.ok);
    root.innerHTML = `<div class="card pad empty" style="max-width:640px;margin:40px auto">
      <span class="hand">${missed.length ? "Almost there!" : "Deck cleared ✓"}</span>
      <h2 class="sub">${rated.length - missed.length} of ${rated.length} remembered</h2>
      ${missed.length ? `<p class="muted">Review these again:</p><div class="concepts" style="justify-content:center;margin-bottom:16px">${missed.map((x) => `<span class="chip">${esc(x.c.front)}</span>`).join("")}</div>` : ""}
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
        ${missed.length ? '<button class="btn primary" id="redo">Study missed cards</button>' : ""}
        <button class="btn" id="new">New deck</button></div></div>`;
    $("#redo", root)?.addEventListener("click", () => { deck = missed.map((x) => x.c); i = 0; results = []; show(); });
    $("#new", root).addEventListener("click", setup);
  }

  const onKey = (e) => {
    if (!$("#flip", root) || e.target.matches("input, textarea")) return;
    if (e.key === " ") { e.preventDefault(); flip(); }
    else if (e.key === "1") rate(false);
    else if (e.key === "2") rate(true);
  };
  document.addEventListener("keydown", onKey);
  ctx.onLeave(() => document.removeEventListener("keydown", onKey));
  // From the study pack on Home: the deck made right after upload.
  async function startPack() {
    root.innerHTML = `<div class="quiz-wrap"><div class="card pad"><div class="uploading"><span class="spin"></span> Getting your study pack ready…</div></div></div>`;
    try {
      ({ cards: deck } = await packPart(ctx.courseId, "flashcards"));
      if (!deck.length) throw new Error("No cards in the study pack yet.");
      i = 0; results = []; flipped = false; show();
    } catch (e) { toast(e.message, "error"); setup(); }
  }

  ctx.params.pack ? startPack() : setup();
}
