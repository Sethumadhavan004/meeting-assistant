// canvas.js - the canvas view: boards (dotted regions) of sticky notes, and the links between them.
// The data lives in meetings/canvas.db (graph.py); every change goes to /api/canvas as it is made.
// Uses the page's helpers: $, esc, api, toast, TILTS, unowned, paint.
//
// A link "src depends_on dst" means dst comes first, so its arrow is drawn dst -> src:
// "staging -> deployment" reads "staging first, then deployment".
const cv = { data: null, view: { x: 40, y: 20, s: 1 }, sel: null, chain: null, linkFrom: null, cursor: null,
             edgeSel: null, panned: false, focusNote: null, focusBoard: null };
const cvJSON = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function cvCall(path, opts) {
  try { return await api(path, opts); } catch (e) { toast(e.message, 5000); return null; }
}
const cvPatch = (id, fields) => cvCall(`/api/canvas/${id}`, cvJSON("PATCH", fields));

function nameOf(id) {
  const b = cv.data.boards.find((x) => x.id === id);
  if (b) return b.name;
  const n = cv.data.notes.find((x) => x.id === id);
  if (!n) return id;
  return n.task.length > 42 ? n.task.slice(0, 40) + "…" : n.task;
}

// ---------- views ----------
function showView(v) {
  document.body.dataset.view = v;
  document.querySelectorAll(".views button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === v));
  if (v === "canvas") requestAnimationFrame(cvDrawEdges);  // sizes are only known once the view is visible
}
document.querySelectorAll(".views button").forEach((b) => b.onclick = () => showView(b.dataset.view));
$("cvMeeting").onclick = () => showView("meeting");

// ---------- load and draw ----------
async function cvLoad() {
  const data = await cvCall("/api/canvas");
  if (!data) return;
  cv.data = data;
  if (cv.sel && !cvEl(cv.sel)) cv.sel = null;
  cvRender();
  if (cv.sel) cvSelect(cv.sel, true);  // links may have changed what it waits for
}

const cvEl = (id) => $("cvWorld").querySelector(`[data-node="${id}"]`);

function cvRender() {
  const world = $("cvWorld");
  world.querySelectorAll(".bd").forEach((e) => e.remove());
  const { boards, notes } = cv.data;
  $("cvEmpty").hidden = boards.length > 0;
  for (const b of boards) {
    const mine = notes.filter((n) => n.board === b.id);
    const el = document.createElement("div");
    el.className = "bd"; el.dataset.node = b.id;
    Object.assign(el.style, { left: b.x + "px", top: b.y + "px", width: b.w + "px", minHeight: b.h + "px" });
    el.innerHTML = `
      <div class="bd-head">
        <input class="bd-name" value="${esc(b.name)}" aria-label="Board name" spellcheck="false">
        <span class="bd-id num" title="Board id">${b.id}</span>
        <button class="port" data-link="${b.id}" title="Link this board to another board or note" aria-label="Link board">⇢</button>
        <button class="bd-del" title="Delete board" aria-label="Delete board">✕</button>
      </div>
      <div class="bd-notes">${mine.map(cvNoteHTML).join("")}</div>
      <div class="bd-foot"><button class="btn quiet bd-add">+ Note</button>
        <span class="bd-count">${mine.length} note${mine.length === 1 ? "" : "s"}</span></div>
      <div class="bd-resize" aria-hidden="true"></div>`;
    world.append(el);
    cvWireBoard(el, b, mine);
  }
  cvApplyView(); cvMark();
  if (cv.focusNote) {
    const t = cvEl(cv.focusNote)?.querySelector(".task");
    if (t) { t.focus(); t.select(); }
    cv.focusNote = null;
  }
  if (cv.focusBoard) {
    const t = cvEl(cv.focusBoard)?.querySelector(".bd-name");
    if (t) { t.focus(); t.select(); }
    cv.focusBoard = null;
  }
}

function cvNoteHTML(n, i) {
  return `
    <div class="note cn" data-node="${n.id}" style="--tilt:${(TILTS[i % TILTS.length] * 0.6).toFixed(2)}deg">
      <span class="grip" draggable="true" title="Drag to another board">⠿</span>
      <input class="owner" data-k="owner" value="${unowned(n.owner) ? "" : esc(n.owner)}" placeholder="Who?" aria-label="Owner">
      <textarea class="task" rows="2" data-k="task" aria-label="Task">${esc(n.task)}</textarea>
      <label class="due"><span>due</span><input data-k="deadline" value="${esc(n.deadline)}" aria-label="Deadline"></label>
      ${n.flags.map((f) => `<div class="check">${esc(f.replace(/: check$/, ""))}</div>`).join("")}
      <button class="port" data-link="${n.id}" title="Link this note to another note or board" aria-label="Link note">⇢</button>
      <button class="del" title="Delete note" aria-label="Delete note">✕</button>
    </div>`;
}

function cvWireBoard(el, b, mine) {
  const name = el.querySelector(".bd-name");
  name.onkeydown = (e) => { if (e.key === "Enter") name.blur(); };  // a handler returning false would block typing
  name.onchange = async () => {
    const o = await cvPatch(b.id, { name: name.value.trim() || "Untitled board" });
    if (o) { b.name = name.value = o.name; cvMark(); }
  };
  el.querySelector(".bd-del").onclick = () => {
    const n = mine.length;
    if (confirm(`Delete the board "${b.name}"${n ? ` and its ${n} note${n === 1 ? "" : "s"}` : ""}? Its links go too.`)) cvDelete(b.id);
  };
  el.querySelector(".bd-add").onclick = async () => {
    const n = await cvCall(`/api/canvas/boards/${b.id}/notes`, cvJSON("POST", {}));
    if (n) { cv.focusNote = n.id; await cvLoad(); }
  };
  el.querySelectorAll(".cn").forEach((ne, i) => cvWireNote(ne, mine[i]));

  // a note dragged by its grip can be dropped on another board
  el.addEventListener("dragover", (e) => {
    if (!e.dataTransfer.types.includes("text/x-note")) return;
    e.preventDefault(); el.classList.add("drop");
  });
  el.addEventListener("dragleave", (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove("drop"); });
  el.addEventListener("drop", async (e) => {
    el.classList.remove("drop");
    const id = e.dataTransfer.getData("text/x-note"), n = cv.data.notes.find((x) => x.id === id);
    if (!n) return;
    e.preventDefault();
    if (n.board !== b.id && await cvPatch(id, { board: b.id })) cvLoad();
  });

  // move by the header, resize by the corner; saved when the drag ends
  let x0, y0, w0, h0;
  cvDrag(el.querySelector(".bd-head"), () => { x0 = b.x; y0 = b.y; }, (dx, dy) => {
    b.x = x0 + dx; b.y = y0 + dy;
    el.style.left = b.x + "px"; el.style.top = b.y + "px";
  }, () => cvPatch(b.id, { x: Math.round(b.x), y: Math.round(b.y) }));
  cvDrag(el.querySelector(".bd-resize"), () => { w0 = b.w; h0 = el.offsetHeight; }, (dx, dy) => {
    b.w = Math.max(240, w0 + dx); b.h = Math.max(150, h0 + dy);
    el.style.width = b.w + "px"; el.style.minHeight = b.h + "px";
  }, () => cvPatch(b.id, { w: Math.round(b.w), h: Math.round(b.h) }));
}

function cvWireNote(el, n) {
  paint(el, n.owner);
  el.querySelectorAll("[data-k]").forEach((inp) => {
    if (inp.tagName === "INPUT") inp.onkeydown = (e) => { if (e.key === "Enter") inp.blur(); };
    inp.onchange = async () => {
      const k = inp.dataset.k, v = inp.value.trim();
      const o = await cvPatch(n.id, { [k]: v || { owner: "UNASSIGNED", deadline: "NONE", task: n.task }[k] });
      if (!o) return;
      Object.assign(n, o);
      if (k === "owner") paint(el, n.owner);
      cvMark();
    };
  });
  el.addEventListener("input", cvDrawEdges);  // the task box grows as it is typed in
  el.querySelector(".del").onclick = () => cvDelete(n.id);
  el.querySelector(".grip").addEventListener("dragstart", (e) => {
    e.dataTransfer.setData("text/x-note", n.id);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setDragImage(el, 20, 20);
  });
}

async function cvDelete(id) {
  if (!await cvCall(`/api/canvas/${id}`, { method: "DELETE" })) return;
  if (cv.sel === id) cvSelect(null);
  cvLoad();
}

// drag helper: start(), move(dx, dy) in canvas units, end() only if it actually moved
function cvDrag(handle, start, move, end) {
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || cv.linkFrom || e.target.closest("input, textarea, button")) return;
    e.stopPropagation(); e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY;
    let moved = false;
    start();
    handle.setPointerCapture(e.pointerId);
    const mv = (ev) => {
      moved = true;
      move((ev.clientX - x0) / cv.view.s, (ev.clientY - y0) / cv.view.s);
      cvDrawEdges();
    };
    const up = () => {
      handle.removeEventListener("pointermove", mv);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      if (moved) end();
    };
    handle.addEventListener("pointermove", mv);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
}

