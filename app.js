const API_BASE = "https://kemio-router.onrender.com";
const SVG_LOGO = `<svg width="18" height="18" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2" width="28" height="28" rx="7" fill="#09090b" stroke="#f4f4f5" stroke-width="2.4"/><path d="M11.5 9.5V22.5M11.5 16L20.5 9.5M14.8 13.7L21 22.5" stroke="#f4f4f5" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SVG_HERO = `<div class="hero-mark"><svg width="34" height="34" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2" width="28" height="28" rx="7" fill="#09090b" stroke="#f4f4f5" stroke-width="2.4"/><path d="M11.5 9.5V22.5M11.5 16L20.5 9.5M14.8 13.7L21 22.5" stroke="#f4f4f5" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`;
const ICON_SEND = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>`;
const ICON_STOP_GEN = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2.5"/></svg>`;
const ICON_COPY = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
const ICON_CHECK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="2.2"><polyline points="20 6 9 17 4 12"/></svg>`;
const ICON_SPEAK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const ICON_MUTE = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
const ICON_DOTS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>`;

let chats = JSON.parse(localStorage.getItem("kemi_chats") || "[]").filter(c => c.messages && c.messages.length > 0);
localStorage.setItem("kemi_chats", JSON.stringify(chats));
let currentId = null;
let incognitoMode = false;
let incognitoChat = { id: "incognito", title: "Incognito", messages: [], sessionId: "" };
let prefs = Object.assign({ name: "Rhema", tone: "natural", custom: "", stream: true, autoSpeak: false, voice: "", speed: 1.0 }, JSON.parse(localStorage.getItem("kemi_prefs_v1") || "{}"));
let pendingFiles = [], busy = false, abortCtrl = null, stopTyping = false, isRecording = false, liveActive = false, liveStream = null, liveAudioCtx = null, liveAnimId = null, dragId = null;

const feedEl = document.getElementById("feed"), promptEl = document.getElementById("prompt"), sendBtn = document.getElementById("send-btn"), pillsEl = document.getElementById("file-pills"), fileInput = document.getElementById("file-input");

function setGenerating(state) {
  busy = state;
  sendBtn.innerHTML = state ? ICON_STOP_GEN : ICON_SEND;
  sendBtn.title = state ? "Stop generating" : "Send";
}
function stopGeneration() {
  stopTyping = true;
  if (abortCtrl) { try { abortCtrl.abort(); } catch {} abortCtrl = null; }
}
function handlePrimaryBtn() { if (busy) stopGeneration(); else sendMessage(); }
sendBtn.onclick = handlePrimaryBtn;

function saveChats() { if (!incognitoMode) localStorage.setItem("kemi_chats", JSON.stringify(chats)); }
function getCurrentChat() { return incognitoMode ? incognitoChat : (chats.find(c => c.id === currentId) || null); }
function toggleDrawer() { document.getElementById("drawer")?.classList.toggle("hidden"); document.getElementById("rail-drawer")?.classList.toggle("active"); }

function toggleIncognito() {
  incognitoMode = !incognitoMode;
  document.getElementById("incog-btn")?.classList.toggle("incog-on", incognitoMode);
  document.getElementById("rail-incog")?.classList.toggle("incog-on", incognitoMode);
  const sub = document.getElementById("mode-sub"); if (sub) sub.textContent = incognitoMode ? "Incognito · Not saved" : "Local · RTX 4050";
  const foot = document.getElementById("footer-note"); if (foot) foot.textContent = incognitoMode ? "Incognito mode active — messages are not saved" : "Kemio is an AI, it can make mistakes.";
  if (incognitoMode) incognitoChat = { id: "incognito", title: "Incognito", messages: [], sessionId: "" };
  renderSidebar(); renderFeed();
}
function newChat() {
  if (incognitoMode) { incognitoChat = { id: "incognito", title: "Incognito", messages: [], sessionId: "" }; renderFeed(); return; }
  const id = "chat_" + Date.now();
  chats.unshift({ id, title: "New chat", pinned: false, messages: [], sessionId: "" });
  currentId = id; saveChats(); renderSidebar(); renderFeed();
}
function selectChat(id) { if (incognitoMode) toggleIncognito(); currentId = id; renderSidebar(); renderFeed(); }
function togglePin(id) { const c = chats.find(x => x.id === id); if (c) { c.pinned = !c.pinned; saveChats(); renderSidebar(); } }
function moveChat(id, dir) {
  const idx = chats.findIndex(x => x.id === id), swap = idx + dir;
  if (idx < 0 || swap < 0 || swap >= chats.length) return;
  [chats[idx], chats[swap]] = [chats[swap], chats[idx]]; saveChats(); renderSidebar();
}
function renameChat(id) {
  const c = chats.find(x => x.id === id); if (!c) return;
  const n = prompt("Rename chat:", c.title); if (n && n.trim()) { c.title = n.trim(); saveChats(); renderSidebar(); }
}
function deleteChat(id) {
  chats = chats.filter(c => c.id !== id);
  if (currentId === id) currentId = chats[0]?.id || null;
  saveChats(); renderSidebar(); renderFeed();
}
function clearAllChats() { if (!confirm("Delete all saved chats?")) return; chats = []; currentId = null; saveChats(); renderSidebar(); renderFeed(); closeSettings(); }
function exportChats() { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(chats, null, 2)], { type: "application/json" })); a.download = "kemi-chats.json"; a.click(); }
function closeCtxMenu() { document.querySelectorAll(".ctx-menu").forEach(el => el.remove()); document.querySelectorAll(".dots-btn.open").forEach(b => b.classList.remove("open")); }
document.addEventListener("click", closeCtxMenu);
function openChatMenu(id, btn, e) {
  e.stopPropagation();
  const wasOpen = btn.classList.contains("open");
  closeCtxMenu();
  if (wasOpen) return;
  btn.classList.add("open");
  const c = chats.find(x => x.id === id); if (!c) return;
  const r = btn.getBoundingClientRect();
  const menu = document.createElement("div"); menu.className = "ctx-menu";
  menu.style.top = Math.min(r.bottom + 4, window.innerHeight - 190) + "px";
  menu.style.left = Math.min(r.left, window.innerWidth - 165) + "px";
  menu.onclick = ev => ev.stopPropagation();
  const addItem = (label, fn, cls = "") => {
    const b = document.createElement("button"); b.className = "ctx-item " + cls; b.textContent = label;
    b.onclick = () => { closeCtxMenu(); fn(); }; menu.appendChild(b);
  };
  addItem(c.pinned ? "Unpin chat" : "Pin to top", () => togglePin(id));
  addItem("Move up", () => moveChat(id, -1));
  addItem("Move down", () => moveChat(id, 1));
  addItem("Rename", () => renameChat(id));
  addItem("Delete", () => deleteChat(id), "del");
  document.body.appendChild(menu);
}

function bindLongPress(el, onTrigger) {
  let timer = null, startX = 0, startY = 0;
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  el.addEventListener("pointerdown", e => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    startX = e.clientX; startY = e.clientY;
    timer = setTimeout(() => { timer = null; el.dataset.longPressed = "1"; onTrigger(e.clientX, e.clientY); }, 450);
  });
  el.addEventListener("pointermove", e => {
    if (timer && (Math.abs(e.clientX - startX) > 8 || Math.abs(e.clientY - startY) > 8)) clear();
  });
  el.addEventListener("pointerup", clear);
  el.addEventListener("pointercancel", clear);
  el.addEventListener("contextmenu", e => { e.preventDefault(); clear(); onTrigger(e.clientX, e.clientY); });
}

function openChatMenuAt(id, x, y, btn = null) {
  closeCtxMenu();
  if (btn) btn.classList.add("open");
  const c = chats.find(item => item.id === id); if (!c) return;
  const menu = document.createElement("div"); menu.className = "ctx-menu";
  menu.style.top = Math.min(y + 4, window.innerHeight - 195) + "px";
  menu.style.left = Math.min(x, window.innerWidth - 165) + "px";
  menu.onclick = ev => ev.stopPropagation();
  const addItem = (label, fn, cls = "") => {
    const b = document.createElement("button"); b.className = "ctx-item " + cls; b.textContent = label;
    b.onclick = () => { closeCtxMenu(); fn(); }; menu.appendChild(b);
  };
  addItem(c.pinned ? "Unpin chat" : "Pin to top", () => togglePin(id));
  addItem("Move up", () => moveChat(id, -1));
  addItem("Move down", () => moveChat(id, 1));
  addItem("Rename", () => renameChat(id));
  addItem("Delete", () => deleteChat(id), "del");
  document.body.appendChild(menu);
}

function renderSidebar() {
  const list = document.getElementById("history-list"); if (!list) return; list.innerHTML = "";
  const renderGroup = (label, items) => {
    if (!items.length) return;
    const h = document.createElement("div"); h.className = "hist-section"; h.textContent = label; list.appendChild(h);
    items.forEach(c => {
      const d = document.createElement("div");
      d.className = "hist-item" + (!incognitoMode && c.id === currentId ? " active" : "");
      d.dataset.chatId = c.id;
      d.draggable = true;
      d.addEventListener("dragstart", e => {
        dragId = c.id; d.classList.add("dragging");
        if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.id); }
      });
      d.addEventListener("dragend", () => {
        dragId = null; d.classList.remove("dragging");
        list.querySelectorAll(".hist-item").forEach(el => el.classList.remove("drag-over-top", "drag-over-bot"));
      });
      d.addEventListener("dragover", e => {
        e.preventDefault();
        if (!dragId || dragId === c.id) return;
        const rect = d.getBoundingClientRect();
        const top = (e.clientY - rect.top) < rect.height / 2;
        d.classList.toggle("drag-over-top", top);
        d.classList.toggle("drag-over-bot", !top);
      });
      d.addEventListener("dragleave", () => d.classList.remove("drag-over-top", "drag-over-bot"));
      d.addEventListener("drop", e => {
        e.preventDefault();
        const rect = d.getBoundingClientRect();
        const insertBefore = (e.clientY - rect.top) < rect.height / 2;
        d.classList.remove("drag-over-top", "drag-over-bot");
        const srcId = dragId || (e.dataTransfer && e.dataTransfer.getData("text/plain"));
        if (!srcId || srcId === c.id) return;
        const from = chats.findIndex(x => x.id === srcId);
        if (from < 0) return;
        const [moved] = chats.splice(from, 1);
        moved.pinned = !!c.pinned;
        let to = chats.findIndex(x => x.id === c.id);
        if (!insertBefore) to += 1;
        chats.splice(Math.max(0, to), 0, moved);
        saveChats(); renderSidebar();
      });
      bindLongPress(d, (x, y) => openChatMenuAt(c.id, x, y));
      d.onclick = () => {
        if (d.dataset.longPressed === "1") { d.dataset.longPressed = ""; return; }
        selectChat(c.id);
      };
      const titleSpan = document.createElement("span"); titleSpan.className = "hist-title"; titleSpan.textContent = c.title;
      const dots = document.createElement("button"); dots.className = "dots-btn"; dots.title = "Options"; dots.innerHTML = ICON_DOTS;
      dots.onclick = e => { e.stopPropagation(); const r = dots.getBoundingClientRect(); openChatMenuAt(c.id, r.left, r.bottom, dots); };
      d.append(titleSpan, dots);
      list.appendChild(d);
    });
  };
  renderGroup("Pinned", chats.filter(c => c.pinned));
  renderGroup("Recent", chats.filter(c => !c.pinned));
}

function populateVoices() {
  const sel = document.getElementById("set-voice");
  if (!sel) return;
  const presets = [
    ["kemio-natural", "Kemio Natural"],
    ["kemio-warm", "Kemio Warm"],
    ["kemio-crisp", "Kemio Crisp"],
    ["kemio-deep", "Kemio Deep"],
  ];
  const current = sel.value || prefs?.voice || "kemio-natural";
  sel.innerHTML = presets.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  sel.value = presets.some(([v]) => v === current) ? current : "kemio-natural";
}
if ("speechSynthesis" in window) // Kemio voice presets (no OS voice dump)
function openSettings() {
  populateVoices();
  document.getElementById("set-name").value = prefs.name;
  document.getElementById("set-tone").value = prefs.tone || "natural";
  document.getElementById("set-custom").value = prefs.custom || "";
  document.getElementById("set-stream").checked = prefs.stream !== false;
  document.getElementById("set-autospeak").checked = !!prefs.autoSpeak;
  document.getElementById("set-speed").value = prefs.speed;
  document.getElementById("speed-val").textContent = prefs.speed + "x";
  const m = document.getElementById("settings-modal"); if (m) { m.hidden = false; m.classList.add("open"); }
}
function closeSettings() { const m = document.getElementById("settings-modal"); if (m) { m.classList.remove("open"); m.hidden = true; } }
function saveSettings() {
  prefs.name = document.getElementById("set-name").value.trim() || "Rhema";
  prefs.tone = document.getElementById("set-tone").value;
  prefs.custom = document.getElementById("set-custom").value.trim();
  prefs.stream = document.getElementById("set-stream").checked;
  prefs.autoSpeak = document.getElementById("set-autospeak").checked;
  prefs.voice = document.getElementById("set-voice").value;
  prefs.speed = parseFloat(document.getElementById("set-speed").value);
  localStorage.setItem("kemi_prefs_v1", JSON.stringify(prefs));
  closeSettings(); renderFeed();
}
function cleanSpeechText(text) {
  let t = String(text || "");
  t = t.replace(/<think>[\s\S]*?<\/think>/gi, " ").replace(/<think>[\s\S]*$/gi, " ");
  t = t.replace(/```[\s\S]*?```/g, " code block ");
  try {
    t = t.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]/gu, " ");
  } catch {
    t = t.replace(/[\u{1F1E0}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D]/gu, " ");
  }
  t = t.replace(/[*#_`>|~]/g, " ").replace(/\bKEMI\b/gi, "Keh-mee");
  return t.replace(/\s+/g, " ").trim();
}

function browserSpeak(text) {
  if (typeof window.playKemioNeuralTTS === "function") {
    window.playKemioNeuralTTS(text);
    return;
  }
  const clean = cleanSpeechText(text);
  const u = new SpeechSynthesisUtterance(clean); u.rate = prefs.speed || 1.0;
  const v = speechSynthesis.getVoices().find(x => x.name === prefs.voice); if (v) u.voice = v;
  speechSynthesis.speak(u);
}
async function speakText(text, url) {
  if (url) { new Audio(window.kemioClient.resolveUrl(url)).play().catch(() => browserSpeak(cleanSpeechText(text))); return; }
  if (!text) return;
  try {
    const { audioSrc } = await window.kemioClient.synthesizeSpeech({ text, voice: prefs.voice || "female" });
    await new Audio(audioSrc).play();
  } catch (_) { browserSpeak(text); }
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m])); }
function renderMarkdown(md) {
  let html = escapeHtml(md || "");
  html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => `<pre><button class="copy-btn" onclick="copyCode(this)">Copy</button><code>${code}</code></pre>`);
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\*([^*]+)\*/g, "<em>$1</em>");
  return html.replace(/\n/g, "<br>");
}
function copyCode(btn) { navigator.clipboard.writeText(btn.nextElementSibling.innerText); btn.textContent = "Copied"; setTimeout(() => btn.textContent = "Copy", 1200); }

