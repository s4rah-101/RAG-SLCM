// Constellation: the course's concepts as a star map. Linked stars appear together in your notes;
// colour shows how well you know each one. Built with a tiny force-directed simulation on <canvas>.
import { api } from "../api.js";
import { $, esc, icon } from "../ui.js";

const COLORS = { none: "#e6e9ff", weak: "#ff7a6b", mid: "#ffc857", strong: "#5fe0a0" };
const colorFor = (m) => (m == null ? COLORS.none : m < 0.45 ? COLORS.weak : m < 0.7 ? COLORS.mid : COLORS.strong);

export default async function map(root, ctx) {
  if (!ctx.course.docs.length) {
    root.innerHTML = `<div class="card pad empty"><span class="hand">An empty sky.</span><p class="muted">Upload notes and your concepts will appear as stars.</p><a class="btn primary" href="#/home">Go to Desk</a></div>`;
    return;
  }
  root.innerHTML = `
    <div class="view-head"><div><div class="eyebrow">Concept map</div><h1 class="title">The constellation <em>of your course.</em></h1>
      <p class="lede">Each star is a concept found in your notes. Bigger stars matter more. Lines join concepts that appear together. Colours show your mastery, so you can spot the dark corners.</p></div></div>
    <div class="sky" id="sky">
      <canvas id="cv"></canvas>
      <div class="sky-hint">drag stars · click to explore</div>
      <div class="sky-legend"><span style="--c:${COLORS.none}">not practised</span><span style="--c:${COLORS.weak}">weak</span><span style="--c:${COLORS.mid}">getting there</span><span style="--c:${COLORS.strong}">mastered</span></div>
      <div class="sky-panel" id="panel" hidden></div>
    </div>`;

  const data = await api.graph(ctx.courseId);
  const sky = $("#sky", root), canvas = $("#cv", root), g = canvas.getContext("2d"), panel = $("#panel", root);
  let W = 0, H = 0, dpr = 1;
  const nodes = data.nodes.map((n, i) => {
    const a = (i / data.nodes.length) * Math.PI * 2;
    return { ...n, x: Math.cos(a) * 160 + (Math.random() - 0.5) * 60, y: Math.sin(a) * 120 + (Math.random() - 0.5) * 60, vx: 0, vy: 0, r: 4 + n.score * 9 };
  });
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const edges = data.edges.filter((e) => byId[e.source] && byId[e.target]).map((e) => ({ a: byId[e.source], b: byId[e.target], w: e.weight }));
  const bg = Array.from({ length: 160 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.2 + 0.2, p: Math.random() * 6 }));
  let selected = null, hover = null, drag = null, moved = false, alpha = 1, raf = 0;
  // Only the ~14 most important stars are labelled until you hover or select one.
  const labelCut = [...nodes].sort((a, b) => b.score - a.score)[Math.min(13, nodes.length - 1)]?.score ?? 0;
  const neighbours = (n) => new Set(edges.flatMap((e) => (e.a === n ? [e.b] : e.b === n ? [e.a] : [])));

  function resize() {
    dpr = window.devicePixelRatio || 1;
    W = sky.clientWidth; H = sky.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function step() {
    if (alpha < 0.005 && !drag) return;
    const repel = Math.max(2400, ((W * H) / Math.max(nodes.length, 1)) * 0.28); // spread to fill the sky
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy || 0.01;
        const f = (repel / d2) * alpha, d = Math.sqrt(d2);
        dx /= d; dy /= d;
        a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
      }
    }
    for (const e of edges) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.hypot(dx, dy) || 1;
      const f = ((d - 140) / d) * 0.015 * alpha;
      e.a.vx += dx * f; e.a.vy += dy * f; e.b.vx -= dx * f; e.b.vy -= dy * f;
    }
    const sx = W / Math.max(H, 1);
    for (const n of nodes) {
      n.vx -= n.x * 0.006 * alpha / Math.max(sx, 1); n.vy -= n.y * 0.009 * alpha;
      if (n === drag) { n.vx = n.vy = 0; continue; }
      n.vx *= 0.82; n.vy *= 0.82; n.x += n.vx; n.y += n.vy;
      const mx = W / 2 - 60, my = H / 2 - 40;
      n.x = Math.max(-mx, Math.min(mx, n.x)); n.y = Math.max(-my, Math.min(my, n.y));
    }
    alpha *= 0.985;
  }

  function draw(t) {
    g.clearRect(0, 0, W, H);
    for (const s of bg) {
      g.globalAlpha = 0.35 + 0.35 * Math.sin(t / 900 + s.p);
      g.fillStyle = "#fff"; g.beginPath(); g.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    g.save(); g.translate(W / 2, H / 2);
    const focus = selected || hover, near = focus ? neighbours(focus) : null;
    for (const e of edges) {
      const on = focus && (e.a === focus || e.b === focus);
      g.strokeStyle = on ? "rgba(190,200,255,.75)" : `rgba(160,170,255,${focus ? 0.06 : 0.12 + Math.min(e.w, 4) * 0.04})`;
      g.lineWidth = on ? 1.6 : 1;
      g.beginPath(); g.moveTo(e.a.x, e.a.y); g.lineTo(e.b.x, e.b.y); g.stroke();
    }
    for (const n of nodes) {
      const dim = focus && n !== focus && !near.has(n);
      const col = colorFor(n.mastery);
      const glow = g.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r * 3.2);
      glow.addColorStop(0, col + (dim ? "33" : "aa")); glow.addColorStop(1, col + "00");
      g.fillStyle = glow; g.beginPath(); g.arc(n.x, n.y, n.r * 3.2, 0, Math.PI * 2); g.fill();
      g.fillStyle = dim ? col + "55" : col; g.beginPath(); g.arc(n.x, n.y, n.r * (n === focus ? 1.25 : 1), 0, Math.PI * 2); g.fill();
      if (!dim && ((!focus && n.score >= labelCut) || n === focus || (near && near.has(n)))) {
        g.font = `${n === focus ? 600 : 500} ${n === focus ? 14 : 12}px "Instrument Sans", sans-serif`;
        g.fillStyle = n === focus ? "#fff" : "rgba(225,229,255,.85)"; g.textAlign = "center";
        const half = g.measureText(n.label).width / 2 + 6; // keep labels inside the sky
        const lx = Math.max(-W / 2 + half, Math.min(W / 2 - half, n.x));
        g.fillText(n.label, lx, Math.max(-H / 2 + 16, n.y - n.r - 8));
      }
    }
    g.restore();
  }

  function loop(t) { step(); draw(t); raf = requestAnimationFrame(loop); }

  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left - W / 2, y: e.clientY - r.top - H / 2 }; };
  const hit = (p) => nodes.find((n) => Math.hypot(n.x - p.x, n.y - p.y) < Math.max(n.r + 6, 12));

  canvas.addEventListener("pointerdown", (e) => {
    const n = hit(pos(e)); moved = false;
    if (n) { drag = n; canvas.setPointerCapture(e.pointerId); canvas.classList.add("dragging"); }
  });
  canvas.addEventListener("pointermove", (e) => {
    const p = pos(e);
    if (drag) { drag.x = p.x; drag.y = p.y; moved = true; alpha = Math.max(alpha, 0.3); return; }
    hover = hit(p) || null;
    canvas.style.cursor = hover ? "pointer" : "grab";
  });
  canvas.addEventListener("pointerup", (e) => {
    const n = drag; drag = null; canvas.classList.remove("dragging");
    if (!moved) select(n || hit(pos(e)) || null);
  });

  function select(n) {
    selected = n;
    if (!n) { panel.hidden = true; return; }
    const m = n.mastery == null ? "Not practised yet" : `Mastery ${Math.round(n.mastery * 100)}%`;
    panel.hidden = false;
    panel.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:start;gap:8px"><h3>${esc(n.label)}</h3>
        <button class="btn small ghost" id="x" aria-label="Close">${icon("x")}</button></div>
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px;font-size:12.5px;color:#c9cdf0"><span style="width:9px;height:9px;border-radius:50%;background:${colorFor(n.mastery)}"></span>${m} · linked to ${neighbours(n).size}</div>
      <p>${esc(n.definition || "No defining sentence found in your notes.")}</p>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn small pen" data-go="ask">${icon("ask")} Ask</button>
        <button class="btn small" data-go="quiz">${icon("quiz")} Quiz me</button>
        <button class="btn small" data-go="viva">${icon("viva")} Viva</button></div>`;
    $("#x", panel).addEventListener("click", () => select(null));
    panel.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => {
      const v = b.dataset.go;
      ctx.go(v, v === "ask" ? { q: `Explain ${n.label}` } : { topic: n.label });
    }));
  }

  const ro = new ResizeObserver(resize);
  ro.observe(sky);
  resize();
  raf = requestAnimationFrame(loop);
  ctx.onLeave(() => { cancelAnimationFrame(raf); ro.disconnect(); });
}