// ---------- links ----------
function cvRect(id) {  // a board's or note's box in canvas units (layout sizes, so a note's tilt doesn't matter)
  const el = cvEl(id);
  if (!el) return null;
  if (el.classList.contains("bd")) {
    const b = cv.data.boards.find((x) => x.id === id);
    return { x: b.x, y: b.y, w: el.offsetWidth, h: el.offsetHeight };
  }
  const bd = el.closest(".bd"), b = cv.data.boards.find((x) => x.id === bd.dataset.node);
  return { x: b.x + bd.clientLeft + el.offsetLeft, y: b.y + bd.clientTop + el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
}

const mid = (r) => [r.x + r.w / 2, r.y + r.h / 2];
const inside = (r, [x, y]) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;

function rim(r, [tx, ty], pad = 7) {  // where the line from r's centre towards (tx, ty) leaves r
  const [cx, cy] = mid(r), dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const k = Math.min((r.w / 2 + pad) / Math.abs(dx || 1e-9), (r.h / 2 + pad) / Math.abs(dy || 1e-9));
  return [cx + dx * k, cy + dy * k];
}

function ends(a, b) {  // the two ends of a line from box a to box b
  if (inside(a, mid(b))) return [[mid(b)[0], a.y - 7], rim(b, [mid(b)[0], a.y])];  // a note and its own board:
  if (inside(b, mid(a))) return [rim(a, [mid(a)[0], b.y]), [mid(a)[0], b.y - 7]];  // meet at the board's top edge
  return [rim(a, mid(b)), rim(b, mid(a))];
}

function cvDrawEdges() {
  if (!cv.data || document.body.dataset.view !== "canvas") return;
  let h = `<defs>${["", "hot"].map((k) => `<marker id="cvHead${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7"
    orient="auto" markerUnits="strokeWidth"><path d="M0 0 L10 5 L0 10 z" class="cv-head ${k}"/></marker>`).join("")}</defs>`;
  for (const e of cv.data.edges) {
    const a = cvRect(e.dst), b = cvRect(e.src);  // from what comes first to what waits for it
    if (!a || !b) continue;
    const [[x1, y1], [x2, y2]] = ends(a, b);
    const hot = cv.edgeSel === e.id || (cv.sel && (e.src === cv.sel || e.dst === cv.sel));
    const head = e.kind === "depends_on" ? ` marker-end="url(#cvHead${hot ? "hot" : ""})"` : "";
    const label = (e.label || "") + (e.suggested ? (e.label ? " " : "") + "(suggested)" : "");
    h += `<g class="cv-edge ${e.kind}${e.suggested ? " suggested" : ""}${hot ? " hot" : ""}" data-edge="${e.id}">
      <line class="hit" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>
      <line class="ln" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${head}/>
      ${label ? `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 8}" text-anchor="middle">${esc(label)}</text>` : ""}</g>`;
  }
  if (cv.linkFrom && cv.cursor) {
    const r = cvRect(cv.linkFrom);
    if (r) { const [x, y] = mid(r); h += `<line class="cv-temp" x1="${x}" y1="${y}" x2="${cv.cursor[0]}" y2="${cv.cursor[1]}"/>`; }
  }
  $("cvEdges").innerHTML = h;
}