function renderFeed() {
  const chat = getCurrentChat(); feedEl.innerHTML = "";
  if (!chat || !chat.messages.length) {
    feedEl.innerHTML = `<div class="hero">${SVG_HERO}
      <h1>${incognitoMode ? "Incognito Chat" : `Good to see you, ${escapeHtml(prefs.name)}`}</h1>
      ${incognitoMode ? `<div class="incog-banner">Temporary session — nothing here is saved to your sidebar or stored on disk.</div>` : `<p class="sub">Ask a question, write code, analyze documents, or start a voice session.</p>`}
      <div class="starter-grid">
        <div class="starter" onclick="quickAsk('Help me design a clean system architecture')">System Architecture<span>Plan services, APIs, and data flow</span></div>
        <div class="starter" onclick="quickAsk('Help me debug a Python script')">Debug Python<span>Trace errors and optimize logic</span></div>
        <div class="starter" onclick="quickAsk('Explain a complex idea clearly without jargon')">Clear Explanation<span>Break down technical concepts</span></div>
        <div class="starter" onclick="quickAsk('Draft a concise product launch message')">Draft Copy<span>Write crisp, human-sounding text</span></div>
      </div></div>`;
    return;
  }
  chat.messages.forEach(m => appendMessage(m));
  if (busy && !stopTyping) {
    const row = document.createElement("div"); row.className = "msg-row assistant";
    row.innerHTML = `<div class="avatar">${SVG_LOGO}</div><div class="card-bubble"><div class="thinking-wrap"><span class="pulse-orb"></span><span>Thinking...</span></div></div>`;
    feedEl.appendChild(row);
  }
  const sc = document.getElementById("scroll-area"); sc.scrollTop = sc.scrollHeight;
}
function openMessageMenu(m, x, y) {
  closeCtxMenu();
  const chat = getCurrentChat(); if (!chat) return;
  const menu = document.createElement("div"); menu.className = "ctx-menu";
  menu.style.top = Math.min(y + 4, window.innerHeight - 170) + "px";
  menu.style.left = Math.min(x, window.innerWidth - 165) + "px";
  menu.onclick = ev => ev.stopPropagation();
  const addItem = (label, fn, cls = "") => {
    const b = document.createElement("button"); b.className = "ctx-item " + cls; b.textContent = label;
    b.onclick = () => { closeCtxMenu(); fn(); }; menu.appendChild(b);
  };
  addItem(m.pinned ? "Unpin message" : "Pin message", () => { m.pinned = !m.pinned; saveChats(); renderFeed(); });
  addItem("Copy text", () => navigator.clipboard.writeText(m.content));
  if (m.role === "assistant") addItem("Listen", () => speakText(m.content, m.audio || ""));
  addItem("Delete message", () => {
    chat.messages = chat.messages.filter(item => item !== m);
    saveChats(); renderFeed();
  }, "del");
  document.body.appendChild(menu);
}

const ICON_EDIT = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;

function startEditMessage(m, bubbleEl) {
  const chat = getCurrentChat(); if (!chat || busy) return;
  bubbleEl.innerHTML = "";
  const ta = document.createElement("textarea"); ta.className = "edit-box"; ta.rows = Math.min(6, Math.max(2, m.content.split("\n").length)); ta.value = m.content;
  const bar = document.createElement("div"); bar.className = "edit-actions";
  const cancel = document.createElement("button"); cancel.className = "mini-btn"; cancel.textContent = "Cancel"; cancel.onclick = () => renderFeed();
  const save = document.createElement("button"); save.className = "primary-btn"; save.style.padding = "4px 12px"; save.textContent = "Save & Send";
  save.onclick = () => {
    const updated = ta.value.trim(); if (!updated) return;
    const idx = chat.messages.indexOf(m);
    if (idx >= 0) chat.messages = chat.messages.slice(0, idx);
    saveChats(); promptEl.value = updated; sendMessage();
  };
  bar.append(cancel, save); bubbleEl.append(ta, bar); ta.focus();
}


function kemioReplyToMessage(m) {
  if (!promptEl) return;
  const snippet = (m.content || "").replace(/\s+/g, " ").trim().slice(0, 120);
  promptEl.value = `> ${snippet}\n\n`;
  promptEl.dispatchEvent(new Event("input", { bubbles: true }));
  promptEl.focus();
}

function kemioBranchInNewChat(m) {
  const chat = getCurrentChat();
  if (!chat) return;
  const idx = chat.messages.indexOf(m);
  const branchedMessages = idx >= 0
    ? chat.messages.slice(0, idx + 1).map(item => ({ ...item }))
    : [{ ...m }];
  const id = "chat_" + Date.now();
  const title = "Branch · " + ((m.content || "Chat").replace(/\s+/g, " ").trim().slice(0, 26) || "New chat");
  chats.unshift({ id, title, pinned: false, messages: branchedMessages, sessionId: "" });
  incognitoMode = false;
  currentId = id;
  saveChats(); renderSidebar(); renderFeed();
}

function kemioRetryMessage(m) {
  const chat = getCurrentChat();
  if (!chat || busy) return;
  const idx = chat.messages.indexOf(m);
  if (idx < 0) return;
  let prevUserText = "";
  for (let i = idx - 1; i >= 0; i--) {
    if (chat.messages[i].role === "user") {
      prevUserText = chat.messages[i].content;
      break;
    }
  }
  // Keep the preceding user message if it's right before idx, and mark as retry so sendMessage doesn't double-append
  const keepIdx = (idx > 0 && chat.messages[idx - 1]?.role === "user") ? idx : idx;
  chat.messages = chat.messages.slice(0, keepIdx);
  window.__kemioRetryText = prevUserText || "";
  saveChats(); renderFeed();
  if (prevUserText && prevUserText !== "[Attached file]") {
    promptEl.value = prevUserText;
    promptEl.dispatchEvent(new Event("input", { bubbles: true }));
    sendMessage();
  }
}

function appendMessage(m) {
  const row = document.createElement("div"); row.className = "msg-row " + m.role + (m.pinned ? " pinned-msg" : "");
  const av = document.createElement("div"); av.className = "avatar " + (m.role === "user" ? "user-av" : "");
  av.innerHTML = m.role === "user" ? escapeHtml((prefs.name || "R")[0].toUpperCase()) : SVG_LOGO;
  const b = document.createElement("div"); b.className = "card-bubble";
  b.innerHTML = (m.pinned ? `<div class="pin-tag">★ Pinned</div>` : "") + renderMarkdown(m.content);
  bindLongPress(b, (x, y) => openMessageMenu(m, x, y));
  const tools = document.createElement("div"); tools.className = "msg-tools";
  const cb = document.createElement("button"); cb.className = "icon-act"; cb.title = "Copy"; cb.innerHTML = ICON_COPY;
  cb.onclick = () => { navigator.clipboard.writeText(m.content); cb.innerHTML = ICON_CHECK; setTimeout(() => cb.innerHTML = ICON_COPY, 1200); };
  tools.appendChild(cb);
  if (m.role === "user") {
    const eb = document.createElement("button"); eb.className = "icon-act"; eb.title = "Edit"; eb.innerHTML = ICON_EDIT;
    eb.onclick = () => startEditMessage(m, b);
    tools.appendChild(eb);
  } else {
    const goodBtn = document.createElement("button");
    goodBtn.className = "icon-act" + (m.rating === "good" ? " active" : "");
    goodBtn.title = "Good response";
    goodBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>`;
    goodBtn.onclick = () => {
      m.rating = m.rating === "good" ? null : "good";
      saveChats(); renderFeed();
    };

    const badBtn = document.createElement("button");
    badBtn.className = "icon-act" + (m.rating === "bad" ? " active" : "");
    badBtn.title = "Bad response";
    badBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3H10z"/><path d="M17 2h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"/></svg>`;
    badBtn.onclick = () => {
      m.rating = m.rating === "bad" ? null : "bad";
      saveChats(); renderFeed();
    };

    const lb = document.createElement("button");
    lb.className = "icon-act";
    lb.title = "Listen";
    lb.innerHTML = ICON_SPEAK;
    lb.onclick = () => {
      if (!liveActive && typeof window.kemioPlayVoice === "function") window.kemioPlayVoice(m.content || "");
      else speakText(m.content, m.audio || "");
    };

    const moreWrap = document.createElement("div");
    moreWrap.style.position = "relative";
    moreWrap.style.display = "inline-flex";

    const moreBtn = document.createElement("button");
    moreBtn.className = "icon-act";
    moreBtn.title = "More options";
    moreBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>`;

    const menu = document.createElement("div");
    menu.className = "msg-more-menu";
    const addMenuBtn = (label, fn) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "msg-more-item";
      item.textContent = label;
      item.onclick = (ev) => {
        ev.stopPropagation();
        menu.classList.remove("open");
        fn();
      };
      menu.appendChild(item);
    };
    addMenuBtn("Branch in new chat", () => kemioBranchInNewChat(m));
    addMenuBtn("Reply", () => kemioReplyToMessage(m));
    addMenuBtn("Retry", () => kemioRetryMessage(m));

    moreBtn.onclick = (ev) => {
      ev.stopPropagation();
      document.querySelectorAll(".msg-more-menu.open").forEach(el => { if (el !== menu) el.classList.remove("open"); });
      menu.classList.toggle("open");
    };
    document.addEventListener("click", (ev) => {
      if (!moreWrap.contains(ev.target)) menu.classList.remove("open");
    });

    moreWrap.append(moreBtn, menu);
    tools.append(goodBtn, badBtn, lb, moreWrap);
  }
  b.appendChild(tools);
  row.append(av, b); feedEl.appendChild(row);
}

async function typewriteReply(bubbleEl, chat, msgObj) {
  const words = msgObj.content.split(/(\s+)/); let acc = ""; const sc = document.getElementById("scroll-area");
  for (let i = 0; i < words.length; i += 3) {
    if (stopTyping) { msgObj.content = acc.trim() || msgObj.content; saveChats(); break; }
    acc += words.slice(i, i + 3).join("");
    bubbleEl.innerHTML = renderMarkdown(acc); sc.scrollTop = sc.scrollHeight;
    await new Promise(r => setTimeout(r, 14));
  }
}
function quickAsk(t) { promptEl.value = t; sendMessage(); }
fileInput.addEventListener("change", () => { pendingFiles.push(...Array.from(fileInput.files)); fileInput.value = ""; renderPills(); });
function renderPills() {
  pillsEl.innerHTML = "";
  pendingFiles.forEach((f, i) => {
    const p = document.createElement("div"); p.className = "pill";
    p.innerHTML = `${escapeHtml(f.name)} <span onclick="pendingFiles.splice(${i},1);renderPills()">✕</span>`; pillsEl.appendChild(p);
  });
}
promptEl.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handlePrimaryBtn(); } });
let speechRec = null, liveRec = null;
async function toggleMicRecord() {
  const btn = document.getElementById("mic-btn"), SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { alert("Use Chrome or Edge for speech dictation."); return; }
  if (isRecording && speechRec) { speechRec.stop(); isRecording = false; btn.classList.remove("recording"); return; }
  speechRec = new SR(); speechRec.lang = "en-US"; speechRec.interimResults = true; speechRec.continuous = false;
  const baseText = promptEl.value.trim(); let finalTranscript = "";
  speechRec.onstart = () => { isRecording = true; btn.classList.add("recording"); };
  speechRec.onresult = e => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) finalTranscript += t; else interim += t; }
    promptEl.value = [baseText, (finalTranscript || interim).trim()].filter(Boolean).join(" ");
  };
  speechRec.onerror = () => { isRecording = false; btn.classList.remove("recording"); };
  speechRec.onend = () => { isRecording = false; btn.classList.remove("recording"); if (finalTranscript.trim()) sendMessage(); };
  speechRec.start();
}
let liveAbortCtrl = null;
let liveMuted = false;
let liveHistory = [];
let liveVisionStream = null;
let liveVisionMode = null; // "camera" | "screen" | null
let liveNoiseFloor = 12;
let liveVoiceEnergy = 0;

function ensureLiveControls(ov) {
  if (!ov || ov.querySelector("#live-controls-bar")) return;
  const sub = document.createElement("div");
  sub.id = "live-caption";
  sub.style.cssText = "max-width:560px;min-height:48px;margin:14px auto 0;padding:0 20px;text-align:center;font-size:15px;line-height:1.45;color:rgba(255,255,255,0.88);";

  const preview = document.createElement("video");
  preview.id = "live-vision-preview";
  preview.autoplay = true;
  preview.muted = true;
  preview.playsInline = true;
  preview.style.cssText = "display:none;width:160px;height:110px;object-fit:cover;border-radius:14px;margin:12px auto 0;border:1px solid rgba(255,255,255,0.2);";

  const bar = document.createElement("div");
  bar.id = "live-controls-bar";
  bar.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;justify-content:center;align-items:center;margin-top:20px;";
  bar.innerHTML = `
    <button type="button" id="live-mute-btn" onclick="toggleLiveMute()" style="padding:10px 16px;border-radius:999px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.08);color:#fff;font-size:14px;cursor:pointer;">Mute</button>
    <button type="button" id="live-cam-btn" onclick="toggleLiveVision('camera')" style="padding:10px 16px;border-radius:999px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.08);color:#fff;font-size:14px;cursor:pointer;">Camera</button>
    <button type="button" id="live-screen-btn" onclick="toggleLiveVision('screen')" style="padding:10px 16px;border-radius:999px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.08);color:#fff;font-size:14px;cursor:pointer;">Share Screen</button>
  `;
  const st = document.getElementById("live-status");
  if (st && st.parentNode) {
    st.parentNode.insertBefore(preview, st.nextSibling);
    st.parentNode.insertBefore(sub, preview.nextSibling);
    st.parentNode.insertBefore(bar, sub.nextSibling);
  } else {
    ov.appendChild(preview);
    ov.appendChild(sub);
    ov.appendChild(bar);
  }
}

function toggleLiveMute() {
  liveMuted = !liveMuted;
  if (liveStream) liveStream.getAudioTracks().forEach(t => { t.enabled = !liveMuted; });
  const btn = document.getElementById("live-mute-btn");
  const st = document.getElementById("live-status");
  if (btn) btn.textContent = liveMuted ? "Unmute" : "Mute";
  if (liveMuted) {
    try { liveRec?.abort(); } catch {}
    if (st) st.textContent = "Paused (Muted)";
  } else if (liveActive) {
    listenLiveTurn();
  }
}

async function toggleLiveVision(mode) {
  const prev = document.getElementById("live-vision-preview");
  const camBtn = document.getElementById("live-cam-btn");
  const scrBtn = document.getElementById("live-screen-btn");
  if (liveVisionStream) {
    liveVisionStream.getTracks().forEach(t => t.stop());
    liveVisionStream = null;
    const wasSame = liveVisionMode === mode;
    liveVisionMode = null;
    if (prev) { prev.srcObject = null; prev.style.display = "none"; }
    if (camBtn) camBtn.textContent = "Camera";
    if (scrBtn) scrBtn.textContent = "Share Screen";
    if (wasSame) return;
  }
  try {
    liveVisionStream = mode === "screen"
      ? await navigator.mediaDevices.getDisplayMedia({ video: true })
      : await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    liveVisionMode = mode;
    if (prev) { prev.srcObject = liveVisionStream; prev.style.display = "block"; }
    if (camBtn) camBtn.textContent = mode === "camera" ? "Stop Camera" : "Camera";
    if (scrBtn) scrBtn.textContent = mode === "screen" ? "Stop Screen" : "Share Screen";
  } catch (err) {
    console.warn("Live vision error:", err);
  }
}

function captureLiveFrameBase64() {
  const prev = document.getElementById("live-vision-preview");
  if (!liveVisionStream || !prev || prev.videoWidth === 0) return null;
  const c = document.createElement("canvas");
  const scale = Math.min(1, 768 / prev.videoWidth);
  c.width = Math.round(prev.videoWidth * scale);
  c.height = Math.round(prev.videoHeight * scale);
  c.getContext("2d").drawImage(prev, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.72);
}

function interruptLiveReply() {
  if (liveAbortCtrl) { try { liveAbortCtrl.abort(); } catch {} liveAbortCtrl = null; }
  if ("speechSynthesis" in window) { try { speechSynthesis.cancel(); } catch {} }
  if (window.kemioLiveAudio) {
    try { window.kemioLiveAudio.pause(); window.kemioLiveAudio.src = ""; } catch {}
    window.kemioLiveAudio = null;
  }
}

async function speakLiveReply(rawText) {
  const clean = typeof cleanSpeechText === "function" ? cleanSpeechText(rawText) : String(rawText || "").trim();
  if (!clean || !liveActive) return;
  try {
    if (!window.KEMIO_ENABLE_LIVE_TTS) throw new Error("TTS disabled");
    const ttsRes = await fetch(`${API_BASE}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: clean }),
    });
    if (!ttsRes.ok) throw new Error(`TTS ${ttsRes.status}`);
    if (ttsRes.ok) {
      const data = await ttsRes.json();
      if (data?.audio_url && liveActive) {
        const audio = new Audio(window.kemioClient ? window.kemioClient.resolveUrl(data.audio_url) : data.audio_url);
        window.kemioLiveAudio = audio;
        await new Promise((resolve) => {
          audio.onended = resolve;
          audio.onerror = resolve;
          audio.play().catch(resolve);
        });
        window.kemioLiveAudio = null;
        return;
      }
    }
  } catch {}
  if (!liveActive || !("speechSynthesis" in window)) return;
  await new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(clean);
    u.rate = 1.04;
    u.onend = resolve;
    u.onerror = resolve;
    speechSynthesis.speak(u);
  });
}

