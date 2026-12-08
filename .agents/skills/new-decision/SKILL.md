---
name: new-decision
description: Create a new Architecture Decision Record in docs/decisions/
---

# new-decision

Create a new Architecture Decision Record in `docs/decisions/`.

## Format

```
docs/decisions/YYYY-MM_NNN-description.md
```

Where:

- `YYYY-MM` — year and month of the decision
- `NNN` — zero-padded sequence number (increment highest existing)
- `description` — kebab-case slug

## Template

Copy the following and fill in. The heading structure follows
`docs/decisions/2026-11_004-application-architecture.md`.

```markdown
---
status: proposed | accepted | deprecated | superseded
date: YYYY-MM-DD
decision-makers: { list everyone involved in the decision }
ai-assistants: { list AI agents/LLMs used, e.g., "DeepSeek V4.1 Flash (OpenCode Go)" }
discussion: { link to the discussion; remove when empty }
---

# ADR NNN — Short title

## Context and Problem Statement

{What is the issue? What is the context?}

## Decision Drivers

- {driver 1, e.g., a constraint, quality attribute, or force}
- {driver 2}

## Considered Options

- **A. {option 1}** — {one-sentence description}
- **B. {option 2}** — {one-sentence description}

## Decision Outcome

Chosen option: **{X}. {option name}**, because {justification}.

### {Rule of the decision}

{Explain the rule. Repeat one subsection per rule.}

### Strengths and weaknesses of the chosen option

**{Decision driver 1}**

- Good, because {argument}
- Bad, because {argument}

**{Decision driver 2}**

- Good, because {argument}
- Bad, because {argument}

## Pros and Cons of the Other Options

### A. {option that was not chosen}

**Strengths**

- {argument}

**Weaknesses**

- {argument}

## More Information

- {link to the issue / PR / MR where the decision was discussed}
- {link to a related ADR, document, or external source}
```

In `## Decision Outcome`, write one `###` subsection per rule when the decision has
several rules. In `### Strengths and weaknesses of the chosen option`, repeat one
bold lead-in per decision driver. In `## Pros and Cons of the Other Options`, add
one `###` per option that was not chosen.

## Workflow

1. Check the highest `NNN` in `docs/decisions/`
2. Create the new file with the next number
3. Update `docs/decisions/README.md` to add the entry
