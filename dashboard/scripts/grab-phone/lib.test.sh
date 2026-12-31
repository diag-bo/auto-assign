#!/usr/bin/env bash
# bash scripts/grab-phone/lib.test.sh — reading screens and never letting text become a command.
# No phone needed: "adb" below only records what it is asked. Names and numbers are made up.
cd "$(dirname "$0")" || exit 1; export LC_ALL=C.UTF-8; export HERE=$PWD WORK; WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT; bad=0; PORT=1
. ./lib.sh
is() { [ "$2" = "$3" ] || { echo "FAIL $1: wanted [$3], got [$2]"; bad=1; }; }
timeout() { shift; "$@"; }; adb() { shift 3; printf '%s\n' "$*" >> "$WORK/sent"; case "$*" in *uiautomator*) cat "$WORK/screen.xml" ;; esac; }
node() { printf '<node index="0" text="%s" resource-id="%s" class="android.widget.%s" package="g" content-desc="%s" clickable="true" bounds="%s" />' "$@"; }
{ printf '<?xml version="1.0"?><hierarchy rotation="0">'
  node "Review Order" "" TextView "" "[322,1376][518,1411]"; node "Hidden" "" TextView "" "[0,0][0,0]"
  node "Save the day" "" TextView "" "[42,253][450,292]"; node "Hair, Cach Mang Thang 8, Hoa Hung Ward, Ho Chi Minh City, 70000, Vietnam" "" TextView "" "[126,416][598,460]"
  node "" "g:id/poi_first_search_space" EditText "" "[161,98][643,168]"
  node "Phú Lợi &amp; Co" "" TextView "" "[105,216][419,256]"; node "175A Lê Hồng Phong, P.Phú Lợi, TP.Hồ Chí Minh, 75000, Vietnam" "" TextView "" "[105,263][636,325]"
  node "Current location" "" TextView "" "[105,340][419,360]"
  node "D014" "" TextView "" "[105,769][174,809]"; node "Diag, 495 Cach Mang Thang 8 St., Thu Dau Mot Ward, Ho Chi Minh City, 75000, Vietnam" "" TextView "" "[105,816][636,878]"
  node "17.000₫" "com.grabtaxi.passenger:id/tv_total_price" TextView "" "[577,1065][678,1104]"; node "Nguyễn Văn A" "com.grabtaxi.passenger:id/deliveries_driver_name" TextView "" "[154,469][412,508]"
  node "Deliver to?" "" TextView "" "[126,499][280,543]"
  node "Review Order" "" TextView "" "[126,98][377,154]"; printf '</hierarchy>'; } > "$WORK/screen.xml"
read_screen || { echo "FAIL screen not read"; bad=1; }
is "topmost of two" "$(find text 'Review Order')" "251 126"
is "hidden things are not there" "$(find text Hidden)" ""
is "a question mark in the text" "$(find text 'Deliver to\?|Nope')" "203 521"
is "whole text only" "$(find text Review)" ""
is "by id, plain" "$(by_id deliveries_driver_name)" "Nguyen Van A"
is "by id, as written" "$(by_id deliveries_driver_name "$WORK/rows")" "Nguyễn Văn A"
is "results" "$(result_rows)" "$(printf 'Phu Loi & Co\t175A Le Hong Phong, P.Phu Loi, TP.Ho Chi Minh, 75000, Vietnam\nD014\tDiag, 495 Cach Mang Thang 8 St., Thu Dau Mot Ward, Ho Chi Minh City, 75000, Vietnam')"
is "where to tap them" "$(tr '\n' ' ' < "$WORK/ys")" "236 789 "
is "text is never a command" "$(clean "12' ; reboot #\$(id) \`id\` | Lê & <x>")" "12 reboot (id) id Le x"
{ printf '<?xml version="1.0"?><hierarchy rotation="0">'; node "Allow" "x:id/permission_allow_button" Button "" "[33,1240][685,1326]"
  node "Don’t allow" "x:id/permission_deny_and_dont_ask_again_button" Button "" "[33,1331][685,1417]"; printf '</hierarchy>'; } > "$WORK/screen.xml"; read_screen; : > "$WORK/sent"; refuse_permission
