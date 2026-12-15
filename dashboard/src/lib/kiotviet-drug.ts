// ── Creating a drug in KiotViet from /pharmacy ──────────────────────────────
// KiotViet's own "+ Tạo mới > Thuốc" form saves through POST
// api-man1.kiotviet.vn/api/products/addmany?apiversion=5 as multipart form data:
// one JSON product inside ListProductsString plus a few drug fields repeated as
// their own parts. The layout below is the one the web app sent on 2026-12-08
// (captured from the browser's Payload tab), with our values put in. Internal and
// undocumented: when KiotViet changes its app this can break, and the route says
// so rather than guessing.
//
// Pure: builds the parts, sends nothing. The call lives in kiotviet.ts.

/** The "Thuốc" product group (Nhóm hàng) of nhathuocdiag, as the form sent it. */
export const DRUG_CATEGORY_ID = Number(process.env.KIOTVIET_DRUG_CATEGORY_ID ?? 1148567);

export interface NewKiotDrug {
  code: string;           // LYPST-003; "" lets KiotViet number it
  name: string;           // Tên thuốc
  unit: string;           // Đơn vị tính cơ bản: "viên" → sent as "Viên"
  basePrice: number;      // Giá bán, VAT included, đồng
  regNo: string;          // Số đăng ký (also KiotViet's Mã thuốc)
  ingredient: string;     // Hoạt chất
  strength: string;       // Hàm lượng
  packaging: string;      // Quy cách đóng gói
  manufacturer: string;   // Hãng sản xuất
  country: string;        // Nước sản xuất, as DAV writes it
  prescription: boolean;  // Thuốc kê đơn
  dosageForm?: string;    // DAV's Dạng bào chế: "Viên nén bao phim" → route Uống
}

/** KiotViet's own id for the route "Uống" (GlobalRoaId), read off its edit form's
 *  save on 2026-12-15. The only route id we know; any other route is left blank. */
export const ORAL_ROA_ID = 13;
/** KiotViet's GlobalManufacturerCountryId for Việt Nam, same capture. Others unknown:
 *  the country NAME still goes, and the form shows it. */
const VN_COUNTRY_ID = 15;

/** "Uống" when DAV's dosage form is plainly swallowed, "" otherwise (injections,
 *  drops, creams, suppositories, lozenges are left for a person to pick). */
export function oralRoute(dosageForm: string | undefined): string {
  const f = plain(dosageForm ?? "");
  if (!f) return "";
  if (/tiem|nho |nho$|dat|boi|xit|hit|dung ngoai|am dao|truc trang|mat|mui|tai|ngam|dan|kem|gel|mo |mo$|thuoc mo|khi dung|truyen/.test(f)) return "";
  return /vien|nang|uong|siro|si ro|com|goi|bot pha|hon dich|dung dich uong|tra/.test(f) ? "Uống" : "";
}

// DAV writes the country in English or Vietnamese; KiotViet wants a 2-letter code
// beside the name. Unknown countries go without the code (the name still goes).
const COUNTRY: Record<string, string> = {
  "viet nam": "VN", vietnam: "VN", india: "IN", "an do": "IN", korea: "KR", "han quoc": "KR",
  "korea, republic of": "KR", "republic of korea": "KR", france: "FR", phap: "FR", germany: "DE", duc: "DE",
  greece: "GR", "hy lap": "GR", taiwan: "TW", "taiwan (province of china)": "TW", "dai loan": "TW",
  china: "CN", "trung quoc": "CN", japan: "JP", "nhat ban": "JP", "united states": "US", usa: "US", my: "US",
  "united kingdom": "GB", uk: "GB", anh: "GB", italy: "IT", y: "IT", spain: "ES", "tay ban nha": "ES",
  thailand: "TH", "thai lan": "TH", pakistan: "PK", bangladesh: "BD", indonesia: "ID", malaysia: "MY",
  singapore: "SG", australia: "AU", uc: "AU", switzerland: "CH", "thuy si": "CH", "thuy sy": "CH",
  belgium: "BE", bi: "BE", poland: "PL", "ba lan": "PL", hungary: "HU", cyprus: "CY", sip: "CY",
  portugal: "PT", "bo dao nha": "PT", austria: "AT", ao: "AT", netherlands: "NL", "ha lan": "NL",
  sweden: "SE", "thuy dien": "SE", denmark: "DK", "dan mach": "DK", ireland: "IE", slovenia: "SI",
  "czech republic": "CZ", czechia: "CZ", sec: "CZ", turkey: "TR", "tho nhi ky": "TR", argentina: "AR",
  canada: "CA", russia: "RU", nga: "RU", bulgaria: "BG", romania: "RO", egypt: "EG", "ai cap": "EG",
  jordan: "JO", philippines: "PH", "sri lanka": "LK", croatia: "HR", latvia: "LV", lithuania: "LT",
  mexico: "MX", brazil: "BR", israel: "IL", slovakia: "SK", finland: "FI", "phan lan": "FI",
  norway: "NO", "na uy": "NO", "new zealand": "NZ", "south africa": "ZA", "nam phi": "ZA",
};

