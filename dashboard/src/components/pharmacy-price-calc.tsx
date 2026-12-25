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

const field = "h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm tabular-nums outline-none placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/30";

/** The Nghị định 163 tiers, on hover or focus of the ⓘ (tap pins it on a phone).
 *  With `children` the price itself is the trigger, and `cost` (one unit's buying
 *  price, VAT included) adds this price's own sum above the table. */
export function TierCard({ markup, cost, children }: { markup: number | null; cost?: number; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const id = useId();
  return (
    <HoverCard.Root open={open || pinned} onOpenChange={(o) => { if (!pinned) setOpen(o); }} openDelay={120} closeDelay={120}>
      <HoverCard.Trigger asChild>
        {children ? (
          <button type="button" aria-describedby={open || pinned ? id : undefined} onClick={() => setPinned((p) => !p)}
            className="cursor-help rounded underline decoration-slate-400 decoration-dotted underline-offset-4 outline-none hover:decoration-slate-700 focus-visible:ring-2 focus-visible:ring-sky-500/40">
            {children}
          </button>
        ) : (
          <button type="button" aria-label="Quy tắc thặng số, Nghị định 163/2025" aria-describedby={open || pinned ? id : undefined}
            onClick={() => setPinned((p) => !p)}
            className="inline-flex size-6 items-center justify-center rounded-full text-slate-500 outline-none hover:bg-slate-100 hover:text-slate-800 focus-visible:ring-2 focus-visible:ring-sky-500/40">
            <Info aria-hidden="true" className="size-4" />
          </button>
        )}
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content id={id} role="tooltip" side="bottom" align="start" sideOffset={6} collisionPadding={12}
          onPointerDownOutside={() => setPinned(false)} onEscapeKeyDown={() => setPinned(false)}
          className="z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-lg bg-white p-3 text-xs text-slate-700 shadow-lg shadow-slate-900/15 outline outline-1 outline-slate-200">
          <p className="font-semibold text-slate-900">Thặng số bán lẻ tối đa, Nghị định 163/2025</p>
          <p className="mt-1">Giá bán ≤ giá mua 1 đơn vị đã gồm VAT × (1 + thặng số), làm tròn xuống đến đồng, và không cao hơn giá kê khai trên DAV.</p>
          {cost && markup != null ? (
            <p className="mt-2 rounded bg-sky-50 px-2 py-1 font-medium tabular-nums text-sky-900">
              {vnd(cost)} × (1 + {pct(markup)}) = {vnd(maxRetailPrice(cost)?.walkin ?? 0)}
            </p>
          ) : null}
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

/** "Số đv / hộp": the units in the box. Read from the Quy cách and SHOWN as the
 *  value (not a grey placeholder that reads as empty); typing overrides it, clearing
 *  goes back to the reading. Choosing between DAV's boxes happens in Quy cách only
 *  (design review, 2026-12-09: one choice, asked once). */
export function PerBoxField({ value, onChange, auto, pending, className, disabled, label, onPaste }: {
  value: string; onChange: (v: string) => void; auto: number; pending: boolean;
  className: string; disabled?: boolean; label: string; onPaste?: (e: ClipboardEvent<HTMLElement>) => void;
}) {
  return (
    <input className={`${className} text-right tabular-nums`} inputMode="numeric" disabled={disabled} aria-label={label} onPaste={onPaste}
      value={value || (auto ? String(auto) : "")} placeholder={pending ? "← hộp" : "?"}
      title={pending ? "Chọn hộp ở Quy cách trước." : auto && !value ? "Đọc từ quy cách. Gõ số khác để sửa." : undefined}
      onChange={(e) => { const v = digits(e.target.value); onChange(v === String(auto) ? "" : v); }} />
  );
}

/** "Quy cách": when DAV's packaging names several boxes, a PICK LIST of them (user,
 *  2026-12-09) — picking one makes it the Quy cách sent to KiotViet and the ERP
 *  file, and fixes the units per box. `all` is DAV's full text, kept so a person can
 *  pick again; "Khác…" types a box DAV does not name. One box or none: a text box. */
const OTHER = "__other";
export function PackField({ all, value, onChange, className, disabled, label, onPaste }: {
  all: string; value: string; onChange: (v: string) => void;
  className: string; disabled?: boolean; label: string; onPaste?: (e: ClipboardEvent<HTMLElement>) => void;
}) {
  const [other, setOther] = useState(false);
  const opts = packOptions(all);
  const picked = opts.some((o) => o.label === value);
  if (opts.length > 1 && !other && (picked || value === all || value === "")) {
    return (
      <select className={`${className} ${picked ? "" : "border-amber-400 bg-amber-50 text-amber-900"}`} value={picked ? value : ""}
        disabled={disabled} aria-label={label} aria-invalid={!picked} onPaste={onPaste} title={`DAV ghi: ${all}`}
        onChange={(e) => { if (e.target.value === OTHER) { setOther(true); onChange(""); } else onChange(e.target.value || all); }}>
        <option value="">Chọn hộp ({opts.length} loại)</option>
        {opts.map((o) => <option key={o.label} value={o.label}>{o.label} · {o.n}</option>)}
        <option value={OTHER}>Khác…</option>
      </select>
    );
  }
  const back = () => { setOther(false); onChange(all); };
  return (
    <span className="flex gap-0.5">
      <input className={`${className} min-w-0`} value={value} disabled={disabled} aria-label={label} onPaste={onPaste} autoFocus={other && value === ""}
        onChange={(e) => onChange(e.target.value)} onBlur={() => { if (!value.trim() && all) back(); }} />
      {opts.length > 1 && !disabled && (
        <button type="button" onClick={back} title="Chọn lại từ các hộp DAV ghi" aria-label={`Chọn lại ${label}`}
          className="shrink-0 rounded border border-slate-300 px-1.5 text-xs text-slate-600 hover:bg-slate-50">↺</button>
      )}
    </span>
  );
}

/** A box still to pick: DAV names several and the Quy cách is still its full text. */
export const packPending = (all: string, value: string) => packOptions(all).length > 1 && (value === all || value.trim() === "");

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
            <PerBoxField className={field} value={perBox} onChange={onPerBox} auto={autoPerBox} pending={boxSizes.length > 1} label={`Số ${u} / hộp`} />
          </span>
        </label>
      </div>
      {Number(cost) > 0 && !(Number(perBox) || autoPerBox) && <p className="text-xs text-amber-800">{boxSizes.length > 1 ? "Chọn hộp ở Quy cách" : `Gõ số ${u} trong 1 hộp`} để tính giá 1 {u}.</p>}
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
