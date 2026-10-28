"""Web API tests, in-process. The model call is faked, so no model server is needed."""
import pytest
from fastapi.testclient import TestClient

from meeting_assistant import config, graph
from meeting_assistant.web import server

FAKE = {"backend": "bonsai", "seconds": 1.0, "raw": "Akhash | send the budget | Friday",
        "items": [{"owner": "Akhash", "task": "send the budget", "deadline": "Friday", "flags": []}],
        "missed": [{"speaker": "Priya", "sentence": "We need someone to book the room."}], "rejected": []}


@pytest.fixture
def client(monkeypatch, tmp_path):
    monkeypatch.setattr(server, "notes", lambda transcript, backend=None: FAKE)
    monkeypatch.setattr(config, "ROOT", tmp_path)  # saves go to a temp folder
    return TestClient(server.app)


def test_page_and_config(client):
    assert "Meeting Assistant" in client.get("/").text
    cfg = client.get("/api/config").json()
    assert cfg["default_backend"] in cfg["backends"]


def test_empty_transcript_is_rejected(client):
    assert client.post("/api/notes", json={"transcript": "  "}).status_code == 400


def test_notes_returns_items_and_suggestions(client):
    r = client.post("/api/notes", json={"transcript": "Akhash: I'll send the budget by Friday."}).json()
    assert r["items"][0]["owner"] == "Akhash"
    assert r["missed"][0]["speaker"] == "Priya"


def test_server_down_is_a_503_with_the_fix(client, monkeypatch):
    def down(*_a, **_k):
        raise config.BackendError("bonsai server not reachable; start it: .\\scripts\\start_bonsai.ps1")
    monkeypatch.setattr(server, "notes", down)
    r = client.post("/api/notes", json={"transcript": "A: b"})
    assert r.status_code == 503 and "start_bonsai" in r.json()["detail"]


def test_too_short_audio_returns_empty_text(client):
    assert client.post("/api/transcribe", content=b"\x00" * 400).json() == {"text": "", "seconds": 0}


def test_save_writes_transcript_and_notes(client, tmp_path):
    folder = client.post("/api/save", json={"transcript": "Akhash: hi", "result": FAKE}).json()["folder"]
    files = {p.name for p in (tmp_path / "meetings").iterdir() if p.is_dir() for p in p.iterdir()}
    assert files == {"transcript.txt", "notes.md", "notes.json"}
    assert folder.startswith(str(tmp_path))


def test_save_also_puts_the_meeting_on_the_canvas(client):
    r = client.post("/api/save", json={"transcript": "Akhash: hi", "result": FAKE}).json()
    with graph.Store() as g:  # config.ROOT is the temp folder here
        assert [n.task for n in g.notes(r["board"])] == ["send the budget"]


# ---------------- the canvas ----------------
def test_canvas_boards_notes_and_links(client):
    staging = client.post("/api/canvas/boards", json={"name": "staging"}).json()
    deploy = client.post("/api/canvas/boards", json={"name": "deployment"}).json()
    note = client.post(f"/api/canvas/boards/{staging['id']}/notes", json={"owner": "Ram", "task": "load test"}).json()
    edge = client.post("/api/canvas/edges", json={"src": deploy["id"], "dst": staging["id"],
                                                   "label": "staging is production-ready"}).json()
    s = client.get("/api/canvas").json()
    assert [b["name"] for b in s["boards"]] == ["staging", "deployment"]
    assert s["notes"][0]["task"] == "load test" and s["edges"][0]["id"] == edge["id"]
    assert client.get(f"/api/canvas/{deploy['id']}/chain").json() == {"blockers": [staging["id"]], "dependents": []}
    assert client.patch(f"/api/canvas/{note['id']}", json={"board": deploy["id"]}).json()["board"] == deploy["id"]


def test_canvas_mistakes_are_400s_with_the_reason(client):
    a = client.post("/api/canvas/boards", json={"name": "a"}).json()["id"]
    b = client.post("/api/canvas/boards", json={"name": "b"}).json()["id"]
    client.post("/api/canvas/edges", json={"src": a, "dst": b})
    r = client.post("/api/canvas/edges", json={"src": b, "dst": a})
    assert r.status_code == 400 and "loop" in r.json()["detail"]
    assert client.patch(f"/api/canvas/{a}", json={"colour": "red"}).status_code == 400
    assert client.get("/api/canvas/bd_nope/chain").status_code == 400


def test_canvas_delete_board_takes_its_notes_and_links(client):
    a = client.post("/api/canvas/boards", json={"name": "a"}).json()["id"]
    b = client.post("/api/canvas/boards", json={"name": "b"}).json()["id"]
    client.post(f"/api/canvas/boards/{a}/notes", json={})
    e = client.post("/api/canvas/edges", json={"src": b, "dst": a, "kind": "relates_to"}).json()["id"]
    client.delete(f"/api/canvas/{a}")
    s = client.get("/api/canvas").json()
    assert [x["name"] for x in s["boards"]] == ["b"] and s["notes"] == [] and s["edges"] == []
    assert client.post(f"/api/canvas/edges/{e}/confirm").status_code == 400
