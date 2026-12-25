export class KemioClient {
  constructor(baseUrl = "") { this.baseUrl = baseUrl.replace(/\/+$/, ""); }
  resolveUrl(p) {
    if (!p) return "";
    return /^https?:\/\//i.test(p) ? p : `${this.baseUrl}${p.startsWith("/") ? "" : "/"}${p}`;
  }
  async sendChatStream({ message, messages = null, images = null, deep = false, temperature = 0.7, maxTokens = 512, signal = null, onStatus = () => {}, onDone = () => {} }) {
    const payload = { message, messages, images, deep, temperature, max_tokens: maxTokens };
    const res = await fetch(this.resolveUrl("/chat/stream"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal });
    if (!res.ok || !res.body) {
      const fb = await fetch(this.resolveUrl("/chat"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal });
      if (!fb.ok) throw new Error(`Chat failed (${fb.status})`);
      const data = await fb.json(); onDone(data); return data;
    }
    const reader = res.body.getReader(), decoder = new TextDecoder();
    let buf = "", finalPayload = null;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const frames = buf.split("\n\n"); buf = frames.pop() || "";
      for (const frame of frames) {
        for (const line of frame.split("\n")) {
          if (!line.startsWith("data:")) continue;
          const evt = JSON.parse(line.slice(5).trim());
          if (evt.type === "status") onStatus(evt.label || "Working...");
          else if (evt.type === "done") { finalPayload = evt; onDone(evt); }
        }
      }
    }
    if (!finalPayload) {
      const fb = await fetch(this.resolveUrl("/chat"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal });
      if (!fb.ok) throw new Error(`Chat failed (${fb.status})`);
      const data = await fb.json(); onDone(data); return data;
    }
    return finalPayload;
  }
  async uploadChat({ file, message = "Summarize and analyze this attached file.", deep = false, signal = null }) {
    const form = new FormData();
    form.append("file", file); form.append("message", message); form.append("deep", String(Boolean(deep)));
    const res = await fetch(this.resolveUrl("/chat/upload"), { method: "POST", body: form, signal });
    if (!res.ok) throw new Error(`Upload failed (${res.status})`);
    return res.json();
  }
  async synthesizeSpeech({ text, voice = "female", signal = null }) {
    const res = await fetch(this.resolveUrl("/tts"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, voice }), signal });
    if (!res.ok) throw new Error(`TTS failed (${res.status})`);
    const data = await res.json();
    return { ...data, audioSrc: this.resolveUrl(data.url) };
  }
}
export function renderArtifactsInto(el, artifacts = [], client = new KemioClient()) {
  if (!el || !artifacts.length) return;
  const wrap = document.createElement("div"); wrap.className = "kemio-artifacts";
  for (const a of artifacts) {
    const src = client.resolveUrl(a.url), name = a.filename || "artifact";
    if (a.kind === "image" || /\.(png|jpe?g|webp|gif)$/i.test(name)) {
      const img = document.createElement("img"); img.src = src; img.alt = name; img.loading = "lazy"; img.className = "kemio-artifact-image"; wrap.appendChild(img);
    } else if (a.kind === "audio" || /\.(mp3|wav|ogg)$/i.test(name)) {
      const aud = document.createElement("audio"); aud.controls = true; aud.src = src; aud.className = "kemio-artifact-audio"; wrap.appendChild(aud);
    } else {
      const link = document.createElement("a"); link.href = src; link.download = name; link.textContent = `Download ${name}`; link.className = "kemio-artifact-file"; wrap.appendChild(link);
    }
  }
  el.appendChild(wrap);
}
export function renderSourcesInto(el, sources = []) {
  if (!el || !sources.length) return;
  const wrap = document.createElement("div"); wrap.className = "kemio-sources";
  for (const u of sources) { const a = document.createElement("a"); a.href = u; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = u; wrap.appendChild(a); }
  el.appendChild(wrap);
}
