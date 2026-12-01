# Before / After: Our 3 Weakest Titles, Rewritten

Rewrites use only each title's own keywords plus framing verbs (Write/Find from Writer/Review). No invented numbers or claims. Scores from demo-evidence/rewrites.json.

| Before | Score | After | Score | Delta |
|---|---:|---|---:|---:|
| README Generator: A README People Actually Read | 51 (D) | README Generator: How Do You Write a README People Read? | 72 (B) | +21 |
| Code Review Pro: Blockers, Risks and Nits, Line by Line | 51 (D) | Code Review Pro: How Do You Find Blockers, Risks and Nits, Line by Line? | 62 (C) | +11 |
| Git Commit Writer: Conventional Commits from Your Diff | 55 (C) | Git Commit Writer: How Do You Write Conventional Commits from Your Diff? | 68 (C) | +13 |

Mean delta: +15 points.

## 51 -> 72 (+21)

- Before: README Generator: A README People Actually Read
- After: README Generator: How Do You Write a README People Read?
- Why: Dropped vague 'actually' (-2 specificity), added question structure after the colon, verb 'Write' from the generator's own job. No new claim, no invented number.
- Factors before: {"length":20,"powerWords":4,"numbers":0,"structure":8,"sentiment":5,"readability":6,"specificity":8,"clickbait":"-0"}
- Factors after: {"length":20,"powerWords":12,"numbers":0,"structure":15,"sentiment":5,"readability":10,"specificity":10,"clickbait":"-0"}

## 51 -> 62 (+11)

- Before: Code Review Pro: Blockers, Risks and Nits, Line by Line
- After: Code Review Pro: How Do You Find Blockers, Risks and Nits, Line by Line?
- Why: Added power verb 'Find' (what the review does) and question structure. All-negative sentiment flag remains — blockers/risks/nits are the product's real subject, kept honestly.
- Factors before: {"length":20,"powerWords":4,"numbers":0,"structure":8,"sentiment":3,"readability":6,"specificity":10,"clickbait":"-0"}
- Factors after: {"length":16,"powerWords":12,"numbers":0,"structure":15,"sentiment":3,"readability":6,"specificity":10,"clickbait":"-0"}

## 55 -> 68 (+13)

- Before: Git Commit Writer: Conventional Commits from Your Diff
- After: Git Commit Writer: How Do You Write Conventional Commits from Your Diff?
- Why: Verb 'Write' from 'Writer', question structure after the colon. Length moves 54 to 73 chars (sweet-spot edge), traded for structure + power-word gains.
- Factors before: {"length":20,"powerWords":4,"numbers":0,"structure":8,"sentiment":5,"readability":8,"specificity":10,"clickbait":"-0"}
- Factors after: {"length":16,"powerWords":12,"numbers":0,"structure":15,"sentiment":5,"readability":10,"specificity":10,"clickbait":"-0"}

