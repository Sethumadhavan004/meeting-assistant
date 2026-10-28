"""
graph.py - the canvas: boards of notes, and the links between them, in one SQLite file.

  Canvas  the whole surface the app opens on
  Board   a named region of it: a meeting, or a stage such as "staging" or "deployment"
  Note    one action item: owner, task, deadline (core.Item, plus the board it sits on)
  Edge    a link between two boards or two notes
            link(a, b, "depends_on")   a needs b done first ("deployment" depends on "staging")
            link(a, b, "relates_to")   a and b are about the same thing (no order)
          "b blocks a" is the same edge read backwards: blockers(a) / dependents(b)

Design choices:
  - Links are objects of their own, not pointers kept inside notes. Deleting a note deletes its
    links (the database does it: ON DELETE CASCADE), and "what depends on X?" is one query.
  - Canvas, board and note share one table (nodes), so an edge can point at either kind.
  - SQLite, because it ships with Python: no server, no RAM taken from the model, one private file.
  - Edges the code proposes are stored with suggested=1 and count for nothing until the user confirms.
"""
import datetime
import json
import os
import sqlite3
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path

from . import config

KINDS = ("depends_on", "relates_to")
DEFAULT_CANVAS = "My meetings"
BOARD_W, BOARD_H, GAP = 640, 420, 60  # new boards are laid out three to a row

SCHEMA = """
CREATE TABLE IF NOT EXISTS nodes (
    id       TEXT PRIMARY KEY,
    kind     TEXT NOT NULL CHECK (kind IN ('canvas', 'board', 'note')),
    parent   TEXT REFERENCES nodes(id) ON DELETE CASCADE,   -- board -> canvas, note -> board
    name     TEXT,                                          -- canvas, board
    x REAL, y REAL, w REAL, h REAL,                         -- board: its rectangle on the canvas
    source   TEXT,                                          -- board: the meetings/ folder it came from
    owner    TEXT, task TEXT, deadline TEXT,                -- note
    flags    TEXT,                                          -- note: JSON list
    created  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS edges (
    id        TEXT PRIMARY KEY,
    src       TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    dst       TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
    kind      TEXT NOT NULL CHECK (kind IN ('depends_on', 'relates_to')),
    label     TEXT NOT NULL DEFAULT '',                     -- e.g. "staging is production-ready"
    suggested INTEGER NOT NULL DEFAULT 0,                   -- 1 = proposed by code, not yet confirmed
    created   TEXT NOT NULL,
    UNIQUE (src, dst, kind),
    CHECK (src <> dst)
);
CREATE INDEX IF NOT EXISTS nodes_parent ON nodes(parent);
CREATE INDEX IF NOT EXISTS edges_dst ON edges(dst);
"""


@dataclass
class Canvas:
    id: str
    name: str


@dataclass
class Board:
    id: str
    canvas: str
    name: str
    x: float = 0
    y: float = 0
    w: float = BOARD_W
    h: float = BOARD_H
    source: str | None = None


@dataclass
class Note:
    id: str
    board: str
    owner: str
    task: str
    deadline: str = "NONE"
    flags: list = field(default_factory=list)


@dataclass
class Edge:
    id: str
    src: str
    dst: str
    kind: str
    label: str = ""
    suggested: bool = False


class GraphError(ValueError):
    """A change that would make the graph wrong: unknown id, bad link kind, a dependency loop..."""


def default_path():
    """meetings/canvas.db (meetings/ is git-ignored: notes stay private). MEETING_ASSISTANT_CANVAS points
    elsewhere, e.g. a throwaway file for the browser test."""
    return Path(os.environ.get("MEETING_ASSISTANT_CANVAS") or config.ROOT / "meetings" / "canvas.db")


def now():
    return datetime.datetime.now().isoformat(timespec="seconds")


def new_id(prefix):
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def meeting_name(folder_name):
    """'2026-10-26_001705' -> 'Meeting · 26 Oct, 00:17'; any other folder name is kept as it is."""
    try:
        t = datetime.datetime.strptime(folder_name, "%Y-%m-%d_%H%M%S")
    except ValueError:
        return folder_name
    return f"Meeting · {t.day} {t:%b, %H:%M}"


def to_obj(row):
    """A nodes or edges row -> Canvas, Board, Note or Edge."""
    r = dict(row)
    if "src" in r:
        return Edge(r["id"], r["src"], r["dst"], r["kind"], r["label"], bool(r["suggested"]))
    if r["kind"] == "canvas":
        return Canvas(r["id"], r["name"])
    if r["kind"] == "board":
        return Board(r["id"], r["parent"], r["name"], r["x"], r["y"], r["w"], r["h"], r["source"])
    return Note(r["id"], r["parent"], r["owner"], r["task"], r["deadline"], json.loads(r["flags"] or "[]"))


