# 10 · Fine-tune plan (paper 2)

_Decided 2026-11-21 by the author._

## Two papers

1. **Paper 1, empirical study (publish soon, as-is):** which small open model is good enough for
   meeting action items on an 8 GB CPU laptop, and what each choice costs. Rounds 1–2 + the code
   checks, limitations as written in `07-limitations.md`.
2. **Paper 2, on-device fine-tuned models (this plan):** the spark from paper 1. A fine-tuned 1–2B
   model small enough for a phone (target: the author's Pixel, Android) beats the 4B laptop models.
   Backbone design: **one base model + one LoRA adapter per task**. The meeting adapter is paper 2;
   a FinOps adapter for FixMyFinance is explicitly **later** (out of paper 2's scope).

Local models: Granite and Phi deleted 2026-11-21 (restore hashes in `01-setup.md`); Bonsai kept.

## Headline claim to test

**A small (~1–2B) open model, fine-tuned for meeting action items, matches or beats the 4B base
models on owner / task / deadline, at lower RAM and disk, running on a phone (the author's Pixel) and on the 8 GB CPU-only laptop.**

"Better context" is measured, not asserted: **owner accuracy on the hard cases** ("we need…" with
no taker, reassigned tasks, the longer meetings), the area where the base models failed in rounds 1–2.

## Decisions

| | decision |
|---|---|
| product vs demo | the **local** app stays the product (audio and notes never leave the machine). Catalyst hosts a **public demo** endpoint and the author's MCP server only |
| closure plan (09) | merged: held-out meetings become the frozen **test** set; the blind second labeller labels test runs; thinking-budget rerun (09-C) dropped |
| Bonsai | the 2-bit ternary format needs PrismML's fork; expected not to be LoRA-trainable on Kaggle. Stays a **baseline**, not the fine-tune target (to confirm in phase 1) |

## Phases

1. **Base model choice.** Research current 1–2B open models: licence, Unsloth/Kaggle support, GGUF
   export, baseline score on m01–m10 with the existing harness.
2. **Dataset (synthetic, distillation).** A large model writes training meetings; a teacher writes
   the target answers in the app's output format; the author spot-checks a sample.
3. **Fine-tune.** QLoRA on Kaggle free GPUs. The author does this hands-on.
4. **Shrink.** GGUF Q4, then lower, until quality drops; record RAM, disk, tokens/s.
5. **Benchmark** on the same harness: base · base + prompt · base + code checks · fine-tuned ·
   fine-tuned + code checks, against Bonsai / Granite / Phi from rounds 1–2.
6. **Publish:** paper (Zenodo, then arXiv), model on Hugging Face, v1.0 tag.
7. **Host + MCP:** demo on Zoho Catalyst (credits until March 2026-03), the author's MCP server
   in front of it.

## Contamination rules (binding)

- **Test sets are never trained on:** m01–m10 and the new held-out set.
- The held-out test set is written by a **different model family** from the training-data writer,
  and frozen (with author-written gold) before any fine-tune run.
- Training meetings are checked for near-copies of test meetings (same names + same tasks) and any
  hit is dropped.
- Every model ID, date, prompt and raw response for data generation is saved under `eval/raw/`.
