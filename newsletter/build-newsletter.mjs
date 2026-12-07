// Builds newsletter/sales-newsletter.html (preview, images by path) and
// newsletter/sales-newsletter.eml (Outlook opens it as an unsent draft, images inline).
// Usage: node build-newsletter.mjs <newsletter dir>
import fs from "fs";
import path from "path";

const dir = process.argv[2];
const URL = "https://diag-logistics.vercel.app/sales";
const SUBJECT = "[Sales] Diag Sales: tự tạo điểm lấy mẫu, đổi SĐT/địa chỉ, gửi KQ/VT và huỷ chuyến";

const C = { blue: "#2563eb", ink: "#1e293b", text: "#334155", mute: "#64748b", line: "#e2e8f0", bg: "#f1f5f9", warn: "#92400e" };
const font = "font-family:'Segoe UI',Arial,Helvetica,sans-serif;";

const h2 = (n, t) => `<tr><td style="padding:28px 32px 6px;${font}"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
  <td width="30" height="30" align="center" bgcolor="${C.blue}" style="width:30px;height:30px;border-radius:15px;background:${C.blue};color:#fff;font-weight:700;font-size:15px;${font}">${n}</td>
  <td style="padding-left:10px;font-size:19px;font-weight:700;color:${C.ink};${font}">${t}</td></tr></table></td></tr>`;
const p = (html) => `<tr><td style="padding:6px 32px;font-size:15px;line-height:23px;color:${C.text};${font}">${html}</td></tr>`;
// Font on the list and every item: Outlook desktop does not inherit it into lists.
const list = (tag, items) => `<tr><td style="padding:4px 32px;${font}"><${tag} style="margin:0 0 0 22px;padding:0;font-size:15px;line-height:23px;color:${C.text};${font}">${items.map((i) => `<li style="margin:4px 0;${font}">${i}</li>`).join("")}</${tag}></td></tr>`;
const steps = (items) => list("ol", items);
const bullets = (items) => list("ul", items);
const note = (html) => `<tr><td style="padding:10px 32px;${font}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
  <td bgcolor="#fffbeb" style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 14px;font-size:14px;line-height:21px;color:${C.warn};${font}">${html}</td></tr></table></td></tr>`;
// One screenshot per row, shown near its real size so the app's text stays readable on a phone.
const shot = (file, alt) => `<tr><td align="center" style="padding:14px 32px 6px;${font}">
  <img src="{{${file}}}" alt="${alt}" width="360" style="display:block;width:360px;max-width:100%;height:auto;border:1px solid ${C.line};border-radius:12px;"></td></tr>`;
const card = (title, items) => `<tr><td style="padding:6px 32px;${font}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
  <td bgcolor="${C.bg}" style="background:${C.bg};border-radius:12px;padding:12px 16px;${font}">
    <div style="font-size:15px;font-weight:700;color:${C.ink};padding-bottom:4px;${font}">${title}</div>
    <ol style="margin:0 0 0 20px;padding:0;font-size:15px;line-height:23px;color:${C.text};${font}">${items.map((i) => `<li style="margin:2px 0;${font}">${i}</li>`).join("")}</ol>
  </td></tr></table></td></tr>`;
// Colour on the cell, not the link: Outlook desktop drops a link's padding and background.
const button = `<tr><td align="center" style="padding:18px 32px 4px;${font}"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
  <td align="center" bgcolor="${C.blue}" style="background:${C.blue};border-radius:10px;padding:12px 28px;${font}">
    <a href="${URL}" style="color:#ffffff;text-decoration:none;font-weight:700;font-size:16px;${font}">Mở Diag Sales</a></td></tr></table>
  <div style="font-size:13px;color:${C.mute};padding-top:8px;${font}">${URL}</div></td></tr>`;
const b = (t) => `<b style="color:${C.ink};">${t}</b>`;
const q = (t) => `“${t}”`;