async function startLiveMode() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voiceBar = document.getElementById("kemio-voice-bar");
  if (voiceBar) { voiceBar.hidden = true; voiceBar.style.display = "none"; }
  const ov = document.getElementById("live-overlay");
  const st = document.getElementById("live-status");
  if (ov) {
  const voiceBar = document.getElementById("kemio-voice-bar");
  if (voiceBar) { voiceBar.hidden = true; voiceBar.style.display = "none"; }
    ov.classList.add("open");
    ov.style.display = "flex";
    ensureLiveControls(ov);
  }
  if (!SR) {
    if (st) st.textContent = "Live mode requires Chrome or Edge.";
    return;
  }
  try {
    liveStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    liveActive = true;
    liveMuted = false;
    liveHistory = [];
    liveNoiseFloor = 12;
    listenLiveTurn();
    queueMicrotask(() => {
      try {
        if (liveActive && (!liveAudioCtx || liveAudioCtx.state === "closed") && liveStream) {
          liveAudioCtx = new AudioContext();
          const src = liveAudioCtx.createMediaStreamSource(liveStream);
          const analyser = liveAudioCtx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const orb = document.getElementById("live-orb");
          (function tick() {
            if (!liveActive) return;
            analyser.getByteFrequencyData(data);
            const avg = data.reduce((a, b) => a + b, 0) / data.length;
            liveVoiceEnergy = avg;
            const isSpeakingNow = Boolean(liveAbortCtrl || window.kemioLiveAudio || speechSynthesis.speaking);
            if (!isSpeakingNow && avg < liveNoiseFloor + 10) {
              liveNoiseFloor = liveNoiseFloor * 0.94 + avg * 0.06;
            }
            if (orb) orb.style.transform = `scale(${(1 + Math.min(avg / 75, 0.35)).toFixed(2)})`;
            liveAnimId = requestAnimationFrame(tick);
          })();
        }
      } catch {}
    });
  } catch (err) {
    liveActive = false;
    if (st) {
      st.textContent = err?.name === "NotAllowedError"
        ? "Microphone permission blocked. Allow mic access and try again."
        : "Could not start microphone.";
    }
    console.warn("Live mode mic error:", err);
  }
}

function stopLiveMode() {
  liveActive = false;
  liveMuted = false;
  interruptLiveReply();
  if (liveAnimId) cancelAnimationFrame(liveAnimId);
  if (liveRec) { try { liveRec.abort(); } catch {} liveRec = null; }
  if (liveStream) { liveStream.getTracks().forEach(t => t.stop()); liveStream = null; }
  if (liveVisionStream) { liveVisionStream.getTracks().forEach(t => t.stop()); liveVisionStream = null; }
  liveVisionMode = null;
  if (liveAudioCtx) { liveAudioCtx.close().catch(() => {}); liveAudioCtx = null; }
  const prev = document.getElementById("live-vision-preview");
  if (prev) { prev.srcObject = null; prev.style.display = "none"; }
  const ov = document.getElementById("live-overlay");
  if (ov) { ov.classList.remove("open", "active", "visible"); ov.style.display = ""; }
}

