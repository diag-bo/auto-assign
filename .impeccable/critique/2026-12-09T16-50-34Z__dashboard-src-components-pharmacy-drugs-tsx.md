---
target: dashboard/src/components/pharmacy-drugs.tsx
total_score: 25
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 2
target_identity: "file:/home/claude/auto-assign/dashboard/src/components/pharmacy-drugs.tsx"
target_fingerprint: "sha256:e8c147aac7b20b6a914f1cf710329f4b6e44e2be41b074101f285fc71f8b9d60"
target_path: /home/claude/auto-assign/dashboard/src/components/pharmacy-drugs.tsx
timestamp: 2026-12-09T16-50-34Z
slug: dashboard-src-components-pharmacy-drugs-tsx
---
Method: dual-agent (A: design review of source + 8 screenshots · B: detector CLI + Playwright overlay, 4 tabs x 2 widths)

Target: /pharmacy (pharmacy-drugs.tsx, pharmacy-import.tsx, pharmacy-price-calc.tsx, pharmacy-dav-registry.tsx, app/pharmacy/page.tsx)
Score: 25/40 (Nielsen). P0: 0. P1: 2. P2: 4.

Nielsen: status 2, real-world 3, control 2, consistency 2, error prevention 3, recognition 2, flexibility 3, minimalism 3, recovery 3, help 2.
Detector CLI: 0 findings. Overlay: placeholder/slate-400 contrast 2.3-3.4:1, h1 -> h3 skipped heading, flat type scale; Inter + nested-card flags judged false positives.

P1 Enter in the one-drug form saves to Danh mục and clears the form (single <form> wraps all three cards; verified pharmacy-drugs.tsx:360).
P1 Batch table: status, prices and delete sit off-screen at 1440; only "#" is sticky; disabled submit explains itself only in a tooltip.
P2 Hints are title-only: not focusable, nothing on touch. Rebuild Hint on the TierCard pattern.
P2 One-drug tab hierarchy: optional Lưu card above price on desktop; Tạo trong KiotViet is a tiny button that appears late.
P2 Low-contrast placeholders and slate-400 text; h3 should be h2.
P2 Batch-created drugs never land in Danh mục, so they come back as Cần gắn to-dos.
Strengths: one-in/one-out price calc with pinnable tier card; batch safety (per-row reasons, confirm, partial run kept); Cần gắn tab; Kê đơn default.