is "a permission is refused, never allowed" "$(cat "$WORK/sent")" "input tap 359 1374"
# Android's question comes up halfway through a name: nothing after it is typed.
( on() { bash -c "$1"; }; N=$WORK/n; export N WORK; echo 0 > $N
  dumpsys() { case $1 in window) n=$(cat $N); echo $((n + 1)) > $N; [ $n -lt 2 ] && echo "mCurrentFocus=com.grabtaxi.passenger/x" || echo "mCurrentFocus=permissioncontroller" ;; *) echo mInputShown=true ;; esac; }
  input() { echo "$*" >> "$WORK/typed"; }; sleep() { :; }; export -f dumpsys input sleep; type_over 0 "PK Kieu Mau" )
is "typing stops at a permission question" "$(grep text "$WORK/typed" | tr '\n' '|')" "text PK|"
is "json" "$(json 'a"b\c
d')" '"a b c d"'
curl() { cat > "$WORK/body"; printf '"state=order\\nid=7\\npickup_name=A B"'; }
is "answer decoded" "$(call grab_phone_claim '{}' | sed -n 2,3p | tr '\n' '|')" "id=7|pickup_name=A B|"
# Booking: a dry run never taps Book, and a tapped Book that shows no code is "unclear", never a retry.
. ./order.sh; . ./forms.sh
is "note for a PSC" "$(place_note D001)" "Đến Diag Laboratories D001"
is "note for a client" "$(place_note 'Phòng Khám Kiểu Mẫu')" "Đến Phòng Khám Kiểu Mẫu"
is "drop-off note" "$(drop_note D016)" "Đến Diag Laboratories D016. Gửi trực tiếp cho nhân viên hoặc lễ tân"
long=$(printf 'Phòng Khám %.0s' $(seq 20)); n=$(place_note "$long"); is "note fits the box" "$([ ${#n} -le 120 ] && echo yes)" yes
n=$(drop_note "$long"); is "drop-off note fits the box, sentence whole" "$([ ${#n} -le 120 ] && echo yes)|${n: -39}" "yes|Gửi trực tiếp cho nhân viên hoặc lễ tân"
# Which place is taken, with pretend answers from Grab: the point decides.
pick() ( log() { :; }; tap() { :; }; sleep() { :; }; read_screen() { :; }; touch_at() { :; }
  search() { printf '%s\n' 254 344 > "$WORK/ys"; case $2 in 10.*) printf 'Diag\t414-420 Cao Thang, P.Hoa Hung, TP.Ho Chi Minh, 70000, Vietnam\n' ;; 11.*) printf 'Next door\t509 Cach Mang Thang 8, P.Thu Dau Mot, TP.Ho Chi Minh, 75000, Vietnam\n' ;; 12.*) ;; D014) printf 'D014\t495 Cach Mang Thang 8, P.Thu Dau Mot, TP.Ho Chi Minh, 75000, Vietnam\n' ;; esac > "$WORK/$3"; }
  choose 2 "$@"; echo "$?|$PICKED" )
is "own address at the point" "$(pick D001 '414 - 420 Cao Thắng' 10.7,106.6)" "0|Diag"
is "else the nearest at the point" "$(pick D014 '495 Cách Mạng Tháng 8, Phú Cường' 11.0,106.6)" "0|Next door"
is "no point: by address or code" "$(pick D014 '495 Cách Mạng Tháng 8, Thủ Dầu Một' '')" "0|D014"
is "nothing found: no order" "$(pick 'PK Kiểu Mẫu' '1 Đường Lạ, Phường 2' 12.0,106.6)" "1|"
is "distances fit the screen" "$(DPI=480; px 95) $(px 95)" "162 95"
# "dumpsys window" also prints an old crash record that names Grab: only the live screen counts.
( on() { bash -c "$1"; }; dumpsys() { [ "$2" = displays ] && echo "mCurrentFocus=com.android.settings/x" || echo "mCurrentFocus=com.grabtaxi.passenger/x"; }
  input() { echo "$*" >> "$WORK/astray"; }; export -f dumpsys input; touch_at 1 2 )
