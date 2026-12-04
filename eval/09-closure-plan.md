# 09 · Closure plan (v1.0 freeze, then the paper)

_Decided 2026-11-21. The project is brought to a defined end before any paper is written._

## Why

Two weaknesses, both already named in `07-limitations.md`, block an honest paper:

1. The code checks were written after seeing m01–m10, so "11 fixed / 0 false alarms" is fitted.
2. Claude wrote m02–m08 and drafted every label; the author was the only reviewer.

## Roles (who does what)

| role | who | independence rule |
|---|---|---|
| wrote m01 | author | |
| wrote m02–m08, drafted labels for rounds 1–2 | Claude (Anthropic) | already recorded |
| writes the new held-out meetings (m11+) | an open model hosted on Groq (exact ID verified live, recorded here) | not Claude, not a tested model |
| writes gold for m11+ | author, **before any model run** | gold frozen by a dated commit |
| second, blind labeller (all runs) | Gemini (exact ID verified live, recorded here) | sees rubric + meeting + gold + answer; **never** sees `labels.csv` |
| settles disagreements | author | each one recorded with reasoning, as in `scoring/REVIEW.md` |
| tested models | Bonsai, Granite, Phi | unchanged |

Agreement between the two labellers is reported as percent agreement and Cohen's kappa, per field
(label, owner_ok, deadline_ok).

## In scope

- **A. Fresh held-out set.** 6–8 meetings written by the Groq model from a generic brief (realistic
  planning meetings with action items). The brief does **not** describe the app's code checks, so
  the share of hard cases is whatever the writer produces naturally. Frozen before any run. Then
  round 2 settings + the code checks run once, with **no rule changes**.
- **B. Blind second labelling** of every round-1, round-2 and held-out run; agreement report;
  author settles disagreements.
- **C. Thinking budget.** Queue #1 + #2 in `08-next-iterations.md`: a bigger budget for the runs
  that hit the 3000-token cap, and capped thinking.
- **D. Freeze.** Tag v1.0, archive on Zenodo (DOI), README points to it.

## Out of scope (future work in the paper)

Real-audio test set (#6, stated as the main limitation), live chunking, reassigned tasks, decisions
extraction, graph building, diarization, actions, the canvas UI, open questions Q1 and Q5.

## Housekeeping

- `raw/server-logs/bonsai-20261025-203733.log` gained 10 lines after its commit (one later app
  request, task 1853, plus the server shutdown). Checked 2026-11-21: append only, no earlier line
  changed. Committed as-is.
