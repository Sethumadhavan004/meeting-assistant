"""Unit tests for meeting_assistant/graph.py: one small case per rule. Each test gets its own SQLite file."""
import json

import pytest

from meeting_assistant import config
from meeting_assistant.graph import Board, GraphError, Note, Store


@pytest.fixture
def g(tmp_path):
    with Store(tmp_path / "canvas.db") as store:
        yield store


@pytest.fixture
def stages(g):
    """The example from the design: deployment depends on staging being production-ready."""
    c = g.canvas()
    return c, g.add_board(c.id, "staging"), g.add_board(c.id, "deployment")


# ---------------- objects ----------------
def test_canvas_is_created_once_by_name(g):
    assert g.canvas().id == g.canvas().id


def test_boards_hold_notes_and_come_back_as_objects(g, stages):
    _, staging, _ = stages
    n = g.add_note(staging.id, "Goutham", "run the load test", "Friday", ["check"])
    assert g.notes(staging.id) == [n]
    assert isinstance(g.get(staging.id), Board) and isinstance(g.get(n.id), Note)
    assert g.get(n.id).flags == ["check"]


def test_new_boards_are_laid_out_without_overlap(g):
    c = g.canvas()
    bs = [g.add_board(c.id, f"b{i}") for i in range(4)]
    assert len({(b.x, b.y) for b in bs}) == 4
    assert bs[3].y > bs[0].y  # fourth board starts the second row


def test_note_needs_a_real_board(g):
    with pytest.raises(GraphError):
        g.add_note("bd_nope", "A", "task")


# ---------------- links ----------------
def test_board_dependency_and_its_label(g, stages):
    _, staging, deploy = stages
    e = g.link(deploy.id, staging.id, "depends_on", "staging is production-ready")
    assert g.blockers(deploy.id) == [staging]
    assert g.dependents(staging.id) == [deploy]
    assert g.get(e.id).label == "staging is production-ready"


def test_dependencies_are_followed_through_several_steps(g, stages):
    c, staging, deploy = stages
    build = g.add_board(c.id, "build")
    g.link(deploy.id, staging.id)
    g.link(staging.id, build.id)
    assert {b.name for b in g.blockers(deploy.id)} == {"staging", "build"}
    assert {b.name for b in g.dependents(build.id)} == {"staging", "deployment"}


def test_a_dependency_loop_is_refused(g, stages):
    c, staging, deploy = stages
    build = g.add_board(c.id, "build")
    g.link(deploy.id, staging.id)
    g.link(staging.id, build.id)
    with pytest.raises(GraphError, match="loop"):
        g.link(build.id, deploy.id)


def test_notes_link_to_notes_and_to_boards(g, stages):
    _, staging, deploy = stages
    a = g.add_note(staging.id, "Ram", "fix the login bug")
    b = g.add_note(deploy.id, "Akhash", "ship the release")
    g.link(b.id, a.id)
    g.link(b.id, staging.id, "relates_to")
    assert g.blockers(b.id) == [a]
    assert len(g.edges(b.id)) == 2


def test_bad_links_are_refused(g, stages):
    c, staging, deploy = stages
    with pytest.raises(GraphError):
        g.link(staging.id, staging.id)              # itself
    with pytest.raises(GraphError):
        g.link(staging.id, deploy.id, "blocks")     # unknown kind: use depends_on the other way
    with pytest.raises(GraphError):
        g.link(staging.id, c.id)                    # a canvas isn't linkable
    g.link(deploy.id, staging.id)
    with pytest.raises(GraphError, match="already"):
        g.link(deploy.id, staging.id)               # twice


def test_suggested_links_count_only_once_confirmed(g, stages):
    _, staging, deploy = stages
    e = g.link(deploy.id, staging.id, suggested=True)
    assert g.blockers(deploy.id) == []
    g.confirm(e.id)
    assert g.blockers(deploy.id) == [staging]


# ---------------- change / delete ----------------
def test_deleting_a_note_removes_its_links(g, stages):
    _, staging, deploy = stages
    a, b = g.add_note(staging.id, "Ram", "fix bug"), g.add_note(deploy.id, "Akhash", "ship")
    g.link(b.id, a.id)
    g.delete(a.id)
    assert g.edges() == [] and g.get(a.id) is None


def test_deleting_a_board_removes_its_notes_and_their_links(g, stages):
    _, staging, deploy = stages
    a, b = g.add_note(staging.id, "Ram", "fix bug"), g.add_note(deploy.id, "Akhash", "ship")
    g.link(b.id, a.id)
    g.delete(staging.id)
    assert g.get(a.id) is None and g.edges() == []
    assert g.notes(deploy.id) == [b]


def test_update_moves_a_note_and_rejects_unknown_fields(g, stages):
    _, staging, deploy = stages
    n = g.add_note(staging.id, "Ram", "fix bug")
    assert g.update(n.id, board=deploy.id, deadline="Monday").board == deploy.id
    assert g.notes(staging.id) == []
    with pytest.raises(GraphError):
        g.update(n.id, colour="red")


def test_notes_for_a_person_across_boards(g, stages):
    _, staging, deploy = stages
    g.add_note(staging.id, "Ram", "fix bug")
    g.add_note(deploy.id, "ram", "write notes")
    g.add_note(deploy.id, "Akhash", "ship")
    assert sorted(n.task for n in g.notes_for("RAM")) == ["fix bug", "write notes"]


def test_snapshot_has_everything_the_page_draws(g, stages):
    c, staging, deploy = stages
    g.add_note(staging.id, "Ram", "fix bug")
    g.link(deploy.id, staging.id)
    s = g.snapshot(c.id)
    assert [b["name"] for b in s["boards"]] == ["staging", "deployment"]
    assert len(s["notes"]) == 1 and len(s["edges"]) == 1
    json.dumps(s)  # plain data, ready for the API


def test_data_survives_reopening(tmp_path):
    with Store(tmp_path / "c.db") as g:
        b = g.add_board(g.canvas().id, "staging")
    with Store(tmp_path / "c.db") as g:
        assert g.get(b.id).name == "staging"


# ---------------- meetings ----------------
def saved_meeting(root, name="2026-10-26_001705"):
    folder = root / "meetings" / name
    folder.mkdir(parents=True)
    (folder / "notes.json").write_text(json.dumps({"items": [
        {"owner": "Goutham", "task": "book the train tickets", "deadline": "tomorrow", "flags": []},
        {"owner": "UNASSIGNED", "task": "find a hotel", "deadline": "NONE",
         "flags": ["Akhash raised this but nobody took it"]}]}), encoding="utf-8")
    return folder


def test_import_meeting_makes_one_board_once(g, tmp_path):
    folder = saved_meeting(tmp_path)
    board, added = g.import_meeting(folder)
    assert added and board.name == "Meeting · 26 Oct, 00:17" and board.source == "2026-10-26_001705"
    assert [n.owner for n in g.notes(board.id)] == ["Goutham", "UNASSIGNED"]
    assert g.notes(board.id)[1].flags == ["Akhash raised this but nobody took it"]
    again, added = g.import_meeting(folder)
    assert not added and again.id == board.id and len(g.boards(g.canvas().id)) == 1


def test_default_file_lives_in_the_ignored_meetings_folder(monkeypatch, tmp_path):
    monkeypatch.setattr(config, "ROOT", tmp_path)
    with Store() as g:
        g.canvas()
    assert (tmp_path / "meetings" / "canvas.db").exists()