function listenLiveTurn() {
  if (!liveActive || liveMuted) return;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const st = document.getElementById("live-status");
  const cap = document.getElementById("live-caption");
  const orb = document.getElementById("live-orb");
  if (st) st.textContent = "Listening...";

  if ((!liveAudioCtx || liveAudioCtx.state === "closed") && liveStream) {
    liveAudioCtx = new AudioContext();
    const src = liveAudioCtx.createMediaStreamSource(liveStream);
    const analyser = liveAudioCtx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    (function tick() {
      if (!liveActive) return;
      analyser.getByteFrequencyData(data);
      const avg = data.reduce((a, b) => a + b, 0) / data.length;
      liveVoiceEnergy = avg;
      const isSpeakingNow = Boolean(liveAbortCtrl || window.kemioLiveAudio || speechSynthesis.speaking);
      if (!isSpeakingNow && avg < liveNoiseFloor + 10) {
        liveNoiseFloor = liveNoiseFloor * 0.94 + avg * 0.06;
      }
      if (orb) orb.style.transform = `scale(${(1 + Math.min(avg / 75, 0.35)).toFixed(2)})`;
      liveAnimId = requestAnimationFrame(tick);
    })();
  }

  const ov = document.getElementById("live-overlay");
  if (ov && !ov.dataset.bargeBound) {
    ov.dataset.bargeBound = "1";
    ov.addEventListener("pointerdown", (ev) => {
      if (!liveActive) return;
      if (ev.target.closest("button, [data-close-live], .close-btn")) return;
      interruptLiveReply();
      try { liveRec?.abort(); } catch {}
      listenLiveTurn();
    });
  }

  liveRec = new SR();
  liveRec.lang = "en-US";
  liveRec.interimResults = true;
  liveRec.continuous = false;
  let heardText = "";
  let gotStart = false;
  const stallTimer = setTimeout(() => {
    if (!liveActive || liveMuted || gotStart) return;
    if (st) st.textContent = "Mic stalled, retrying...";
    try { liveRec?.abort(); } catch {}
    listenLiveTurn();
  }, 4000);
  liveRec.onstart = () => {
    gotStart = true;
    clearTimeout(stallTimer);
    if (st && liveActive && !liveMuted && !liveAbortCtrl) st.textContent = "Listening...";
  };

  liveRec.onresult = e => {
    let interim = "";
    let bestConf = 0;
    let hasFinalSpeech = false;
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const alt = e.results[i][0];
      const t = alt.transcript || "";
      bestConf = Math.max(bestConf, alt.confidence || 0);
      if (e.results[i].isFinal) {
        heardText += t;
        if (t.trim().length >= 3) hasFinalSpeech = true;
      } else {
        interim += t;
      }
    }
    const liveText = (heardText || interim).trim();
    const wordCount = liveText ? liveText.split(/\s+/).length : 0;
    const aboveNoise = liveVoiceEnergy > liveNoiseFloor + 7;
    const isReplying = Boolean(liveAbortCtrl || window.kemioLiveAudio || speechSynthesis.speaking);
    const looksLikeVoice = (hasFinalSpeech && (bestConf === 0 || bestConf >= 0.45)) ||
      (wordCount >= 2 && aboveNoise && (bestConf === 0 || bestConf >= 0.5));

    if (isReplying && looksLikeVoice) {
      interruptLiveReply();
    }
    if (st) st.textContent = liveText || "Listening...";
  };

  liveRec.onerror = (ev) => {
    clearTimeout(stallTimer);
    const code = ev?.error || "unknown";
    if (st && liveActive && code !== "no-speech" && code !== "aborted") {
      st.textContent = code === "not-allowed" ? "Mic permission blocked." : `Mic: ${code}`;
    }
    if (liveActive && !liveMuted && code !== "not-allowed") {
      setTimeout(listenLiveTurn, 120);
    }
  };

  liveRec.onend = async () => {
    clearTimeout(stallTimer);
    if (!liveActive || liveMuted) return;
    const spokenText = heardText.trim();
    if (!spokenText) { listenLiveTurn(); return; }

    interruptLiveReply();
    const ctrl = new AbortController();
    liveAbortCtrl = ctrl;
    if (st) st.textContent = "Thinking...";
    if (cap) cap.textContent = `You: ${spokenText}`;

    const frame = captureLiveFrameBase64();
    const sysPrompt = spokenText + "\n[Live voice conversation: reply naturally in 1-3 concise spoken sentences. No markdown, lists, emojis, or thinking tags.]";
    liveHistory.push({ role: "user", content: sysPrompt });
    if (liveHistory.length > 10) liveHistory = liveHistory.slice(-10);

    setTimeout(() => { if (liveActive && !liveMuted) listenLiveTurn(); }, 250);

    try {
      const payload = {
        message: sysPrompt,
        messages: liveHistory,
        tier: "fast",
        enable_thinking: false,
        max_tokens: 220,
        voice_reply: false,
      };
      if (frame) payload.image = frame;

      const res = await fetch(`${API_BASE}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctrl.signal,
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const rawReply = data.reply || data.response || data.message || "";
      const cleanReply = typeof cleanSpeechText === "function" ? cleanSpeechText(rawReply) : rawReply;

      if (!liveActive || ctrl.signal.aborted) return;
      liveAbortCtrl = null;
      liveHistory.push({ role: "assistant", content: cleanReply });
      if (st) st.textContent = "Speaking...";
      if (cap) cap.textContent = cleanReply;
      await speakLiveReply(cleanReply);
      if (liveActive && !liveMuted && st) st.textContent = "Listening...";
    } catch (err) {
      if (err?.name !== "AbortError") {
        console.warn("Live reply error:", err);
        if (st && liveActive) st.textContent = `Reply error (${err?.message || "network"}). Listening...`;
      }
      liveAbortCtrl = null;
    }
  };

  try {
    liveRec.start();
  } catch {
    setTimeout(listenLiveTurn, 150);
  }
}
function classifyPromptTier(text, hasFiles = false) {
  const clean = String(text || "").trim();
  const words = clean ? clean.split(/\s+/).length : 0;
  const heavy = hasFiles || Boolean(window.kemioDeepMode) || words > 28 ||
    /```|\b(debug|architect|algorithm|complexity|prove|derive|refactor|compare|explain why|step by step|full code|sql|regex)\b/i.test(clean);
  return heavy
    ? { tier: "heavy", enable_thinking: true, max_tokens: 1200, timeoutMs: 25000 }
    : { tier: "fast", enable_thinking: false, max_tokens: 180, timeoutMs: 6000 };
}

function buildStyleHint(text) {
  const shortHint = text.split(/\s+/).length <= 8 ? "Keep your answer short (1-2 sentences max)." : "";
  const hints = { natural: "", concise: "Be brief and direct.", technical: "Respond with clean technical precision.", creative: "Use vivid phrasing." };
  return [shortHint, hints[prefs.tone] || "", prefs.custom || ""].filter(Boolean).join(" ");
}
async function sendMessage() {
  if (busy) return; const text = promptEl.value.trim(); if (!text && !pendingFiles.length) return;
  if (!incognitoMode && !currentId) { currentId = "chat_" + Date.now(); chats.unshift({ id: currentId, title: text.slice(0, 34) || "New chat", pinned: false, messages: [], sessionId: "" }); }
  const chat = getCurrentChat(), files = [...pendingFiles]; pendingFiles = []; renderPills();
  if (!incognitoMode && chat.messages.length === 0) chat.title = text.slice(0, 34) || "New chat";
  chat.messages.push({ role: "user", content: text || "[Attached file]" });
  saveChats(); renderSidebar(); promptEl.value = ""; promptEl.dispatchEvent(new Event("input", { bubbles: true })); stopTyping = false; abortCtrl = new AbortController(); setGenerating(true); renderFeed();
  try {
    let data;
    const recentHist = chat.messages.slice(-5, -1).map(m => ({ role: m.role, content: m.content }));
    const styleHint = buildStyleHint(text);
    const activeProj = window.KemioProjects?.getActiveProject?.();
    const projHint = activeProj
      ? `[Active Project: ${activeProj.name}${activeProj.context ? " — " + activeProj.context : ""}]\n`
      : "";
    const userPayload = projHint + (styleHint ? `${text}\n\n[${styleHint}]` : text);
    if (files.length || chat.sessionId) {
      const fd = new FormData(); fd.append("text", userPayload); fd.append("history", JSON.stringify(recentHist)); fd.append("voice_reply", String(prefs.autoSpeak));
      if (chat.sessionId) fd.append("session_id", chat.sessionId);
      if (files.length === 1 && !files[0].type.startsWith("image/") && !files[0].type.startsWith("audio/")) {
        data = await window.kemioClient.uploadChat({ file: files[0], message: userPayload, deep: Boolean(window.kemioDeepMode), signal: abortCtrl.signal });
      } else {
        files.forEach(f => fd.append(f.type.startsWith("image/") ? "images" : f.type.startsWith("audio/") ? "audio" : "documents", f));
        data = await (await fetch(`${API_BASE}/chat/multimodal`, { method: "POST", body: fd, signal: abortCtrl.signal })).json();
      }
    } else {
      const res = await fetch(`${API_BASE}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: (() => {
          const cfg = classifyPromptTier(text, files.length > 0);
          return JSON.stringify({
            message: userPayload,
            messages: [...recentHist, { role: "user", content: userPayload }],
            deep: cfg.tier === "heavy",
            tier: cfg.tier,
            enable_thinking: cfg.enable_thinking,
            max_tokens: cfg.max_tokens,
            voice_reply: false,
          });
        })(),
        signal: abortCtrl.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    }
    if (data.session_id) chat.sessionId = data.session_id;
    const reply = data.reply || data.detail || "No response received.";
    const msgObj = { role: "assistant", content: reply, audio: data.audio_reply || "", artifacts: data.artifacts || [], sources: data.sources || [] };
    chat.messages.push(msgObj); saveChats();
    if (prefs.stream !== false && reply.length < 2500) {
      stopTyping = true; renderFeed(); stopTyping = false;
      const bubbles = feedEl.querySelectorAll(".msg-row.assistant .card-bubble");
      const lastBubble = bubbles[bubbles.length - 1];
      if (lastBubble) await typewriteReply(lastBubble, chat, msgObj);
    }
    setGenerating(false); renderFeed();
    if (!stopTyping && prefs.autoSpeak) speakText(reply, data.audio_reply || "");
  } catch (err) {
    setGenerating(false);
    if (err.name === "AbortError") {
      chat.messages.push({ role: "assistant", content: "_Generation stopped._" });
    } else {
      chat.messages.push({ role: "assistant", content: "Connection error: " + err.message });
    }
    saveChats(); renderFeed();
  } finally {
    abortCtrl = null; setGenerating(false); promptEl.focus();
  }
}
renderSidebar(); renderFeed();
const _KC = window.KemioClient || class {
  constructor(baseUrl = "") { this.baseUrl = String(baseUrl || "").replace(/\/+$/, ""); }
  resolveUrl(u) { return !u ? "" : (/^https?:\/\//i.test(u) ? u : `${this.baseUrl}${u.startsWith("/") ? "" : "/"}${u}`); }
};
const _RA = window.renderArtifactsInto || function(el, artifacts = [], client = window.kemioClient) {
  if (!el || !artifacts.length) return;
  const wrap = document.createElement("div"); wrap.className = "kemio-artifacts";
  for (const a of artifacts) {
    const u = client?.resolveUrl ? client.resolveUrl(a.url) : (a.url || "");
    const name = a.filename || "artifact";
    if (a.kind === "image" || /\.(png|jpe?g|webp|gif)$/i.test(name)) {
      const img = document.createElement("img"); img.src = u; img.alt = name; img.loading = "lazy"; img.className = "kemio-artifact-image"; wrap.appendChild(img);
    } else if (a.kind === "audio" || /\.(mp3|wav|ogg)$/i.test(name)) {
      const aud = document.createElement("audio"); aud.controls = true; aud.src = u; aud.className = "kemio-artifact-audio"; wrap.appendChild(aud);
    } else {
      const link = document.createElement("a"); link.href = u; link.download = name; link.textContent = `Download ${name}`; link.className = "kemio-artifact-file"; wrap.appendChild(link);
    }
  }
  el.appendChild(wrap);
};
const _RS = window.renderSourcesInto || function(el, sources = []) {
  if (!el || !sources.length) return;
  const wrap = document.createElement("div"); wrap.className = "kemio-sources";
  for (const u of sources) { const a = document.createElement("a"); a.href = u; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = u; wrap.appendChild(a); }
  el.appendChild(wrap);
};
window.kemioClient = new _KC(window.KEMIO_API_BASE || API_BASE);
window.kemioSend = async ({ text, file = null, deep = false, messageEl, statusEl }) => {
  if (statusEl) statusEl.textContent = file ? `Uploading ${file.name}...` : (deep ? "Thinking deeply..." : "Replying...");
  const data = file ? await window.kemioClient.uploadChat({ file, message: text || "Summarize and analyze this attached file.", deep }) : await window.kemioClient.sendChatStream({ message: text, deep, onStatus: (l) => { if (statusEl) statusEl.textContent = l; } });
  if (statusEl) statusEl.textContent = "";
  if (messageEl) { messageEl.textContent = data?.reply || data?.response || ""; _RA(messageEl, data?.artifacts || [], window.kemioClient); _RS(messageEl, data?.sources || []); }
  return data;
};
window.kemioSpeak = async (text, el, voice = "female") => {
  const { audioSrc } = await window.kemioClient.synthesizeSpeech({ text, voice });
  const aud = document.createElement("audio"); aud.controls = true; aud.autoplay = true; aud.src = audioSrc;
  if (el) el.appendChild(aud);
  return audioSrc;
};

(() => {
  const scroller = document.getElementById("scroll-area");
  const downBtn = document.getElementById("scrollBottomBtn");
  const dock = document.querySelector(".dock-wrap");

  const syncViewport = () => {
    if (!window.visualViewport) return;
    const vv = window.visualViewport;
    document.documentElement.style.height = `${vv.height}px`;
    document.body.style.height = `${vv.height}px`;
    if (downBtn) {
      const dockH = dock ? dock.getBoundingClientRect().height : 84;
      const keyboardOffset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      downBtn.style.bottom = `${dockH + keyboardOffset + 12}px`;
    }
  };

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncViewport);
    window.visualViewport.addEventListener("scroll", syncViewport);
    syncViewport();
  }

  if (scroller && downBtn) {
    const toggleBtn = () => {
      const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      downBtn.classList.toggle("visible", gap > 120);
    };
    scroller.addEventListener("scroll", toggleBtn, { passive: true });
    downBtn.addEventListener("click", () => {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
    });
    new MutationObserver(toggleBtn).observe(scroller, { childList: true, subtree: true });
    toggleBtn();
  }
})();

/* KEMIO_ACTIONS_V1 */
(() => {
  const promptEl = document.getElementById("prompt");
  const sendBtn = document.getElementById("send-btn");
  const bar = document.getElementById("kemio-voice-bar");
  const toggleBtn = document.getElementById("kv-toggle");
  const backBtn = document.getElementById("kv-back");
  const fwdBtn = document.getElementById("kv-fwd");
  const closeBtn = document.getElementById("kv-close");
  const timeEl = document.getElementById("kv-time");
  const progEl = document.getElementById("kv-progress");
  const waveEl = document.getElementById("kv-wave");

  const syncDockAction = () => {
    if (!promptEl || !sendBtn) return;
    const hasText = promptEl.value.trim().length > 0;
    sendBtn.classList.toggle("voice-mode", !hasText);
    sendBtn.dataset.mode = hasText ? "send" : "voice";
    sendBtn.title = hasText ? "Send" : "Kemio Voice";
    sendBtn.innerHTML = hasText
      ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>`
      : `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg>`;
  };

  if (promptEl && sendBtn) {
    promptEl.addEventListener("input", syncDockAction);
    syncDockAction();
    sendBtn.addEventListener("click", (e) => {
      if (sendBtn.dataset.mode === "voice" && typeof window.startLiveMode === "function") {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.startLiveMode();
      }
    }, true);
  }

  // Transport state for Kemio voice playback
  let player = { text: "", paused: false, pos: 0, dur: 1, timer: null };
  const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  const stopTransport = () => {
    clearInterval(player.timer);
    player.timer = null;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (bar) bar.hidden = true;
  };

  const speakFrom = (offsetSec) => {
    if (!("speechSynthesis" in window) || !player.text) return;
    window.speechSynthesis.cancel();
    const ratio = Math.max(0, Math.min(0.98, offsetSec / Math.max(1, player.dur)));
    const slice = player.text.slice(Math.floor(player.text.length * ratio)) || player.text;
    const u = new SpeechSynthesisUtterance(slice);
    u.onend = stopTransport;
    window.speechSynthesis.speak(u);
  };

  window.kemioPlayVoice = (text) => {
    if (typeof liveActive !== "undefined" && liveActive) {
      const bar = document.getElementById("kemio-voice-bar");
      if (bar) { bar.hidden = true; bar.style.display = "none"; }
      return;
    }
    if (!bar || !text) return;
    stopTransport();
    player = {
      text,
      paused: false,
      pos: 0,
      dur: Math.max(8, Math.round(text.split(/\s+/).length / 2.5)),
      timer: null,
    };
    bar.hidden = false;
    toggleBtn.textContent = "❚❚";
    speakFrom(0);
    player.timer = setInterval(() => {
      if (player.paused) return;
      player.pos = Math.min(player.dur, player.pos + 1);
      timeEl.textContent = fmt(player.pos);
      progEl.style.width = `${(player.pos / player.dur) * 100}%`;
      if (player.pos >= player.dur) stopTransport();
    }, 1000);
  };

  toggleBtn?.addEventListener("click", () => {
    if (!player.paused) {
      player.paused = true;
      toggleBtn.textContent = "▶";
      if ("speechSynthesis" in window) window.speechSynthesis.pause();
    } else {
      player.paused = false;
      toggleBtn.textContent = "❚❚";
      if ("speechSynthesis" in window) window.speechSynthesis.resume();
    }
  });
  backBtn?.addEventListener("click", () => { player.pos = Math.max(0, player.pos - 10); speakFrom(player.pos); });
  fwdBtn?.addEventListener("click", () => { player.pos = Math.min(player.dur - 1, player.pos + 10); speakFrom(player.pos); });
  closeBtn?.addEventListener("click", stopTransport);
  waveEl?.addEventListener("click", (e) => {
    const rect = waveEl.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    player.pos = pct * player.dur;
    progEl.style.width = `${pct * 100}%`;
    speakFrom(player.pos);
  });

  // Expose helper to build clean outside action row + 3-dot menu on assistant messages
  window.kemioAttachMessageActions = (msgEl, text, { onRetry, onReply, onBranch } = {}) => {
    if (!msgEl || msgEl.querySelector(".msg-actions")) return;
    const row = document.createElement("div");
    row.className = "msg-actions";
    row.innerHTML = `
      <button type="button" class="msg-act-btn" data-act="copy" title="Copy">Copy</button>
      <button type="button" class="msg-act-btn" data-act="good" title="Good response">👍</button>
      <button type="button" class="msg-act-btn" data-act="bad" title="Bad response">👎</button>
      <button type="button" class="msg-act-btn" data-act="voice" title="Listen">🔊</button>
      <button type="button" class="msg-act-btn" data-act="more" title="More">⋮</button>
      <div class="msg-more-menu" role="menu">
        <button type="button" class="msg-more-item" data-menu="branch">Branch in new chat</button>
        <button type="button" class="msg-more-item" data-menu="reply">Reply</button>
        <button type="button" class="msg-more-item" data-menu="retry">Retry</button>
      </div>
    `;
    const menu = row.querySelector(".msg-more-menu");
    row.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const act = btn.dataset.act;
      const mAct = btn.dataset.menu;
      if (act === "copy") navigator.clipboard?.writeText(text || "");
      if (act === "good") { btn.classList.toggle("active"); row.querySelector('[data-act="bad"]')?.classList.remove("active"); }
      if (act === "bad") { btn.classList.toggle("active"); row.querySelector('[data-act="good"]')?.classList.remove("active"); }
      if (act === "voice") window.kemioPlayVoice(text || msgEl.innerText || "");
      if (act === "more") {
        document.querySelectorAll(".msg-more-menu.open").forEach(m => { if (m !== menu) m.classList.remove("open"); });
        menu.classList.toggle("open");
      }
      if (mAct === "branch") { menu.classList.remove("open"); onBranch?.(); }
      if (mAct === "reply") { menu.classList.remove("open"); onReply?.(); }
      if (mAct === "retry") { menu.classList.remove("open"); onRetry?.(); }
    });
    document.addEventListener("click", (e) => { if (!row.contains(e.target)) menu.classList.remove("open"); });
    msgEl.appendChild(row);
  };
})();

/* KEMIO_THEME_NOTIFY_V1 */
(() => {
  const THEME_KEY = "kemi_theme";
  const NOTIFY_KEY = "kemi_notify_done";
  const themeSel = document.getElementById("set-theme");
  const notifyChk = document.getElementById("set-notify");
  const notifyPill = document.getElementById("kemio-notify-pill");

  const applyTheme = (mode) => {
    const clean = mode === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", clean);
    localStorage.setItem(THEME_KEY, clean);
    if (themeSel) themeSel.value = clean;
  };

  applyTheme(localStorage.getItem(THEME_KEY) || "dark");
  if (themeSel) {
    themeSel.addEventListener("change", () => applyTheme(themeSel.value));
  }

  let notifyArmed = localStorage.getItem(NOTIFY_KEY) === "true";
  if (notifyChk) notifyChk.checked = notifyArmed;

  const requestBrowserNotify = async () => {
    if ("Notification" in window && Notification.permission === "default") {
      try { await Notification.requestPermission(); } catch (_) {}
    }
  };

  const syncNotifyUI = () => {
    if (notifyChk) notifyChk.checked = notifyArmed;
    if (notifyPill) {
      notifyPill.classList.toggle("armed", notifyArmed);
      notifyPill.textContent = notifyArmed ? "🔔 Will notify when done" : "🔔 Notify me when done";
    }
  };

  if (notifyChk) {
    notifyChk.addEventListener("change", async () => {
      notifyArmed = notifyChk.checked;
      localStorage.setItem(NOTIFY_KEY, String(notifyArmed));
      if (notifyArmed) await requestBrowserNotify();
      syncNotifyUI();
    });
  }

  if (notifyPill) {
    notifyPill.addEventListener("click", async () => {
      notifyArmed = !notifyArmed;
      localStorage.setItem(NOTIFY_KEY, String(notifyArmed));
      if (notifyArmed) await requestBrowserNotify();
      syncNotifyUI();
    });
  }

  // Hook module-scoped saveSettings
  if (typeof saveSettings === "function") {
    const origSave = saveSettings;
    saveSettings = window.saveSettings = function (...args) {
      if (themeSel) applyTheme(themeSel.value);
      if (notifyChk) {
        notifyArmed = notifyChk.checked;
        localStorage.setItem(NOTIFY_KEY, String(notifyArmed));
      }
      syncNotifyUI();
      return origSave.apply(this, args);
    };
  }

  const playDoneChime = () => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      [587.33, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.08, ctx.currentTime + idx * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + idx * 0.12 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + idx * 0.12);
        osc.stop(ctx.currentTime + idx * 0.12 + 0.3);
      });
    } catch (_) {}
  };

  const showToast = (msg) => {
    const t = document.createElement("div");
    t.className = "kemio-toast";
    t.textContent = msg;
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add("show"));
    setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 250); }, 3500);
  };

  const triggerDoneAlert = (previewText) => {
    if (!notifyArmed) return;
    playDoneChime();
    showToast("Kemio finished replying");
    if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
      try {
        new Notification("Kemio is done", {
          body: (previewText || "Your response is ready.").slice(0, 110),
        });
      } catch (_) {}
    }
  };

  // Wrap module-scoped setGenerating(flag) so the pill shows while busy and fires alert on completion
  if (typeof setGenerating === "function") {
    const origSetGen = setGenerating;
    setGenerating = window.setGenerating = function (isBusy, ...rest) {
      if (notifyPill) notifyPill.hidden = !isBusy;
      syncNotifyUI();
      if (!isBusy) {
        const lastMsg = document.querySelector(".msg-row.assistant:last-child .card-bubble");
        triggerDoneAlert(lastMsg ? lastMsg.innerText : "");
      }
      return origSetGen.call(this, isBusy, ...rest);
    };
  }
})();

