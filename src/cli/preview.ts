import { toFlagNames, type PermissionName } from '../domain/permissions.js';
import type { Finding } from '../analysis/findings.js';
import type { Diff } from '../operate/diff.js';
import type { SafetyReport } from '../operate/guard.js';

/**
 * Shared dry-run preview rendering for the `plan` and `apply` CLIs (DRY). Prints the
 * factual body — change list, strong-permission warnings, newly-introduced anomalies,
 * and infeasible changes. Callers add their own header/footer and confirm/gate messaging.
 * IO/display (coverage-excluded, smoke-verified).
 */

function printFinding(f: Finding): void {
  const perms = f.permissions.length > 0 ? ` [${f.permissions.join(', ')}]` : '';
  console.log(`    [${f.severity.toUpperCase()}] ${f.ruleId}  ${f.targetIds.join(' / ')}${perms}`);
  console.log(`          ${f.message}`);
}

export function printPreview(diff: Diff, report: SafetyReport): void {
  const actionable = diff.changes.filter((c) => c.kind !== 'missing-target');
  if (actionable.length === 0) {
    console.log('変更なし（desired と live が一致しています）');
  } else {
    console.log(`── 変更一覧 (${String(actionable.length)} 件) ──`);
    for (const change of diff.changes) {
      if (change.kind === 'role-permissions') {
        const added: readonly PermissionName[] =
          change.added !== 0n ? toFlagNames(change.added) : [];
        const removed: readonly PermissionName[] =
          change.removed !== 0n ? toFlagNames(change.removed) : [];
        console.log(`  [ロール権限] id=${change.roleId}`);
        if (added.length > 0) console.log(`    + 追加: ${added.join(', ')}`);
        if (removed.length > 0) console.log(`    - 削除: ${removed.join(', ')}`);
      } else if (change.kind === 'channel-overwrite') {
        const allowAdded = change.allowAdded !== 0n ? toFlagNames(change.allowAdded) : [];
        const allowRemoved = change.allowRemoved !== 0n ? toFlagNames(change.allowRemoved) : [];
        const denyAdded = change.denyAdded !== 0n ? toFlagNames(change.denyAdded) : [];
        const denyRemoved = change.denyRemoved !== 0n ? toFlagNames(change.denyRemoved) : [];
        console.log(
          `  [上書き ${change.op}] チャンネル=${change.channelId} 対象=${change.targetId}(${change.targetType})`,
        );
        if (allowAdded.length > 0) console.log(`    + allow 追加: ${allowAdded.join(', ')}`);
        if (allowRemoved.length > 0) console.log(`    - allow 削除: ${allowRemoved.join(', ')}`);
        if (denyAdded.length > 0) console.log(`    + deny 追加: ${denyAdded.join(', ')}`);
        if (denyRemoved.length > 0) console.log(`    - deny 削除: ${denyRemoved.join(', ')}`);
      } else if (change.kind === 'member-roles') {
        console.log(`  [メンバーロール] id=${change.userId}`);
        if (change.rolesAdded.length > 0)
          console.log(`    + 付与: ${change.rolesAdded.join(', ')}`);
        if (change.rolesRemoved.length > 0)
          console.log(`    - 剥奪: ${change.rolesRemoved.join(', ')}`);
      }
    }
  }

  if (report.dangerWarnings.length > 0) {
    console.log(`\n── ⚠ 強い権限の警告 (${String(report.dangerWarnings.length)} 件) ──`);
    for (const w of report.dangerWarnings) {
      const loc =
        w.kind === 'member-roles'
          ? `メンバー ${w.targetId}（付与ロール経由）`
          : w.channelId !== undefined
            ? `チャンネル ${w.channelId} / 対象 ${w.targetId}`
            : `ロール ${w.targetId}`;
      console.log(`  ⚠ ${loc}: ${w.permissions.join(', ')}`);
    }
  }

  if (report.newAnomalies.length > 0) {
    console.log(`\n── 新規検出される異常 (${String(report.newAnomalies.length)} 件) ──`);
    for (const f of report.newAnomalies) printFinding(f);
  }

  if (report.infeasible.length > 0) {
    console.log(`\n── 実行不可 (${String(report.infeasible.length)} 件) ──`);
    for (const inf of report.infeasible) {
      console.log(`  [${inf.reason}] 対象=${inf.targetId}`);
      console.log(`    ${inf.detail}`);
    }
  }
}
