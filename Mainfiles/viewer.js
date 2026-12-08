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
const SVGNS = "http://www.w3.org/2000/svg";
const MAX_TEXT = 1500000;
const GRACE_MS = 600;   // how long to wait before showing the loading screen

const $ = id => document.querySelector("#" + id);
let repo = {}, files = [], currentPath = null, currentText = "", showSource = false, token = 0, blobUrl = null;
let loadDone = false;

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

/* ======================================================================
   Loading screen + Minesweeper
   Shown only if the file buttons are not on the sidebar shortly after
   start-up. It never closes by itself: once the files are on the sidebar
   it offers a "Go to files list" button instead.
   ====================================================================== */
const Loader = (() => {
  const TITLE_WAIT  = "Files not loaded yet, play minesweeper while you wait";
  const TITLE_READY = "Files loaded";
  const TITLE_FAIL  = "Couldn’t load the files";

  const CSS = `
    .app { position: relative; }
    .ms-overlay { position: absolute; top: 0; right: 0; bottom: 0; left: 0; z-index: 50; display: none;
      flex-direction: column; align-items: center; gap: 10px; padding: 16px 14px 12px; overflow: auto;
      background: var(--bg); color: var(--text); }
    .ms-title { font-size: 18px; font-weight: 700; text-align: center; line-height: 1.3; max-width: 560px; }
    .ms-ready { display: none; align-items: center; justify-content: center; gap: 12px; flex-wrap: wrap;
      padding: 8px 12px; border-radius: 8px; border: 1px solid #2da44e; background: var(--accent-bg); font-size: 14px; }
    .tbtn.ms-go { background: #2da44e; border-color: #2da44e; color: #fff; font-size: 14px; font-weight: 600; padding: 7px 16px; }
    .tbtn.ms-go:hover { color: #fff; filter: brightness(1.1); }
    .ms-error { display: none; max-width: 560px; text-align: center; color: #cf222e; font-size: 13px; line-height: 1.5; }
    .ms-actions { display: flex; gap: 8px; justify-content: center; margin-top: 10px; }
    .ms-hint { font-size: 12px; color: var(--muted); text-align: center; }
    .ms-wrap { flex: 1; min-height: 260px; width: 100%; display: flex; justify-content: center; }
    .ms-svg { flex: 1 1 auto; min-width: 0; max-width: 560px; align-self: stretch; }
    .ms-svg text { pointer-events: none; user-select: none; -webkit-user-select: none; }
    .ms-svg .u { cursor: pointer; }
    .ms-svg .u:hover { fill: #bfe17d; }
    .ms-svg .btn { cursor: pointer; }
    .ms-svg .mi { cursor: pointer; }
    .ms-svg .mi:hover { fill: #6a9e44; }
    .ms-svg .pa:hover { fill: #f1d9bc; }
  `;

  let overlay, titleEl, readyBox, errBox;
  let mounted = false, shown = false, dismissed = false, poll = null, grace = null;

  /* Are the file buttons really on the sidebar? (checks the page itself, not just the download) */
  const filesVisible = () => document.querySelectorAll("#fileList .file-btn").length > 0;
  /* A repo with nothing else in it counts as "loaded" too */
  const sidebarReady = () => filesVisible() || (loadDone && files.length === 0);

  function mount() {
    if (mounted) return;
    mounted = true;
    const style = h("style");
    style.textContent = CSS;
    $("app").appendChild(style);

    titleEl  = h("div", { class: "ms-title", text: TITLE_WAIT });
    readyBox = h("div", { class: "ms-ready" },
      h("span", { text: "The files list is ready." }),
      h("button", { class: "tbtn ms-go", onclick: dismiss, text: "Go to files list" }));
    errBox   = h("div", { class: "ms-error" });
    const hint = h("div", { class: "ms-hint", text: "Click to dig. Right-click to flag a mine." });
    const wrap = h("div", { class: "ms-wrap" });
    overlay  = h("div", { class: "ms-overlay" }, titleEl, readyBox, errBox, hint, wrap);
    $("app").appendChild(overlay);

    try { createMinesweeper(wrap); }
    catch (e) { wrap.append(msg("Minesweeper couldn’t start: " + e.message, true)); }
  }

  function show() {
    if (dismissed) return;
    mount();
    overlay.style.display = "flex";
    shown = true;
  }

  function dismiss() {
    dismissed = true;
    clearInterval(poll); clearTimeout(grace);
    if (overlay) overlay.style.display = "none";
  }

  function check() {
    if (!sidebarReady()) return;
    clearInterval(poll); clearTimeout(grace);
    if (shown && !dismissed) {
      titleEl.textContent = TITLE_READY;
      errBox.style.display = "none";
      readyBox.style.display = "flex";   // offer the button; do NOT leave the game automatically
    }
  }

  function start() {
    clearInterval(poll); clearTimeout(grace);
    if (mounted) {
      titleEl.textContent = TITLE_WAIT;
      readyBox.style.display = "none";
      errBox.style.display = "none";
    }
    grace = setTimeout(() => { if (!sidebarReady()) show(); }, GRACE_MS);
    poll = setInterval(check, 400);
  }

  function fail(lines) {
    clearInterval(poll); clearTimeout(grace);
    if (dismissed) return;
    show();
    titleEl.textContent = TITLE_FAIL;
    readyBox.style.display = "none";
    errBox.replaceChildren(
      ...lines.map(t => h("div", { text: t })),
      h("div", { class: "ms-actions" },
        h("button", { class: "tbtn", onclick: () => init(), text: "Retry" }),
        h("button", { class: "tbtn", onclick: dismiss, text: "Show details" })));
    errBox.style.display = "block";
  }

  const isOpen = () => shown && !dismissed;

  return { start, check, fail, isOpen };
})();

