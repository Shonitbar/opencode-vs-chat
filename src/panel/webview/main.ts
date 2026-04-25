type EditorContext = {
  filePath: string | null;
  selection: string | null;
  workspaceRoot: string | null;
  gitBranch: string | null;
};

type ExtMessage =
  | { type: "part"; partID: string; text: string }
  | { type: "userEcho"; text: string; context: EditorContext | null }
  | { type: "done" }
  | { type: "error"; message: string }
  | { type: "session"; id: string }
  | { type: "connected"; status: boolean }
  | { type: "branch"; branch: string | null }
  | { type: "reset" };

type WebviewMessage =
  | { type: "send"; text: string }
  | { type: "newSession" }
  | { type: "ready" };

declare function acquireVsCodeApi(): { postMessage: (msg: WebviewMessage) => void };

const vscode = acquireVsCodeApi();

const els = {
  messages: document.getElementById("messages") as HTMLDivElement,
  emptyState: document.getElementById("empty-state") as HTMLDivElement,
  input: document.getElementById("input") as HTMLTextAreaElement,
  send: document.getElementById("send") as HTMLButtonElement,
  newSession: document.getElementById("new-session") as HTMLButtonElement,
  statusDot: document.getElementById("status-dot") as HTMLSpanElement,
  branch: document.getElementById("branch") as HTMLSpanElement,
};

interface AssistantState {
  container: HTMLDivElement;
  content: HTMLDivElement;
  cursor: HTMLSpanElement;
  parts: Map<string, string>;
  order: string[];
}

let streaming = false;
let currentAssistant: AssistantState | null = null;

function post(msg: WebviewMessage): void {
  vscode.postMessage(msg);
}

function clearEmptyState(): void {
  if (els.emptyState.parentElement) els.emptyState.remove();
}

function scrollToBottom(): void {
  els.messages.scrollTop = els.messages.scrollHeight;
}

// ── Bubble builders ──────────────────────────────────────────────────────────

function addContextPill(ctx: EditorContext | null): void {
  if (!ctx?.filePath) return;
  const pill = document.createElement("div");
  pill.className = "context-pill";
  const name = ctx.filePath.split(/[\\/]/).pop() ?? ctx.filePath;
  pill.textContent = ctx.selection ? `📎 ${name} (selection)` : `📎 ${name}`;
  pill.title = ctx.filePath;
  els.messages.appendChild(pill);
}

function addUserBubble(text: string, ctx: EditorContext | null): void {
  clearEmptyState();
  addContextPill(ctx);
  const bubble = document.createElement("div");
  bubble.className = "bubble user";
  const body = document.createElement("div");
  body.className = "bubble-body";
  body.textContent = text;
  bubble.appendChild(body);
  els.messages.appendChild(bubble);
  scrollToBottom();
}

function startAssistantBubble(): void {
  clearEmptyState();
  const container = document.createElement("div");
  container.className = "bubble assistant";

  const body = document.createElement("div");
  body.className = "bubble-body";

  const content = document.createElement("div");
  content.className = "md-content";

  const cursor = document.createElement("span");
  cursor.className = "cursor";
  cursor.textContent = "▌";

  body.appendChild(content);
  body.appendChild(cursor);
  container.appendChild(body);
  els.messages.appendChild(container);

  currentAssistant = { container, content, cursor, parts: new Map(), order: [] };
  scrollToBottom();
}

function renderAssistant(): void {
  if (!currentAssistant) return;
  const text = currentAssistant.order
    .map((id) => currentAssistant!.parts.get(id) ?? "")
    .join("\n\n")
    .trim();
  currentAssistant.content.innerHTML = text ? renderMarkdown(text) : "";
  scrollToBottom();
}

function addErrorBubble(message: string): void {
  clearEmptyState();
  const bubble = document.createElement("div");
  bubble.className = "bubble error";
  const body = document.createElement("div");
  body.className = "bubble-body";
  body.textContent = message;
  bubble.appendChild(body);
  els.messages.appendChild(bubble);
  scrollToBottom();
}

function setStreaming(value: boolean): void {
  streaming = value;
  els.send.disabled = value;
  els.input.disabled = value;
  if (currentAssistant) {
    currentAssistant.cursor.style.display = value ? "inline" : "none";
  }
}

function resetConversation(): void {
  currentAssistant = null;
  streaming = false;
  els.send.disabled = false;
  els.input.disabled = false;
  els.messages.innerHTML = "";
  els.messages.appendChild(els.emptyState);
}

// ── Markdown renderer ────────────────────────────────────────────────────────

function renderMarkdown(md: string): string {
  // Step 1: extract fenced code blocks before any other processing
  const segs: Array<{ kind: "text"; src: string } | { kind: "code"; src: string; lang: string }> =
    [];
  const codeBlockRe = /^```([^\n]*)\n([\s\S]*?)^```/gm;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = codeBlockRe.exec(md)) !== null) {
    if (m.index > last) segs.push({ kind: "text", src: md.slice(last, m.index) });
    segs.push({ kind: "code", src: m[2].replace(/\n$/, ""), lang: m[1].trim() });
    last = codeBlockRe.lastIndex;
  }
  if (last < md.length) segs.push({ kind: "text", src: md.slice(last) });

  return segs
    .map((seg) => {
      if (seg.kind === "code") {
        const attr = seg.lang ? ` data-lang="${esc(seg.lang)}"` : "";
        return `<pre${attr}><code>${esc(seg.src)}</code></pre>`;
      }
      return textBlocksToHtml(seg.src);
    })
    .join("");
}

