/** Who receives samples at D001: the recipient typed into the Grab/Be app when a trip is
 *  sent to the lab (/qr Grab dialog, the dashboard's "Gửi qua Grab" form). Hand-kept: change
 *  here when the people or their days change. days: 0 = Sunday … 6 = Saturday; hours in
 *  VN time, end exclusive. */
export const D001_RECEIVERS = [
  { name: "Tú", phone: "0703977160", hours: ["T2 → T7: 6:00–15:00"], slots: [{ days: [1, 2, 3, 4, 5, 6], from: 6, to: 15 }] },
  { name: "chị Hoa", phone: "0908066033", hours: ["T2, T4, T6: 15:00–21:00"], slots: [{ days: [1, 3, 5], from: 15, to: 21 }] },
  { name: "Phát", phone: "0908064890", hours: ["T3, T5, T7: 15:00–21:00", "CN: 7:00–15:00"],
    slots: [{ days: [2, 4, 6], from: 15, to: 21 }, { days: [0], from: 7, to: 15 }] },
];
export type D001Receiver = (typeof D001_RECEIVERS)[number];

export const onDutyAt = (r: D001Receiver, now: { day: number; hour: number }) =>
  r.slots.some((x) => x.days.includes(now.day) && now.hour >= x.from && now.hour < x.to);

/** The receiver on duty now, or undefined outside every shift. */
export function d001OnDuty(at: Date = new Date()): D001Receiver | undefined {
  const vn = new Date(at.getTime() + 7 * 3_600_000);
  const now = { day: vn.getUTCDay(), hour: vn.getUTCHours() + vn.getUTCMinutes() / 60 };
  return D001_RECEIVERS.find((r) => onDutyAt(r, now));
}
