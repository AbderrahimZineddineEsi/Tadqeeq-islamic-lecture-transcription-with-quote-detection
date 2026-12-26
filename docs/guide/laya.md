# Laya, the model that checks findings

Laya is a small model (made from [laya-multilingual](https://github.com/convaiinnovations/laya), about 650 MB on disk) that runs on this
computer, free and without the internet. She reads one finding with the words around it and the text of the book, and answers with three
probabilities: a real quote (`CORRECT`), the speaker's own words (`FALSE`), can't tell (`NOT_SURE`). Under a second for each on a GTX 1050.

She needs the `laya` extra (torch, a few GB): `WAHY_EXTRAS="laya" ./run.sh`, once; later a plain `./run.sh` keeps her. Without it the app works, with the engine alone.

## Which model is used

`server/wahy/core/ai/laya_local.py`: the newest folder in `data/laya/<name>/` when there is one, else `DEFAULT_CHECKPOINT` from Hugging
Face. The model of engine v7 is called **r7** (`laya-wahy-r7-r2_base`). The model's own file `rl_agent_config.json` says its name, which
envelope it was trained on (`wahy_envelope`), and which questions it answers. r7 answers only the verdict; whether a quote is cut off
at its start or end then comes from a rule that compares words (`rule_boundary` in the engine).

## The envelope: what she reads

`engine/src/envelopes.ts` builds it, the same code for the app and for the training data
([ADR 0003](../adr/0003-one-envelope-builder.md)). Version 3 (now): the text of the book, the spoken words, the words around them;
verses recited one after the other come as one passage. **Never change an existing version**: a model only understands what it was
trained on, and golden tests hold it. Another content = version 4 and a new training. The engine's own score is taken out before she
reads (`HIDDEN_STATE_KEYS`), so that her answer is a second opinion.

## The joint rule

`server/wahy/features/verification/joint.py` with its numbers in `joint.json`: a small formula that turns the engine's probability,
Laya's answer and the length of the quote into one probability.

| Result | Verses | Hadiths and adhkar | Shown as |
|---|---|---|---|
| `accept` and above | 0.40 | 0.50 | sure (`CORRECT`) |
| between `check` and `accept` | 0.25 to 0.40 | 0.38 to 0.50 | "please check" (`NOT_SURE`) |
| below `check` | | | not a quote (`FALSE`); taken off the list only when the engine doubted it too |

**It works for one pair**: the engine and the model named in `joint.json` (v7 and `laya-wahy-r7-r2_base`). With any other engine or
model the check doesn't start by itself after a detection (`can_join`), and in a check started by hand Laya's own verdict is
saved as it is. If "Laya's check doesn't start", look here first: is the extra installed, does the name fit, is the switch in Settings on.

After any new engine model or new Laya, fit it again on the practice lectures, never on the final test:

```bash
python scripts/engine_v6/laya_joint.py labels.json findings.jsonl practice_MODEL.json v7 MODEL_NAME server/wahy/features/verification/joint.json
```

## Training a new Laya

1. **Places.** `scripts/engine_v6/findings.ts --engine v7:loose --envelopes` writes findings of many lectures with their envelopes.
2. **Answers.** `scripts/laya_v4/label.py` shows them to Sonnet or Gemini beside the book's text, without the engine's score.
   `quotes.py` lets a reader mark a whole lecture without seeing any engine. (These call models: ask before spending.)
3. **Data.** `scripts/laya_v4/build.py` joins them. An answer is a mix of the readers' (soft labels); an example stays only when
   readers agree, or one reader and the engine agree. Test lectures are kept out by their ids.
4. **Training** on Kaggle's free cards: `kaggle_run.py` with `train_ddp.py`, as a private notebook. About 5 hours for 4 passes. Kaggle
   allows two at once.
5. **Compare** on the same practice findings: `kaggle_judge.py` lets several models judge, `scripts/engine_v6/laya_curve.py` shows how
   many quotes are found while 85, 90 or 95 of 100 shown ones are real. That is the number to choose by, not the training's own accuracy.
6. **Use it:** the model into `data/laya/<new name>/`, the joint rule fitted again, tests (`test_joint.py`, `test_ai_groq_laya.py`), and,
   with the owner's yes, Hugging Face and the new `DEFAULT_CHECKPOINT`.

What was learned: starting from the base model was a little better than training on from the last best one; more data and longer
training stopped helping at about 6,000 examples; Laya helps hadiths clearly and verses hardly. The next gain is more likely in **better
labels** (read by people) than in more of them. Older runs, step by step: [laya-finetune/](../laya-finetune/).

## Other verifiers

Gemini, JEV and any OpenRouter model can check findings too (the "Verify" tab). They read envelope 1 with the prompts in
`verification/prompts.py`. To add one: a provider in `core/ai/` with `verify(items, call=, options=)` and `preview(...)`, its name in
`VERIFIERS` and in `ready()` (`core/ai/layer.py`), its options in `verification/schemas.py`, and its choice in `VerifierPanel.tsx`.
`fake` is the smallest example.