/* KEMIO_RESPONSIVE_POLISH_V1 */
(() => {
  const promptEl = document.getElementById("prompt");
  const isTouchMobile = () => window.matchMedia("(max-width: 768px)").matches && ("ontouchstart" in window);

  if (promptEl) {
    promptEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !isTouchMobile()) {
        if (promptEl.value.trim().length > 0 && typeof sendMessage === "function") {
          e.preventDefault();
          sendMessage();
        }
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (typeof newChat === "function") newChat();
    } else if (e.key === "Escape") {
      document.querySelectorAll(".msg-more-menu.open").forEach((m) => m.classList.remove("open"));
      document.getElementById("kv-close")?.click();
    }
  });

  const feed = document.getElementById("feed");
  const tagAssistantBubbles = () => {
    if (!feed) return;
    feed.querySelectorAll(".msg-row.assistant .card-bubble").forEach((bubble) => {
      if (bubble.dataset.kemioTagged) return;
      bubble.dataset.kemioTagged = "1";
      const txt = bubble.innerText || "";
      let badge = "";
      if (/\[Plugin: Notes|Saved item #\d+/i.test(txt)) badge = "📝 Note Saved";
      else if (/\[Plugin: Python/i.test(txt)) badge = "🐍 Python Exact";
      else if (/\[Plugin: Live Web Search/i.test(txt)) badge = "🌐 Web Search";
      if (badge) {
        const tag = document.createElement("div");
        tag.className = "kemio-plugin-tag";
        tag.textContent = badge;
        bubble.prepend(tag);
      }
    });
  };

  if (feed) {
    new MutationObserver(tagAssistantBubbles).observe(feed, { childList: true, subtree: true });
    tagAssistantBubbles();
  }
})();

/* KEMIO_PROJECTS_V1 */
(() => {
  const KEY = "kemio_projects_v1";
  const ACTIVE_KEY = "kemio_active_project_v1";
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
  const save = (list) => localStorage.setItem(KEY, JSON.stringify(list));
  const getActiveId = () => localStorage.getItem(ACTIVE_KEY) || "";
  const setActiveId = (id) => localStorage.setItem(ACTIVE_KEY, id || "");

  window.getKemioActiveProject = () => load().find((p) => p.id === getActiveId()) || null;

  function renderProjectsPanel(panel) {
    const list = load();
    const activeId = getActiveId();
    panel.innerHTML = `
      <div class="drawer-head">
        <h2>Projects</h2>
        <button class="icon-sm" type="button" id="kp-back-chats" title="Back to Chats">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;padding-bottom:10px;border-bottom:1px solid var(--border,#27272a);">
        <input id="kp-name" type="text" placeholder="Project name (e.g. Final Year Project)" style="padding:8px 10px;border-radius:10px;border:1px solid var(--border,#27272a);background:rgba(255,255,255,0.05);color:inherit;font:inherit;" />
        <textarea id="kp-ctx" rows="2" placeholder="Project context / instructions..." style="padding:8px 10px;border-radius:10px;border:1px solid var(--border,#27272a);background:rgba(255,255,255,0.05);color:inherit;font:inherit;"></textarea>
        <button type="button" class="new-btn" id="kp-create">+ Create Project</button>
      </div>
      <div id="kp-list" style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
        <button type="button" class="chat-item ${!activeId ? "active" : ""}" data-pid="">
          <span>General (No project)</span>
        </button>
        ${list.map((p) => `
          <div class="chat-item ${p.id === activeId ? "active" : ""}" data-pid="${p.id}" style="display:flex;align-items:center;justify-content:space-between;gap:6px;cursor:pointer;">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📁 ${p.name.replace(/[<>&"]/g, "")}</span>
            <button type="button" class="icon-sm" data-del="${p.id}" title="Delete">🗑</button>
          </div>
        `).join("")}
      </div>
    `;

    panel.querySelector("#kp-back-chats")?.addEventListener("click", window.closeKemioProjectsTab);
    panel.querySelector("#kp-create")?.addEventListener("click", () => {
      const nameEl = panel.querySelector("#kp-name");
      const ctxEl = panel.querySelector("#kp-ctx");
      const name = nameEl.value.trim();
      if (!name) return;
      const items = load();
      const id = "proj_" + Date.now();
      items.unshift({ id, name, context: ctxEl.value.trim() });
      save(items);
      setActiveId(id);
      renderProjectsPanel(panel);
    });

    panel.querySelectorAll("[data-pid]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-del]")) return;
        setActiveId(el.getAttribute("data-pid") || "");
        renderProjectsPanel(panel);
      });
    });

    panel.querySelectorAll("[data-del]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const delId = btn.getAttribute("data-del");
        save(load().filter((x) => x.id !== delId));
        if (getActiveId() === delId) setActiveId("");
        renderProjectsPanel(panel);
      });
    });
  }

  window.openKemioProjectsTab = function () {
    const drawer = document.getElementById("drawer");
    if (!drawer) return;
    drawer.classList.remove("hidden");
    drawer.classList.add("projects-mode");
    document.getElementById("rail-drawer")?.classList.remove("active");
    document.getElementById("rail-projects")?.classList.add("active");
    let panel = document.getElementById("kemio-projects-panel");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "kemio-projects-panel";
      drawer.appendChild(panel);
    }
    renderProjectsPanel(panel);
  };

  window.closeKemioProjectsTab = function () {
    const drawer = document.getElementById("drawer");
    if (!drawer) return;
    drawer.classList.remove("projects-mode");
    document.getElementById("rail-projects")?.classList.remove("active");
    document.getElementById("rail-drawer")?.classList.add("active");
  };

  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("rail-drawer")?.addEventListener("click", () => {
      const drawer = document.getElementById("drawer");
      if (drawer?.classList.contains("projects-mode")) {
        drawer.classList.remove("hidden");
        window.closeKemioProjectsTab();
      }
    });
  });
})();

