// Chatbot con Cloudflare Workers AI (Llama 3.1 8B Instruct).
//
// Endpoints:
//   GET  /              -> frontend HTML con chat
//   POST /api/chat      -> recibe { messages, system? }, devuelve stream de tokens (text/event-stream)
//
// Modelo: @cf/meta/llama-3.1-8b-instruct (configurable en wrangler.toml > [vars] > MODEL).
// El historial NO se persiste en el servidor: el cliente lo manda completo cada turno.

const MAX_MESSAGES = 30;        // limite anti-loop del cliente
const MAX_CONTENT_LEN = 4000;   // por mensaje

function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function requireAuth(request, env) {
  const auth = request.headers.get("authorization") || "";
  const expected = `Bearer ${env.AUTH_TOKEN || ""}`;
  return env.AUTH_TOKEN && auth === expected;
}

// =========================================================
// Frontend HTML
// =========================================================
function homePage() {
  return `<!doctype html>
<html lang="es"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Chat AI · Llama 3.1</title>
<style>
  :root{--bg:#0b0d12;--surface:#141821;--surface-2:#1c2230;--text:#e8ecf1;--muted:#8a93a6;--accent:#f6821f;--border:#2a3142;--green:#4ade80;--red:#f87171;--blue:#60a5fa}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,sans-serif;line-height:1.5}
  .container{max-width:760px;margin:0 auto;padding:1rem;height:100vh;display:flex;flex-direction:column}
  h1{color:var(--accent);margin:0;font-size:1.3rem}
  .lead{color:var(--muted);font-size:.85rem;margin:.2rem 0 1rem}
  .top{display:flex;justify-content:space-between;align-items:flex-end;gap:.5rem;padding-bottom:.8rem;border-bottom:1px solid var(--border);margin-bottom:.8rem}
  .top .actions{display:flex;gap:.4rem;align-items:center}
  input,textarea,button{font-family:inherit;font-size:.95rem;border-radius:6px;border:1px solid var(--border);background:var(--bg);color:var(--text);padding:.5rem .7rem}
  input.token{background:var(--surface);width:200px;font-family:Consolas,monospace;font-size:.78rem}
  button{background:var(--accent);color:var(--bg);font-weight:600;cursor:pointer;border:none;padding:.5rem .9rem}
  button:disabled{opacity:.5;cursor:not-allowed}
  button:hover:not(:disabled){opacity:.9}
  button.ghost{background:transparent;color:var(--muted);border:1px solid var(--border)}
  button.ghost:hover{color:var(--text)}
  .messages{flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:.7rem;padding-right:.3rem}
  .msg{padding:.7rem 1rem;border-radius:10px;max-width:85%;word-wrap:break-word;white-space:pre-wrap;font-size:.95rem;line-height:1.45}
  .msg.user{align-self:flex-end;background:var(--accent);color:var(--bg);font-weight:500}
  .msg.assistant{align-self:flex-start;background:var(--surface);border:1px solid var(--border)}
  .msg.system{align-self:center;background:var(--surface-2);color:var(--muted);font-size:.78rem;font-style:italic;max-width:90%;text-align:center}
  .msg.error{align-self:center;background:rgba(248,113,113,.1);border:1px solid var(--red);color:var(--red);font-size:.85rem}
  .msg .role{font-size:.65rem;text-transform:uppercase;letter-spacing:.1em;opacity:.6;margin-bottom:.3rem}
  .input-row{display:flex;gap:.5rem;padding-top:.8rem;border-top:1px solid var(--border);margin-top:.5rem}
  .input-row textarea{flex:1;resize:none;min-height:60px;font-family:inherit}
  .typing{display:inline-block;color:var(--muted);font-style:italic;font-size:.85rem}
  .typing::after{content:"";display:inline-block;width:6px;height:6px;background:var(--accent);border-radius:50%;margin-left:.3rem;animation:blink 1s infinite}
  @keyframes blink{0%,100%{opacity:.3}50%{opacity:1}}
  .empty{text-align:center;color:var(--muted);font-size:.85rem;padding:2rem 1rem}
  .empty kbd{background:var(--surface-2);border:1px solid var(--border);padding:.1rem .4rem;border-radius:4px;font-family:monospace;font-size:.75rem}
</style>
</head><body>
<div class="container">
  <div class="top">
    <div>
      <h1>Chat AI</h1>
      <p class="lead">Llama 3.1 8B Instruct en el edge de Cloudflare</p>
    </div>
    <div class="actions">
      <input type="password" id="token" class="token" placeholder="AUTH_TOKEN"/>
      <button class="ghost" id="clear">Limpiar</button>
    </div>
  </div>

  <div id="messages" class="messages">
    <div class="empty">
      Empeza a charlar abajo.<br>
      Mandas con <kbd>Enter</kbd>, nueva linea con <kbd>Shift</kbd>+<kbd>Enter</kbd>.
    </div>
  </div>

  <form id="form" class="input-row">
    <textarea id="input" placeholder="Escribi tu mensaje..." required></textarea>
    <button type="submit" id="send">Enviar</button>
  </form>
</div>

<script>
const $msgs = document.getElementById("messages");
const $form = document.getElementById("form");
const $input = document.getElementById("input");
const $send = document.getElementById("send");
const $clear = document.getElementById("clear");
const $token = document.getElementById("token");

$token.value = localStorage.getItem("token-chat") || "";
$token.addEventListener("change", () => localStorage.setItem("token-chat", $token.value));

let history = JSON.parse(localStorage.getItem("chat-history") || "[]");
let busy = false;

function persist(){ localStorage.setItem("chat-history", JSON.stringify(history)); }

function escapeHtml(s){return s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

function render(){
  if (!history.length){
    $msgs.innerHTML = '<div class="empty">Empeza a charlar abajo.<br>Mandas con <kbd>Enter</kbd>, nueva linea con <kbd>Shift</kbd>+<kbd>Enter</kbd>.</div>';
    return;
  }
  $msgs.innerHTML = history.map(m => \`<div class="msg \${m.role}"><div class="role">\${m.role}</div>\${escapeHtml(m.content)}</div>\`).join("");
  $msgs.scrollTop = $msgs.scrollHeight;
}

function appendStreaming(text){
  let last = $msgs.querySelector(".msg.assistant:last-child");
  if (!last || last.dataset.done === "1") {
    last = document.createElement("div");
    last.className = "msg assistant";
    last.innerHTML = '<div class="role">assistant</div><span class="body"></span>';
    $msgs.appendChild(last);
  }
  const body = last.querySelector(".body");
  body.textContent += text;
  $msgs.scrollTop = $msgs.scrollHeight;
  return last;
}

$form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  const text = $input.value.trim();
  if (!text) return;

  history.push({ role: "user", content: text });
  persist();
  render();
  $input.value = "";
  busy = true;
  $send.disabled = true;

  // Indicador "typing"
  const placeholder = document.createElement("div");
  placeholder.className = "msg assistant";
  placeholder.innerHTML = '<div class="role">assistant</div><span class="typing">pensando</span>';
  $msgs.appendChild(placeholder);
  $msgs.scrollTop = $msgs.scrollHeight;

  try {
    const r = await fetch("/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + $token.value,
      },
      body: JSON.stringify({ messages: history }),
    });

    if (!r.ok) {
      placeholder.remove();
      const err = await r.json().catch(()=>({}));
      const errEl = document.createElement("div");
      errEl.className = "msg error";
      errEl.textContent = "Error: " + (err.error || ("HTTP " + r.status));
      $msgs.appendChild(errEl);
      return;
    }

    placeholder.remove();
    const last = document.createElement("div");
    last.className = "msg assistant";
    last.innerHTML = '<div class="role">assistant</div><span class="body"></span>';
    const body = last.querySelector(".body");
    $msgs.appendChild(last);

    // Leer el stream SSE
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let full = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        try {
          const json = JSON.parse(payload);
          if (json.response) {
            body.textContent += json.response;
            full += json.response;
            $msgs.scrollTop = $msgs.scrollHeight;
          }
        } catch {}
      }
    }

    last.dataset.done = "1";
    history.push({ role: "assistant", content: full });
    persist();
  } catch (e) {
    placeholder.remove();
    const errEl = document.createElement("div");
    errEl.className = "msg error";
    errEl.textContent = "Error de red: " + e.message;
    $msgs.appendChild(errEl);
  } finally {
    busy = false;
    $send.disabled = false;
    $input.focus();
  }
});

$clear.addEventListener("click", () => {
  if (!confirm("Limpiar historial?")) return;
  history = [];
  persist();
  render();
});

$input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $form.dispatchEvent(new Event("submit"));
  }
});

render();
</script>
</body></html>`;
}

