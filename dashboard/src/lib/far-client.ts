/**
 * A new client too far from every PSC is created but HELD: {inactive} in Cartrack and
 * Master, switched off in Labcenter (no bookings), until Logistics settles how to
 * collect there (supervisor, 2026-11-30, after 26378 Bàu Bàng).
 *
 * The line is straight-line km to the nearest PSC, the same figure Master Client Info
 * shows, so it costs no distance lookup. 25 is where the data breaks: on 2026-11-30 every
 * regularly served client was within 24.8 km; the next was 26378 at 30.7, then 47+
 * (Kiên Giang, Bình Phước, Lâm Đồng… by express).
 */
export const MAX_PSC_KM = 25;

export const isTooFar = (km: number | null | undefined): km is number => km != null && km > MAX_PSC_KM;

export const kmText = (km: number) => `${km.toFixed(1).replace(".", ",")} km`;

const pscLabel = (name: string) => name.replace(/^BRA\s*-\s*/i, "");

export interface FarFrom { km: number; psc: string }

/** What the rep sees once the location is in. Says "not active" only when that is true. */
export const farNotice = (f: FarFrom, held: boolean) =>
  `Đã ghi nhận địa điểm. Điểm này cách PSC gần nhất (${pscLabel(f.psc)}) ${kmText(f.km)} nên đang được Logistics Team xem xét để chọn phương án vận chuyển phù hợp.` +
  (held ? " Địa điểm tạm thời CHƯA hoạt động cho đến khi Logistics duyệt." : " Vui lòng chưa đặt chuyến cho đến khi Logistics duyệt.");

/** The alert's head, Zalo markdown. The 🚨 carries it too, should the colour not render. */
export const farAlert = (f: FarFrom, held: boolean) =>
  `🚨 {red}**QUÁ XA: cách ${pscLabel(f.psc)} (PSC gần nhất) ${kmText(f.km)}**{/red} (giới hạn ${MAX_PSC_KM} km, đường chim bay)\n` +
  (held
    ? "Đã tạo ở trạng thái NGỪNG HOẠT ĐỘNG, chờ Logistics duyệt phương án vận chuyển. Duyệt xong: Master Client Info → bật Trạng thái."
    : "{red}**CHƯA tắt được địa điểm này, khách có thể đã đặt được chuyến**{/red}. Tắt tay ở Master Client Info (và Labcenter).");

/** Typed text must not be read as Zalo markup inside a markdown message. */
export const plainForZalo = (s: string) => s.replace(/[*~`{}]/g, "");

/**
 * Switch a just-created location off through the same on/off switch Master Client Info
 * uses (both systems read back). The Labcenter link is stored FIRST: the metadata sync
 * links active locations only, and an unlinked one switched back on would come back in
 * Cartrack but stay off in Labcenter. Throws when either side did not take it.
 */
export async function holdFarClient(customerId: string, lc: { location_id?: number; drop_id?: string } | null): Promise<void> {
  const [{ syncCartrackClient }, { editClient }, { sbPatch }] = await Promise.all([
    import("./master-sync"), import("./master-profile"), import("./supabase-rest"),
  ]);
  await syncCartrackClient(customerId);
  if (lc?.location_id) {
    await sbPatch("master_clients", `customer_id=eq.${customerId}`, {
      labcenter_location_id: lc.location_id, default_dropoff_id: lc.drop_id ?? null, eta_minutes: 60,
    });
  }
  await editClient(customerId, { is_active: false });
}
