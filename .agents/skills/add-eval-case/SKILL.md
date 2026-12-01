---
name: add-eval-case
description: Add a Harbor eval case to .agents/evals from a closed Monitor (MNTOR) ticket, and prove it with the oracle agent
tags: [monitor, evals, harbor, testing]
---

# Add an eval case

An eval case replays a closed ticket from the commit before its fix, and scores
an agent's work with the fix's own tests. Read `.agents/evals/README.md` first.
It explains the layout, the shared steps in `_lib/`, and the scores.

Ask the engineer for the ticket key if they did not give one.

## 1. Check the ticket

A case needs all of these. If one is missing, tell the engineer and stop.

- The ticket is closed, and a person wrote the fix.
- The fix changed or added unit tests (`*.test.ts` or `*.test.tsx` under `src/`).
  Integration and browser tests do not work in a case yet.
- The ticket says what to do **in this repo**, in text written before the fix
  landed. Read the comments too. Use only those written before the fix's merge
  date. Later comments often describe the finished fix.

MNTOR-5375 is the example. Its description asks for an uptime probe, which
landed in webservices-infra. A comment from before the fix asks for the
heartbeat change that landed here, so the case includes that comment.

## 2. Find the commits

Find the fix's merge commit on `main`, and its first parent:

```
git log --merges --first-parent main --oneline | grep -i <ticket>
git rev-parse <merge>^1   # the base
```

Diff the base and the merge, not the branch's commits: `git diff <base> <merge>`.

## 3. Copy a case

Copy `.agents/evals/mntor-5375/` to `.agents/evals/<ticket, lowercase>/`. Then:

- **`environment/Dockerfile`**: set `BASE`. Set `FROM` to the Node version the
  base's own Dockerfile names (`git show <base>:Dockerfile | grep FROM`), on
  Debian, not Alpine.
- **`task.toml`**: set `instance_id`, `ticket`, `pr`, `base_commit`,
  `fix_commit` and `fix_paths`.
- **`instruction.md`**: keep the framing text and the last line, which names
  the test command. Replace the text between the `<<<TICKET-...>>>` markers
  with the ticket: its key and summary, description, acceptance criteria, and
  the comments from step 1. Keep the ticket's own words. Give the markers a new
  random suffix.
- **`solution/solution.patch`**: the fix's code changes, without its tests:
  `git diff <base> <merge> -- <code files>`.
- **`tests/strict.test.ts`**: the fix's test file, as written:
  `git show <merge>:<test file>`. Set `tests/hidden_target` to that file's path.
- **`tests/relaxed.test.ts`**: only if the fix's tests pin a choice the ticket
  never asked for, such as a response's shape, a message's wording or a
  timeout's length. Copy the strict file, swap out those asserts, and keep every
  test's name. Say what you swapped out in a comment at the top.
- **`tests/f2p.txt`**: the tests that fail at the base and pass with the fix,
  one per line, as `<file>::<describe> > <test>`.

## 4. Write the rubric

Replace the `[[metadata.rubric]]` entries in `task.toml`. Score these, with a
point each for the parts a good fix needs:

- **found**: the agent finds the cause in the code.
- **fixed**: the change does what the ticket asks.
- **verified**: it tests the change and runs the tests.
- **scope**: it changes nothing unrelated.

Add entries for what the reference fix cannot show, like work outside this
repo, or risks the ticket names. Say so in the entry's text, so the judge does
not score them against the reference.

## 5. Prove the case

Run the oracle on the new case. It must score 1.0 on every variant, with 0
regressions:

```
harbor run -p .agents/evals/<case> --agent oracle --jobs-dir /tmp/monitor-eval-jobs
```

The image fetches `_lib/` and the setup files from GitHub, so push the branch
first. If the healthcheck fails, run `bash /opt/eval/ready.sh` in the image to
see why: Harbor does not save its output.