is "no tap while another app is in front" "$(cat "$WORK/astray" 2>/dev/null)" ""
page() { printf '<?xml version="1.0"?><hierarchy rotation="0">'; "$@"; printf '</hierarchy>'; }
# Grab asks whether the place is right: yes only if it shows the place just chosen.
similar() { ask() { node "Hmm, this looks similar to ‘422 Cao Thắng’ which you saved. Is the location below the right one?" "" TextView "" "[10,10][90,90]"; node "$1" "" TextView "" "[10,100][90,120]"; node Yes "" TextView "" "[700,2200][800,2240]"; }
  page ask "$1" > "$WORK/screen.xml"
  ( log() { :; }; sleep() { :; }; tap() { [ "$1" = id ] || { echo "tapped $2"; page node "Delivery Details" "" TextView "" "[10,10][90,90]" > "$WORK/screen.xml"; }; }; touch_at() { :; }; search() { printf 'Diag\t414-420 Cao Thang, P.Hoa Hung, TP.Ho Chi Minh, 70000, Vietnam\n' > "$WORK/$3"; echo 254 > "$WORK/ys"; }
    choose 2 D001 '414 - 420 Cao Thắng' 10.7,106.6; echo "$?" ); }
is "similar place, the right one" "$(similar Diag | tr '\n' '|')" "tapped Yes|0|"
is "similar place, another one" "$(similar Elsewhere | tr '\n' '|')" "1|"
# Mistyped text is typed again, and never searched with.
typed() ( log() { :; }; sleep() { :; }; read_screen() { :; }; result_rows() { echo row; }; : > "$WORK/tries"; type_over() { echo x >> "$WORK/tries"; }
  box_text() { [ "$(wc -l < "$WORK/tries")" -ge "$right" ] && echo 10.8,106 || echo 1.08,106; }; right=$1; search 1 10.8,106 near; echo "$?|$(wc -l < "$WORK/tries" | tr -d ' ')|$(cat "$WORK/near")" )
is "typed right the second time" "$(typed 2)" "0|2|row"
is "never typed right" "$(typed 9)" "1|3|"
# Grab opens on the dearer "Priority": no order unless the page itself says Standard.
service() { line() { node "Drop off by 15:01 • $1" "g:id/service_desc" TextView "" "[10,900][90,920]"; }; page line "$1" > "$WORK/screen.xml"; ( log() { :; }; sleep() { SECONDS=$((SECONDS + 5)); }; read_screen; service_standard; echo "$?" ); }
is "Standard is confirmed" "$(service Standard)" 0
is "another service is refused" "$(service 1-Hour)" 1
# The accented note goes to the clipboard as base64 and never into a command. When the box reads back
# anything but the note, plain letters are typed instead.
note() { form2() { node Sender "" TextView "" "[10,500][90,520]"; node "Note to driver" "" TextView "" "[10,900][90,920]"; node "$1" "" EditText "" "[10,940][90,960]"; }; page form2 "$1" > "$WORK/screen.xml"
  TITLE=Sender; TTY=$WORK/tty; : > "$WORK/tty"; : > "$WORK/sent"; ( sleep() { :; }; log() { :; }; read_screen; COPIED=no; copy 'Đến 12 Đường $(id)' && COPIED=yes; write_note 'Đến 12 Đường $(id)'; echo "$?|$(grep -c 'KEYCODE_PASTE' "$WORK/sent")|$(grep -c 'input text' "$WORK/sent")|$(grep -cE 'Đường|\$\(id' "$WORK/sent")|$(sed 's/.*;c;//' "$WORK/tty" | tr -d '\a' | base64 -d)" ); }