/* ---------- Minesweeper (embedded) ---------- */
function createMinesweeper(parent) {
  const NS = SVGNS, W = 450, H0 = 56;
  const LV = { Easy: [10, 8, 10], Medium: [18, 14, 40], Hard: [24, 20, 99] };
  const COL = ['','#1976d2','#388e3c','#d32f2f','#7b1fa2','#ff8f00','#0097a7','#424242','#9e9e9e'];
  const MC = ['#e53935','#1e88e5','#fb8c00','#8e24aa','#00acc1','#fdd835','#ec407a'];
  let lv = 'Easy', C, R, M, cs, grid, all, over, started, timer, t, flags, rev;

  function el(tag, a, p) { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); p && p.appendChild(e); return e; }
  function clear(g) { while (g.firstChild) g.removeChild(g.firstChild); }
  const nb = c => { const a = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { if (!i && !j) continue; const x = grid[c.r + i] && grid[c.r + i][c.c + j]; x && a.push(x); } return a; };

  /* ----- static interface ----- */
  const svg = el('svg', { viewBox: '0 0 450 416', class: 'ms-svg', 'font-family': "Roboto,'Google Sans',Arial,sans-serif" }, parent);
  const bg = el('rect', { width: 450, height: 416, fill: '#578a34' }, svg);
  el('rect', { width: 450, height: 56, fill: '#4a752c' }, svg);

  const dd = el('g', { class: 'btn' }, svg);
  el('rect', { x: 12, y: 12, width: 104, height: 32, rx: 4, fill: '#578a34' }, dd);
  const lvl = el('text', { x: 26, y: 29, fill: '#fff', 'font-size': 15, 'font-weight': 700, 'dominant-baseline': 'central' }, dd);
  lvl.textContent = 'Easy';
  el('polygon', { points: '94,26 106,26 100,33', fill: '#fff' }, dd);

  const flagIcon = el('g', { transform: 'translate(196,14)' }, svg);
  el('rect', { x: 2, y: 1, width: 3, height: 26, rx: 1, fill: '#f5f5f5' }, flagIcon);
  el('path', { d: 'M5 1 L22 9 L5 17Z', fill: '#f44336' }, flagIcon);
  const fc = el('text', { x: 228, y: 29, fill: '#fff', 'font-size': 22, 'font-weight': 700, 'dominant-baseline': 'central' }, svg);
  fc.textContent = '10';

  const clockIcon = el('g', { transform: 'translate(300,14)' }, svg);
  el('circle', { cx: 14, cy: 16, r: 10, fill: 'none', stroke: '#fff', 'stroke-width': 3 }, clockIcon);
  el('rect', { x: 11, y: 0, width: 6, height: 4, rx: 1, fill: '#fff' }, clockIcon);
  el('path', { d: 'M14 16 L14 10', stroke: '#fff', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, clockIcon);
  const tm = el('text', { x: 332, y: 29, fill: '#fff', 'font-size': 22, 'font-weight': 700, 'dominant-baseline': 'central' }, svg);
  tm.textContent = '0';

  const board = el('g', { transform: 'translate(0,56)' }, svg);
  const end = el('g', { transform: 'translate(0,56)' }, svg);
  const menu = el('g', { display: 'none' }, svg);
  el('rect', { x: 12, y: 46, width: 104, height: 102, rx: 4, fill: '#4a752c' }, menu);

  /* ----- game ----- */
  function newGame() {
    [C, R, M] = LV[lv]; cs = W / C; clearInterval(timer);
    t = 0; started = false; over = false; flags = 0; rev = 0;
    const bh = R * cs, H = H0 + bh;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    bg.setAttribute('height', H);
    lvl.textContent = lv; tm.textContent = 0; fc.textContent = M;
    clear(end); clear(board);
    grid = []; all = [];
    for (let r = 0; r < R; r++) {
      grid[r] = [];
      for (let c = 0; c < C; c++) {
        const g = el('g', {}, board);
        const k = { r, c, mine: false, n: 0, open: false, flag: false };
        k.rect = el('rect', { x: c * cs, y: r * cs, width: cs + .5, height: cs + .5 }, g);
        k.content = el('g', {}, g);
        g.addEventListener('click', () => click(k));
        g.addEventListener('contextmenu', e => { e.preventDefault(); toggle(k); });
        grid[r][c] = k; all.push(k); draw(k);
      }
    }
  }

  function draw(k) {
    const odd = (k.r + k.c) % 2, x = (k.c + .5) * cs, y = (k.r + .5) * cs, g = k.content;
    clear(g);
    k.rect.setAttribute('fill', k.open ? (odd ? '#d7b899' : '#e5c29f') : (odd ? '#a2d149' : '#aad751'));
    k.rect.setAttribute('class', k.open ? '' : 'u');
    if (k.open && k.mine) {
      el('circle', { cx: x, cy: y, r: cs * .3, fill: k.mc }, g);
      el('circle', { cx: x - cs * .09, cy: y - cs * .09, r: cs * .08, fill: '#fff', 'fill-opacity': .55 }, g);
    } else if (k.open && k.n) {
      const tx = el('text', { x, y: y + cs * .03, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': cs * .6, 'font-weight': 700, fill: COL[k.n] }, g);
      tx.textContent = k.n;
    } else if (!k.open && k.flag) {
      el('rect', { x: x - cs * .14, y: y - cs * .3, width: cs * .07, height: cs * .6, rx: cs * .02, fill: '#5d4037' }, g);
      el('path', { d: `M${x - cs * .07} ${y - cs * .3} L${x + cs * .27} ${y - cs * .14} L${x - cs * .07} ${y + cs * .02}Z`, fill: '#e53935' }, g);
      el('rect', { x: x - cs * .22, y: y + cs * .27, width: cs * .28, height: cs * .06, rx: cs * .02, fill: '#5d4037' }, g);
    }
  }

  function start(c0) {
    const safe = new Set([c0, ...nb(c0)]);
    const pool = all.filter(k => !safe.has(k));
    for (let i = 0; i < M; i++) {
      const j = Math.floor(Math.random() * pool.length);
      const k = pool.splice(j, 1)[0];
      k.mine = true; k.mc = MC[Math.floor(Math.random() * MC.length)];
    }
    all.forEach(k => k.n = nb(k).filter(x => x.mine).length);
    started = true;
    timer = setInterval(() => { t = Math.min(999, t + 1); tm.textContent = t; }, 1000);
  }

  function reveal(c0) {
    const st = [c0];
    while (st.length && !over) {
      const k = st.pop();
      if (k.open || k.flag) continue;
      k.open = true; rev++; draw(k);
      if (k.mine) { lose(); return; }
      if (!k.n) nb(k).forEach(x => !x.open && !x.flag && st.push(x));
    }
  }

  function click(k) {
    closeMenu();
    if (over || k.flag) return;
    if (k.open) {
      if (k.n && nb(k).filter(x => x.flag).length === k.n) nb(k).forEach(x => !over && reveal(x));
    } else {
      if (!started) start(k);
      reveal(k);
    }
    if (!over && rev === C * R - M) win();
  }

  function toggle(k) {
    if (over || k.open) return;
    k.flag = !k.flag; flags += k.flag ? 1 : -1;
    fc.textContent = M - flags; draw(k);
  }

  function lose() {
    over = true; clearInterval(timer);
    all.forEach(k => { if (k.mine && !k.flag) { k.open = true; draw(k); } });
    setTimeout(() => finish(false), 700);
  }
  function win() {
    over = true; clearInterval(timer);
    all.forEach(k => { if (k.mine && !k.flag) { k.flag = true; draw(k); } });
    flags = M; fc.textContent = 0;
    setTimeout(() => finish(true), 500);
  }

  function finish(won) {
    const g = end, bh = R * cs, cx = W / 2, cy = bh / 2;
    el('rect', { width: W, height: bh, fill: '#000', 'fill-opacity': .35 }, g);
    el('rect', { x: cx - 125, y: cy - 85, width: 250, height: 170, rx: 10, fill: '#4a752c' }, g);
    const tx = (s, y, sz, w) => { const e = el('text', { x: cx, y, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': sz, 'font-weight': w, fill: '#fff' }, g); e.textContent = s; };
    tx(won ? 'You win!' : 'Game over', cy - 48, 28, 700);
    tx(won ? `Cleared in ${t} seconds` : `${lv} · ${M} mines`, cy - 12, 15, 400);
    const b = el('g', { class: 'btn' }, g);
    el('rect', { class: 'pa', x: cx - 80, y: cy + 22, width: 160, height: 42, rx: 6, fill: '#e5c29f' }, b);
    const bt = el('text', { x: cx, y: cy + 43, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 17, 'font-weight': 700, fill: '#4a752c' }, b);
    bt.textContent = 'Play again';
    b.addEventListener('click', newGame);
  }

  /* difficulty menu */
  Object.keys(LV).forEach((n, i) => {
    const g = el('g', {}, menu);
    el('rect', { class: 'mi', x: 12, y: 46 + i * 34, width: 104, height: 34, fill: '#4a752c' }, g);
    const tt = el('text', { x: 26, y: 63 + i * 34, 'dominant-baseline': 'central', 'font-size': 15, 'font-weight': 500, fill: '#fff' }, g);
    tt.textContent = n;
    g.addEventListener('click', e => { e.stopPropagation(); lv = n; closeMenu(); newGame(); });
  });
  function closeMenu() { menu.setAttribute('display', 'none'); }
  dd.addEventListener('click', e => { e.stopPropagation(); menu.setAttribute('display', menu.getAttribute('display') === 'none' ? 'inline' : 'none'); });
  svg.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('click', closeMenu);

  newGame();
}

/* ======================================================================
   Repo viewer
   ====================================================================== */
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
  loadDone = false;
  files = [];
  Loader.start();   // shows the minesweeper screen if the sidebar is still empty after a moment
  status("viewer.js running…");
  $("fileList").replaceChildren(msg("Loading files…"));
  repo = detectRepo();
  if (!repo.user || !repo.name) {
    $("repoName").textContent = "Repo not detected";
    const text = "Couldn’t work out the repo from this URL (" + location.hostname + location.pathname +
      "). Set CONFIG in viewer.js, or add ?user=NAME&repo=REPO to the URL.";
    $("fileList").replaceChildren(msg(text, true));
    Loader.fail([text]);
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
    loadDone = true;
    Loader.check();   // confirms the buttons are on the sidebar, then offers "Go to files list"
    const initial = decodeURIComponent(location.hash.slice(1));
    if (initial && files.some(f => f.path === initial)) openFile(initial);
  } catch (err) {
    status("failed");
    const lines = err.details || [err.message];
    $("fileList").replaceChildren(h("div", { class: "msg error" },
      h("div", { text: "Could not load the file list for " + repo.user + "/" + repo.name + ":" }),
      h("p", {}, ...lines.map(t => h("div", { text: t }))),
      h("p", { text: "Check the repo is public and the branch name is right." })));
    Loader.fail(["Could not load the file list for " + repo.user + "/" + repo.name + ".", ...lines,
      "Check the repo is public and the branch name is right."]);
  }
}

$("search").addEventListener("input", e => renderList(e.target.value));
$("fsBtn").addEventListener("click", toggleFs);
$("exitFs").addEventListener("click", toggleFs);
$("sideBtn").addEventListener("click", () => app().classList.toggle("collapsed"));
document.addEventListener("fullscreenchange", updateFsBtn);
document.addEventListener("keydown", e => {
  if (Loader.isOpen()) return;   // don't trigger viewer shortcuts while the game is up
  const tag = ((e.target && e.target.localName) || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "f" || e.key === "F") toggleFs();
  if (e.key === "Escape" && app().classList.contains("focus")) { app().classList.remove("focus"); updateFsBtn(); }
});
window.addEventListener("error", e => status("Script error: " + e.message));
window.addEventListener("unhandledrejection", e => status("Error: " + (e.reason && e.reason.message || e.reason)));
init();
