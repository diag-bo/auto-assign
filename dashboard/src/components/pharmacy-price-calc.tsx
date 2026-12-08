"use client";

import { useId, useState } from "react";
import { HoverCard } from "radix-ui";
import { Info } from "lucide-react";
import { MARKUP_TIERS, maxRetailPrice, overDeclared } from "@/lib/pharmacy-pricing";

// The selling-price block of /pharmacy's add-drug form. ONE field in — the
// buying price of one selling unit, VAT included — and ONE number out: the price
// the patient pays, the legal maximum of Nghị định 163/2025 (supervisor,
// 2026-12-08: "just 1 field, return the final selling price"). The markup applies
// to the VAT-inclusive price, so the VAT rate does not change it. A DAV declared
// price recorded on the drug (price source "DAV declared") still caps it, quietly.
// The rule lives in lib/pharmacy-pricing.ts; its tier table is a hover card.

export const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;
export const pct = (n: number) => `${(n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
const digits = (s: string) => s.replace(/[^\d]/g, "");
const grouped = (s: string) => (s ? Number(s).toLocaleString("vi-VN") : "");

const field = "h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm tabular-nums outline-none focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";

/** The Nghị định 163 tiers, on hover or focus of the ⓘ (tap pins it on a phone). */
function TierCard({ markup }: { markup: number | null }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const id = useId();
  return (
    <HoverCard.Root open={open || pinned} onOpenChange={(o) => { if (!pinned) setOpen(o); }} openDelay={120} closeDelay={120}>
      <HoverCard.Trigger asChild>
        <button type="button" aria-label="Quy tắc thặng số, Nghị định 163/2025" aria-describedby={open || pinned ? id : undefined}
          onClick={() => setPinned((p) => !p)}
          className="inline-flex size-6 items-center justify-center rounded-full text-slate-500 outline-none hover:bg-slate-100 hover:text-slate-800 focus-visible:ring-2 focus-visible:ring-sky-500/40">
          <Info aria-hidden="true" className="size-4" />
        </button>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content id={id} role="tooltip" side="bottom" align="start" sideOffset={6} collisionPadding={12}
          onPointerDownOutside={() => setPinned(false)} onEscapeKeyDown={() => setPinned(false)}
          className="z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-lg bg-white p-3 text-xs text-slate-700 shadow-lg shadow-slate-900/15 outline outline-1 outline-slate-200">
          <p className="font-semibold text-slate-900">Thặng số bán lẻ tối đa, Nghị định 163/2025</p>
          <p className="mt-1">Giá bán ≤ giá mua 1 đơn vị đã gồm VAT × (1 + thặng số), làm tròn đến đồng, và không cao hơn giá kê khai trên DAV.</p>
          <table className="mt-2 w-full text-left tabular-nums">
            <thead className="text-slate-500"><tr><th className="py-0.5 font-medium">Giá mua đã gồm VAT</th><th className="py-0.5 text-right font-medium">Thặng số</th><th className="py-0.5 text-right font-medium">Lãi sau VAT</th></tr></thead>
            <tbody>
              {MARKUP_TIERS.map((t, i) => {
                const from = i ? MARKUP_TIERS[i - 1].upTo : 0;
                const here = markup === t.markup;
                return (
                  <tr key={t.upTo} aria-current={here ? "true" : undefined} className={`border-t border-slate-100 ${here ? "bg-sky-50 font-semibold text-sky-900" : ""}`}>
                    <td className="py-1 pl-1">{t.upTo === Infinity ? `trên ${vnd(from)}` : from ? `${vnd(from)} – ${vnd(t.upTo)}` : `đến ${vnd(t.upTo)}`}</td>
                    <td className="py-1 text-right">{pct(t.markup)}</td>
                    <td className="py-1 pr-1 text-right">{pct(t.markup / (1 + t.markup))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}

/** The legal maximum for a VAT-inclusive buying price, capped by a DAV declared price. */
export function finalPrice(cost: string, cap: number | null): { price: number; markup: number; capped: boolean } | null {
  const r = maxRetailPrice(Number(cost));
  if (!r) return null;
  const capped = overDeclared(r.walkin, cap);
  return { price: capped ? cap! : r.walkin, markup: r.markup, capped };
}

export function PriceCalc({ cost, onChange, cap }: {
  cost: string;
  onChange: (cost: string) => void;
  cap: number | null;   // "DAV declared" recorded in the drug's price source
}) {
  const r = finalPrice(cost, cap);
  return (
    <div className="flex flex-col gap-2.5">
      <label className="text-xs font-medium text-slate-600">Giá mua 1 đơn vị bán, đã gồm VAT
        <span className="relative mt-1 block">
          <input className={`${field} pr-7`} inputMode="numeric" placeholder="12.713" value={grouped(cost)}
            onChange={(e) => onChange(digits(e.target.value))} />
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm text-slate-400">đ</span>
        </span>
      </label>
      <div aria-live="polite" className="rounded-md bg-slate-50 px-3 py-2.5">
        <p className="flex items-center gap-1 text-xs text-slate-600">
          Giá bán cho khách <TierCard markup={r?.markup ?? null} />
        </p>
        {r
          ? <p className="text-2xl font-semibold tabular-nums text-slate-900">{vnd(r.price)}</p>
          : <p className="mt-0.5 text-sm text-slate-500">Nhập giá mua để tính.</p>}
        {r?.capped && <p className="mt-1 text-xs text-slate-600">Theo giá kê khai DAV của thuốc này.</p>}
      </div>
    </div>
  );
}