/* KEMIO_VOICE_PILL_JS */
(() => {
  const BAR_COUNT = 34;
  const heights = [35,55,95,45,30,75,85,70,50,30,30,65,45,80,35,65,55,30,45,75,60,40,85,55,40,70,90,50,35,65,80,55,70,40];

  function buildBars() {
    const barsEl = document.getElementById("kv-bars");
    if (!barsEl || barsEl.dataset.built) return;
    barsEl.innerHTML = heights.map((h, i) =>
      `<span class="kv-bar" data-i="${i}" style="height:${h}%"></span>`
    ).join("");
    barsEl.dataset.built = "1";
  }

  function setRatio(ratio) {
    buildBars();
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
    const bars = document.querySelectorAll("#kv-bars .kv-bar");
    const cutoff = Math.round(clamped * bars.length);
    bars.forEach((b, idx) => b.classList.toggle("played", idx < cutoff));
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  window.kemioShowVoicePill = function ({ duration = 12, current = 0, playing = true, onToggle, onClose, onSeek } = {}) {
    const bar = document.getElementById("kemio-voice-bar");
    if (!bar) return;
    buildBars();
    bar.hidden = false;
    bar.classList.add("open");

    const toggleBtn = document.getElementById("kv-toggle");
    const timeEl = document.getElementById("kv-time");
    const waveEl = document.getElementById("kv-wave");
    const closeBtn = document.getElementById("kv-close");

    if (toggleBtn) {
      toggleBtn.textContent = playing ? "❚❚" : "▶";
      toggleBtn.onclick = () => {
        const nextPlaying = toggleBtn.textContent !== "❚❚";
        toggleBtn.textContent = nextPlaying ? "❚❚" : "▶";
        onToggle?.(nextPlaying);
      };
    }
    if (timeEl) timeEl.textContent = fmtTime(current || duration);
    setRatio(duration ? current / duration : 0);

    if (waveEl) {
      waveEl.onclick = (e) => {
        const rect = waveEl.getBoundingClientRect();
        const r = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        setRatio(r);
        if (timeEl) timeEl.textContent = fmtTime(r * duration);
        onSeek?.(r, r * duration);
      };
    }
    if (closeBtn) {
      closeBtn.onclick = () => {
        bar.classList.remove("open");
        bar.hidden = true;
        onClose?.();
      };
    }
  };

  document.addEventListener("DOMContentLoaded", buildBars);
})();
/* END_KEMIO_VOICE_PILL_JS */


/* KEMIO_THEME_SYNC_V1 */
(() => {
  const KEMIO_VOICE_PROFILES = {
    "kemio-natural": { pitch: 1.0, rateBoost: 0.0, backendVoice: "default" },
    "kemio-warm":    { pitch: 0.94, rateBoost: -0.05, backendVoice: "warm" },
    "kemio-crisp":   { pitch: 1.06, rateBoost: 0.06, backendVoice: "crisp" },
    "kemio-deep":    { pitch: 0.84, rateBoost: -0.04, backendVoice: "deep" },
  };
  window.KEMIO_VOICE_PROFILES = KEMIO_VOICE_PROFILES;

  function applyKemioTheme(mode) {
    const t = mode === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("kemio_theme", t); } catch {}
  }

  document.addEventListener("DOMContentLoaded", () => {
    const sel = document.getElementById("set-theme");
    const saved = (typeof prefs !== "undefined" && prefs?.theme) || localStorage.getItem("kemio_theme") || "dark";
    const norm = saved === "bright" ? "light" : saved;
    applyKemioTheme(norm);
    if (sel) {
      sel.value = norm;
      sel.addEventListener("change", () => applyKemioTheme(sel.value));
    }
    populateVoices();
  });

  const origSave = window.saveSettings;
  if (typeof origSave === "function") {
    window.saveSettings = function (...args) {
      const res = origSave.apply(this, args);
      const sel = document.getElementById("set-theme");
      if (sel) applyKemioTheme(sel.value);
      return res;
    };
  }
})();
/* END_KEMIO_THEME_SYNC_V1 */

/* KEMIO_INSTALL_AND_TTS_HOOK_V1 */
(() => {
  // --- A. PWA Install Button ---
  let deferredPrompt = null;
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

  function syncInstallBtn() {
    const btn = (document.getElementById("pwa-install-btn") || document.getElementById("install-btn"));
    if (!btn) return;
    if (isStandalone) {
      btn.classList.add("installed");
      return;
    }
    btn.classList.remove("installed");
    btn.onclick = async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice.catch(() => null);
        deferredPrompt = null;
        if (choice?.outcome === "accepted") btn.classList.add("installed");
      } else {
        alert("To install Kemio: open your browser menu (⋮ or Share) and tap 'Install app' or 'Add to Home Screen'.");
      }
    };
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    syncInstallBtn();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    (document.getElementById("pwa-install-btn") || document.getElementById("install-btn"))?.classList.add("installed");
  });
  document.addEventListener("DOMContentLoaded", syncInstallBtn);

  // --- B. Auto-show Floating Voice Pill whenever Kemio speaks ---
  if ("speechSynthesis" in window && !window.__kemioTtsHooked) {
    window.__kemioTtsHooked = true;
    const origSpeak = window.speechSynthesis.speak.bind(window.speechSynthesis);
    let tickTimer = null;

    function stopTicker() {
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    }

    function hidePill() {
      stopTicker();
      const bar = document.getElementById("kemio-voice-bar");
      if (bar) { bar.classList.remove("open"); bar.hidden = true; }
    }

    window.speechSynthesis.speak = function (utterance) {
      if (utterance && typeof utterance.text === "string") {
        utterance.text = cleanSpeechText(utterance.text);
      }
      stopTicker();
      const text = String(utterance?.text || "");
      const rate = Number(utterance?.rate || 1) || 1;
      const words = Math.max(1, text.trim().split(/\s+/).length);
      const estDuration = Math.max(3, Math.round((words / 2.6) / rate));
      let elapsed = 0;
      let paused = false;

      if (typeof window.kemioShowVoicePill === "function") {
        window.kemioShowVoicePill({
          duration: estDuration,
          current: 0,
          playing: true,
          onToggle: (nextPlaying) => {
            paused = !nextPlaying;
            if (nextPlaying) window.speechSynthesis.resume();
            else window.speechSynthesis.pause();
          },
          onClose: () => {
            window.speechSynthesis.cancel();
            hidePill();
          },
          onSeek: (ratio) => {
            elapsed = Math.round(ratio * estDuration);
          }
        });
      }

      tickTimer = setInterval(() => {
        if (paused) return;
        if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
          hidePill();
          return;
        }
        elapsed = Math.min(estDuration, elapsed + 1);
        const timeEl = document.getElementById("kv-time");
        if (timeEl) {
          const m = Math.floor(elapsed / 60);
          const s = elapsed % 60;
          timeEl.textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
        }
        const bars = document.querySelectorAll("#kv-bars .kv-bar");
        const cutoff = Math.round((elapsed / Math.max(1, estDuration)) * bars.length);
        bars.forEach((b, i) => b.classList.toggle("played", i < cutoff));
      }, 1000);

      utterance.addEventListener("end", hidePill);
      utterance.addEventListener("error", hidePill);
      return origSpeak(utterance);
    };
  }
})();
/* END_KEMIO_INSTALL_AND_TTS_HOOK_V1 */

/* KEMIO_LIVE_OVERLAY_FIX_V1 */
(() => {
  function openKemioLive() {
    const ov = document.getElementById("live-overlay");
    if (!ov) return;
    ov.classList.add("open", "active", "visible");
    ov.style.display = "flex";
    if (typeof window.startLiveMode === "function") {
      try { window.startLiveMode(); } catch {}
    }
  }
  window.openKemioLive = openKemioLive;
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("#dock-live-btn, #live-btn, [data-action='live'], .dock-live-btn");
    if (btn) {
      e.preventDefault();
      openKemioLive();
    }
  });
})();
/* END_KEMIO_LIVE_OVERLAY_FIX_V1 */

/* KEMIO_ATTACH_AND_VOICE_V1 */
(() => {
  window.toggleAttachMenu = function (ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    const menu = document.getElementById("attach-menu");
    const btn = document.getElementById("attach-btn");
    const input = document.getElementById("file-input");
    if (menu) {
      const willOpen = menu.classList.contains("hidden");
      menu.classList.toggle("hidden", !willOpen);
      menu.style.display = willOpen ? "flex" : "none";
      if (btn) btn.setAttribute("aria-expanded", String(willOpen));
      return;
    }
    if (input) input.click();
  };

  window.triggerFileUpload = function () {
    document.getElementById("attach-menu")?.classList.add("hidden");
    document.getElementById("file-input")?.click();
  };

  document.addEventListener("click", (e) => {
    const wrap = document.getElementById("attach-wrap");
    const menu = document.getElementById("attach-menu");
    if (menu && wrap && !wrap.contains(e.target)) {
      menu.classList.add("hidden");
      menu.style.display = "none";
    }
  });

  if ("speechSynthesis" in window && !window.__kemioNaturalVoiceHooked) {
    window.__kemioNaturalVoiceHooked = true;
    const origSpeak = window.speechSynthesis.speak.bind(window.speechSynthesis);
    const PREFERRED = [
      /natural/i, /neural/i, /online/i, /google/i, /aria/i, /jenny/i, /guy/i, /ryan/i, /samantha/i
    ];

    function pickBestVoice(preset) {
      const voices = window.speechSynthesis.getVoices() || [];
      if (!voices.length) return null;
      const en = voices.filter(v => /^en/i.test(v.lang));
      const pool = en.length ? en : voices;
      for (const rx of PREFERRED) {
        const match = pool.find(v => rx.test(v.name));
        if (match) return match;
      }
      if (preset === "kemio-deep") return pool.find(v => /male|david|mark|guy|ryan/i.test(v.name)) || pool[0];
      if (preset === "kemio-warm") return pool.find(v => /aria|jenny|samantha|female/i.test(v.name)) || pool[0];
      return pool[0];
    }

    window.speechSynthesis.speak = function (utterance) {
      if (utterance && typeof utterance.text === "string") {
        utterance.text = cleanSpeechText(utterance.text);
      }
      try {
        const preset = (window.prefs && window.prefs.voice) || localStorage.getItem("kemio_voice") || "kemio-natural";
        const voice = pickBestVoice(preset);
        if (voice && !utterance.voice) utterance.voice = voice;
        if (preset === "kemio-warm") { utterance.rate = 0.96; utterance.pitch = 0.98; }
        else if (preset === "kemio-crisp") { utterance.rate = 1.05; utterance.pitch = 1.04; }
        else if (preset === "kemio-deep") { utterance.rate = 0.94; utterance.pitch = 0.84; }
        else { utterance.rate = 1.0; utterance.pitch = 1.0; }
      } catch {}
      return origSpeak(utterance);
    };
  }
})();
/* END_KEMIO_ATTACH_AND_VOICE_V1 */

