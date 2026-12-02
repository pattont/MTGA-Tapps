# Second Opinion: local-model validation

Second Opinion (the game review, the AI sideboard plan, the losses review and the coach
report) is built; its behaviour is described in the [reference guide](../SECOND_OPINION.md).
One task is left: running it on local models, which needs a Mac and a Windows PC with
model servers installed.

## What is left

1. Run every item of the guide's checklist,
   [Local-model validation: not run yet](../SECOND_OPINION.md#local-model-validation-not-run-yet),
   on macOS (Apple silicon) and on a Windows PC, with Ollama and with LM Studio, and record
   the results in that section of the guide (replacing "not run yet").
2. From the results, adjust these four values, each in its own commit with its tests
   updated:
   - the default **Local model context** (`ai_settings.DEFAULTS["local_context_tokens"]`,
     4,096);
   - the timeouts (`ai_settings.TIMEOUT_CHOICES` and the 600-second default;
     `ai_review_api.CLOUD_TIMEOUT`, 120 seconds, for hosted providers);
   - the local reply caps (`ai_prompts._BUDGETS`: 1,000 for a game review, 1,000 for a
     losses review, 800 for a sideboard plan);
   - the local cut levels (`ai_prompts.LOCAL_REPLY_RESERVE` 1,000 and
     `LOCAL_SYSTEM_RESERVE` 400, and each kind's levels in `ai_prompts.py`,
     `ai_sideboard.py` and `ai_losses.py`).
3. Update the guide, `AGENTS.md` and `CHANGELOG.md` for whatever changed, then remove this
   file and its row in [the index](INDEX.md).

Never run the checks against the user's live tracker or database: use a copy of a
database and a dashboard started on it.