const body = `
<tr><td bgcolor="${C.blue}" style="background:${C.blue};padding:24px 32px;border-radius:16px 16px 0 0;${font}">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td><img src="{{00-icon.png}}" alt="Diag Sales" width="52" height="52" style="display:block;border-radius:12px;"></td>
    <td style="padding-left:14px;${font}">
      <div style="font-size:13px;color:#ffffff;${font}">Logistics gửi Nhân viên Sales</div>
      <div style="font-size:24px;font-weight:800;color:#ffffff;line-height:30px;${font}">Diag Sales</div>
    </td></tr></table>
</td></tr>
${p(`Chào các Nhân viên Sales,`)}
${p(`Bên Logistics vừa làm xong trang Diag Sales để Team Sales tự làm mấy việc trước giờ phải nhắn Điều phối: tạo điểm lấy mẫu cho khách mới, đổi số điện thoại hoặc địa chỉ, gửi kết quả / vật tư (KQ/VT) từ PSC cho khách, và huỷ chuyến chưa lấy mẫu.`)}
${p(`Trang này để Team Sales làm cho nhanh, không bắt buộc. Nhắn nhóm Zalo Điều phối như cũ vẫn được. Em gửi hướng dẫn ngắn bên dưới, Team Sales lưu mail lại để xem khi cần.`)}
${button}

${h2(1, "Đăng nhập")}
${bullets([
  `Dùng luôn email và mật khẩu Sapoche (Labcenter) của mình, không cần tạo tài khoản mới.`,
  `Trang chỉ hiện khách do mình phụ trách hoặc giám sát trên Sapoche. Khách mới chuyển qua cho mình thì sáng hôm sau mới hiện.`,
])}
${shot("01-dang-nhap.png", "Màn hình đăng nhập")}

${h2(2, "Cài lên màn hình chính")}
${p(`Cài một lần, lần sau bấm biểu tượng là mở, khỏi tìm link.`)}
${card("iPhone", [`Mở link bằng Safari.`, `Bấm nút Chia sẻ (ô vuông có mũi tên lên).`, `Chọn ${q("Thêm vào MH chính")}, rồi bấm Thêm.`])}
${card("Android", [`Mở link bằng Chrome.`, `Bấm dấu ⋮ ở góc trên bên phải.`, `Chọn ${q("Thêm vào màn hình chính")} (có máy ghi ${q("Cài đặt ứng dụng")}), rồi bấm Thêm.`])}
${p(`Lần đầu mở từ màn hình chính thì đăng nhập lại một lần là được.`)}

${h2(3, "Tab “KH mới”: Onboarding Khách Hàng mới")}
${steps([
  `Tìm khách theo mã khách hàng (Client Code) hoặc tên.`,
  `Gõ địa chỉ rồi chọn đúng dòng trong danh sách gợi ý, để tài xế tới đúng chỗ.`,
  `Nhập số điện thoại người nhận mẫu, bấm ${b("Tạo địa điểm")}.`,
])}
${p(`Địa điểm tạo ở đây là có luôn bên Labcenter, không cần tạo lại.`)}
${shot("02-kh-moi.png", "Tab KH mới")}

${h2(4, "Đổi số điện thoại, địa chỉ")}
${steps([
  `Vào tab ${q("Cập Nhật SĐT & Địa Chỉ")}, tìm khách, chọn địa điểm cần sửa.`,
  `Sửa số điện thoại, hoặc gõ địa chỉ mới rồi chọn trong gợi ý. Chỉ đổi số thì để trống ô địa chỉ.`,
  `Sửa xong, nút bên dưới đổi thành ${b("Cập nhật")}, bấm là xong. Tài xế và Labcenter đều thấy thông tin mới.`,
])}
${shot("03-cap-nhat.png", "Tab Cập nhật SĐT và địa chỉ")}

${h2(5, "Gửi kết quả / vật tư cho khách")}
${steps([
  `Vào tab KQ/VT, ở ô ${q("KQ/VT đang ở PSC")} chọn PSC đang giữ đồ.`,
  `Tìm khách, gõ từ 3 chữ trở lên. Một lần gửi được cho nhiều khách.`,
  `Mỗi khách chọn Kết quả, Vật tư hoặc cả hai. Cần dặn tài xế gì thì ghi chú, có ảnh thì đính kèm.`,
  `Bấm ${b("Gửi … chuyến")}, hệ thống tự xếp tài xế.`,
])}
${p(`Không thấy khách trong danh sách thì chọn PSC D001, ở D001 có đủ khách của mình.`)}
${shot("04-kqvt-psc.png", "Chọn PSC")}
${shot("05-kqvt-gui.png", "Chọn khách và gửi")}
${note(`Ảnh đính kèm thì ai có link cũng xem được, nên đừng chụp giấy tờ có tên hay thông tin bệnh nhân.`)}

${h2(6, "Huỷ chuyến chưa lấy mẫu")}
${steps([
  `Tab Huỷ hiện các chuyến hôm nay của khách mình mà tài xế chưa đi lấy. Gõ tên hoặc mã khách để tìm cho nhanh.`,
  `Bấm ${b("Huỷ")} ở chuyến cần huỷ, chọn lý do, rồi bấm ${b("Xác nhận huỷ")}. Bấm nhầm thì bấm Thôi.`,
])}
${shot("07-huy-xac-nhan.png", "Huỷ chuyến")}
${p(`Chuyến tài xế đã bắt đầu đi, chuyến lịch cố định hay booking lấy mẫu tại nhà thì không có trong danh sách, Team Sales nhắn Điều phối huỷ giúp.`)}

<tr><td style="padding:24px 32px 0;${font}"><div style="border-top:1px solid ${C.line};font-size:0;line-height:0;">&nbsp;</div></td></tr>
${p(`Mỗi thay đổi Team Sales làm trên Diag Sales sẽ tự báo vào nhóm Điều phối kèm tên người làm, để bên em biết ai mà gọi lại khi cần hỏi thêm.`)}
${p(`Trang báo lỗi hay có gì chưa rõ thì Team Sales nhắn em hoặc nhóm Zalo Điều phối như bình thường.`)}
${p(`Link: <a href="${URL}" style="color:${C.blue};">${URL}</a>`)}
<tr><td style="padding:18px 32px 30px;font-size:15px;line-height:23px;color:${C.text};${font}">Cảm ơn Team Sales,<br><b style="color:${C.ink};">Nguyễn Thành Long</b><br>BO - Logistics</td></tr>`;

