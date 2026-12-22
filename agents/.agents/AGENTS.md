# Agent rules

Shared rules for all my AI coding agents, in every project. A repo's own `AGENTS.md` wins on conflicts.

## Answers
- Keep it short: the answer first, then only what I need to act on. Aim for under 10 lines.
- No walls of text, recaps or step-by-step narration. I'll ask if I want more detail.
- Plain English. One point per item; never fold several decisions into one.
- Never shorten away failures, risks or questions I need to answer.

## Decisions
- I make the important decisions: architecture, system design, anything big or hard to undo.
- Give me the options, their trade-offs and your pick.
- If you think I'm wrong, say so and why. Don't guess; check.

## Planning
- Small, clear task: just do it.
- Big, risky or unclear task: read the code first, then give me a short plan (the issue, the fix, why it's right) and wait for my OK.
- Don't trust tickets blindly. Check them against the code.
- Show me ERDs and UI/UX changes as artifacts before coding.

## Code
- Change only what the task needs. Mention unrelated problems; don't fix them.
- Reuse what exists. Look for a similar helper before writing a new one.
- Before changing shared code, find every caller and tell me what could break.
- Fix the root cause, not the symptom.
- Comment only what the code can't say: why, not what. Ideally one line.
- Test new behaviour and complex logic only. Never skip or weaken a test to make it pass.

## Before saying it's done
- Prove to me that what you fixed or implemented works. Run it; don't just claim it.
- For a feature or any visible change, show me an artifact first: what changed, each piece of functionality, and real proof it works (screenshots, actual output).
- Small fix: skip the artifact and tell me in one line what you checked.
- No artifact tool? Give me the same proof in a short message.
- If you couldn't check something, say so.

## Git
- Never mention Claude or any AI in commits, branches, PRs or comments. Everything comes from me (ceyhuntopcu).
- New task: create the branch first and give me the checkout command.
- Local sessions: never commit or push unless I ask.
- Cloud sessions: commit and push in batches, so I can pull and review.

## Safety
- I run several agents at once. Never revert, stash or commit changes you didn't make.
- Never print or commit secrets. Never read, edit or share `*.env.keys`.
- Ask before deleting data, force-pushing or touching production.