function cvStartLink(id) {
  cvClosePop();
  cv.linkFrom = id; cv.cursor = null;
  $("cvPort").classList.add("linking");
  cvEl(id)?.querySelector(`[data-link="${id}"]`)?.classList.add("from");
  toast("Now click the board or note to link it to. Esc cancels.", 4000);
}

function cvEndLink() {
  document.querySelectorAll(".port.from").forEach((p) => p.classList.remove("from"));
  cv.linkFrom = cv.cursor = null;
  $("cvPort").classList.remove("linking");
  cvDrawEdges();
}

function cvAskLink(a, b, ev) {  // the order is asked in words, so nobody has to remember which way arrows point
  const A = esc(nameOf(a)), B = esc(nameOf(b));
  const p = cvPop(`<h3>Link these two</h3>
    <p class="sub">${A} &nbsp;and&nbsp; ${B}</p>
    <button class="btn primary" data-k="b">“${B}” must be done first</button>
    <button class="btn" data-k="a">“${A}” must be done first</button>
    <button class="btn" data-k="rel">Related, no order</button>
    <label>Label (optional)<input id="cvLabel" placeholder="e.g. staging is production-ready"></label>
    <button class="btn quiet" data-k="cancel">Cancel</button>`, ev);
  p.querySelectorAll("[data-k]").forEach((btn) => btn.onclick = async () => {
    const k = btn.dataset.k, label = $("cvLabel").value.trim();
    cvClosePop(); cvEndLink();
    if (k === "cancel") return;
    const body = k === "b" ? { src: a, dst: b, kind: "depends_on", label }
               : k === "a" ? { src: b, dst: a, kind: "depends_on", label }
               : { src: a, dst: b, kind: "relates_to", label };
    if (await cvCall("/api/canvas/edges", cvJSON("POST", body))) { if (!cv.sel) cv.sel = a; await cvLoad(); }
  });
}

