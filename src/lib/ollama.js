// Local inference via Ollama — no keys, no cloud, no cost.
// Inside Tauri we use the native http plugin (no CORS/origin restrictions);
// in the browser (vite dev) we fall back to window.fetch, which Ollama's
// default localhost origins allow.

const CANDIDATE_BASES = ["http://127.0.0.1:11434", "http://localhost:11434"];
let BASE = CANDIDATE_BASES[0];

const isTauri = () => typeof window !== "undefined" && !!window.__TAURI_INTERNALS__;

// Bypass OS system proxies for local loopback requests. tauri-plugin-http does not
// expose reqwest::ClientBuilder::no_proxy(), but setting a proxy disables reqwest's
// auto_sys_proxy and noProxy exempts loopback hosts so requests connect directly.
const LOOPBACK_PROXY = {
  all: { url: "http://127.0.0.1:1", noProxy: "localhost,127.0.0.1,::1" },
};

// The plugin adds `Origin: <the window's address>`. On Windows that is http://tauri.localhost, which
// Ollama does not allow: it answers 403. An empty Origin removes the header (Cargo feature
// "unsafe-headers" of tauri-plugin-http).
function loopbackInit(init = {}) {
  if (!isTauri()) return init;
  return { ...init, headers: { ...init.headers, Origin: "" }, proxy: LOOPBACK_PROXY };
}

async function getFetch() {
  if (isTauri()) {
    const mod = await import("@tauri-apps/plugin-http");
    return mod.fetch;
  }
  return window.fetch.bind(window);
}

export async function ollamaHealth() {
  const f = await getFetch();
  const bases = [BASE, ...CANDIDATE_BASES.filter((b) => b !== BASE)];
  for (const base of bases) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await f(`${base}/api/tags`, loopbackInit({ signal: controller.signal }));
      if (!res.ok) continue;
      const data = await res.json();
      BASE = base;
      const models = (data.models || [])
        .map((m) => m.name)
        .filter((n) => !n.includes("embed"));
      return { running: true, models };
    } catch {
      // Try the next loopback address before reporting Ollama offline.
    } finally {
      clearTimeout(timer);
    }
  }
  return { running: false, models: [] };
}

// Streams { content } chunks. messages: [{role, content, images?}]
export async function* streamChat({ model, messages, signal }) {
  const f = await getFetch();
  const res = await f(`${BASE}/api/chat`, loopbackInit({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // 16k context so grounding excerpts + history fit (Ollama's default 4k truncates).
    body: JSON.stringify({ model, messages, stream: true, options: { num_ctx: 16384 } }),
    signal,
  }));
  if (!res.ok) {
    let msg = `Ollama error (${res.status})`;
    try {
      const e = await res.json();
      if (e.error) msg = e.error;
    } catch { /* ignore */ }
    throw new Error(msg);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (obj.error) throw new Error(obj.error);
      const content = obj.message?.content;
      if (content) yield { content };
      if (obj.done) return;
    }
  }
}

// Ask the model to formulate the single best grounding query for this message.
// A person's name → search the person; a math problem → search the method; etc.
// The messages of that request; the publik engine (lib/publik.js) sends the same ones.
export function queryMessages({ userText, lastAssistant }) {
  return [
    {
      role: "system",
      content:
        "You turn a user's chat message into ONE web search query that would gather the most useful " +
        "grounding context before answering. Decide the right kind of query yourself: for a person, " +
        "company, or product, search the name; for news or anything time-sensitive, search the topic " +
        "with the current year; for a how-to or math problem, search the method or concept; for a " +
        "coding error, search the error message. Reply with the query text ONLY — no quotes, no " +
        "explanation, one line.",
    },
    ...(lastAssistant
      ? [{ role: "system", content: `For context, your previous reply was about: ${lastAssistant.slice(0, 300)}` }]
      : []),
    { role: "user", content: userText.slice(0, 1500) },
  ];
}

// The model's reply as one clean query, or the start of the message when it is unusable.
export function cleanQuery(raw, userText) {
  let q = (raw || "").split("\n")[0].trim();
  q = q.replace(/^["'`]+|["'`]+$/g, "").replace(/^(search|query):\s*/i, "").trim();
  if (!q || q.length > 160) q = userText.slice(0, 120);
  return q;
}

export async function generateQuery({ model, userText, lastAssistant }) {
  const f = await getFetch();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await f(`${BASE}/api/chat`, loopbackInit({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        options: { temperature: 0.2, num_predict: 48 },
        messages: queryMessages({ userText, lastAssistant }),
      }),
      signal: controller.signal,
    }));
    if (!res.ok) throw new Error(`query generation failed (${res.status})`);
    const data = await res.json();
    return cleanQuery(data.message?.content, userText);
  } finally {
    clearTimeout(timer);
  }
}

export function systemPrompt({ studyMode }) {
  const today = new Date().toLocaleDateString("en-US", {
    year: "numeric", month: "long", day: "numeric",
  });
  let p =
    "You are a helpful assistant running locally on the user's computer. " +
    "Be genuinely useful without the fluff: clear, warm, and direct. " +
    "Format answers with Markdown when it helps (headings, lists, tables, code blocks with language tags, " +
    "and LaTeX math in $...$ or $$...$$ when writing equations). " +
    `Today's date is ${today}.`;
  if (studyMode) {
    p +=
      "\n\nSTUDY MODE is on: act as a patient tutor. Break concepts into steps, check understanding " +
      "with short questions, use worked examples, and don't just hand over final answers to homework — " +
      "guide the user to reach them.";
  }
  return p;
}