function textBlocksToHtml(text: string): string {
  const lines = text.split("\n");
  let html = "";
  let paraLines: string[] = [];
  let listItems: { ordered: boolean; content: string }[] = [];
  let listOrdered: boolean | null = null;

  const flushPara = () => {
    const s = paraLines.map((l) => l.trimEnd()).join("<br>").trim();
    if (s) html += `<p>${renderInline(s)}</p>`;
    paraLines = [];
  };

  const flushList = () => {
    if (!listItems.length) return;
    const tag = listOrdered ? "ol" : "ul";
    html += `<${tag}>${listItems.map((li) => `<li>${renderInline(li.content)}</li>`).join("")}</${tag}>`;
    listItems = [];
    listOrdered = null;
  };

  for (const line of lines) {
    const h3 = line.match(/^### (.+)/);
    const h2 = line.match(/^## (.+)/);
    const h1 = line.match(/^# (.+)/);
    const ulItem = line.match(/^[ \t]*[-*] (.+)/);
    const olItem = line.match(/^[ \t]*\d+\. (.+)/);
    const hr = /^(?:-{3,}|\*{3,}|_{3,})$/.test(line.trim());

    if (h1 || h2 || h3) {
      flushPara();
      flushList();
      const lvl = h3 ? 3 : h2 ? 2 : 1;
      html += `<h${lvl}>${renderInline((h3 ?? h2 ?? h1)![1])}</h${lvl}>`;
    } else if (hr) {
      flushPara();
      flushList();
      html += "<hr>";
    } else if (ulItem) {
      flushPara();
      if (listOrdered === true) flushList();
      listOrdered = false;
      listItems.push({ ordered: false, content: ulItem[1] });
    } else if (olItem) {
      flushPara();
      if (listOrdered === false) flushList();
      listOrdered = true;
      listItems.push({ ordered: true, content: olItem[1] });
    } else if (line.trim() === "") {
      flushPara();
      flushList();
    } else {
      if (listItems.length) flushList();
      paraLines.push(line);
    }
  }
  flushPara();
  flushList();
  return html;
}

/** Single-pass inline renderer: inline-code, **bold**, *italic*, _italic_ */
function renderInline(raw: string): string {
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];

    // inline code: `...`
    if (ch === "`") {
      const end = raw.indexOf("`", i + 1);
      if (end !== -1) {
        out += `<code>${esc(raw.slice(i + 1, end))}</code>`;
        i = end + 1;
        continue;
      }
    }

    // **bold**
    if (ch === "*" && raw[i + 1] === "*") {
      const end = raw.indexOf("**", i + 2);
      if (end !== -1) {
        out += `<strong>${renderInline(raw.slice(i + 2, end))}</strong>`;
        i = end + 2;
        continue;
      }
    }

    // *italic* (single star, not double)
    if (ch === "*" && raw[i + 1] !== "*" && raw[i + 1] !== " ") {
      const end = raw.indexOf("*", i + 1);
      if (end !== -1 && raw[end - 1] !== " ") {
        out += `<em>${renderInline(raw.slice(i + 1, end))}</em>`;
        i = end + 1;
        continue;
      }
    }

    // _italic_
    if (ch === "_") {
      const end = raw.indexOf("_", i + 1);
      if (end !== -1) {
        out += `<em>${renderInline(raw.slice(i + 1, end))}</em>`;
        i = end + 1;
        continue;
      }
    }

    // HTML-escape this character
    out +=
      ch === "&"
        ? "&amp;"
        : ch === "<"
          ? "&lt;"
          : ch === ">"
            ? "&gt;"
            : ch === '"'
              ? "&quot;"
              : ch;
    i++;
  }
  return out;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ── Input handling ───────────────────────────────────────────────────────────

function submit(): void {
  const text = els.input.value.trim();
  if (!text || streaming) return;
  els.input.value = "";
  autosize();
  setStreaming(true);
  post({ type: "send", text });
}

function autosize(): void {
  els.input.style.height = "auto";
  els.input.style.height = `${Math.min(els.input.scrollHeight, 180)}px`;
}

els.send.addEventListener("click", submit);
els.newSession.addEventListener("click", () => post({ type: "newSession" }));
els.input.addEventListener("input", autosize);
els.input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    submit();
  }
});

// ── Extension message handler ─────────────────────────────────────────────────

window.addEventListener("message", (event: MessageEvent<ExtMessage>) => {
  const msg = event.data;
  switch (msg.type) {
    case "userEcho":
      addUserBubble(msg.text, msg.context);
      break;

    case "part": {
      if (!currentAssistant) startAssistantBubble();
      const a = currentAssistant!;
      if (!a.parts.has(msg.partID)) a.order.push(msg.partID);
      a.parts.set(msg.partID, msg.text);
      renderAssistant();
      break;
    }

    case "done":
      setStreaming(false);
      currentAssistant = null;
      break;

    case "error":
      setStreaming(false);
      currentAssistant = null;
      addErrorBubble(msg.message);
      break;

    case "connected":
      els.statusDot.classList.toggle("connected", msg.status);
      els.statusDot.title = msg.status
        ? "Connected to opencode server"
        : "Disconnected — run `opencode serve`";
      break;

    case "branch":
      if (msg.branch) {
        els.branch.textContent = msg.branch;
        els.branch.hidden = false;
      } else {
        els.branch.hidden = true;
      }
      break;

    case "session":
      break;

    case "reset":
      resetConversation();
      break;
  }
});

post({ type: "ready" });
autosize();