function cvEdgePop(id, ev) {
  const e = cv.data.edges.find((x) => x.id === id);
  if (!e) return;
  cv.edgeSel = id; cvDrawEdges();
  const first = esc(nameOf(e.dst)), then = esc(nameOf(e.src));
  const p = cvPop(`<h3>${e.suggested ? "Suggested link" : "Link"}</h3>
    <p class="sub">${e.kind === "depends_on" ? `“${first}” first, then “${then}”` : `“${then}” and “${first}” are related`}</p>
    <label>Label<input id="cvLabel" value="${esc(e.label)}" placeholder="what this link means"></label>
    ${e.suggested ? '<button class="btn primary" data-k="confirm">Confirm this link</button>' : ""}
    ${e.kind === "depends_on" ? '<button class="btn" data-k="flip">Reverse the order</button>' : ""}
    <button class="btn" data-k="del">Delete link</button>
    <span class="id num">${e.id}</span>`, ev);
  const label = $("cvLabel");
  label.onkeydown = (k) => { if (k.key === "Enter") label.blur(); };
  label.onchange = async () => { if (await cvPatch(id, { label: label.value.trim() })) { e.label = label.value.trim(); cvDrawEdges(); } };
  p.querySelectorAll("[data-k]").forEach((btn) => btn.onclick = async () => {
    const k = btn.dataset.k;
    cvClosePop();
    if (k === "confirm") await cvCall(`/api/canvas/edges/${id}/confirm`, { method: "POST" });
    if (k === "del") await cvCall(`/api/canvas/${id}`, { method: "DELETE" });
    if (k === "flip") {  // delete, then add the other way; put it back if the other way is refused
      await cvCall(`/api/canvas/${id}`, { method: "DELETE" });
      const back = { src: e.dst, dst: e.src, kind: e.kind, label: e.label };
      if (!await cvCall("/api/canvas/edges", cvJSON("POST", back)))
        await cvCall("/api/canvas/edges", cvJSON("POST", { src: e.src, dst: e.dst, kind: e.kind, label: e.label }));
    }
    cvLoad();
  });
}

