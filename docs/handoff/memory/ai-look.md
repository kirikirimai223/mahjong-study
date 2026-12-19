---
name: ai-look
description: AIっぽいUIの見直し (PR 39): checklist source, what was removed, rules to keep
---
# AIっぽさの見直し (2026-12-16)
- User asked to review jandemy for "AI-generated look" using X post naka_1717/status/2128059231882596616 (= list of 10 GitHub repos; recommended trio: anthropics/skills frontend-design, VoltAgent/awesome-design-md, pbakaus/impeccable craft-floor bans).
- Palette (cyan etc.) is the user's choice: kept, not changed.
- PR 39 (MERGED 2026-12-16, merge commit 6654a30, user asked): removed zero-offset glow halos, home ring+big number -> one sentence, nested stat tiles -> text line, login grid/sweep/accent word/floating loop, rotating .ai-glow border (class kept, now only `.on` tint), Rise no longer animates, glyph icons -> src/components/icons.tsx, gold gradient text, side-stripe borders; .kbd-hint hidden on touch.
- Kept on purpose: EdgeGlow on save, Dust delete, quiz sparks, live dot pulse (action feedback / live status).
- Going forward: don't reintroduce glow shadows, gradient text, eyebrow labels, emoji/glyph icons, or per-section fade-ins.
- Before/after shots: project files shots/ai-look/.
