# Held-out set m11+: writer brief (SKELETON)

_Skeleton by Claude, 2026-11-21. Facts are filled in; every `[AUTHOR]` part is yours to write.
Once frozen, this file is sent to the writer verbatim and committed before any model run._

---

## 1. Facts from the existing set (for your reference, not sent to the writer)

| | m01–m10 |
|---|---|
| who wrote it | m01 the author; m02–m10 Claude (names chosen by the author) |
| how it was written | to a **trap brief**: one trap per meeting (reassignment, decoy, declined task, pronoun, corrected deadline, no deadlines at all), and **every** meeting has at least one "we need…" with no owner (`02-protocol.md`) |
| length | 70–600 words; tiers S ≈ 100–150 tokens, M ≈ 260–350, L ≈ 650–800 |
| speakers | 3–7 per meeting |
| size rule | prompt tokens + 3000 ≤ 4096, so a meeting must stay under ~1000 tokens |
| gold | 61 items over 10 meetings, 10 of them UNASSIGNED; author writes gold blind, then checks it against the writer's own key (`claude-key.md`) |
| format | first line `Extract action items from this meeting as a list: owner, task, deadline.`, then `Name: line` dialogue, English |

**What changes for m11+, on purpose:** the brief is **generic**. It does not mention traps or the app's
code checks, so hard cases happen at whatever rate the writer produces naturally. This **breaks** the
protocol rule "every meeting has a we-need item", so `02-protocol.md` needs a dated change-log entry.

## 2. Writer model: facts from the live pages (checked 2026-11-21)

Groq **production** open models (preview models "may be discontinued at short notice", so avoid them):

| ID | family | context | note |
|---|---|---|---|
| `openai/gpt-oss-120b` | OpenAI open-weight | 131K | listed with a price; RPM/TPM differ between the two Groq pages |
| `openai/gpt-oss-20b` | OpenAI open-weight | 131K | |
| `llama-3.3-70b-versatile` | Meta Llama | 131K | |
| `llama-3.1-8b-instant` | Meta Llama | 131K | small; weak writer |

None of these is Claude, Gemini, or a tested model (Bonsai, Granite, Phi). **Not verified:** Groq's
free-plan limits (the page only showed developer-plan numbers). The first call will tell us.

Choose: `[AUTHOR: model ID]` · temperature `[AUTHOR]` · one call per meeting or all in one `[AUTHOR]`

## 3. Labeller model (step B), for the record

Gemini **stable** IDs: `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`,
`gemini-3.1-flash-lite`. Pin a stable ID, never `gemini-flash-latest` (it is swapped with 2 weeks'
notice, which breaks reproducibility). `gemini-3.8-flash` is free through 2026-12-31. **Free-tier
content is "used to improve our products"**: fine for synthetic meetings, and stated in the paper.

---

## 4. The brief (sent to the writer verbatim)

### 4.1 Role and task
`[AUTHOR: one or two sentences. What is the writer producing, and for what?]`

### 4.2 The meetings
- how many: `[AUTHOR: 6–8]`
- settings / topics: `[AUTHOR: e.g. work, college, family, trip planning; vary them]`
- people per meeting: `[AUTHOR: 3–7, matching the old set]`
- length per meeting: `[AUTHOR: a range in words, under ~700 words so it stays under the size rule]`
- names: `[AUTHOR: you supplied names last time; supply a list again, or let the writer choose?]`

### 4.3 How people talk
`[AUTHOR: naturalness rules: commitments made the way people really make them, small talk,
people changing their minds, unclear moments ARE allowed but not demanded. Careful: anything you
list here as "include X" becomes a trap brief again.]`

### 4.4 What the writer must NOT do
`[AUTHOR: e.g. no list of action items at the end, no narrator, no stage directions, no headings]`

### 4.5 Output format
`[AUTHOR: exactly how each meeting comes back. Suggest: a `=== m11 ===` separator line, then
`Name: line` dialogue only, so the files can be cut out by a script]`

### 4.6 The writer's answer key (optional)
`[AUTHOR: keep or drop. Last time the writer kept its intended answers (`claude-key.md`) and you
checked your blind gold against it. Keep it = a third view on every item; ask for it in a SEPARATE
call after the meetings, so it can't shape the dialogue.]`

---

## 5. Freeze checklist (do not skip)

- [ ] brief text final, committed
- [ ] model ID, temperature, date, and the raw response saved to `eval/raw/heldout-writer/`
- [ ] meetings cut into `prompts/m11_*.txt`… with the standard first line, **no edits** (or every edit logged)
- [ ] author writes gold for m11+ blind, commits it **before** any model run
- [ ] `02-protocol.md` change-log entry dated
