"use client";

import { useId, useState, type ClipboardEvent } from "react";
import { HoverCard } from "radix-ui";
import { Info } from "lucide-react";
import { MARKUP_TIERS, maxRetailPrice, overDeclared } from "@/lib/pharmacy-pricing";
import { packOptions, unitCostFromBox } from "@/lib/pharmacy-drugs";

// The selling-price block of /pharmacy's add-drug form. ONE price in — the
// buying price of one BOX, VAT included, as the vendor quotes it (user,
// 2026-12-09), with the units in a box read from the packaging and editable — and
// ONE number out: the price the patient pays for one selling unit, the legal
// maximum of Nghị định 163/2025 (supervisor, 2026-12-08: "just 1 field, return the
// final selling price"). The markup applies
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

/** The buying price of one selling unit from a box price and the units per box
 *  (typed, else read from the packaging). 0 when either is missing. */
export const unitCostOf = (boxCost: string, perBox: string, autoPerBox: number) =>
  unitCostFromBox(Number(boxCost) || 0, Number(perBox) || autoPerBox);

/** "Số đv / hộp": when DAV lists several box sizes it is a PICK LIST of them, plus
 *  "Khác…" to type a size DAV does not name (user, 2026-12-09: pick, not type).
 *  One size or none: a number box, prefilled from the packaging as its placeholder. */
const OTHER = "__other";
export function PerBoxField({ value, onChange, sizes, unit, className, disabled, label, onPaste }: {
  value: string; onChange: (v: string) => void; sizes: number[]; unit: string;
  className: string; disabled?: boolean; label: string; onPaste?: (e: ClipboardEvent<HTMLElement>) => void;
}) {
  const [other, setOther] = useState(false);
  const auto = sizes.length === 1 ? sizes[0] : 0;
  const u = unit || "đơn vị";
  if (sizes.length > 1 && !other && (value === "" || sizes.includes(Number(value)))) {
    return (
      <select className={className} value={value} disabled={disabled} aria-label={label} onPaste={onPaste}
        title={`Quy cách có nhiều loại hộp — chọn hộp nhà cung cấp bán.`}
        onChange={(e) => { if (e.target.value === OTHER) { setOther(true); onChange(""); } else onChange(e.target.value); }}>
        <option value="">— chọn —</option>
        {sizes.map((n) => <option key={n} value={n}>{n} {u}</option>)}
        <option value={OTHER}>Khác…</option>
      </select>
    );
  }
  return (
    <input className={`${className} text-right`} inputMode="numeric" value={value} disabled={disabled} aria-label={label} onPaste={onPaste}
      placeholder={auto ? String(auto) : "?"} autoFocus={other && value === ""}
      title={auto ? `Đọc từ quy cách: ${auto} ${u} / hộp. Gõ số khác để sửa.` : sizes.length > 1 ? "Gõ số đơn vị trong hộp nhà cung cấp bán; xoá hết để chọn lại." : "Không đọc được từ quy cách — gõ số đơn vị trong 1 hộp."}
      onChange={(e) => { const v = digits(e.target.value); onChange(v); if (!v) setOther(false); }}
      onBlur={() => { if (!value) setOther(false); }} />
  );
}

/** "Quy cách": when DAV's packaging names several boxes, a PICK LIST of them (user,
 *  2026-12-09) — picking one makes it the Quy cách sent to KiotViet and the ERP
 *  file, and fixes the units per box. `all` is DAV's full text, kept so a person can
 *  pick again; "Khác…" types a box DAV does not name. One box or none: a text box. */
export function PackField({ all, value, onChange, className, disabled, label, onPaste }: {
  all: string; value: string; onChange: (v: string) => void;
  className: string; disabled?: boolean; label: string; onPaste?: (e: ClipboardEvent<HTMLElement>) => void;
}) {
  const [other, setOther] = useState(false);
  const opts = packOptions(all);
  const picked = opts.some((o) => o.label === value);
  if (opts.length > 1 && !other && (picked || value === all || value === "")) {
    return (
      <select className={className} value={picked ? value : ""} disabled={disabled} aria-label={label} onPaste={onPaste}
        title={`DAV: ${all}`}
        onChange={(e) => { if (e.target.value === OTHER) { setOther(true); onChange(""); } else onChange(e.target.value || all); }}>
        <option value="">— chọn hộp ({opts.length} loại) —</option>
        {opts.map((o) => <option key={o.label} value={o.label}>{o.label}</option>)}
        <option value={OTHER}>Khác…</option>
      </select>
    );
  }
  return (
    <input className={className} value={value} disabled={disabled} aria-label={label} onPaste={onPaste} autoFocus={other && value === ""}
      title={opts.length > 1 ? `DAV: ${all} — xoá hết để chọn lại.` : undefined}
      onChange={(e) => onChange(e.target.value)} onBlur={() => { if (!value.trim()) { setOther(false); if (all) onChange(all); } }} />
  );
}

export function PriceCalc({ cost, onChange, perBox, onPerBox, boxSizes, unit, cap }: {
  cost: string;                      // one BOX, VAT included
  onChange: (cost: string) => void;
  perBox: string;                    // typed units per box; "" = autoPerBox
  onPerBox: (perBox: string) => void;
  boxSizes: number[];                // read from the packaging (boxOptions): one = used, several = offered
  unit: string;                      // the selling unit, "viên"
  cap: number | null;                // "DAV declared" recorded in the drug's price source
}) {
  const autoPerBox = boxSizes.length === 1 ? boxSizes[0] : 0;
  const unitCost = unitCostOf(cost, perBox, autoPerBox);
  const r = finalPrice(unitCost ? String(unitCost) : "", cap);
  const u = unit || "đơn vị";
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex gap-2">
        <label className="min-w-0 flex-1 text-xs font-medium text-slate-600">Giá mua 1 hộp, đã gồm VAT
          <span className="relative mt-1 block">
            <input className={`${field} pr-7`} inputMode="numeric" placeholder="381.390" value={grouped(cost)}
              onChange={(e) => onChange(digits(e.target.value))} />
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm text-slate-400">đ</span>
          </span>
        </label>
        <label className="w-28 text-xs font-medium text-slate-600">Số {u} / hộp
          <span className="mt-1 block">
            <PerBoxField className={field} value={perBox} onChange={onPerBox} sizes={boxSizes} unit={unit} label={`Số ${u} / hộp`} />
          </span>
        </label>
      </div>
      {Number(cost) > 0 && !(Number(perBox) || autoPerBox) && <p className="text-xs text-amber-800">{boxSizes.length > 1 ? "Chọn" : "Gõ"} số {u} trong 1 hộp để tính giá 1 {u}.</p>}
      <div aria-live="polite" className="rounded-md bg-slate-50 px-3 py-2.5">
        <p className="flex items-center gap-1 text-xs text-slate-600">
          Giá bán cho khách, 1 {u} <TierCard markup={r?.markup ?? null} />
        </p>
        {r
          ? <p className="text-2xl font-semibold tabular-nums text-slate-900">{vnd(r.price)}</p>
          : <p className="mt-0.5 text-sm text-slate-500">Nhập giá mua 1 hộp để tính.</p>}
        {r && <p className="mt-0.5 text-xs text-slate-500">Giá mua 1 {u}: {vnd(unitCost)} (gồm VAT)</p>}
        {r?.capped && <p className="mt-1 text-xs text-slate-600">Theo giá kê khai DAV của thuốc này.</p>}
      </div>
    </div>
  );
}
