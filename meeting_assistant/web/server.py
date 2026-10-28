"""
server.py - the local web app's API. Listens on 127.0.0.1 only: audio and notes never leave the machine.

  GET  /                 the page (static/index.html)
  GET  /api/config       model servers, default, participants
  GET  /api/health       which model servers are up (with fix-it messages)
  POST /api/transcribe   raw 16 kHz mono float32 audio (the browser resamples) -> text
  POST /api/notes        {transcript, backend} -> items, flags, possibly missed
  POST /api/save         {transcript, result} -> meetings/<date_time>/ (git-ignored), and a board on the canvas

  The canvas (meeting_assistant/graph.py); a GraphError comes back as 400 with its message:
  GET    /api/canvas                   boards, notes and links of the default canvas
  POST   /api/canvas/boards            {name, x?, y?} -> board
  POST   /api/canvas/boards/{id}/notes {owner?, task?, deadline?} -> note
  POST   /api/canvas/edges             {src, dst, kind, label?} -> link (src depends_on dst: dst first)
  POST   /api/canvas/edges/{id}/confirm   accept a suggested link
  PATCH  /api/canvas/{id}              change a board, note or link
  DELETE /api/canvas/{id}              delete it (a board takes its notes and their links)
  GET    /api/canvas/{id}/chain        {blockers, dependents}: ids, any number of steps away
"""
import datetime
import json
from dataclasses import asdict
from pathlib import Path

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .. import config, graph, speech
from ..core import notes, to_markdown

STATIC = Path(__file__).parent / "static"
PARTICIPANTS = ["Akhash", "Goutham", "Muhil", "Priya", "Eric", "Darcy", "Elizabeth"]  # if the config has none

app = FastAPI(title="Meeting assistant (local)")
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


@app.get("/api/config")
def get_config():
    cfg = config.load()
    return {"default_backend": cfg["default_backend"], "participants": cfg.get("participants", PARTICIPANTS),
            "backends": {k: {"model": v["model"], "note": v["note"]} for k, v in cfg["backends"].items()}}


@app.get("/api/health")
def health():
    cfg, out = config.load(), {}
    for name in cfg["backends"]:
        try:
            config.check(name, cfg)
            out[name] = {"ok": True}
        except config.BackendError as e:
            out[name] = {"ok": False, "message": str(e)}
    return out


@app.post("/api/transcribe")
async def transcribe(request: Request):
    audio = np.frombuffer(await request.body(), dtype=np.float32)
    if len(audio) < speech.RATE // 5:
        return {"text": "", "seconds": 0}
    if len(audio) > speech.RATE * 60 * 10:
        raise HTTPException(413, "turn longer than 10 minutes; stop and start a new turn")
    return {"text": speech.transcribe(audio), "seconds": round(len(audio) / speech.RATE, 1)}


class NotesRequest(BaseModel):
    transcript: str
    backend: str | None = None


@app.post("/api/notes")
def make_notes(req: NotesRequest):
    if not req.transcript.strip():
        raise HTTPException(400, "transcript is empty")
    try:
        return notes(req.transcript, req.backend)
    except config.BackendError as e:
        raise HTTPException(503, str(e)) from None


class SaveRequest(BaseModel):
    transcript: str
    result: dict


@app.post("/api/save")
def save(req: SaveRequest):
    folder = config.ROOT / "meetings" / datetime.datetime.now().strftime("%Y-%m-%d_%H%M%S")
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "transcript.txt").write_text(req.transcript.strip() + "\n", encoding="utf-8")
    (folder / "notes.md").write_text(to_markdown(req.result), encoding="utf-8")
    (folder / "notes.json").write_text(json.dumps(req.result, indent=2), encoding="utf-8")
    try:  # the files above are the record; the canvas is a view of them, so its failure doesn't fail the save
        with graph.Store() as g:
            board, _ = g.import_meeting(folder)
        return {"folder": str(folder), "board": board.id}
    except Exception as e:
        return {"folder": str(folder), "board": None, "canvas_error": str(e)}


# ---------------- the canvas ----------------
def canvas_call(fn):
    """Run fn(store) on the canvas file; a GraphError (bad id, loop, duplicate link) is the caller's mistake."""
    try:
        with graph.Store() as g:
            return fn(g)
    except graph.GraphError as e:
        raise HTTPException(400, str(e)) from None


@app.get("/api/canvas")
def get_canvas():
    return canvas_call(lambda g: g.snapshot(g.canvas().id))


class NewBoard(BaseModel):
    name: str = "New board"
    x: float | None = None
    y: float | None = None


@app.post("/api/canvas/boards")
def new_board(req: NewBoard):
    return canvas_call(lambda g: asdict(g.add_board(g.canvas().id, req.name, req.x, req.y)))


class NewNote(BaseModel):
    owner: str = "UNASSIGNED"
    task: str = "New task"
    deadline: str = "NONE"


@app.post("/api/canvas/boards/{board}/notes")
def new_note(board: str, req: NewNote):
    return canvas_call(lambda g: asdict(g.add_note(board, req.owner, req.task, req.deadline)))


class NewEdge(BaseModel):
    src: str
    dst: str
    kind: str = "depends_on"
    label: str = ""


@app.post("/api/canvas/edges")
def new_edge(req: NewEdge):
    return canvas_call(lambda g: asdict(g.link(req.src, req.dst, req.kind, req.label)))


@app.post("/api/canvas/edges/{edge}/confirm")
def confirm_edge(edge: str):
    def run(g):
        g.confirm(edge)
        return asdict(g.get(edge))
    return canvas_call(run)


@app.patch("/api/canvas/{id}")
def change(id: str, fields: dict):
    return canvas_call(lambda g: asdict(g.update(id, **fields)))


@app.delete("/api/canvas/{id}")
def remove(id: str):
    def run(g):
        g.delete(id)
        return {"deleted": id}
    return canvas_call(run)


@app.get("/api/canvas/{id}/chain")
def chain(id: str):
    def run(g):
        if g.kind(id) not in ("board", "note"):
            raise graph.GraphError(f"{id}: no such board or note")
        return {"blockers": g.reach(id, "depends_on"), "dependents": g.reach(id, "depends_on", reverse=True)}
    return canvas_call(run)
