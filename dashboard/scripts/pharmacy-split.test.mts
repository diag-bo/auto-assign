// npx tsx scripts/pharmacy-split.test.mts
import assert from "node:assert/strict";
import { splitLines } from "../src/lib/kiot-bot";
import { kindsByCode, saleKind, splitPayments } from "../src/lib/pharmacy-split";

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
assert.equal(saleKind(P("A", "", "Thuốc bổ")), "unknown");
assert.equal(saleKind(P("A", "", "")), "unknown");

// Loại picked in Thuốc mới wins; the latest batch wins over an earlier one.
const kinds = kindsByCode(
  [P("LIPAN-001", "VD-12345-20", "Thuốc"), P("BLACK-001", "", "Thuốc bổ"), P("GLOVE-001", "", "Dụng cụ y tế"), P("OLD-001", "", "Thuốc bổ"), P("FIX-001", "VD-1-20", "Thuốc")],
  [
    { rows: [{ code: "black-001 ", kind: "tpcn" }, { code: "FIX-001", kind: "tpcn" }, null] },
    { rows: "not rows" },
    { rows: [{ code: "FIX-001", kind: "drug" }] },
  ]
);
assert.deepEqual([...kinds], [["LIPAN-001", "drug"], ["BLACK-001", "nonDrug"], ["GLOVE-001", "nonDrug"], ["OLD-001", "unknown"], ["FIX-001", "drug"]]);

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
assert.deepEqual(s, { drug: 160_033, nonDrug: 30_067, unknown: 12_000 });
assert.equal(s.drug + s.nonDrug + s.unknown, pay.reduce((n, p) => n + p.total, 0));
// What the message shows: both always, unclassified only with money in it.
assert.deepEqual(splitLines({ drug: 1_000_000, nonDrug: 0, unknown: 0 }), ["   💊 Thuốc: 1.000.000đ (100%)", "   🌿 Không phải thuốc: 0đ (0%)"]);
assert.deepEqual(splitLines({ drug: 0, nonDrug: 0, unknown: 0 }), ["   💊 Thuốc: 0đ", "   🌿 Không phải thuốc: 0đ"]);
assert.equal(splitLines(s).length, 3);
console.log("ok");