const plain = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/\s+/g, " ").trim();

export const countryCode = (country: string) => COUNTRY[plain(country)] ?? "";

const capitalized = (s: string) => (s ? s[0].toLocaleUpperCase("vi-VN") + s.slice(1) : s);

/** Why the drug cannot be sent, or "" when it can. */
export function newDrugProblem(d: NewKiotDrug): string {
  if (!d.name.trim()) return "Thiếu tên thuốc";
  if (!d.unit.trim()) return "Thiếu đơn vị tính";
  if (!(Number.isSafeInteger(d.basePrice) && d.basePrice > 0)) return "Giá bán phải là số đồng lớn hơn 0";
  if (d.code && !/^[A-Z0-9-]{3,30}$/.test(d.code)) return "Mã hàng chỉ gồm chữ in hoa, số và dấu -";
  return "";
}

/** The multipart parts of KiotViet's addmany call, in the order the web app sends them. */
export function addManyParts(d: NewKiotDrug, retailerId: number): [string, string][] {
  // Sent the way KiotViet's own edit form saves a drug that is NOT linked to its
  // national catalogue (captured 2026-12-15): IsMedicineProduct on, the SĐK in
  // RegistrationNo only. The 2026-12-08 layout put the SĐK in MedicineCode and
  // DrugCode too, as a catalogue pick does; for a number KiotViet's catalogue does
  // not know, it then dropped the whole drug block (batch 1, 14/12: no SĐK, hoạt
  // chất, hàm lượng on all 7 products).
  const regNo = d.regNo.trim();
  const country = countryCode(d.country);
  const prescription = d.prescription ? 1 : 0;
  const route = oralRoute(d.dosageForm);
  const packaging = d.packaging.trim();
  const product = {
    Id: 0, ProductType: 2, CategoryId: DRUG_CATEGORY_ID, CategoryName: "", isActive: false, VariantCount: 0,
    AllowsSale: true, isDeleted: false, Code: d.code, BasePrice: d.basePrice, Cost: 0, LatestPurchasePrice: 0,
    OnHand: 0, OnOrder: 0, OnHandCompareMin: 0, OnHandCompareMax: 0, CompareOnHand: 0, CompareCost: 0,
    CompareBasePrice: 0, CompareCode: "", CompareBarcode: "", CompareUnit: "", CompareMinQuantity: 0,
    CompareMaxQuantity: 0, CompareCategoryId: 0, Reserved: 0, ActualReserved: 0, MinQuantity: 0,
    MaxQuantity: 999999999, CustomId: 0, CustomValue: 0, MasterProductId: 0, Unit: capitalized(d.unit.trim()),
    ConversionValue: 1, OrderTemplate: "", IsLotSerialControl: false, IsRewardPoint: false, FormulaCount: 0,
    Barcode: "", PageSize: 0, IsBatchExpireControl: true, Type4: 2, oldBaseUnit: "", Description: "",
    GenuineGuarantees: [], StoreGuarantees: [],
    RepeatGuarantee: { Uuid: -1, TimeType: 2, ProductId: 0, RetailerId: retailerId, Description: "Toàn bộ sản phẩm" },
    ProductFormulas: [], Name: d.name.trim(), IsMedicineProduct: true, RegistrationNo: regNo,
    ActiveElement: d.ingredient.trim(), Content: d.strength.trim(), PackagingSize: packaging,
    GlobalRoaId: route ? ORAL_ROA_ID : null, RetailerRoaId: null, RouteOfAdministration: route,
    GlobalManufacturerName: d.manufacturer.trim(), GlobalManufacturerCountryName: d.country.trim(),
    GlobalManufacturerCountryId: country === "VN" ? VN_COUNTRY_ID : null,
    ManufacturerId: null, GlobalManufacturerId: null, ListPriceBookDetail: [], ProductFormulasOld: [],
    ProductImages: [], DrugCode: "", DrugUnit: "", ManufacturerCode: "", CountryCode: country,
    DrugGroupCode: "", PrescriptionStatus: prescription, PackagingSpecifications: packaging, Routes: [],
  };
  return [
    ["ListBranchsSelected", "[]"],
    ["isAddFromOtherForm", "false"],
    ["ListProductsString", JSON.stringify([product])],
    ["CloneProductId", "0"],
    ["DeletedImageId", ""],
    ["ProductImageSuggestUrl", ""],
    ["IsRetailerMedicine", "false"],
    ["DrugCode", ""],
    ["DrugUnit", ""],
    ["PackagingSpecifications", packaging],
    ["ManufacturerCode", ""],
    ["CountryCode", country],
    ["DrugGroupCode", ""],
    ["PrescriptionStatus", String(prescription)],
    ["Routes", "[]"],
    ["IsUpdateAllSystem", "true"],
    ["BranchForProductCostss", "[]"],
  ];
}
