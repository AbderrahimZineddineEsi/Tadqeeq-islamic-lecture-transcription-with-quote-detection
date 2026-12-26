# Guide for whoever works on Tadqeeq next

Written for an AI or a person who has never seen this repo. It describes the app **as it is** (26 December 2026, engine v7),
checked against the code. When a page and the code disagree, the code is right: please repair the page in the same commit.

Start with [AGENTS.md](../../AGENTS.md) (rules, map, commands), then this order:

1. [architecture.md](architecture.md): the parts, and one lecture followed from link to subtitle file (10 minutes)
2. [new-feature.md](new-feature.md): the steps to add a feature, with a complete example that was built and tested
3. Only the page of the part you change:

| Page | Holds |
|---|---|
| [server.md](server.md) | the shared machines (jobs, database, GPU, AI calls), every feature with its routes, tables and jobs |
| [engine.md](engine.md) | how quotes are found, the shape of a finding, how to change, train and measure the engine |
| [laya.md](laya.md) | the small local model that checks findings: what she reads, the joint rule, training |
| [study.md](study.md) | the written lesson (Tafrigh): its steps, its files, why it can't change a word |
| [web.md](web.md) | screens, server data, texts, colours, right-to-left, the player |
| [testing-and-running.md](testing-and-running.md) | tests, settings, data files, the two editions, release, traps |
| [history.md](history.md) | what was tried, what the numbers were, what is open |

Older documents that are still useful: [adr/](../adr/) (nine decisions and their reasons),
[engine-v7/CHANGES.md](../engine-v7/CHANGES.md) (the newest results), [rewrite/features.md](../rewrite/features.md) (every feature
of the first app with the F-numbers that code comments mention), [rewrite/EXPLAINED.md](../rewrite/EXPLAINED.md) (the ideas,
explained slowly, before v6 and v7). The rest of `rewrite/` and `archive/` is history.
