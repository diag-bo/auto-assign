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
  const regNo = d.regNo.trim();
  const country = countryCode(d.country);
  const drugGroup = regNo ? "1" : "";          // 1 = Hóa dược, what the registry pick sent
  const prescription = d.prescription ? 1 : 0;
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
    ProductFormulas: [], Name: d.name.trim(), MedicineCode: regNo, RegistrationNo: regNo,
    ActiveElement: d.ingredient.trim(), Content: d.strength.trim(),
    GlobalManufacturerName: d.manufacturer.trim(), GlobalManufacturerCountryName: d.country.trim(),
    ManufacturerId: null, GlobalManufacturerId: null, ListPriceBookDetail: [], ProductFormulasOld: [],
    ProductImages: [], DrugCode: regNo, DrugUnit: "", ManufacturerCode: "", CountryCode: country,
    DrugGroupCode: drugGroup, PrescriptionStatus: prescription, PackagingSpecifications: d.packaging.trim(), Routes: [],
  };
  return [
    ["ListBranchsSelected", "[]"],
    ["isAddFromOtherForm", "false"],
    ["ListProductsString", JSON.stringify([product])],
    ["CloneProductId", "0"],
    ["DeletedImageId", ""],
    ["ProductImageSuggestUrl", ""],
    ["IsRetailerMedicine", "false"],
    ["DrugCode", regNo],
    ["DrugUnit", ""],
    ["PackagingSpecifications", d.packaging.trim()],
    ["ManufacturerCode", ""],
    ["CountryCode", country],
    ["DrugGroupCode", drugGroup],
    ["PrescriptionStatus", String(prescription)],
    ["Routes", "[]"],
    ["IsUpdateAllSystem", "true"],
    ["BranchForProductCostss", "[]"],
  ];
}