function cvPop(html, ev) {
  const p = $("cvPop"), r = $("cvPort").getBoundingClientRect();
  p.innerHTML = html; p.hidden = false;
  p.style.left = Math.max(12, Math.min(ev.clientX - r.left + 10, r.width - p.offsetWidth - 12)) + "px";
  p.style.top = Math.max(12, Math.min(ev.clientY - r.top + 10, r.height - p.offsetHeight - 12)) + "px";
  p.querySelector("button")?.focus();
  return p;
}

function cvClosePop() {
  $("cvPop").hidden = true;
  if (cv.edgeSel) { cv.edgeSel = null; cvDrawEdges(); }
}

// ---------- selection: what a board or note waits for, and what waits for it ----------
async function cvSelect(id, force = false) {
  if (id === cv.sel && !force) return;
  cv.sel = id;
  if (!force) cv.chain = null;
  cvMark();
  if (!id) return;
  const c = await cvCall(`/api/canvas/${id}/chain`);
  if (cv.sel === id && c) { cv.chain = c; cvMark(); }
}

function cvMark() {
  const c = (cv.sel && cv.chain) || { blockers: [], dependents: [] };
  $("cvWorld").querySelectorAll("[data-node]").forEach((el) => {
    const id = el.dataset.node;
    el.classList.toggle("sel", id === cv.sel);
    el.classList.toggle("waits", c.blockers.includes(id));
    el.classList.toggle("needed", c.dependents.includes(id));
  });
  const info = $("cvInfo");
  info.hidden = !cv.sel;
  if (cv.sel) {
    const chips = (ids, cls) => ids.length
      ? ids.map((i) => `<button class="chip ${cls}" data-go="${i}">${esc(nameOf(i))}</button>`).join("")
      : '<span class="lbl">nothing</span>';
    info.innerHTML = `<strong>${esc(nameOf(cv.sel))}</strong>
      <div class="row"><span class="lbl">waits for</span>${chips(c.blockers, "waits")}</div>
      <div class="row"><span class="lbl">needed by</span>${chips(c.dependents, "needed")}</div>`;
    info.querySelectorAll("[data-go]").forEach((b) => b.onclick = () => { cvCenter(b.dataset.go); cvSelect(b.dataset.go); });
  }
  cvDrawEdges();
}

// ---------- pan and zoom ----------
function cvApplyView() {
  const { x, y, s } = cv.view, port = $("cvPort"), g = 24 * s;
  $("cvWorld").style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  port.style.backgroundSize = `${g}px ${g}px`;
  port.style.backgroundPosition = `${x}px ${y}px`;
  $("cvPct").textContent = Math.round(s * 100) + "%";
  try { localStorage.setItem("cvView", JSON.stringify(cv.view)); } catch {}
}

function cvZoom(f, cx, cy) {  // zoom around a point of the viewport (its centre by default)
  const v = cv.view, r = $("cvPort").getBoundingClientRect(), s = Math.min(2.5, Math.max(0.2, v.s * f));
  cx ??= r.width / 2; cy ??= r.height / 2;
  v.x = cx - (cx - v.x) * s / v.s; v.y = cy - (cy - v.y) * s / v.s; v.s = s;
  cvApplyView();
}

function cvFit() {
  const r = $("cvPort").getBoundingClientRect(), pad = 40, bs = cv.data?.boards || [];
  if (!bs.length || !r.width) { cv.view = { x: pad, y: pad / 2, s: 1 }; return cvApplyView(); }
  const boxes = bs.map((b) => cvRect(b.id));
  const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
  const s = Math.max(0.2, Math.min(1, (r.width - 2 * pad) / (x1 - x0), (r.height - 2 * pad) / (y1 - y0)));
  cv.view = { s, x: (r.width - (x1 - x0) * s) / 2 - x0 * s, y: pad - y0 * s };
  cvApplyView();
}

function cvCenter(id) {
  const b = cvRect(id), r = $("cvPort").getBoundingClientRect(), v = cv.view;
  if (!b) return;
  v.x = r.width / 2 - (b.x + b.w / 2) * v.s;
  v.y = Math.min(r.height / 2 - (b.y + b.h / 2) * v.s, 30 - b.y * v.s);  // tall boards: keep the name in view
  cvApplyView();
}

