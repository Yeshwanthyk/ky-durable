# Cards eval

Does a model pick the right card for a question? It asks 23 questions, each with its own made-up data, and scores the card the model makes. Run it with OpenCode signed in:

```sh
RUN_EVAL=1 EVAL_MODEL=<id> pnpm exec vitest run -c test/eval/cards/vitest.config.ts --reporter=verbose
```

`EVAL_MODEL` is an OpenCode Go model (`deepseek-v4.1-flash`, the default) or any `provider/model` OpenCode knows. Eight questions run at once. Without `RUN_EVAL=1` only the scoring tests run, and no model is called.

The model gets ky's own system prompt and the real `ui` tool: its schema, its description and its refusals. A second tool, `look_up`, returns the question's data. Nothing is shown to anyone.

Each card is scored on:

- **valid**: the tool took the first try
- **form**: it has the form the question calls for (`FORMS` in `questions.ts`)
- **numbers**: every number and time is in the data, or is one that `also` lists as worked out from it
- **labels**: marks and stats name x labels that are there, and a tied stat is a number its stretch shows
- **title**: it has a word an answer would have

Two questions are plain facts, where any card is wrong. Three ask different things of the same data. Budget and sleep are each asked with good and with bad news: the run is flagged if clay or moss follows the news, or if every card has the same colour.

A passing run means every question was asked, not that every card was good. The scores are in `test-results/cards/<model>/run.json`. **numbers** and **title** are simple text checks, so read what they fail before trusting it. To see the cards drawn:

```sh
pnpm visual:cards --cards test-results/cards/<model>/cards.json --out <dir>
```