/* KEMIO_NEURAL_TTS_V1 */
(() => {
  const VOICE_MAP = {
    "kemio-natural": "en-NG-EzinneNeural",
    "kemio-warm": "en-US-AriaNeural",
    "kemio-crisp": "en-US-JennyNeural",
    "kemio-deep": "en-NG-AbeoNeural"
  };

  let activeAudio = null;
  let activeUrl = null;

  function cleanupAudio() {
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.src = "";
      activeAudio = null;
    }
    if (activeUrl) {
      URL.revokeObjectURL(activeUrl);
      activeUrl = null;
    }
    const bar = document.getElementById("kemio-voice-bar");
    if (bar) { bar.classList.remove("open"); bar.hidden = true; }
  }

  function resolveTtsUrl(base, rawUrl) {
    if (!rawUrl) return "";
    if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
    if (window.kemioClient && typeof window.kemioClient.resolveUrl === "function") {
      return window.kemioClient.resolveUrl(rawUrl);
    }
    return `${String(base || "").replace(/\/+$/, "")}/${String(rawUrl).replace(/^\/+/, "")}`;
  }

  window.playKemioNeuralTTS = async function (rawText) {
    const clean = String(rawText || "")
      .replace(/```[\s\S]*?```/g, " code block ")
      .replace(/[*#_`>|]/g, "")
      .replace(/\bKEMI\b/gi, "Keh-mee")
      .trim();
    if (!clean) return;

    cleanupAudio();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();

    const preset = (window.prefs && window.prefs.voice) || localStorage.getItem("kemio_voice") || "kemio-natural";
    const voice = VOICE_MAP[preset] || "en-NG-EzinneNeural";

    try {
      const base = (typeof API_BASE !== "undefined" && API_BASE) ? API_BASE : "";
      const res = await fetch(`${base}/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean, voice })
      });
      if (!res.ok) throw new Error("TTS HTTP " + res.status);

      const ctype = (res.headers.get("content-type") || "").toLowerCase();
      let audioSrc = "";

      if (ctype.includes("application/json")) {
        const data = await res.json();
        audioSrc = resolveTtsUrl(base, data && data.url);
        if (!audioSrc) throw new Error("TTS JSON missing url");
      } else {
        const blob = await res.blob();
        activeUrl = URL.createObjectURL(blob);
        audioSrc = activeUrl;
      }

      const audio = new Audio(audioSrc);
      activeAudio = audio;

      audio.addEventListener("loadedmetadata", () => {
        const dur = Math.max(1, Math.round(audio.duration || 1));
        if (typeof window.kemioShowVoicePill === "function") {
          window.kemioShowVoicePill({
            duration: dur,
            current: 0,
            playing: true,
            onToggle: (play) => (play ? audio.play() : audio.pause()),
            onClose: cleanupAudio,
            onSeek: (ratio) => {
              if (Number.isFinite(audio.duration)) audio.currentTime = ratio * audio.duration;
            }
          });
        }
      });

      audio.addEventListener("timeupdate", () => {
        const cur = Math.floor(audio.currentTime || 0);
        const dur = Math.max(1, audio.duration || 1);
        const timeEl = document.getElementById("kv-time");
        if (timeEl) {
          timeEl.textContent = `${String(Math.floor(cur / 60)).padStart(2, "0")}:${String(cur % 60).padStart(2, "0")}`;
        }
        const bars = document.querySelectorAll("#kv-bars .kv-bar");
        const cutoff = Math.round((audio.currentTime / dur) * bars.length);
        bars.forEach((b, i) => b.classList.toggle("played", i < cutoff));
      });

      audio.addEventListener("ended", cleanupAudio);
      audio.addEventListener("error", cleanupAudio);
      await audio.play();
    } catch (err) {
      console.warn("Neural TTS unavailable, falling back to browser voice:", err);
      if ("speechSynthesis" in window) {
        const u = new SpeechSynthesisUtterance(clean);
        window.speechSynthesis.speak(u);
      }
    }
  };
})();
/* END_KEMIO_NEURAL_TTS_V1 */

/* KEMIO_UX_POLISH_V1 */
(() => {
  const FEEDBACK_KEY = "kemio_feedback_v1";

  // 1. Clean floating popover styling for #attach-menu (fixes image_054407.jpg)
  const style = document.createElement("style");
  style.id = "kemio-ux-polish-css";
  style.textContent = `
    #attach-wrap { position: relative; display: inline-flex; align-items: center; }
    #attach-menu {
      position: absolute !important;
      bottom: calc(100% + 10px) !important;
      left: 0 !important;
      display: none;
      flex-direction: column !important;
      gap: 4px;
      min-width: 176px;
      padding: 6px;
      border-radius: 14px;
      background: rgba(18, 22, 30, 0.98) !important;
      border: 1px solid rgba(255, 255, 255, 0.14) !important;
      box-shadow: 0 14px 34px rgba(0, 0, 0, 0.55) !important;
      z-index: 9999 !important;
      white-space: nowrap;
    }
    #attach-menu:not(.hidden).open,
    #attach-menu.is-open { display: flex !important; }
    #attach-menu button,
    #attach-menu .attach-item,
    #attach-menu label {
      display: flex !important;
      align-items: center;
      gap: 10px;
      width: 100%;
      padding: 9px 12px;
      border-radius: 10px;
      background: transparent;
      color: #eef2f7;
      font-size: 13px;
      text-align: left;
      cursor: pointer;
    }
    #attach-menu button:hover,
    #attach-menu .attach-item:hover,
    #attach-menu label:hover {
      background: rgba(255, 255, 255, 0.08);
    }
    .kemio-fb-active {
      color: #7dd3fc !important;
      background: rgba(125, 211, 252, 0.14) !important;
      border-radius: 8px;
    }
    .kemio-toast {
      position: fixed;
      bottom: 84px;
      left: 50%;
      transform: translateX(-50%);
      padding: 8px 14px;
      border-radius: 999px;
      background: rgba(17, 24, 39, 0.95);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #f8fafc;
      font-size: 12.5px;
      z-index: 10000;
      pointer-events: none;
    }
  `;
  if (!document.getElementById("kemio-ux-polish-css")) {
    document.head.appendChild(style);
  }

  function showToast(msg) {
    document.querySelectorAll(".kemio-toast").forEach(el => el.remove());
    const t = document.createElement("div");
    t.className = "kemio-toast";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 1800);
  }

  // Override toggleAttachMenu so it uses the floating card instead of expanding the dock
  const prevToggle = window.toggleAttachMenu;
  window.toggleAttachMenu = function (ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    const menu = document.getElementById("attach-menu");
    const btn = document.getElementById("attach-btn");
    if (!menu) {
      if (typeof prevToggle === "function") return prevToggle(ev);
      document.getElementById("file-input")?.click();
      return;
    }
    const willOpen = menu.classList.contains("hidden") || !menu.classList.contains("is-open");
    menu.classList.toggle("hidden", !willOpen);
    menu.classList.toggle("is-open", willOpen);
    menu.style.display = willOpen ? "flex" : "none";
    if (btn) btn.setAttribute("aria-expanded", String(willOpen));
  };

  // 2. Deduplicate adjacent identical user bubbles ("hello" + "hello" in image_74754d.jpg)
  function dedupeAdjacentUserBubbles() {
    const container = document.getElementById("messages") || document.getElementById("chat-messages") || document.querySelector(".messages");
    if (!container) return;
    let prevUserText = null;
    for (const row of Array.from(container.children)) {
      const isUser = row.classList?.contains("user") || row.dataset?.role === "user" || !!row.querySelector(".user-msg, .msg-user");
      const isAssistant = row.classList?.contains("assistant") || row.classList?.contains("bot") || row.dataset?.role === "assistant";
      if (isAssistant) { prevUserText = null; continue; }
      if (isUser) {
        const txt = (row.innerText || "").trim().toLowerCase();
        if (txt && txt === prevUserText) {
          row.remove();
          continue;
        }
        prevUserText = txt;
      }
    }
  }

  // 3. Relabel menu "Retry" to "Retry Kemio response" & avoid repeating user bubble on retry
  function polishActionMenus() {
    document.querySelectorAll("button, [role='menuitem'], .menu-item").forEach(el => {
      const label = (el.textContent || "").trim();
      if (label === "Retry") {
        el.textContent = "Retry Kemio response";
      }
    });
  }

  // 4. Wire Thumbs Up / Thumbs Down feedback (local memory + backend /feedback)
  function loadFeedback() {
    try { return JSON.parse(localStorage.getItem(FEEDBACK_KEY) || '{"likes":[],"dislikes":[]}'); }
    catch { return { likes: [], dislikes: [] }; }
  }
  function saveFeedback(fb) {
    try { localStorage.setItem(FEEDBACK_KEY, JSON.stringify(fb)); } catch {}
  }

  window.kemioGetFeedbackSummary = function () {
    const fb = loadFeedback();
    return {
      liked_examples: fb.likes.slice(-3),
      avoid_patterns: fb.dislikes.slice(-3)
    };
  };

  async function sendFeedbackToBackend(rating, snippet) {
    const base = (typeof API_BASE !== "undefined" && API_BASE) ? API_BASE : "";
    if (!base) return;
    try {
      await fetch(`${base}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rating, snippet: String(snippet || "").slice(0, 400), ts: Date.now() })
      });
    } catch {}
  }

  function wireFeedbackButtons() {
    const rows = document.querySelectorAll(".msg-actions, .message-actions, .actions, [class*='action']");
    rows.forEach(group => {
      if (group.dataset.kemioFbWired) return;
      const btns = Array.from(group.querySelectorAll("button"));
      const upBtn = btns.find(b => /thumb.*up|like|good/i.test(b.className + " " + (b.getAttribute("aria-label") || "") + " " + b.innerHTML));
      const downBtn = btns.find(b => /thumb.*down|dislike|bad/i.test(b.className + " " + (b.getAttribute("aria-label") || "") + " " + b.innerHTML));
      if (!upBtn && !downBtn) return;
      group.dataset.kemioFbWired = "1";

      const msgRoot = group.closest(".message, .msg, .chat-row, [data-role]") || group.parentElement;
      const snippet = (msgRoot?.querySelector(".msg-text, .bubble, .content, p")?.innerText || msgRoot?.innerText || "").trim().slice(0, 240);

      if (upBtn) {
        upBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const fb = loadFeedback();
          if (!fb.likes.includes(snippet) && snippet) fb.likes.push(snippet);
          fb.dislikes = fb.dislikes.filter(x => x !== snippet);
          saveFeedback(fb);
          upBtn.classList.add("kemio-fb-active");
          downBtn?.classList.remove("kemio-fb-active");
          sendFeedbackToBackend("good", snippet);
          showToast("Saved: Kemio will keep this style");
        });
      }
      if (downBtn) {
        downBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const fb = loadFeedback();
          if (!fb.dislikes.includes(snippet) && snippet) fb.dislikes.push(snippet);
          fb.likes = fb.likes.filter(x => x !== snippet);
          saveFeedback(fb);
          downBtn.classList.add("kemio-fb-active");
          upBtn?.classList.remove("kemio-fb-active");
          sendFeedbackToBackend("bad", snippet);
          showToast("Noted: Kemio will adjust this reply");
        });
      }
    });
  }

  // 5. Inject subtle feedback guidance on /chat requests (without repeating the user's question)
  if (typeof window.fetch === "function" && !window.__kemioFbFetchHooked) {
    window.__kemioFbFetchHooked = true;
    const origFetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
      try {
        const url = typeof input === "string" ? input : (input && input.url) || "";
        if (url.endsWith("/chat") && init && typeof init.body === "string") {
          const payload = JSON.parse(init.body);
          if (payload && typeof payload === "object" && !payload.message && Array.isArray(payload.messages)) {
            const lastUser = [...payload.messages].reverse().find(m => m && m.role === "user");
            if (lastUser && typeof lastUser.content === "string") payload.message = lastUser.content;
            init = { ...init, body: JSON.stringify(payload) };
          }
          const fb = window.kemioGetFeedbackSummary();
          if ((fb.liked_examples.length || fb.avoid_patterns.length) && Array.isArray(payload.messages)) {
            const note = [
              fb.liked_examples.length ? `User liked styles like: ${fb.liked_examples.join(" | ")}` : "",
              fb.avoid_patterns.length ? `Avoid styles like: ${fb.avoid_patterns.join(" | ")}` : ""
            ].filter(Boolean).join(". ");
            const hasSys = payload.messages.some(m => m && m.role === "system");
            if (!hasSys && note) {
              payload.messages = [{ role: "system", content: `Style preference: ${note}` }, ...payload.messages];
              init = { ...init, body: JSON.stringify(payload) };
            }
          }
        }
      } catch {}
      return origFetch(input, init);
    };
  }

  const obs = new MutationObserver(() => {
    dedupeAdjacentUserBubbles();
    polishActionMenus();
    wireFeedbackButtons();
  });
  obs.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("DOMContentLoaded", () => {
    dedupeAdjacentUserBubbles();
    polishActionMenus();
    wireFeedbackButtons();
  });
})();
/* END_KEMIO_UX_POLISH_V1 */

/* KEMIO_NO_AVATARS_V1 */
(() => {
  function stripAvatars() {
    const root = document.getElementById("messages") || document.getElementById("chat-messages") || document.body;
    root.querySelectorAll(".avatar, .msg-avatar, .user-avatar, .bot-avatar, .assistant-avatar, [class*='avatar']").forEach(el => {
      el.remove();
    });
    // Catch unnamed badge boxes that only render "R" or "K" next to a message row
    root.querySelectorAll("div, span").forEach(el => {
      if (el.children.length === 0) {
        const t = (el.textContent || "").trim();
        if ((t === "R" || t === "K") && el.offsetWidth > 0 && el.offsetWidth <= 48 && el.offsetHeight <= 48) {
          el.style.display = "none";
        }
      }
    });
  }
  new MutationObserver(stripAvatars).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("DOMContentLoaded", stripAvatars);
  stripAvatars();
})();
/* END_KEMIO_NO_AVATARS_V1 */

/* KEMIO_BUBBLE_ALIGN_V1 */
(() => {
  function syncBubbleAlignment() {
    const root = document.getElementById("messages") || document.getElementById("chat-messages") || document.body;
    root.querySelectorAll(".message, .msg, .chat-row, .message-row").forEach(row => {
      const isUser =
        row.dataset.role === "user" ||
        row.classList.contains("user") ||
        row.classList.contains("msg-user") ||
        !!row.querySelector(".user-msg, .msg-user");
      const isBot =
        row.dataset.role === "assistant" ||
        row.classList.contains("assistant") ||
        row.classList.contains("bot") ||
        row.classList.contains("msg-assistant");
      if (isUser) row.dataset.role = "user";
      else if (isBot) row.dataset.role = "assistant";
    });
  }
  new MutationObserver(syncBubbleAlignment).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("DOMContentLoaded", syncBubbleAlignment);
  syncBubbleAlignment();
})();
/* END_KEMIO_BUBBLE_ALIGN_V1 */