class Store:
    """All reads and writes of the canvas. Each write is one transaction.
    Use as `with Store() as g: ...` so the file is closed afterwards."""

    def __init__(self, path=None):
        path = Path(path or default_path())
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys = ON")  # off by default in SQLite; the cascades need it
        self.db.executescript(SCHEMA)

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.close()

    def close(self):
        self.db.close()

    # ---------------- create ----------------
    def add_canvas(self, name):
        c = Canvas(new_id("cv"), name)
        with self.db:
            self.db.execute("INSERT INTO nodes (id, kind, name, created) VALUES (?, 'canvas', ?, ?)",
                            (c.id, name, now()))
        return c

    def canvas(self, name=DEFAULT_CANVAS):
        """The canvas with this name, created the first time it is asked for."""
        row = self.db.execute("SELECT * FROM nodes WHERE kind = 'canvas' AND name = ?", (name,)).fetchone()
        return to_obj(row) if row else self.add_canvas(name)

    def add_board(self, canvas, name, x=None, y=None, w=BOARD_W, h=BOARD_H, source=None):
        self.need(canvas, "canvas")
        if x is None or y is None:  # next free slot, three boards to a row
            n = len(self.boards(canvas))
            x, y = GAP + (n % 3) * (w + GAP), GAP + (n // 3) * (h + GAP)
        b = Board(new_id("bd"), canvas, name, x, y, w, h, source)
        with self.db:
            self.db.execute("INSERT INTO nodes (id, kind, parent, name, x, y, w, h, source, created) "
                            "VALUES (?, 'board', ?, ?, ?, ?, ?, ?, ?, ?)",
                            (b.id, canvas, name, x, y, w, h, source, now()))
        return b

    def add_note(self, board, owner, task, deadline="NONE", flags=()):
        self.need(board, "board")
        n = Note(new_id("nt"), board, owner, task, deadline, list(flags))
        with self.db:
            self.db.execute("INSERT INTO nodes (id, kind, parent, owner, task, deadline, flags, created) "
                            "VALUES (?, 'note', ?, ?, ?, ?, ?, ?)",
                            (n.id, board, owner, task, deadline, json.dumps(n.flags), now()))
        return n

    def link(self, src, dst, kind="depends_on", label="", suggested=False):
        """src depends_on dst: src needs dst done first. Boards and notes only."""
        if kind not in KINDS:
            raise GraphError(f"unknown link kind '{kind}'; use one of: {', '.join(KINDS)}")
        if src == dst:
            raise GraphError("a board or note can't link to itself")
        for end in (src, dst):
            if self.kind(end) not in ("board", "note"):
                raise GraphError(f"{end}: only boards and notes can be linked")
        if kind == "depends_on" and src in self.reach(dst, "depends_on", confirmed_only=False):
            raise GraphError(f"{dst} already depends on {src}; this link would make a loop")
        e = Edge(new_id("ed"), src, dst, kind, label, suggested)
        try:
            with self.db:
                self.db.execute("INSERT INTO edges (id, src, dst, kind, label, suggested, created) "
                                "VALUES (?, ?, ?, ?, ?, ?, ?)", (e.id, src, dst, kind, label, int(suggested), now()))
        except sqlite3.IntegrityError:
            raise GraphError(f"{src} {kind} {dst} is already linked") from None
        return e

    def confirm(self, edge):
        """The user accepts a link the code suggested."""
        self.need(edge, "edge")
        with self.db:
            self.db.execute("UPDATE edges SET suggested = 0 WHERE id = ?", (edge,))

    # ---------------- change / delete ----------------
    EDITABLE = {"canvas": {"name"}, "board": {"name", "x", "y", "w", "h"},
                "note": {"owner", "task", "deadline", "flags", "board"}, "edge": {"label"}}

    def update(self, id, **fields):
        kind = self.kind(id)
        if kind is None:
            raise GraphError(f"{id}: no such board, note or link")
        bad = set(fields) - self.EDITABLE[kind]
        if bad:
            raise GraphError(f"{kind} can't change: {', '.join(sorted(bad))}")
        if "board" in fields:  # moving a note to another board
            self.need(fields["board"], "board")
            fields["parent"] = fields.pop("board")
        if "flags" in fields:
            fields["flags"] = json.dumps(list(fields["flags"]))
        if fields:
            table = "edges" if kind == "edge" else "nodes"
            cols = ", ".join(f"{k} = ?" for k in fields)
            with self.db:
                self.db.execute(f"UPDATE {table} SET {cols} WHERE id = ?", (*fields.values(), id))
        return self.get(id)

    def delete(self, id):
        """Delete a board, note or link. A board takes its notes with it; links to them go too."""
        kind = self.kind(id)
        if kind is None:
            raise GraphError(f"{id}: no such board, note or link")
        with self.db:
            self.db.execute(f"DELETE FROM {'edges' if kind == 'edge' else 'nodes'} WHERE id = ?", (id,))

    # ---------------- read ----------------
    def kind(self, id):
        """'canvas', 'board', 'note', 'edge', or None if the id doesn't exist."""
        row = self.db.execute("SELECT kind FROM nodes WHERE id = ?", (id,)).fetchone()
        if row:
            return row["kind"]
        return "edge" if self.db.execute("SELECT 1 FROM edges WHERE id = ?", (id,)).fetchone() else None

    def need(self, id, kind):
        if self.kind(id) != kind:
            raise GraphError(f"{id}: no such {kind}")

    def get(self, id):
        row = (self.db.execute("SELECT * FROM nodes WHERE id = ?", (id,)).fetchone()
               or self.db.execute("SELECT * FROM edges WHERE id = ?", (id,)).fetchone())
        return to_obj(row) if row else None

    def boards(self, canvas):
        rows = self.db.execute("SELECT * FROM nodes WHERE kind = 'board' AND parent = ? ORDER BY created, rowid",
                               (canvas,))
        return [to_obj(r) for r in rows]

    def notes(self, board):
        rows = self.db.execute("SELECT * FROM nodes WHERE kind = 'note' AND parent = ? ORDER BY created, rowid",
                               (board,))
        return [to_obj(r) for r in rows]

    def edges(self, node=None):
        """Every link, or only those touching one board or note."""
        if node is None:
            rows = self.db.execute("SELECT * FROM edges ORDER BY created, rowid")
        else:
            rows = self.db.execute("SELECT * FROM edges WHERE src = ? OR dst = ? ORDER BY created, rowid",
                                   (node, node))
        return [to_obj(r) for r in rows]

    def reach(self, id, kind, reverse=False, confirmed_only=True):
        """Ids reachable from id along links of one kind, any number of steps (a recursive query).
        UNION drops repeats, so the query ends even if the data somehow holds a loop."""
        a, b = ("dst", "src") if reverse else ("src", "dst")
        ok = "AND suggested = 0" if confirmed_only else ""
        rows = self.db.execute(f"""
            WITH RECURSIVE hop(id) AS (
                SELECT {b} FROM edges WHERE {a} = ? AND kind = ? {ok}
                UNION
                SELECT e.{b} FROM edges e JOIN hop ON e.{a} = hop.id WHERE e.kind = ? {ok}
            ) SELECT id FROM hop""", (id, kind, kind))
        return [r["id"] for r in rows]

    def blockers(self, id):
        """Everything id depends on, directly or through others: what must be done first."""
        return [self.get(i) for i in self.reach(id, "depends_on")]

    def dependents(self, id):
        """Everything that depends on id, directly or through others: what waits for it."""
        return [self.get(i) for i in self.reach(id, "depends_on", reverse=True)]

    def notes_for(self, owner):
        rows = self.db.execute("SELECT * FROM nodes WHERE kind = 'note' AND lower(owner) = lower(?) "
                               "ORDER BY created, rowid", (owner,))
        return [to_obj(r) for r in rows]

    def snapshot(self, canvas):
        """The whole canvas as plain data: what the web page will draw."""
        self.need(canvas, "canvas")
        boards = self.boards(canvas)
        ids = {b.id for b in boards}
        notes = [n for b in boards for n in self.notes(b.id)]
        ids |= {n.id for n in notes}
        return {"canvas": asdict(self.get(canvas)), "boards": [asdict(b) for b in boards],
                "notes": [asdict(n) for n in notes],
                "edges": [asdict(e) for e in self.edges() if e.src in ids and e.dst in ids]}

    # ---------------- meetings ----------------
    def import_meeting(self, folder, canvas=None):
        """A saved meetings/<date_time>/ folder -> a board of its notes. Returns (board, added);
        a folder already on the canvas is not added twice."""
        folder = Path(folder)
        canvas = canvas or self.canvas().id
        row = self.db.execute("SELECT * FROM nodes WHERE kind = 'board' AND parent = ? AND source = ?",
                              (canvas, folder.name)).fetchone()
        if row:
            return to_obj(row), False
        result = json.loads((folder / "notes.json").read_text(encoding="utf-8"))
        board = self.add_board(canvas, meeting_name(folder.name), source=folder.name)
        for it in result.get("items", []):
            self.add_note(board.id, it["owner"], it["task"], it.get("deadline", "NONE"), it.get("flags", []))
        return board, True