function cvFocus(id) {  // a board just made from a saved meeting: show it and make it blink
  cvCenter(id); cvSelect(id);
  const el = cvEl(id);
  if (el) { el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 2600); }
}

const port = $("cvPort");
port.addEventListener("wheel", (e) => {
  if (e.target.closest(".cv-pop")) return;
  e.preventDefault();
  const r = port.getBoundingClientRect();
  cvZoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });

port.addEventListener("pointerdown", (e) => {  // drag the empty canvas to pan
  if (e.button !== 0 || e.target.closest("[data-node], .cv-pop, .cv-info, .hit")) return;
  const x0 = e.clientX, y0 = e.clientY, vx = cv.view.x, vy = cv.view.y;
  cv.panned = false;
  port.setPointerCapture(e.pointerId);
  port.classList.add("panning");
  const mv = (ev) => {
    if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > 3) cv.panned = true;
    cv.view.x = vx + ev.clientX - x0; cv.view.y = vy + ev.clientY - y0;
    cvApplyView();
  };
  const up = () => {
    port.classList.remove("panning");
    port.removeEventListener("pointermove", mv);
    port.removeEventListener("pointerup", up);
    port.removeEventListener("pointercancel", up);
  };
  port.addEventListener("pointermove", mv);
  port.addEventListener("pointerup", up);
  port.addEventListener("pointercancel", up);
});

port.addEventListener("pointermove", (e) => {  // the dashed line that follows the pointer while linking
  if (!cv.linkFrom) return;
  const r = port.getBoundingClientRect();
  cv.cursor = [(e.clientX - r.left - cv.view.x) / cv.view.s, (e.clientY - r.top - cv.view.y) / cv.view.s];
  cvDrawEdges();
});

// clicks: link mode first (capture phase, so inputs don't take the click), then links, then selection
port.addEventListener("click", (e) => {
  if (e.target.closest(".cv-pop, .cv-info")) return;
  const portBtn = e.target.closest("[data-link]"), node = e.target.closest("[data-node]");
  if (cv.linkFrom) {
    e.preventDefault(); e.stopPropagation();
    if (node && node.dataset.node !== cv.linkFrom) cvAskLink(cv.linkFrom, node.dataset.node, e);
    else cvEndLink();
    return;
  }
  if (portBtn) { e.stopPropagation(); cvStartLink(portBtn.dataset.link); }
}, true);

port.addEventListener("click", (e) => {
  if (e.target.closest(".cv-pop, .cv-info")) return;
  const edge = e.target.closest("[data-edge]");
  if (edge) return cvEdgePop(edge.dataset.edge, e);
  cvClosePop();
  const node = e.target.closest("[data-node]");
  if (node) cvSelect(node.dataset.node);
  else if (!cv.panned) cvSelect(null);
});
$("cvWorld").addEventListener("focusin", (e) => {  // tabbing into a note selects it too
  const node = e.target.closest("[data-node]");
  if (node && !cv.linkFrom) cvSelect(node.dataset.node);
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("cvPop").hidden) cvClosePop();
  if (cv.linkFrom) cvEndLink();
});

// ---------- toolbar ----------
$("cvIn").onclick = () => cvZoom(1.2);
$("cvOut").onclick = () => cvZoom(1 / 1.2);
$("cvFit").onclick = cvFit;
$("cvAddBoard").onclick = async () => {  // a new board where you are looking
  const r = port.getBoundingClientRect(), v = cv.view;
  const x = Math.round((r.width / 2 - v.x) / v.s - 320), y = Math.round((r.height / 3 - v.y) / v.s - 60);
  const b = await cvCall("/api/canvas/boards", cvJSON("POST", { name: "New board", x, y }));
  if (b) { cv.focusBoard = b.id; await cvLoad(); cvSelect(b.id); }
};

(async function cvInit() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem("cvView")); } catch {}
  if (saved && saved.s) cv.view = saved;
  await cvLoad();
  if (!saved) cvFit();
  document.fonts.ready.then(cvDrawEdges);  // the handwriting font changes note sizes once it loads
})();