is "note pasted with accents" "$(note 'Đến 12 Đường $(id)')" '0|1|0|0|Đến 12 Đường $(id)'
is "note not pasted: typed plainly" "$(note 'something else')" '1|1|3|0|Đến 12 Đường $(id)'
# Names too: pasted with accents, typed without them when the box reads anything else.
person_name() { box() { node "Contact number" "" TextView "" "[10,900][90,920]"; node "$1" "g:id/express_phone_book_search_box" EditText "" "[10,300][90,320]"; }; page box "$1" > "$WORK/screen.xml"; : > "$WORK/sent"
  ( sleep() { SECONDS=$((SECONDS + 5)); }; log() { :; }; COPIED=$2; read_screen; touch_at() { [ "$*" != "$DONE" ] || page node x "" TextView "" "[10,10][90,30]" > "$WORK/screen.xml"; }
    type_over() { page box "$2" > "$WORK/screen.xml"; echo "typed $2" >> "$WORK/sent"; }; fill_name "Chị Đức Mẫu"; echo "$?|$(grep -c KEYCODE_PASTE "$WORK/sent")|$(grep typed "$WORK/sent")" ); }
is "name pasted with accents" "$(person_name 'Chị Đức Mẫu' yes)" "0|1|"
is "name not pasted: typed plainly" "$(person_name 'Someone Else' yes)" "0|1|typed Chi Duc Mau"
is "name not copied: typed plainly" "$(person_name '' no)" "0|0|typed Chi Duc Mau"
# News about another order covers the page: OK, and the page under it is read.
news() { node "Your GrabExpress Driver is nearby." "" TextView "" "[10,300][90,320]"; node OK "" TextView "" "[10,400][90,420]"; }
is "news about another order is put away" "$(page news > "$WORK/screen.xml"; sleep() { :; }; tap() { echo "tap $2"; page node "Review Order" "" TextView "" "[10,10][90,30]" > "$WORK/screen.xml"; }; read_screen; echo "$?"; by_id ''; has text 'Review Order' && echo page)" "$(printf 'tap OK\n0\nReview Order\npage')"
call_page() { node Calling "" TextView "" "[10,300][90,320]"; node Decline "" TextView "" "[10,400][90,420]"; node Accept "" TextView "" "[110,400][190,420]"; }
is "a ringing call is seen" "$(page call_page > "$WORK/screen.xml"; ringing && echo yes)" yes
is "no call" "$(page news > "$WORK/screen.xml"; sleep() { :; }; ringing || echo no)" no
# The discount for this booking is taken; gift codes and GrabCoins never are, and no discount is no reason to stop.
offered() { # offered COINS [OFFER...]: the taps made, then whether the order goes on
  local coins=$1; shift; offers=("$@"); details() { node "Delivery Details" "" TextView "" "[10,10][90,30]"; node "Use Offers to get discounts" "" TextView "" "[10,100][90,120]"; }
  offers_page() { local y=300 t; node "Enter promo or gift code here" "g:id/promo_code_edittext" EditText "" "[10,200][90,220]"; for t in "${offers[@]}" "Use GrabGifts" "Up to VND4.000 off" "Redeem using up to 120 GrabCoins"; do node "$t" "" TextView "" "[10,$y][90,$((y + 20))]"; y=$((y + 100)); done; [ -z "$chosen" ] || node Apply "" TextView "" "[10,2000][90,2020]"; }
  one_offer() { node "8% off" "g:id/offer_details_title" TextView "" "[10,300][90,320]"; node "$coins" "g:id/text_points" TextView "" "[10,400][90,420]"; node "Use Now" "g:id/btn_offer_details" Button "" "[10,2100][90,2120]"; }
  chosen=; page details > "$WORK/screen.xml"; read_screen; : > "$WORK/taps"
  ( sleep() { SECONDS=$((SECONDS + 5)); }; log() { :; }; show() { page "$1" > "$WORK/screen.xml"; }
    adb() { shift 3; case "$*" in *KEYCODE_BACK*) if grep -q btn_offer "$WORK/screen.xml"; then show offers_page; else show details; fi ;; *uiautomator*) cat "$WORK/screen.xml" ;; esac; }
    touch_at() { echo "$2" >> "$WORK/taps"; case $2 in 110) show offers_page ;; 2110) chosen=1; show offers_page ;; 2010) show details ;; *) show one_offer ;; esac; }
    offer; echo "$?|$(tr '\n' ' ' < "$WORK/taps")" ); }
