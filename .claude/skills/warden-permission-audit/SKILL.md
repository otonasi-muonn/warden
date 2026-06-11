---
name: warden-permission-audit
description: >-
  AI-assisted audit of a Discord guild's PERMISSION structure, layered on warden's
  deterministic anomaly rules (M4). Use when the user asks to "audit", "review", or
  "find risky permissions / 権限の監査 / あいまいなリスク" in a Discord server managed
  by this repo (warden). Surfaces ambiguous risks that rule-based detection misses —
  permission accumulation across roles, exception roles that don't fit the org, broad
  grants, surprising channel overwrites. Pseudonymizes every name/id BEFORE the model
  sees it; never reads the real-name mapping; produces ADVICE only and NEVER writes to
  Discord (structure changes always go through warden's human-gated plan→apply).
---

# warden-permission-audit

AI-assisted, read-only permission audit for a Discord guild managed by **warden** (this repo).
It complements warden's deterministic detectors (`AN-OVERBROAD`, `AN-ESCALATION`,
`AN-ORPHAN-OVERWRITE`, `AN-DEAD-ROLE`) by finding the **ambiguous** risks rules can't encode.

## Privacy model (non-negotiable — ADR-003)

warden pseudonymizes the guild **before** anything reaches you. You only ever see pseudonyms
(`Role_N`, `Member_N`, `Channel_N`) and real Discord permission flag names. The real
id↔pseudonym↔name table is written to a **local, gitignored** file and is **outside your
context on purpose**.

- **NEVER read `reports/ai-audit-mapping.json`** (or any mapping file). Reading it defeats the
  entire privacy design. If you catch yourself about to open it, stop. (A `deny` rule in
  `.claude/settings.json` also blocks the Read tool from opening it — this prose is the first line,
  the deny rule is the backstop.)
- You reason and cite evidence using pseudonyms only. A human restores real names locally.

## Safety gate (non-negotiable — ADR-001)

This skill is **read-only and advisory**. It produces findings, nothing more.

- **NEVER run `npm run apply` (with or without `--confirm` / `--confirm-dangerous`).** Any
  structural change to Discord goes through warden's `plan` → `apply` flow, which a **human**
  reviews and confirms. You may, at most, *suggest* what a desired-state change might look like
  in prose — you do not execute it.
- Findings are **advice, not verdicts**. The model is fallible; the human verifies on the real
  server using each finding's confirmation steps.

## Flow

### 1. Generate the pseudonymized audit payload

```bash
npm run ai-audit -- <guildId>
```

- **stdout** = the pseudonymized payload (JSON): `{ note, graph, knownFindings }`. Capture it.
  - `graph` — pseudonymous roles (perms + position), members (role membership), channels
    (type, overwrites, parentId), plus `ownerId` and `everyoneRoleId` (the base `@everyone` role).
  - `knownFindings` — what M4 already flagged. **Do not re-report these**; focus on what's new.
- **stderr** = a note about where the mapping was written. Ignore the path; do not open it.
- Needs the `GUILD_MEMBERS` privileged intent and `.env` (same as `npm run audit`).

### 2. Audit the payload for NEW ambiguous risks

Read `graph` against `knownFindings`. Look for risks that deterministic rules miss, e.g.:

- **Permission accumulation** — a member whose *combination* of roles adds up to a dangerous
  capability that no single role makes obvious.
- **Exception / outlier roles** — a role whose permission set doesn't fit the pattern of its
  peers (e.g. one "color" role that also has `ManageMessages`).
- **Surprising effective access** — channel overwrites whose `allow`/`deny` interplay grants
  access that looks unintended (broad `allow` on `@everyone`, a `deny` that a later role re-opens).
- **Dangerous combinations** — e.g. `ManageWebhooks` + `MentionEveryone`, or `ManageRoles` held
  widely; `@everyone` carrying any guild-scoped dangerous permission.
- **Structural drift** — owner/admin sprawl, near-duplicate roles, dead-but-not-empty patterns
  that the rules under-weight.

Reason in pseudonyms. Be conservative: only raise a finding you can justify from the graph.

### 3. Emit findings as JSON, then restore real names

Write your findings to a file (e.g. `reports/ai-audit-llm.json`) in **exactly** this shape:

```json
{
  "findings": [
    {
      "title": "short risk summary",
      "severity": "high | medium | low",
      "evidenceIds": ["Role_3", "Member_2"],
      "rationale": "why this is a risk, citing the pseudonyms above",
      "steps": ["how the human confirms this on the real server"]
    }
  ]
}
```

- `evidenceIds` must be pseudonyms taken **from the payload** — do not invent ids (unknown
  pseudonyms are flagged back as `known: false` so the human notices a hallucination).
- You may reference pseudonyms inside `title` / `rationale` / `steps`; restore replaces them.

Then hand the findings back to the human with real names attached:

```bash
npm run ai-audit-restore -- reports/ai-audit-llm.json
```

This prints the findings with real ids/names re-attached (the human-facing view). It runs
locally; it does not call any model and does not touch Discord.

## After the audit

Summarize the restored findings for the user as **prioritized advice**, and remind them that any
change must go through `npm run plan` / `npm run apply` with their explicit confirmation. Stop there.

### Cleanup (handles personal data)

`reports/ai-audit-mapping.json` holds **real names + ids** for the guild you just audited. It is
gitignored, but it persists on disk until overwritten by the next run.

- If you saved the LLM findings or the restored output to files, keep them **under `reports/`**
  (gitignored). Do not write real-name output elsewhere.
- When the audit is done, advise the user to delete the mapping (and any restored-findings file)
  if they don't need it: `rm reports/ai-audit-mapping.json`. Don't retain personal data longer
  than the audit needs.
