"use client";

import { useId, useMemo, useState } from "react";
import { HoverCard } from "radix-ui";
import { Info, TriangleAlert } from "lucide-react";
import { BUY_VAT_RATES, MARKUP_TIERS, overDeclared, priceFromQuote, type QuotePrice } from "@/lib/pharmacy-pricing";

// The selling-price block of /pharmacy's add-drug form (supervisor, 2026-12-08:
// one place to price a drug and create it in KiotViet). The buying price of ONE
// selling unit + VAT in, the legal maximum retail price out (Nghị định 163/2025).
// The rule lives in lib/pharmacy-pricing.ts; its tier table is a hover card on
// the price, not a section of its own.

export const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;
export const pct = (n: number) => `${(n * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
const digits = (s: string) => s.replace(/[^\d]/g, "");
const grouped = (s: string) => (s ? Number(s).toLocaleString("vi-VN") : "");

const field = "h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm tabular-nums outline-none focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";

function Choice<T extends string | number>({ name, value, options, onChange }: {
  name: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="flex rounded-md border border-slate-300 bg-white p-0.5">
      {options.map((o) => (
        <label key={String(o.value)} className={`flex h-8 flex-1 cursor-pointer items-center justify-center whitespace-nowrap rounded px-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-sky-500/40 ${o.value === value ? "bg-sky-700 font-medium text-white" : "text-slate-700 hover:bg-slate-100"}`}>
          <input type="radio" name={name} className="sr-only" checked={o.value === value} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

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

export interface PriceInput { cost: string; includesVat: "" | "yes" | "no"; vat: number; declared: string }

/** What the form sells at: the legal maximum, capped by the DAV declared price. */
export function sellingPriceOf(r: QuotePrice | null, cap: number | null): number | null {
  if (!r) return null;
  return cap && cap > 0 && cap < r.walkin ? cap : r.walkin;
}

export function quoteOf(v: PriceInput): QuotePrice | null {
  return v.includesVat ? priceFromQuote({ price: Number(v.cost), includesVat: v.includesVat === "yes", vat: v.vat, units: 1 }) : null;
}

export function PriceCalc({ value, onChange, declaredFromSource }: {
  value: PriceInput;
  onChange: <K extends keyof PriceInput>(k: K, v: PriceInput[K]) => void;
  declaredFromSource: number | null;   // "DAV declared" typed in the drug's price source
}) {
  const r = useMemo(() => quoteOf(value), [value]);
  const cap = Number(value.declared) || declaredFromSource;
  const capped = r ? overDeclared(r.walkin, cap) : false;
  const sell = sellingPriceOf(r, cap);
  // The ledger follows what is actually charged, so a DAV cap shows its own margin.
  const at = r && sell != null ? (() => {
    const beforeTax = Math.round(sell / (1 + r.vat));
    return { tax: sell - beforeTax, profit: beforeTax - r.cost, margin: beforeTax ? 1 - r.cost / beforeTax : 0 };
  })() : null;

  return (
    <div className="flex flex-col gap-2.5">
      <label className="text-xs font-medium text-slate-600">Giá mua 1 đơn vị bán (viên, gói, chai…)
        <span className="relative mt-1 block">
          <input className={`${field} pr-7`} inputMode="numeric" placeholder="12.713" value={grouped(value.cost)}
            onChange={(e) => onChange("cost", digits(e.target.value))} />
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm text-slate-400">đ</span>
        </span>
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="text-xs font-medium text-slate-600">
          <p>Giá đó đã gồm VAT chưa? *</p>
          <div className="mt-1"><Choice name="Giá mua đã gồm VAT chưa" value={value.includesVat} onChange={(v) => onChange("includesVat", v)}
            options={[{ value: "no", label: "Chưa gồm" }, { value: "yes", label: "Đã gồm" }]} /></div>
        </div>
        <div className="text-xs font-medium text-slate-600">
          <p>Thuế suất VAT</p>
          <div className="mt-1"><Choice name="Thuế suất VAT" value={value.vat} onChange={(v) => onChange("vat", v)}
            options={BUY_VAT_RATES.map((v) => ({ value: v, label: v === 0 ? "KCT" : pct(v) }))} /></div>
        </div>
      </div>
      <label className="text-xs font-medium text-slate-600">Giá kê khai DAV, 1 đơn vị <span className="font-normal text-slate-500">(nếu có)</span>
        <span className="relative mt-1 block">
          <input className={`${field} pr-7`} inputMode="numeric" placeholder={declaredFromSource ? grouped(String(declaredFromSource)) : "Không bắt buộc"}
            value={grouped(value.declared)} onChange={(e) => onChange("declared", digits(e.target.value))} />
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm text-slate-400">đ</span>
        </span>
      </label>

      <div aria-live="polite" className="rounded-md bg-slate-50 px-3 py-2.5">
        <p className="flex items-center gap-1 text-xs text-slate-600">
          Giá bán lẻ tối đa, đã gồm VAT <TierCard markup={r?.markup ?? null} />
        </p>
        {!value.includesVat ? (
          <p className="mt-0.5 text-sm text-slate-500">Chọn “Chưa gồm” hoặc “Đã gồm” VAT để tính.</p>
        ) : !r || sell == null || !at ? (
          <p className="mt-0.5 text-sm text-slate-500">Nhập giá mua để tính.</p>
        ) : (
          <>
            <p className="text-2xl font-semibold tabular-nums text-slate-900">{vnd(sell)}</p>
            {capped && (
              <p role="alert" className="mt-1.5 flex items-start gap-1.5 rounded bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                <span>Giá theo thặng số là {vnd(r.walkin)}, cao hơn giá kê khai DAV. Bán tối đa {vnd(cap!)}.</span>
              </p>
            )}
            {at.margin <= 0.005 && (
              <p role="alert" className="mt-1.5 flex items-start gap-1.5 rounded bg-red-50 px-2 py-1.5 text-xs text-red-800">
                <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                <span><b>{at.margin < 0 ? `Lỗ ${vnd(-at.profit)} mỗi đơn vị.` : "Gần như không có lãi."}</b> Hỏi Tài chính trước khi tạo trên KiotViet.</span>
              </p>
            )}
            <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 border-t border-slate-200 pt-2 text-xs tabular-nums text-slate-600">
              <dt>Giá mua đã gồm VAT</dt><dd className="text-right">{vnd(r.purchase)}</dd>
              {capped
                ? <><dt>Giá kê khai DAV</dt><dd className="text-right">{vnd(sell)}</dd></>
                : <><dt>Thặng số tối đa</dt><dd className="text-right">+{pct(r.markup)}</dd></>}
              <dt>VAT nộp ({pct(r.vat)})</dt><dd className="text-right">−{vnd(at.tax)}</dd>
              <dt>Giá mua chưa VAT</dt><dd className="text-right">−{vnd(r.cost)}</dd>
              <dt className="font-medium text-slate-800">Lãi gộp mỗi đơn vị</dt>
              <dd className={`text-right font-medium ${at.profit < 0 ? "text-red-700" : "text-slate-800"}`}>{vnd(at.profit)} · {pct(at.margin)}</dd>
            </dl>
          </>
        )}
      </div>
    </div>
  );
}
