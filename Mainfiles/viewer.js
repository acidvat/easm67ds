/* ---------- OPTIONAL CONFIG ----------
   Leave blank to auto-detect from the URL this page is loaded from.
   Or set manually, or pass ?user=...&repo=...&ref=... in the URL. */
const CONFIG = { user: "", repo: "", ref: "" };

const IMG = ["png","jpg","jpeg","gif","webp","svg","ico","bmp","avif"];
const VIDEO = ["mp4","webm","ogv","mov"];
const AUDIO = ["mp3","wav","ogg","m4a","flac"];
const BINARY = ["zip","gz","tgz","tar","7z","rar","bz2","xz","exe","dll","so","dylib","bin","iso","dmg","apk","jar",
  "class","pyc","wasm","woff","woff2","ttf","otf","eot","doc","docx","xls","xlsx","ppt","pptx","psd","sqlite","db","mkv","avi"];
const HIDDEN = ["index.svg", "index.html", "viewer.js", "style.css"];
const XHTML = "http://www.w3.org/1999/xhtml";
const MAX_TEXT = 1500000;

const $ = id => document.querySelector("#" + id);
let repo = {}, files = [], currentPath = null, currentText = "", showSource = false, token = 0, blobUrl = null;

/* Build XHTML elements (innerHTML is strict XML in SVG documents, so avoid it) */
function h(tag, props = {}, ...kids) {
  const el = document.createElementNS(XHTML, tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.setAttribute("class", v);
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el[k] = v;
    else el.setAttribute(k, v);
  }
  kids.forEach(c => el.append(c));
  return el;
}
const setContent = (...nodes) => $("view").replaceChildren(...nodes);
const msg = (text, error) => h("div", { class: "msg" + (error ? " error" : ""), text });
const status = text => { const m = $("repoMeta"); if (m) m.textContent = text; };
const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : n > 1024 ? Math.round(n / 1024) + " KB" : n + " B";

function detectRepo() {
  const q = new URLSearchParams(location.search);
  let user = q.get("user") || CONFIG.user;
  let name = q.get("repo") || CONFIG.repo;
  let ref  = q.get("ref")  || CONFIG.ref;
  if (!user || !name) {
    const host = location.hostname;
    const parts = location.pathname.split("/").filter(Boolean);
    if (host.endsWith("jsdelivr.net") && parts[0] === "gh") {
      user = parts[1];
      [name, ref] = (parts[2] || "").split("@");
    } else if (host.endsWith("githack.com") || host === "raw.githubusercontent.com") {
      [user, name, ref] = parts;
    } else if (host.endsWith(".github.io")) {
      user = host.split(".")[0];
      name = parts[0] || host;
    }
  }
  return { user, name, ref };
}

const encPath = p => p.split("/").map(encodeURIComponent).join("/");
const ext = p => (p.split(".").pop() || "").toLowerCase();
const fileUrl = p => `https://cdn.jsdelivr.net/gh/${repo.user}/${repo.name}@${repo.ref}/${encPath(p)}`;
const rawUrl  = p => `https://raw.githubusercontent.com/${repo.user}/${repo.name}/${repo.ref}/${encPath(p)}`;

/* Try jsDelivr first, then fall back to raw.githubusercontent.com (handles stale CDN cache) */
async function fetchFile(p) {
  let last;
  for (const u of [fileUrl(p), rawUrl(p)]) {
    try {
      const r = await fetch(u);
      if (r.ok) return r;
      last = new Error("HTTP " + r.status);
    } catch (e) { last = e; }
  }
  throw last;
}

function media(tag, path) {
  const props = tag === "img" ? { src: fileUrl(path), alt: "" } : { src: fileUrl(path), controls: "controls" };
  const el = h(tag, props);
  let retried = false;
  el.onerror = () => {
    if (!retried) { retried = true; el.setAttribute("src", rawUrl(path)); }
    else el.replaceWith(msg("Couldn't load this file.", true));
  };
  return el;
}

