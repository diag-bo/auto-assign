#!/usr/bin/env bash
# bash scripts/grab-phone/lib.test.sh — reading screens and never letting text become a command.
# No phone needed: "adb" below only records what it is asked. Names and numbers are made up.
cd "$(dirname "$0")" || exit 1; export HERE=$PWD WORK; WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT; bad=0; PORT=1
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
. ./order.sh; sleep() { SECONDS=$((SECONDS + 20)); }; log() { :; }
review() { { printf '<?xml version="1.0"?><hierarchy rotation="0">'; node "Payment details" "" TextView "" "[28,655][268,699]"
  node "Chi Tu • 0900000001" "" TextView "" "[91,350][567,380]"; node "D014 • ${2:-0900000002}" "" TextView "" "[91,570][567,600]"; node "$1" "" TextView "" "[105,720][228,754]"; node "Bill to company" "" TextView "" "[105,761][299,801]"
  node "19.000₫" "g:id/express_revamp_displayed_fare" TextView "" "[333,1264][514,1320]"; node "Book delivery" "" TextView "" "[262,1376][459,1411]"; printf '</hierarchy>'; } > "$WORK/screen.xml"; read_screen; }
declare -A O=([pickup_contact]="Chị Tú" [pickup_phone]=0900000001 [dropoff_contact]=D014 [dropoff_phone]=0900000002)
review "Visa 0000"; check_review; is "another card is refused" "$?|$WHY" "1|Grab không để thanh toán LOG 2000k. Chưa đặt."
review "LOG 2000k"; check_review; is "company account, fare read" "$?|$FARE" "0|19000"
review "LOG 2000k" 0900000009; check_review; is "a wrong phone number is refused" "$?" 1
review "LOG 2000k"; check_review
: > "$WORK/sent"; BOOK=no TAPPED=no; book; is "dry run" "$?|$TAPPED|$(grep -c 'input tap' "$WORK/sent")" "1|no|0"
: > "$WORK/sent"; BOOK=yes TAPPED=no; book; is "no code after Book" "$?|$TAPPED|$WHY|$(grep -c 'input tap' "$WORK/sent")" "1|yes|$UNCLEAR|1"
[ $bad = 0 ] && echo "grab-phone lib: ok"; exit $bad
