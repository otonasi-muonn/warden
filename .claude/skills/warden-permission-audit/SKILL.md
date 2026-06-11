---
name: warden-permission-audit
description: >-
  AI-assisted audit of a Discord guild's PERMISSION structure, layered on warden's deterministic
  anomaly rules (M4). Use when the user asks to "audit", "review", or "find risky permissions /
  権限の監査 / あいまいなリスク" in a Discord server managed by this repo (warden). Surfaces
  ambiguous risks that rule-based detection misses — permission accumulation across roles, exception
  roles that don't fit the org, broad grants, surprising channel overwrites, roles whose name implies
  one thing but whose permissions do another. Read-only and ADVISORY: it never writes to Discord;
  structure changes always go through warden's human-gated plan→apply.
---

# warden-permission-audit

AI-assisted, read-only permission audit for a Discord guild managed by **warden** (this repo).
It complements warden's deterministic detectors (`AN-OVERBROAD`, `AN-ESCALATION`,
`AN-ORPHAN-OVERWRITE`, `AN-DEAD-ROLE`) by finding the **ambiguous** risks rules can't encode.

## Safety gate (non-negotiable — ADR-001)

This skill is **read-only and advisory**. It produces findings, nothing more.

- **NEVER run `npm run apply` (with or without `--confirm` / `--confirm-dangerous`).** Any
  structural change to Discord goes through warden's `plan` → `apply` flow, which a **human**
  reviews and confirms. You may, at most, *suggest in prose* what a desired-state change might look
  like — you do not execute it.
- Findings are **advice, not verdicts**. The model is fallible; the human verifies on the real
  server before acting.
- This ban is discipline-based (it lives in this file). The real code backstop is M5's apply gate:
  `apply` is dry by default and needs an explicit `--confirm` (and `--confirm-dangerous` for strong
  changes), so an unattended destructive change is blocked in code regardless.

## Scope of data (ADR-004 — no pseudonymization)

The payload contains the guild's **real** role/member/channel names + ids. That is intentional:
names are the signal that lets you reason about *intent* (a role called "Muted" that can still post,
an "announcements" channel `@everyone` can write to). Discord display names are handles, not legal
identities, and this is the operator auditing their own server. If you are ever asked to audit a
server that is **not** the operator's, or one using real legal names, say so and let the human decide
before sending it to a model.

## Flow

### 1. Generate the audit payload

```bash
npm run ai-audit -- <guildId>
```

- **stdout** = the audit payload (JSON): `{ note, guild, knownFindings }`. Capture it.
  - `guild` — roles (perms as flag names + position + name), members (role membership + name),
    channels (type, overwrites, parentId, name), plus `ownerId` and `everyoneRoleId` (the base
    `@everyone` role, `id === guild.id`).
  - `knownFindings` — what M4 already flagged. **Do not re-report these**; focus on what's new.
- Needs the `GUILD_MEMBERS` privileged intent and `.env` (same as `npm run audit`).

### 2. Audit the payload for NEW ambiguous risks

Read `guild` against `knownFindings`. Look for risks that deterministic rules miss, e.g.:

- **Permission accumulation** — a member whose *combination* of roles adds up to a dangerous
  capability that no single role makes obvious.
- **Name ↔ permission mismatch** — a role/channel whose name implies one intent but whose
  permissions do another (a "read-only" channel `@everyone` can post in; a "Muted" role with
  `SendMessages`).
- **Exception / outlier roles** — a role whose permission set doesn't fit the pattern of its peers.
- **Surprising effective access** — channel overwrites whose `allow`/`deny` interplay grants access
  that looks unintended (broad `allow` on `@everyone`, a `deny` a later role re-opens).
- **Dangerous combinations** — e.g. `ManageWebhooks` + `MentionEveryone`, or `ManageRoles` held
  widely; `@everyone` carrying any guild-scoped dangerous permission.

Be conservative: only raise a finding you can justify from the graph. Cite the roles/members/channels
by **name + id** so the operator can act directly.

### 3. Present the findings

Summarize for the operator as **prioritized advice** (high/medium/low), each with: what the risk is,
which roles/members/channels are involved (name + id), why it matters, and how to confirm it on the
real server.

## After the audit

Remind the operator that any change must go through `npm run plan` / `npm run apply` with their
explicit confirmation. **Stop at advice — never apply changes yourself.**