is "discount taken" "$(offered 0 '[GrabForBusiness] 8% off GrabExpress')" "0|110 310 2110 2010 "
is "a discount that costs coins is left" "$(offered 50 '8% off')" "0|110 310 "
is "only gifts and coins: none taken" "$(offered 0)" "0|110 "
# The note's box must not be behind "Confirm" when it is tapped.
form() { node Sender "" TextView "" "[10,500][90,520]"; node "Note to driver" "" TextView "" "[10,$1][90,$(($1 + 20))]"; node "" "" EditText "" "[10,$(($1 + 40))][90,$(($1 + 60))]"; node Confirm "" TextView "" "[10,1400][90,1420]"; }
behind() { page form "$1" > "$WORK/screen.xml"; read_screen; TITLE=Sender; ( sleep() { :; }; clear_of_confirm 'Note to driver'; echo $? ); }
is "note box in the open" "$(behind 900)" 0
is "note box behind Confirm" "$(behind 1350)" 1
sleep() { SECONDS=$((SECONDS + 20)); }; log() { :; }
review() { { printf '<?xml version="1.0"?><hierarchy rotation="0">'; node "Payment details" "" TextView "" "[28,655][268,699]"
  node "Chi Tu • 0900000001" "" TextView "" "[91,350][567,380]"; node "D014 • ${2:-0900000002}" "" TextView "" "[91,570][567,600]"; node "$1" "" TextView "" "[105,720][228,754]"; node "Bill to company" "" TextView "" "[105,761][299,801]"
  node "19.000₫" "g:id/express_revamp_displayed_fare" TextView "" "[333,1264][514,1320]"; node "Book delivery" "" TextView "" "[262,1376][459,1411]"; printf '</hierarchy>'; } > "$WORK/screen.xml"; read_screen; }