/* Get the file list: jsDelivr API first, then GitHub's API. Collects every failure for display. */
async function loadFileList() {
  const refs = [repo.ref, "main", "master"].filter((v, i, a) => v && a.indexOf(v) === i);
  const errors = [];

  for (const ref of refs) {
    const url = `https://data.jsdelivr.com/v1/package/gh/${repo.user}/${repo.name}@${ref}/flat`;
    try {
      status("Trying jsDelivr list @" + ref + "…");
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (!data || !Array.isArray(data.files)) throw new Error("unexpected response");
      repo.ref = ref;
      return data.files.map(f => ({ path: f.name.replace(/^\//, ""), size: f.size }));
    } catch (e) { errors.push("jsDelivr API @" + ref + ": " + e.message); }
  }

  for (const ref of refs) {
    const url = `https://api.github.com/repos/${repo.user}/${repo.name}/git/trees/${encodeURIComponent(ref)}?recursive=1`;
    try {
      status("Trying GitHub list @" + ref + "…");
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (!data || !Array.isArray(data.tree)) throw new Error("unexpected response");
      repo.ref = ref;
      return data.tree.filter(t => t.type === "blob").map(t => ({ path: t.path, size: t.size }));
    } catch (e) { errors.push("GitHub API @" + ref + ": " + e.message); }
  }

  const err = new Error("no source worked");
  err.details = errors;
  throw err;
}

function icon(path) {
  const e = ext(path);
  if (IMG.includes(e)) return "🖼️";
  if (VIDEO.includes(e)) return "🎬";
  if (AUDIO.includes(e)) return "🎵";
  if (["html","htm"].includes(e)) return "🌐";
  if (["md","markdown"].includes(e)) return "📝";
  if (e === "pdf") return "📕";
  if (BINARY.includes(e)) return "📦";
  if (["js","ts","py","css","json","java","c","cpp","go","rs","sh","yml","yaml"].includes(e)) return "📜";
  return "📄";
}

function renderList(filter = "") {
  const list = $("fileList");
  const f = filter.trim().toLowerCase();
  const shown = files.filter(x => !f || x.path.toLowerCase().includes(f));
  if (!shown.length) { list.replaceChildren(msg(files.length ? "No files match your filter." : "No other files found in this repo.")); return; }

  const nodes = [];
  let lastDir = null;
  shown.forEach(file => {
    const i = file.path.lastIndexOf("/");
    const dir = i === -1 ? "" : file.path.slice(0, i);
    const base = i === -1 ? file.path : file.path.slice(i + 1);
    if (dir !== lastDir) {
      nodes.push(h("div", { class: "folder", text: dir ? "📁 " + dir : "📁 (root)" }));
      lastDir = dir;
    }
    nodes.push(h("button", {
      class: "file-btn" + (file.path === currentPath ? " active" : ""),
      "data-path": file.path,
      title: file.path + " · " + fmtSize(file.size || 0),
      onclick: () => openFile(file.path)
    }, h("span", { text: icon(file.path) }), h("span", { class: "name", text: base })));
  });
  list.replaceChildren(...nodes);
}

async function openFile(path) {
  const my = ++token;
  currentPath = path;
  showSource = false;
  try { history.replaceState(null, "", "#" + encodeURIComponent(path)); } catch (_) {}
  document.querySelectorAll(".file-btn").forEach(b =>
    b.classList.toggle("active", b.getAttribute("data-path") === path));

  const url = fileUrl(path), e = ext(path);
  const info = files.find(f => f.path === path);
  $("title").textContent = path;
  const raw = $("rawLink"); raw.setAttribute("href", url); raw.style.display = "";
  $("toggleBtn").style.display = "none";
  setContent(msg("Loading…"));

  try {
    if (IMG.includes(e))   { setContent(media("img", path)); return; }
    if (VIDEO.includes(e)) { setContent(media("video", path)); return; }
    if (AUDIO.includes(e)) { setContent(media("audio", path)); return; }

    if (BINARY.includes(e)) {
      setContent(h("div", { class: "msg" },
        h("div", { text: "This file type can’t be previewed" + (info ? " (" + fmtSize(info.size) + ")" : "") + "." }),
        h("p", {}, h("a", { class: "tbtn", href: url, target: "_blank", rel: "noopener", text: "Open / download" }))));
      return;
    }

    const res = await fetchFile(path);
    const buf = await res.arrayBuffer();
    if (my !== token) return;   // a newer click took over

    if (e === "pdf") {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      blobUrl = URL.createObjectURL(new Blob([buf], { type: "application/pdf" }));
      setContent(h("iframe", { src: blobUrl, allow: "fullscreen" }));
      return;
    }

    const probe = new Uint8Array(buf, 0, Math.min(buf.byteLength, 8000));
    if (probe.includes(0)) {
      setContent(h("div", { class: "msg" },
        h("div", { text: "This looks like a binary file." }),
        h("p", {}, h("a", { class: "tbtn", href: url, target: "_blank", rel: "noopener", text: "Open / download" }))));
      return;
    }

    currentText = new TextDecoder("utf-8").decode(buf);
    let truncated = false;
    if (currentText.length > MAX_TEXT) { currentText = currentText.slice(0, MAX_TEXT); truncated = true; }
    if (truncated) currentText += "\n\n… (file truncated — use “Open raw” to see the rest)";

    const isHtml = ["html","htm"].includes(e), isMd = ["md","markdown"].includes(e);
    if (isHtml || isMd) {
      const t = $("toggleBtn");
      t.style.display = "";
      t.onclick = () => { showSource = !showSource; draw(e, url); };
    }
    draw(e, url);
  } catch (err) {
    if (my !== token) return;
    setContent(h("div", { class: "msg error" },
      h("div", { text: "Couldn’t load “" + path + "”: " + err.message }),
      h("p", {}, h("a", { class: "tbtn", href: url, target: "_blank", rel: "noopener", text: "Try opening raw" }))));
  }
}

/* Make links inside rendered HTML/Markdown open other repo files in the viewer */
function hookLinks(iframe, base) {
  iframe.addEventListener("load", () => {
    let doc;
    try { doc = iframe.contentDocument; } catch (_) { return; }
    if (!doc) return;
    const prefix = `https://cdn.jsdelivr.net/gh/${repo.user}/${repo.name}@${repo.ref}/`;
    doc.addEventListener("click", ev => {
      const a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
      if (!a) return;
      const href = a.getAttribute("href") || "";
      if (href.startsWith("#")) {
        ev.preventDefault();
        const id = decodeURIComponent(href.slice(1));
        const t = doc.getElementById(id) || doc.getElementsByName(id)[0];
        if (t && t.scrollIntoView) t.scrollIntoView();
        return;
      }
      let u;
      try { u = new URL(href, base); } catch (_) { return; }
      if (u.href.startsWith(prefix)) {
        const p = u.href.slice(prefix.length).split(/[?#]/)[0].split("/").map(decodeURIComponent).join("/");
        if (files.some(f => f.path === p)) { ev.preventDefault(); openFile(p); return; }
      }
      if (/^https?:$/.test(u.protocol)) { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener"); }
    });
  });
}

const MD_STYLE = `
  body{max-width:860px;margin:0 auto;padding:24px;line-height:1.6;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1f2328;background:#fff}
  pre{background:#f6f8fa;padding:12px;border-radius:6px;overflow:auto}
  code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:90%}
  img{max-width:100%} table{border-collapse:collapse}
  th,td{border:1px solid #d0d7de;padding:6px 12px} a{color:#0969da}
  blockquote{margin:0;padding-left:1em;border-left:4px solid #d0d7de;color:#656d76}
  @media (prefers-color-scheme: dark){
    body{background:#0d1117;color:#e6edf3} pre{background:#161b22}
    th,td{border-color:#30363d} a{color:#4493f8} blockquote{border-color:#30363d;color:#8d96a0}
  }`;

function draw(e, url) {
  const isHtml = ["html","htm"].includes(e), isMd = ["md","markdown"].includes(e);
  $("toggleBtn").textContent = showSource ? "Show rendered" : "Show source";
  const base = url.slice(0, url.lastIndexOf("/") + 1);

  if (!showSource && isHtml) {
    const doc = /<head[^>]*>/i.test(currentText)
      ? currentText.replace(/<head[^>]*>/i, m => m + '<base href="' + base + '">')
      : '<base href="' + base + '">' + currentText;
    const f = h("iframe", {
      sandbox: "allow-scripts allow-same-origin allow-forms allow-popups allow-modals",
      allow: "fullscreen", allowfullscreen: "allowfullscreen", srcdoc: doc
    });
    hookLinks(f, base);
    setContent(f);
  } else if (!showSource && isMd && window.marked) {
    const doc = '<!DOCTYPE html><html><head><meta charset="utf-8"/><base href="' + base +
      '"/><style>' + MD_STYLE + '</style></head><body>' + window.marked.parse(currentText) + '</body></html>';
    const f = h("iframe", { sandbox: "allow-same-origin allow-popups", srcdoc: doc });
    hookLinks(f, base);
    setContent(f);
  } else {
    setContent(h("pre", { text: currentText }));
  }
}

/* ---------- Fullscreen ---------- */
const app = () => $("app");
function updateFsBtn() {
  const on = !!document.fullscreenElement || app().classList.contains("focus");
  $("fsBtn").textContent = on ? "✕ Exit fullscreen" : "⛶ Fullscreen";
}
async function toggleFs() {
  if (document.fullscreenElement) { await document.exitFullscreen(); return; }
  if (app().classList.contains("focus")) { app().classList.remove("focus"); updateFsBtn(); return; }
  const el = $("content");
  try {
    if (!el.requestFullscreen) throw new Error("unsupported");
    await el.requestFullscreen();
  } catch (_) {
    app().classList.add("focus");   // fallback: hide the sidebar and fill the window
  }
  updateFsBtn();
}

async function init() {
  status("viewer.js running…");
  $("fileList").replaceChildren(msg("Loading files…"));
  repo = detectRepo();
  if (!repo.user || !repo.name) {
    $("repoName").textContent = "Repo not detected";
    $("fileList").replaceChildren(msg(
      "Couldn’t work out the repo from this URL (" + location.hostname + location.pathname +
      "). Set CONFIG in viewer.js, or add ?user=NAME&repo=REPO to the URL.", true));
    return;
  }
  $("repoName").textContent = repo.user + "/" + repo.name;
  try {
    const all = await loadFileList();
    files = all.filter(f => !HIDDEN.includes(f.path)).sort((a, b) => {
      const da = a.path.includes("/") ? a.path.slice(0, a.path.lastIndexOf("/")) : "";
      const db = b.path.includes("/") ? b.path.slice(0, b.path.lastIndexOf("/")) : "";
      if (da !== db) return da === "" ? -1 : db === "" ? 1 : da.localeCompare(db);
      return a.path.localeCompare(b.path);
    });
    status(files.length + " file" + (files.length === 1 ? "" : "s") + " · " + repo.ref);
    renderList();
    const initial = decodeURIComponent(location.hash.slice(1));
    if (initial && files.some(f => f.path === initial)) openFile(initial);
  } catch (err) {
    status("failed");
    const lines = (err.details || [err.message]).map(t => h("div", { text: t }));
    $("fileList").replaceChildren(h("div", { class: "msg error" },
      h("div", { text: "Could not load the file list for " + repo.user + "/" + repo.name + ":" }),
      h("p", {}, ...lines),
      h("p", { text: "Check the repo is public and the branch name is right." })));
  }
}

$("search").addEventListener("input", e => renderList(e.target.value));
$("fsBtn").addEventListener("click", toggleFs);
$("exitFs").addEventListener("click", toggleFs);
$("sideBtn").addEventListener("click", () => app().classList.toggle("collapsed"));
document.addEventListener("fullscreenchange", updateFsBtn);
document.addEventListener("keydown", e => {
  const tag = ((e.target && e.target.localName) || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "f" || e.key === "F") toggleFs();
  if (e.key === "Escape" && app().classList.contains("focus")) { app().classList.remove("focus"); updateFsBtn(); }
});
window.addEventListener("error", e => status("Script error: " + e.message));
window.addEventListener("unhandledrejection", e => status("Error: " + (e.reason && e.reason.message || e.reason)));
init();
