// Study pack: after an upload, the app builds a summary, MCQs, flashcards and a
// mid-sem paper from the files, one after another. Parts are cached on the server,
// and this module remembers progress so leaving Home doesn't restart anything.
import { api } from "./api.js";

export const PARTS = ["summary", "mcqs", "flashcards", "paper"];
const packs = {}; // courseId -> { data, pending, errors, subs, running }

function entry(cid) {
  return (packs[cid] ||= { data: {}, pending: null, errors: {}, subs: new Set(), running: false, loaded: false });
}
const emit = (s) => s.subs.forEach((fn) => fn(s));

// Call fn now and whenever the pack changes. Returns an unsubscribe function.
export function watchPack(cid, fn) {
  const s = entry(cid);
  s.subs.add(fn);
  fn(s);
  build(cid);
  return () => s.subs.delete(fn);
}

async function build(cid) {
  const s = entry(cid);
  if (s.running) return;
  s.running = true;
  try {
    if (!s.loaded) {
      Object.assign(s.data, await api.pack(cid));
      s.loaded = true;
      emit(s);
    }
    for (const part of PARTS) {
      if (s.data[part] || s.errors[part]) continue;
      s.pending = part;
      emit(s);
      try { s.data[part] = await api.packPart(cid, part); } catch (e) { s.errors[part] = e.message; }
      s.pending = null;
      emit(s);
    }
  } catch (e) {
    s.errors.load = e.message;
    emit(s);
  } finally {
    s.running = false;
  }
}

// One part, from memory if ready, otherwise from the server (which caches it).
export async function packPart(cid, part) {
  const s = entry(cid);
  if (!s.data[part]) s.data[part] = await api.packPart(cid, part);
  return s.data[part];
}

// The files changed: forget the old pack so a new one is built.
export function resetPack(cid) {
  const old = packs[cid];
  delete packs[cid];
  if (old) entry(cid).subs = old.subs;
}
