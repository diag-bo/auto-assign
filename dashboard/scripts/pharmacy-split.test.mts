// npx tsx scripts/pharmacy-split.test.mts
import assert from "node:assert/strict";
import { deltaLine, revenueDelta, splitLines, statsLines } from "../src/lib/kiot-bot";
import { itemsOf, kindsByCode, saleKind, splitPayments } from "../src/lib/pharmacy-split";

const P = (code: string, regNo: string, category: string) => ({ code, regNo, category });

// The number decides before the group does.
assert.equal(saleKind(P("A", "893110001224", "Dụng cụ y tế")), "drug");
assert.equal(saleKind(P("A", "VN-9352-05, VN-9794-10", "Thuốc bổ")), "drug");
assert.equal(saleKind(P("A", "123/2024/ĐKSP", "Thuốc")), "nonDrug");
assert.equal(saleKind(P("A", "220000123/PCBB-HN", "Thuốc")), "nonDrug");
// No usable number: only a group whose name settles it.
assert.equal(saleKind(P("A", "", "Thuốc")), "drug");
assert.equal(saleKind(P("A", "", "Thực phẩm chức năng")), "nonDrug");
assert.equal(saleKind(P("A", "TCCS 01:2020", "Bông Băng")), "nonDrug");
assert.equal(saleKind(P("A", "", "Thuốc bổ")), "nonDrug");
assert.equal(saleKind(P("A", "", "")), "nonDrug");

// Loại picked in Thuốc mới wins; the latest batch wins over an earlier one.
const kinds = kindsByCode(
  [P("LIPAN-001", "VD-12345-20", "Thuốc"), P("BLACK-001", "", "Thuốc bổ"), P("GLOVE-001", "", "Dụng cụ y tế"), P("OLD-001", "", "Thuốc bổ"), P("FIX-001", "VD-1-20", "Thuốc")],
  [
    { rows: [{ code: "black-001 ", kind: "tpcn" }, { code: "FIX-001", kind: "tpcn" }, null] },
    { rows: "not rows" },
    { rows: [{ code: "FIX-001", kind: "drug" }] },
  ]
);
assert.deepEqual([...kinds], [["LIPAN-001", "drug"], ["BLACK-001", "nonDrug"], ["GLOVE-001", "nonDrug"], ["OLD-001", "nonDrug"], ["FIX-001", "drug"]]);

// Payments are shared by item value and always add up.
const pay = [
  { orderCode: "1", total: 100_000 }, // all drug
  { orderCode: "2", total: 90_000 },  // 300k drug + 150k non-drug, discounted to 90k
  { orderCode: "3", total: 100 },     // three equal parts: the remainder is kept
  { orderCode: "4", total: 5_000 },   // no items found
  { orderCode: "5", total: 7_000 },   // product no longer in KiotViet
  { orderCode: "6", total: 0 },
];
const s = splitPayments(pay, new Map([
  ["1", [{ code: "lipan-001", amount: 50_000 }]],
  ["2", [{ code: "LIPAN-001", amount: 300_000 }, { code: "BLACK-001", amount: 150_000 }]],
  ["3", [{ code: "LIPAN-001", amount: 1 }, { code: "BLACK-001", amount: 1 }, { code: "GLOVE-001", amount: 1 }]],
  ["5", [{ code: "GONE-001", amount: 7_000 }]],
  ["6", [{ code: "LIPAN-001", amount: 1 }]],
]), kinds);
assert.deepEqual(s, { drug: 160_033, nonDrug: 42_067 });
assert.equal(s.drug + s.nonDrug, pay.reduce((n, p) => n + p.total, 0));
// What the message shows: two lines, always.
assert.deepEqual(splitLines({ drug: 1_000_000, nonDrug: 0 }), ["   💊 Thuốc: 1.000.000đ (100%)", "   🌿 TPCN/TBYT: 0đ (0%)"]);
assert.deepEqual(splitLines({ drug: 0, nonDrug: 0 }), ["   💊 Thuốc: 0đ", "   🌿 TPCN/TBYT: 0đ"]);
assert.equal(splitLines(s).length, 2);

// Labcenter's one-order answer.
assert.deepEqual(itemsOf({ data: { order_product_details: [
  { pharmacy_sku: "CLOPI-001", quantity: 30, price: 4554, total: 136620, deleted_at: null },
  { pharmacy_sku: "EZECE-001", quantity: 30, price: 6399, total: 191970, deleted_at: "2026-12-22T03:16:02Z" },
] } }), [{ code: "CLOPI-001", amount: 136620 }]);
assert.throws(() => itemsOf({ meta: { code: "resource_not_found" } }));

// The whole message, with and without a split.
const month = { orders: 9, revenue: 4_000_000 };
const drugOnly = { drug: 900_000, nonDrug: 100_000 };
assert.equal(statsLines("Doanh thu hôm nay", { orders: 2, revenue: 1_000_000 }, null, month, { day: drugOnly, month: { drug: 4_000_000, nonDrug: 0 } }), [
  "📊 **Doanh thu hôm nay**", "🧾 Số đơn: **2**", "💰 Doanh thu: **1.000.000đ**",
  "   💊 Thuốc: 900.000đ (90%)", "   🌿 TPCN/TBYT: 100.000đ (10%)",
  "📈 Trung bình/đơn: 500.000đ", "🗓 Luỹ kế tháng: **4.000.000đ** (9 đơn)",
  "   💊 Thuốc: 4.000.000đ (100%)", "   🌿 TPCN/TBYT: 0đ (0%)",
].join("\n"));
assert.match(statsLines("x", { orders: 2, revenue: 1_000_000 }, null, month, null), /1\.000\.000đ\*\*\n {3}⚠️ Chưa tách được/);
// The comparison: one wording for the message and for /pharmacy → Doanh thu.
assert.deepEqual(revenueDelta(1_125_000, 1_000_000), { dir: "up", text: "+12,5%" });
assert.deepEqual(revenueDelta(500_000, 1_000_000), { dir: "down", text: "-50%" });
assert.deepEqual(revenueDelta(1_000_000, 1_000_000), { dir: "flat", text: "không đổi" });
assert.deepEqual(revenueDelta(20_000_000, 1_000_000), { dir: "up", text: "gấp 20 lần" });
assert.deepEqual(revenueDelta(5, 0), { dir: "none", text: "—" });
assert.equal(revenueDelta(0, 0), null);
assert.equal(deltaLine(1_125_000, 1_000_000, "hôm qua"), "📈 So với hôm qua: {green}▲ +12,5%{/green}");
assert.equal(deltaLine(500_000, 1_000_000, "hôm qua"), "📉 So với hôm qua: {red}▼ -50%{/red}");
assert.equal(deltaLine(1, 1, "hôm qua"), "➖ So với hôm qua: không đổi");
assert.equal(deltaLine(5, 0, "hôm qua"), "📊 So với hôm qua: — (hôm qua chưa có doanh thu)");
assert.equal(deltaLine(0, 0, "hôm qua"), null);
console.log("ok");