declare -A O=([claimed]=$(date +%s) [pickup_contact]="Chị Tú" [pickup_phone]=0900000001 [dropoff_contact]=D014 [dropoff_phone]=0900000002)
review "Visa 0000"; check_review; is "another card is refused" "$?|$WHY" "1|Grab không để thanh toán LOG 2000k. Chưa đặt."
review "LOG 2000k"; check_review; is "company account, fare read" "$?|$FARE" "0|19000"
review "LOG 2000k" 0900000009; check_review; is "a wrong phone number is refused" "$?" 1
review "LOG 2000k"; check_review
: > "$WORK/sent"; BOOK=no TAPPED=no; book; is "dry run" "$?|$TAPPED|$(grep -c 'input tap' "$WORK/sent")" "1|no|0"
: > "$WORK/sent"; BOOK=yes TAPPED=no; book; is "no code after Book" "$?|$TAPPED|$WHY|$(grep -c 'input tap' "$WORK/sent")" "1|yes|$UNCLEAR|1"
is "marked before Book is pressed" "$([ -e "$WORK/pressed" ] && echo yes)" yes
rm -f "$WORK/pressed"; : > "$WORK/sent"; O[claimed]=$(($(date +%s) - 600)); BOOK=yes TAPPED=no; book; is "too late: Book is not pressed" "$?|$TAPPED|$(grep -c 'input tap' "$WORK/sent")|$([ -e "$WORK/pressed" ] && echo marked)" "1|no|0|"
O[claimed]=$(date +%s); mkdir "$WORK/pressed"; : > "$WORK/sent"; book 2>/dev/null; is "no mark, no Book" "$?|$(grep -c 'input tap' "$WORK/sent")" "1|0"; rmdir "$WORK/pressed"
# How an order ended: the list and the order's own page must agree on it, under exactly this code.
. ./follow.sh
card() { node "$1" "g:id/tvHeaderSub" TextView "" "[10,$3][90,$(($3 + 20))]"; [ -z "${4:-}" ] || node "$4" "g:id/tvHeaderUpdateDate" TextView "" "[200,$3][290,$(($3 + 20))]"; node "$2" "g:id/tvRecipientName" TextView "" "[10,$(($3 + 280))][90,$(($3 + 300))]"; }
past() { node Past "g:id/tvTitle" TextView "" "[10,400][90,420]"; node "Chị Mẫu" "g:id/tvRecipientName" TextView "" "[10,440][90,460]"; card Completed "Chị Mẫu" 500; card Completed "Người khác" 900; card "$1" "Chị Mẫu" 1300; }
# Everybody is "Nhân viên y tế": only today's and yesterday's orders are worth opening.
day() { LC_ALL=C date -d "$1" '+%-d %b'; }
dated() { card Completed "Nhân viên" 500 "$(day today)"; card Cancelled "Nhân viên" 900 "$(day yesterday)"; card Completed "Nhân viên" 1300 "$(day '2 days ago')"; card Completed "Nhân viên" 1700 "Hôm nay"; }
page dated > "$WORK/screen.xml"; ( adb() { case "$*" in *uiautomator*) cat "$WORK/screen.xml" ;; esac; }; read_screen; past_cards | cut -f1,2 | tr '\t\n' ' ,'; echo; ANY_DATE=yes past_cards | wc -l | tr -d ' ' ) > "$WORK/dated"
is "old orders are not opened" "$(tr '\n' '|' < "$WORK/dated")" "Completed 50 790,Cancelled 50 1190,Completed 50 1990,|4|"
order_page() { node "$1" "g:id/booking_code_value" TextView "" "[10,300][90,320]"; [ -z "$2" ] || node "$2" "" TextView "" "[10,400][90,420]"; node "$3" "g:id/tv_fare_price" TextView "" "[10,600][90,620]"; }
ending() { # ending STATUS-IN-LIST TEXT-ON-PAGE PAID: the wanted order is the third card
  list() { page past "$1" > "$WORK/screen.xml"; read_screen; }; what=$1 text=$2 paid=$3; : > "$WORK/taps"
  ( adb() { shift 3; case "$*" in *KEYCODE_BACK*) page node "Activity History" "" TextView "" "[10,10][90,30]" > "$WORK/screen.xml" ;; *uiautomator*) cat "$WORK/screen.xml" ;; esac; }
    open_past() { :; }; page_of_past() { list "$what"; }; down() { page node Nothing "" TextView "" "[10,10][90,90]" > "$WORK/screen.xml"; }
    touch_at() { echo "$2" >> "$WORK/taps"; if [ "$2" = 790 ]; then page order_page IN-3-OTHER "" "9.000₫"; else page order_page IN-3-MINE "$text" "$paid"; fi > "$WORK/screen.xml"; }
    find_ending "${4:-IN-3-MINE}" "Chi Mau"; echo "$?|$ENDING|$PAID|$(tr '\n' ' ' < "$WORK/taps")" ); }
is "delivered" "$(ending Completed "" "25.000₫")" "0|delivered|25000|790 1590 "
is "cancelled, no fee" "$(ending Cancelled "Booking cancelled" "0₫")" "0|cancelled|0|790 1590 "
is "list says done, page says cancelled" "$(ending Completed "Booking cancelled" "0₫" | cut -d'|' -f1,2)" "1|"
is "list says cancelled, page does not" "$(ending Cancelled "" "25.000₫" | cut -d'|' -f1,2)" "1|"
is "still on its way" "$(ending "Driver on the way" "" "25.000₫" | cut -d'|' -f1,2)" "1|"
is "a code Grab does not list" "$(ending Completed "" "25.000₫" IN-3-NONE | cut -d'|' -f1,2)" "1|"
[ $bad = 0 ] && echo "grab-phone lib: ok"; exit $bad
