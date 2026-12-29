#!/usr/bin/env bash
# bash scripts/grab-phone/match.test.sh — the phone must pick the right address or none.
# The rows are what Grab really answered on 2026-12-28.
cd "$(dirname "$0")" || exit 1; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; bad=0
rows() { printf '%s\n' "$@" | sed 's/ | /\t/' | sed -f ascii.sed; }
check() { # what, wanted, name, address, has_gps
  got=$(awk -v name="$3" -v address="$(printf %s "$4" | sed -f ascii.sed)" -v has_gps="$5" -f match.awk "$T/near" "$T/found")
  case "$got" in $2) ;; *) echo "FAIL $1: wanted $2, got $got"; bad=1 ;; esac; }
# The places around the point are tried first (near = found): the exact address there is taken,
# a neighbour never is.
rows '414-420 Cao Thang St. | 414-420 Cao Thắng, P.Hòa Hưng, TP.Hồ Chí Minh, 70000, Vietnam' > "$T/near"; cp "$T/near" "$T/found"
check "exact address at the point" 1 D001 '414 - 420 Cao Thắng, Phường 12, Quận 10, Thành phố Hồ Chí Minh' 1
rows '509 CMT8 | 509 Cách Mạng Tháng 8, P.Thủ Dầu Một, TP.Hồ Chí Minh, 75000, Vietnam' '487 CMT8 | 487 Cách Mạng Tháng 8, P.Thủ Dầu Một, TP.Hồ Chí Minh, 75000, Vietnam' > "$T/near"; cp "$T/near" "$T/found"
check "only neighbours at the point" 'NO*' D014 '495 Cách Mạng Tháng 8, Phú Cường, Thủ Dầu Một' 1
LHP='175A đường Lê Hồng Phong, Khu phố 5, phường Phú Lợi, Bình Dương'
rows 'Genovet Veterinary JSC | 175 Lê Hồng Phong, P.Phú Lợi, TP.Hồ Chí Minh, 75000, Vietnam' 'Thẩm Mỹ Ô Tô V7 Đường Lê Hồng Phong | Lê Hồng Phong, P.Phú Lợi, TP.Hồ Chí Minh, 75000, Vietnam' > "$T/near"
rows '175A Le Hong Phong St. | 175A Lê Hồng Phong, P.Chợ Quán, TP.Hồ Chí Minh, 70000, Vietnam' 'Genovet Veterinary JSC | 175 Lê Hồng Phong, P.Phú Lợi, TP.Hồ Chí Minh, 75000, Vietnam' 'MASTER LOCK | 175A Lê Hồng Phong, P. Phú Hoà, TP. Thủ Dầu Một, P.Phú Lợi, TP.Hồ Chí Minh, 75000, Vietnam' > "$T/found"
[ "$(awk -v query=1 -v address="$(printf %s "$LHP" | sed -f ascii.sed)" -f match.awk "$T/near")" = "175a le hong phong, phu loi" ] || { echo "FAIL what to type"; bad=1; }
check "175A in Phú Lợi, not Quận 5 and not 175" 3 KHACH "$LHP" 1
check "without GPS the ward in our address decides" 3 KHACH "$LHP" 0
check "no ward and no GPS: do not guess" "NO*khu vuc khac" X "175A Lê Hồng Phong" 0
head -2 "$T/found" > "$T/f2"; mv "$T/f2" "$T/found"
check "right number, wrong district" "NO*khu vuc khac" KHACH "$LHP" 1
check "a neighbour is not the address" "NO*so nha nay" KHACH "177 Lê Hồng Phong, Phú Lợi" 1
rows '509 Cach Mang Thang 8 St. | 509 Cách Mạng Tháng 8, P.Thủ Dầu Một, TP.Hồ Chí Minh, 75000, Vietnam' > "$T/near"
rows '495 Cach Mang Thang 8 St. | 495 Cách Mạng Tháng 8, P.Hòa Hưng, TP.Hồ Chí Minh, 70000, Vietnam' '495 Cach Mang Thang 8 St. | 495 Cách Mạng Tháng 8, P.Trấn Biên, TP.Đồng Nai, 76000, Vietnam' '495 Cach Mang Thang 8 St. | 495 Cách Mạng Tháng 8, P.Thủ Dầu Một, TP.Hồ Chí Minh, 75000, Vietnam' > "$T/found"
check "495 CMT8 in Thủ Dầu Một of three" 3 D014 "Diag Laboratories, 495 Đ. Cách Mạng Tháng 8, Phú Cường, Thủ Dầu Một, Bình Dương 75153" 1
rows 'D014 | Diag - 495 Cach Mang Thang 8, 495 Cách Mạng Tháng 8, P.Thủ Dầu Một, TP.Hồ Chí Minh, 75000, Vietnam' > "$T/found"
check "our own saved place" 1 D014 "495 Cách Mạng Tháng 8, Phường Phú Cường" 1
check "a saved place is for its own PSC" "NO*" D015 "139 - 141 Võ Thị Sáu, Phường Thống Nhất" 1
rows 'x | 1 Cao Thắng, P.Hòa Hưng, TP.Hồ Chí Minh, 70000, Vietnam' > "$T/near"
rows 'Diag | 414 Cao Thang St., Hoa Hung Ward, Ho Chi Minh City, 70000, Vietnam' > "$T/found"
check "414 - 420, and Grab's English spelling" 1 X "414 - 420 Cao Thắng, Phường 12, Quận 10" 1
check "no house number" "NO*khong co so nha*" X "Cổng 3B Bệnh Viện Nhi Đồng 1" 1
: > "$T/near"; check "GPS search came back empty" "NO*" X "414 Cao Thắng" 1
check "no GPS at all, ward named in our address" 1 X "414 Cao Thắng, phường Hòa Hưng" 0
: > "$T/found"; check "address search came back empty" "NO*" X "414 Cao Thắng" 1
[ $bad = 0 ] && echo "grab-phone match: ok"; exit $bad