/* KEMIO_SHARE_V1 */
(() => {
  const SHARE_HASH_PREFIX = "#share=";

  const css = document.createElement("style");
  css.id = "kemio-share-css";
  css.textContent = `
    .kemio-share-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      padding: 4px 8px;
      border-radius: 8px;
      background: transparent;
      border: 1px solid transparent;
      color: inherit;
      opacity: 0.78;
      cursor: pointer;
      font-size: 12px;
      transition: background 0.15s, opacity 0.15s;
    }
    .kemio-share-btn:hover {
      opacity: 1;
      background: rgba(255, 255, 255, 0.08);
    }
    #kemio-header-share {
      position: fixed;
      top: 56px;
      right: 18px;
      z-index: 45;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 7px 14px;
      border-radius: 999px;
      background: rgba(28, 30, 36, 0.92);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #f8fafc;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      backdrop-filter: blur(8px);
    }
    #kemio-header-share:hover {
      background: rgba(255, 255, 255, 0.13);
    }
    #kemio-share-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.65);
      backdrop-filter: blur(4px);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 10050;
      padding: 16px;
    }
    #kemio-share-modal {
      width: 100%;
      max-width: 440px;
      background: #131720;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 16px;
      padding: 18px;
      color: #f8fafc;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.65);
      font-family: inherit;
    }
    #kemio-share-modal h3 {
      margin: 0 0 6px;
      font-size: 16px;
      font-weight: 600;
    }
    #kemio-share-modal p {
      margin: 0 0 12px;
      font-size: 13px;
      color: #94a3b8;
    }
    #kemio-share-preview {
      max-height: 140px;
      overflow-y: auto;
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 12.5px;
      line-height: 1.45;
      color: #cbd5e1;
      margin-bottom: 12px;
      white-space: pre-wrap;
    }
    .kemio-share-link-row {
      display: flex;
      gap: 8px;
      margin-bottom: 12px;
    }
    .kemio-share-link-row input {
      flex: 1;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: #0b0e14;
      color: #e2e8f0;
      font-size: 12px;
    }
    .kemio-share-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .kemio-share-actions button,
    .kemio-share-link-row button {
      padding: 8px 13px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.08);
      color: #f8fafc;
      font-size: 12.5px;
      cursor: pointer;
    }
    .kemio-share-actions button.primary,
    .kemio-share-link-row button.primary {
      background: #38bdf8;
      color: #081018;
      border-color: #38bdf8;
      font-weight: 600;
    }
    #kemio-shared-banner {
      padding: 9px 14px;
      background: rgba(56, 189, 248, 0.14);
      border-bottom: 1px solid rgba(56, 189, 248, 0.28);
      color: #e0f2fe;
      font-size: 12.5px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
  `;
  if (!document.getElementById("kemio-share-css")) {
    document.head.appendChild(css);
  }

  function toast(msg) {
    document.querySelectorAll(".kemio-toast").forEach(el => el.remove());
    const t = document.createElement("div");
    t.className = "kemio-toast";
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2000);
  }

  function encodePayload(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    bytes.forEach(b => (bin += String.fromCharCode(b)));
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodePayload(b64) {
    const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
    const pad = norm + "=".repeat((4 - (norm.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function collectMessages() {
    const container = document.getElementById("messages") || document.getElementById("chat-messages") || document.querySelector(".messages");
    if (!container) return [];
    const out = [];
    Array.from(container.children).forEach(row => {
      const role = row.dataset?.role ||
        (row.classList.contains("user") || row.querySelector(".user-msg, .msg-user") ? "user" : "assistant");
      const clone = row.cloneNode(true);
      clone.querySelectorAll(".msg-actions, .message-actions, button").forEach(n => n.remove());
      const text = (clone.innerText || "").trim();
      if (text) out.push({ role, text });
    });
    return out;
  }

  function buildShareUrl(items) {
    const trimmed = items.slice(-12).map(m => ({
      role: m.role,
      text: m.text.slice(0, 1200)
    }));
    const token = encodePayload({ v: 1, title: document.title || "Kemio Chat", items: trimmed });
    return `${window.location.origin}${window.location.pathname}${SHARE_HASH_PREFIX}${token}`;
  }

  function openShareModal({ title, text, items }) {
    document.getElementById("kemio-share-backdrop")?.remove();
    const shareUrl = buildShareUrl(items);

    const backdrop = document.createElement("div");
    backdrop.id = "kemio-share-backdrop";
    backdrop.innerHTML = `
      <div id="kemio-share-modal" role="dialog" aria-modal="true">
        <h3>${title}</h3>
        <p>Anyone with this link can view this shared Kemio conversation.</p>
        <div id="kemio-share-preview"></div>
        <div class="kemio-share-link-row">
          <input id="kemio-share-url-input" type="text" readonly />
          <button id="kemio-copy-link-btn" class="primary" type="button">Copy link</button>
        </div>
        <div class="kemio-share-actions">
          <button id="kemio-copy-text-btn" type="button">Copy text</button>
          <button id="kemio-download-md-btn" type="button">Download .md</button>
          ${navigator.share ? '<button id="kemio-native-share-btn" type="button">Share…</button>' : ""}
          <button id="kemio-close-share-btn" type="button">Done</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const previewEl = document.getElementById("kemio-share-preview");
    const inputEl = document.getElementById("kemio-share-url-input");
    previewEl.textContent = text.slice(0, 900);
    inputEl.value = shareUrl;

    backdrop.addEventListener("click", e => {
      if (e.target === backdrop) backdrop.remove();
    });
    document.getElementById("kemio-close-share-btn").onclick = () => backdrop.remove();

    document.getElementById("kemio-copy-link-btn").onclick = async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        toast("Share link copied");
      } catch {
        inputEl.select();
        document.execCommand("copy");
        toast("Share link copied");
      }
    };

    document.getElementById("kemio-copy-text-btn").onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        toast("Response text copied");
      } catch {
        toast("Could not copy text");
      }
    };

    document.getElementById("kemio-download-md-btn").onclick = () => {
      const stamp = new Date().toISOString().slice(0, 10);
      const mdBody = items.length > 1
        ? items.map(m => `### ${m.role === "user" ? "You" : "Kemio"}\n\n${m.text}`).join("\n\n---\n\n")
        : text;
      const md = `# ${title}\n\n_Exported from Kemio on ${stamp}_\n\n${mdBody}\n`;
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kemio-chat-${stamp}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast("Downloaded Markdown (.md)");
    };

    const nativeBtn = document.getElementById("kemio-native-share-btn");
    if (nativeBtn) {
      nativeBtn.onclick = async () => {
        try {
          await navigator.share({ title: "Kemio AI", text, url: shareUrl });
        } catch {}
      };
    }
  }

  function shareSvg() {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`;
  }

  // Inject Share icon button onto every assistant message action row
  function injectMessageShareButtons() {
    document.querySelectorAll(".msg-actions, .message-actions, .actions").forEach(group => {
      if (group.dataset.kemioShareWired) return;
      const root = group.closest(".message, .msg, .chat-row, [data-role]") || group.parentElement;
      const isUser = root?.dataset?.role === "user" || root?.classList?.contains("user");
      if (isUser) return;

      group.dataset.kemioShareWired = "1";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "kemio-share-btn";
      btn.title = "Share response";
      btn.setAttribute("aria-label", "Share response");
      btn.innerHTML = shareSvg();

      btn.addEventListener("click", e => {
        e.stopPropagation();
        const clone = root.cloneNode(true);
        clone.querySelectorAll(".msg-actions, .message-actions, button").forEach(n => n.remove());
        const replyText = (clone.innerText || "").trim();
        openShareModal({
          title: "Share Kemio response",
          text: replyText,
          items: [{ role: "assistant", text: replyText }]
        });
      });

      const moreBtn = group.querySelector("[aria-label*='more' i], [title*='more' i]");
      if (moreBtn) group.insertBefore(btn, moreBtn);
      else group.appendChild(btn);
    });
  }

  // Inject top-bar Share button for full conversation sharing
  function injectHeaderShareButton() {
    if (document.getElementById("kemio-header-share")) return;
    const mountTarget = document.body; if (!mountTarget) return;

    const btn = document.createElement("button");
    btn.id = "kemio-header-share";
    btn.type = "button";
    btn.innerHTML = `${shareSvg()}<span>Share</span>`;
    btn.addEventListener("click", () => {
      const items = collectMessages();
      if (!items.length) {
        toast("Send a message first to share");
        return;
      }
      const transcript = items
        .map(m => `${m.role === "user" ? "You" : "Kemio"}: ${m.text}`)
        .join("\n\n");
      openShareModal({
        title: "Share chat",
        text: transcript,
        items
      });
    });
    mountTarget.appendChild(btn);
  }

  // Render incoming #share=... links cleanly when someone opens a shared link
  function renderIncomingSharedLink() {
    if (!window.location.hash.startsWith(SHARE_HASH_PREFIX)) return;
    try {
      const token = window.location.hash.slice(SHARE_HASH_PREFIX.length);
      const data = decodePayload(token);
      if (!data || !Array.isArray(data.items) || !data.items.length) return;

      const container = document.getElementById("messages") || document.getElementById("chat-messages") || document.querySelector(".messages");
      if (!container) return;

      if (!document.getElementById("kemio-shared-banner")) {
        const banner = document.createElement("div");
        banner.id = "kemio-shared-banner";
        banner.innerHTML = `<span>Viewing a shared Kemio chat</span><button id="kemio-start-own-btn" type="button" style="padding:4px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.1);color:#fff;cursor:pointer;font-size:12px;">New chat</button>`;
        container.parentElement?.insertBefore(banner, container);
        document.getElementById("kemio-start-own-btn").onclick = () => {
          history.replaceState(null, "", window.location.pathname);
          window.location.reload();
        };
      }

      container.innerHTML = "";
      data.items.forEach(item => {
        const row = document.createElement("div");
        row.className = `message ${item.role === "user" ? "user" : "assistant"}`;
        row.dataset.role = item.role === "user" ? "user" : "assistant";
        const bubble = document.createElement("div");
        bubble.className = "bubble msg-text";
        bubble.style.cssText = item.role === "user"
          ? "padding:10px 14px;border-radius:16px;background:rgba(255,255,255,0.12);color:#f8fafc;"
          : "padding:10px 14px;border-radius:16px;background:rgba(255,255,255,0.05);color:#f1f5f9;";
        bubble.textContent = item.text;
        row.appendChild(bubble);
        container.appendChild(row);
      });
    } catch (err) {
      console.warn("Invalid Kemio share link:", err);
    }
  }

  let kemioShareRaf = 0;
  const kemioShareObs = new MutationObserver(() => {
    if (kemioShareRaf) return;
    kemioShareRaf = requestAnimationFrame(() => {
      kemioShareRaf = 0;
      kemioShareObs.disconnect();
      try { injectMessageShareButtons(); injectHeaderShareButton(); } finally {
        if (document.body) kemioShareObs.observe(document.body, { childList: true, subtree: true });
      }
    });
  });
  if (document.body) kemioShareObs.observe(document.body, { childList: true, subtree: true });

  window.addEventListener("DOMContentLoaded", () => {
    injectMessageShareButtons();
    injectHeaderShareButton();
    renderIncomingSharedLink();
  });
})();
/* END_KEMIO_SHARE_V1 */

/* KEMIO_SHARE_STREAM_FIX_V1 */
(() => {
  // 1. Remove the misplaced bottom-left/sidebar Share pill
  function removeMisplacedShare() {
    document.querySelectorAll("#kemio-header-share").forEach(el => el.remove());
  }

  // 2. Ensure window.kemioClient.sendChatStream exists so chat & Retry do not error
  function ensureChatStreamFallback() {
    const base = (typeof API_BASE !== "undefined" && API_BASE) ? API_BASE : "https://kemio-router.onrender.com";
    window.kemioClient = window.kemioClient || {};
    if (typeof window.kemioClient.sendChatStream !== "function") {
      window.kemioClient.sendChatStream = async function (messages, onToken, onDone) {
        const fb = typeof window.kemioGetFeedbackSummary === "function" ? window.kemioGetFeedbackSummary() : null;
        const rawMsgs = Array.isArray(messages) ? messages : (messages && Array.isArray(messages.messages) ? messages.messages : []);
        const lastUser = [...rawMsgs].reverse().find(m => m && m.role === "user");
        const messageText = typeof messages === "string" ? messages : ((messages && messages.message) || lastUser?.content || "");
        const payload = { message: messageText, messages: rawMsgs, voice_reply: false };
        if (fb && (fb.liked_examples?.length || fb.avoid_patterns?.length)) {
          payload.feedback = fb;
        }
        const res = await fetch(`${base}/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const reply = data.reply || data.response || data.content || data.text || "";
        if (typeof onToken === "function") onToken(reply);
        if (typeof onDone === "function") onDone(reply);
        return reply;
      };
    }
  }

  // 3. Inject a Share button into EVERY assistant message action bar (next to copy/like/dislike/speaker/more)
function kemioSafeInsertBefore(parent, node, ref) {
  if (!parent || !node) return;
  if (node.parentNode === parent && node.previousSibling === ref) return;
  if (ref && ref.parentNode === parent) {
    parent.insertBefore(node, ref);
  } else {
    parent.appendChild(node);
  }
}
  function attachShareToEveryReply() {
  document.querySelectorAll(".kemio-msg-share-btn").forEach((btn) => btn.remove());
}
ensureChatStreamFallback();
  let kemioFixRaf = 0;
  const kemioFixObs = new MutationObserver(() => {
    if (kemioFixRaf) return;
    kemioFixRaf = requestAnimationFrame(() => {
      kemioFixRaf = 0;
      kemioFixObs.disconnect();
      try { ensureChatStreamFallback(); attachShareToEveryReply(); } finally {
        if (document.body) kemioFixObs.observe(document.body, { childList: true, subtree: true });
      }
    });
  });
  if (document.body) kemioFixObs.observe(document.body, { childList: true, subtree: true });

  window.addEventListener("DOMContentLoaded", () => {
    ensureChatStreamFallback();
    attachShareToEveryReply();
  });
  attachShareToEveryReply();
})();
/* END_KEMIO_SHARE_STREAM_FIX_V1 */

/* KEMIO_RETRY_DEDUPE_V1 */
(() => {
  const origSend = typeof window.sendMessage === "function" ? window.sendMessage : null;
  if (!origSend || origSend.__kemioWrapped) return;
  const wrapped = function(...args) {
    const chat = typeof getCurrentChat === "function" ? getCurrentChat() : null;
    const text = (document.getElementById("prompt")?.value || "").trim();
    if (chat && Array.isArray(chat.messages) && window.__kemioRetryText && text === window.__kemioRetryText.trim()) {
      const last = chat.messages[chat.messages.length - 1];
      if (last && last.role === "user" && (last.content || "").trim() === text) {
        chat.messages.pop();
      }
      window.__kemioRetryText = "";
    }
    return origSend.apply(this, args);
  };
  wrapped.__kemioWrapped = true;
  window.sendMessage = wrapped;
})();
/* END_KEMIO_RETRY_DEDUPE_V1 */

/* KEMIO_HEADER_SHARE_CLEAN_V1 */
(() => {
  function cleanHeaderShare() {
    const nodes = Array.from(document.querySelectorAll("#kemio-header-share"));
    nodes.forEach((el, idx) => {
      if (idx > 0) el.remove();
    });
    document.querySelectorAll("button, a").forEach(el => {
      const t = (el.textContent || "").trim().toLowerCase();
      if (t === "install" && el.id !== "kemio-header-share") {
        el.style.display = "";
        el.style.visibility = "visible";
      }
    });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", cleanHeaderShare, { once: true });
  } else {
    cleanHeaderShare();
  }
  setTimeout(cleanHeaderShare, 400);
  setTimeout(cleanHeaderShare, 1500);
})();
/* END_KEMIO_HEADER_SHARE_CLEAN_V1 */

