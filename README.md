# cdcstack

An opinionated working posture you can install into any repository.

Most stacks are additive — they give you a framework, a database, a deploy target.
cdcstack is mostly **subtractive**. Its content is the limits: how many blocking checks
you may have, how many design documents, how long anything is allowed to take before it
stops being allowed to block you. It is process, not technology, so it composes with
whatever you are already building in.

The thesis: **speed is upstream of quality.** A project where the edit-to-verified loop
takes ninety seconds finds more bugs per day than one where it takes ninety minutes,
because the ninety-minute loop gets run a tenth as often and rots into ceremony. Every
rule here exists to defend the loop.

## What it installs

| Component | Source | What it is |
|---|---|---|
| **LLP** | `ccheever/llp` | Linked Literate Programming — numbered design docs with types, statuses, and a review process. Installed via `llp-adopt`. Composed, not owned. |
| **Rules** | `rules/RULES.md` | One page, hard-capped. Budgets stated as trades. |
| **Scope fence** | `rules/NOT-DOING.md` | What this project deliberately does not do, kept longer than the doing-list. |
| **Issues** | *this repo* | Filesystem issues — `issues/YYYYMMDD-slug.md`, closed by moving to `issues/closed/` with a resolution. Format, tooling, and checker owned here (`docs/issues.md`). Zero dependencies, plain Node. |
| **caps** | *this repo* | The check that makes the rules real. Parses `RULES.md`, enforces every budget in it, reports all violations in one run, fails closed on anything it cannot read. `scripts/caps.test.mjs` proves each rule fires. |
| **Skills** | *this repo* | Agent skills (`skills/`). `panel` takes a hard directional decision or an RFC/LLP to the model panel (`skills/panel/SKILL.md`) for one blind pass, foundational issues only. |

## The composition is the point

LLP on its own produces documents faster than anyone can read them — one corpus reached
8.2 million words across 1,327 files, at which point every task paid rent on every past
document and the project could not move. The rules are what make LLP safe to install:
a cap on the corpus, and the invariant that **only implemented specs bind.** Explore as
much as you like; a document with no running code behind it is a proposal, and a proposal
cannot block a pull request.

Install either half alone and you get half a system. LLP without the caps is how you get
the 8.2M words. Caps without LLP is how you lose the reason the documents existed.

## Defaults, and how you override them

Two kinds of number live in `RULES.md`, and they work differently.

**Loop numbers ship with defaults** — incremental rebuild, test-what-you-changed, gate
suite, full build, and the structural caps (5 blocking checks, 20 design docs, 1,500 lines
per file, 700 words in the rules file itself). These are near-universal because they are
about *human feedback latency*, which does not vary by domain. A 15-second rebuild is bad
in any language. The defaults are deliberately a little tight: adopting this should sting
slightly at first, or it isn't doing anything.

**Product numbers have no default and cannot be blank.** Cold start, p99 latency, frames
per second, batch completion — whatever your users actually feel. `caps` fails until the
row names a real measurement. There is no sensible default here and pretending otherwise
would teach people the file is decorative.

**The cap is on the working set, not the corpus.** `llp/current/` is the project's
declared working set and `llp/foundation/` is the kernel an agent orients from — together
they are what every task actually pays for. The corpus behind them is memory, and memory
that binds nothing is free. Capping the total instead would tax exactly the exploration
that produces good documents; capping the overlay taxes only the failure to collapse it.
Archiving is removing a link, so the document never moves.

**Retrofits declare a baseline.** Adopting into a repository with history means the caps
are violated on arrival — 55 design docs against a 20-doc cap, 132 files over the line
limit. Set the doc cap to today's count, and write `baseline N` after the line rule: the
number of pre-existing violations may not grow, and driving it down is deliberate work. A
check that is red on the day it lands gets switched off within a week, which is strictly
worse than a cap set where you actually are.

**Override by editing the file.** There is no separate config: `caps` parses `RULES.md`
itself, so the numbers cannot drift from the document that explains them. Changing a
default is a one-line diff with a reason next to it, which is exactly the review you want
on a decision to go slower.

## What it deliberately leaves out

Lane manifests, authority maps, framework decision logs, debt ledgers, priority scoring,
multi-round refinement loops, per-PR metadata of any kind. Each of those was a reasonable
addition to a real project and collectively they are the thing this stack exists to
prevent. If you need one, add it — and delete something.

## Install

From a clone of this repository, with Node.js and git:

```sh
node scripts/install.mjs <repository>
```

It copies the rules, tools and skills, adds a block to `AGENTS.md`, and records the commit
and a hash of every file in `.cdcstack/receipt.json`. Then:

1. Fill in `rules/RULES.md` and `rules/NOT-DOING.md`. They are yours from here on.
2. Install LLP, by having an agent follow [`llp-adopt`](https://github.com/ccheever/llp/blob/main/skills/llp-adopt/SKILL.md).
3. Run `scripts/caps.mjs` and `scripts/issue.mjs check` inside one of your blocking checks.

**To update,** pull this repository and run the same command. Files you have not touched
move to the new version. If you edited or deleted one, nothing is written until you choose
`--keep-local` or `--overwrite-local`.
