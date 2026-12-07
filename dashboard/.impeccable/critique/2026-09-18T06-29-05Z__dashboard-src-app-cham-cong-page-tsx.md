---
target: Thu Nhập driver tab + Lương PT panel
total_score: 19
p0_count: 2
p1_count: 3
timestamp: 2026-09-18T06-29-05Z
slug: dashboard-src-app-cham-cong-page-tsx
---
Method: dual-agent (A: design review · B: detector + browser evidence)

# Design Health Score — 19/40 (needs work)

| # | Heuristic | Score | Key issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 2 | Driver never told a pay component is withheld; no aggregate unpriced count |
| 2 | Match System / Real World | 3 | Fluent VN; "Xem cột ⚠" asks reader to map a glyph; fmtCompact dropped đ |
| 3 | User Control and Freedom | 1 | Every warning names a problem, offers no lever |
| 4 | Consistency and Standards | 2 | gray-* vs slate-* ramps; "Total" means km_pay on one surface, km+hours on the other |
| 5 | Error Prevention | 3 | Coverage gate blocks premature approval; warning travels inside the CSV |
| 6 | Recognition Rather Than Recall | 1 | Four trips stamped 16:02, no reference; 23 flags across 82 rows |
| 7 | Flexibility and Efficiency | 1 | 82-row payables table: no sort, filter, search or drill-down |
| 8 | Aesthetic and Minimalist Design | 2 | Degenerate headline card; day detail three bordered containers deep at 294px |
| 9 | Error Recovery | 2 | "chưa đo được → báo điều phối" is a model instruction; banners are not |
| 10 | Help and Documentation | 2 | Cách tính block is good, rendered at 11px/2.60:1 |

# Anti-Patterns Verdict
Not slop; competent-generic, correct for this register. All absolute bans clean except a borderline hero-metric template created by hiding hours (total → one line item of the same number → a tile repeating the input). Detector: 1 finding, `side-tab` at page.tsx:455 (border-l-4), judged a false positive — it encodes a semantic state on the TAT surface, outside the critiqued screens.

# Priority Issues
P0 driver headline labelled "{month} bạn được" over a km-only figure (gap up to ~90x) — FIXED: label is now "Tiền km" plus a stated hours-pending line.
P0 every explanatory line 11px at 2.60:1 (measured gray-400) — FIXED: facts at gray-500/600/700, 12px, cutoff leads the block.
P1 Tổng column mixed "17.2tr" with grouped đồng, no unit, exact figure hover-only — FIXED: one scale, header "(đ)".
P1 amber banner asked for an eye-scan of 82 rows; flag at 3.20:1; glyph header with no accessible name; hover highlight promising a click — FIXED: banner filters, amber-700, column named "Thiếu ra", hover removed.
P1 day detail could not identify a trip; unpriced trips discoverable only day-by-day — FIXED: pickup→dropoff times + reference; month-level unpriced count and per-day ⚠.

# Not fixed (backlog)
- P2 supervisor cannot drill into a driver's day; approval still ends in Excel.
- P2 dashboard header row overflows 63px at 375 and the panel table scrolls without affordance.
- P2 prefers-reduced-motion unguarded (14 spinners, 20 colour transitions).
- P3 two neutral ramps plus an unused shadcn token set; prev_month unbounded; no aria-expanded on day rows; tooltip rounding can differ 1đ from total.
