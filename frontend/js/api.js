// Thin wrapper around fetch() for the FastAPI backend.
async function request(method, url, body, isForm = false) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    if (isForm) opts.body = body;
    else { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
  }
  const res = await fetch(url, opts);
  // Signed out (the site has a password and the cookie expired): back to the sign-in page.
  if (res.status === 401 && url !== "/api/login") { location.href = "/login.html"; return new Promise(() => {}); }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new Error((data && (data.detail || data.error)) || `Request failed (${res.status})`);
  return data;
}

const c = (id) => `/api/courses/${id}`;

export const api = {
  status: () => request("GET", "/api/status"),
  logout: () => request("POST", "/api/logout"),
  presets: () => request("GET", "/api/presets"),
  courses: () => request("GET", "/api/courses"),
  createCourse: (name, emoji) => request("POST", "/api/courses", { name, emoji }),
  renameCourse: (id, name, emoji) => request("PATCH", c(id), { name, emoji }),
  deleteCourse: (id) => request("DELETE", c(id)),
  course: (id) => request("GET", c(id)),
  upload: (id, files) => {
    const form = new FormData();
    for (const f of files) form.append("files", f);
    return request("POST", `${c(id)}/documents`, form, true);
  },
  deleteDoc: (id, docId) => request("DELETE", `${c(id)}/documents/${docId}`),
  llmSettings: () => request("GET", "/api/settings/llm"),
  connectLLM: (provider, api_key, model = "") => request("POST", "/api/settings/llm", { provider, api_key, model }),
  disconnectLLM: () => request("DELETE", "/api/settings/llm"),
  pack: (id) => request("GET", `${c(id)}/pack`),
  packPart: (id, part, fresh = false) => request("POST", `${c(id)}/pack/${part}${fresh ? "?fresh=true" : ""}`),
  chunk: (id, chunkId) => request("GET", `${c(id)}/chunks/${chunkId}`),
  ask: (id, question, history, style) => request("POST", `${c(id)}/ask`, { question, history, style }),
  mcq: (id, body) => request("POST", `${c(id)}/mcq`, body),
  flashcards: (id, body) => request("POST", `${c(id)}/flashcards`, body),
  paper: (id, body) => request("POST", `${c(id)}/paper`, body),
  vivaQuestion: (id, topic) => request("POST", `${c(id)}/viva/question`, { topic }),
  vivaGrade: (id, body) => request("POST", `${c(id)}/viva/grade`, body),
  record: (id, attempts) => request("POST", `${c(id)}/progress`, attempts),
  progress: (id) => request("GET", `${c(id)}/progress`),
  graph: (id) => request("GET", `${c(id)}/graph`),
};