// =========================================================
// Chat endpoint con streaming
// =========================================================
async function handleChat(request, env) {
  if (!requireAuth(request, env)) return json({ error: "unauthorized" }, 401);

  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }

  const messages = Array.isArray(body.messages) ? body.messages : null;
  if (!messages || !messages.length) return json({ error: "no_messages" }, 400);
  if (messages.length > MAX_MESSAGES) return json({ error: "too_many_messages", max: MAX_MESSAGES }, 400);

  // Validacion basica de cada mensaje
  for (const m of messages) {
    if (!m || typeof m !== "object") return json({ error: "invalid_message" }, 400);
    if (!["user", "assistant", "system"].includes(m.role)) return json({ error: "invalid_role", got: m.role }, 400);
    if (typeof m.content !== "string" || !m.content.length) return json({ error: "invalid_content" }, 400);
    if (m.content.length > MAX_CONTENT_LEN) return json({ error: "content_too_long", max: MAX_CONTENT_LEN }, 400);
  }

  // Prepend system prompt si el cliente no envia uno
  const finalMessages = messages[0]?.role === "system"
    ? messages
    : [{ role: "system", content: env.SYSTEM_PROMPT || "You are a helpful assistant." }, ...messages];

  const model = env.MODEL || "@cf/meta/llama-3.1-8b-instruct";

  // env.AI.run con stream:true devuelve un ReadableStream en formato SSE
  // (cada chunk: "data: { \"response\": \"...\" }\\n\\n")
  const stream = await env.AI.run(model, {
    messages: finalMessages,
    stream: true,
    max_tokens: 1024,
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      "x-model": model,
    },
  });
}

// =========================================================
// Router
// =========================================================
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method;

    if (pathname === "/" && method === "GET") return html(homePage());

    if (pathname === "/api/chat") {
      if (method === "POST") return handleChat(request, env);
      return json({ error: "method_not_allowed" }, 405);
    }

    return json({ error: "not_found", path: pathname }, 404);
  },
};
