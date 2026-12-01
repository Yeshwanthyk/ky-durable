# Proactivity and dreaming eval

Run with OpenCode 2.4.2 or compatible, signed into OpenCode Go:

```sh
RUN_EVAL=1 pnpm exec vitest run -c test/eval/proactivity/vitest.config.ts --reporter=verbose
```

The default is `opencode-go/deepseek-v4.1-flash`. The model sees the current ky prompts and calls fixture tools through OpenCode. Those tools return synthetic Calendar, Mail, GitHub, weather, transit, and memory data. Look answers go through ky's real row parser and brief selection. Dreaming is scored from its tool calls. No real apps, Desk actions, or notifications are exercised.

`last-run.json` records every verdict, model answer, fixture trace, and archived OpenCode session ID. A successful Vitest run means all scenarios ran, not that every quality check passed. Without `RUN_EVAL=1`, only the offline scoring tests run.

## Test one prompt change

```sh
RUN_EVAL_AB=1 EVAL_LOOK_ADDENDUM='Your candidate instruction.' \
  pnpm exec vitest run -c test/eval/proactivity/vitest.config.ts test/eval/proactivity/compare.test.ts --reporter=verbose
```

This compares the current look prompt with one added instruction over three paired place-prep trials. Set `EVAL_AB_SCENARIO` to compare another look fixture, and `EVAL_AB_REPORT` to keep its report under a separate filename. To replace the brief rules instead, set `EVAL_LOOK_BRIEF_RULES` in place of `EVAL_LOOK_ADDENDUM`.

Keep the model, fixtures, tools, and scoring unchanged across arms. Check each answer and verdict in `test-results/proactivity/place-ab.json`. The place check looks for guest details in the dinner brief and rejects their use in unrelated actions. The calendar check compares Desk options and replies against the fixture's free slots. Neither check runs a real action.