const html = (src) => `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${SUBJECT}</title></head>
<body style="margin:0;padding:0;background:${C.bg};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};"><tr><td align="center" style="padding:24px 12px;">
<!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px;background:#ffffff;border-radius:16px;">
${body.replace(/\{\{([^}]+)\}\}/g, (_, f) => src(f))}
</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;

// Only the images the email uses (06-huy.png stays on disk, no longer shown).
const used = new Set([...body.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1]));
const imgs = fs.readdirSync(path.join(dir, "img")).filter((f) => used.has(f)).sort();
fs.writeFileSync(path.join(dir, "sales-newsletter.html"), html((f) => `img/${f}`));
if (process.argv[3]) fs.writeFileSync(process.argv[3], html((f) => `data:image/png;base64,${fs.readFileSync(path.join(dir, "img", f)).toString("base64")}`));

// .eml: multipart/related, images by Content-ID. X-Unsent makes Outlook open it as a draft.
const boundary = "----=_DiagSales_" + Date.now();
const b64lines = (buf) => buf.toString("base64").replace(/.{76}/g, "$&\r\n");
const enc = (s) => `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`;
let eml = [
  "X-Unsent: 1",
  `Subject: ${enc(SUBJECT)}`,
  "To: ",
  "MIME-Version: 1.0",
  `Content-Type: multipart/related; boundary="${boundary}"; type="text/html"`,
  "",
  `--${boundary}`,
  "Content-Type: text/html; charset=UTF-8",
  "Content-Transfer-Encoding: base64",
  "",
  b64lines(Buffer.from(html((f) => `cid:${f}`))),
].join("\r\n");
for (const f of imgs) {
  eml += [
    "", `--${boundary}`,
    `Content-Type: image/png; name="${f}"`,
    "Content-Transfer-Encoding: base64",
    `Content-ID: <${f}>`,
    `Content-Disposition: inline; filename="${f}"`,
    "", b64lines(fs.readFileSync(path.join(dir, "img", f))),
  ].join("\r\n");
}
eml += `\r\n--${boundary}--\r\n`;
fs.writeFileSync(path.join(dir, "sales-newsletter.eml"), eml);
console.log("built", imgs.length, "images;", Math.round(eml.length / 1024), "KB eml");
