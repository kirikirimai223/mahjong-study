// Claude Code の PreToolUse 用。.claude/settings.json から呼ぶ。
// 問題がなければ何も出さない（＝通常どおり）。いつも終了コード0。
import fs from 'node:fs';

try {
  const { evaluateGuard } = await import('./guard-core.mjs');
  const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  const hit = evaluateGuard({ tool: input.tool_name, args: input.tool_input, cwd: input.cwd });
  if (hit) {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: hit.decision, permissionDecisionReason: hit.reason },
    }));
  }
} catch (e) {
  process.stderr.write(`jandemy-safety-guard: 判定できませんでした（${e?.message ?? e}）\n`);
}
