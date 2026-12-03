---
name: milestone-check
description: End-of-milestone checklist for the Skate Spot Finder. Use when a milestone's work is finished, before committing, or when asked to wrap up or check a milestone.
---

# Milestone check

Run these steps in order and report the result of each. Stop and fix problems before moving on.

1. **Scope:** re-read the milestone in `SPEC.md`. List each requirement and mark done or not done. Flag anything built that wasn't asked for.
2. **Quality gates:** run `npm run lint`, `npm run typecheck` and `npm test`. All must pass. If anything fails, fix it, or explain why it can't be fixed now.
3. **Conventions:** confirm the rules in `CLAUDE.md` still hold (no direct browser calls to upstream APIs, scoring still pure, no unapproved dependencies).
4. **Review:** ask the `code-reviewer` subagent to review the diff. Address all **Must fix** items. For UI milestones, also run the `a11y-auditor`.
5. **Docs:** update the README (what works now, how to run it) and the Commands section of `CLAUDE.md` if scripts changed. Note any key decision made, in a sentence or two, for the README's "decisions and trade-offs" section.
6. **Commit:** make a clear commit message describing the milestone.
7. **Summary:** give me a short summary: what was built, what I should understand well enough to explain in an interview, and any open questions or follow-ups.
