# One Grab Express order, screen by screen. Sourced by helper.sh. Every step checks that the
# screen it expects is really there; anything else ends in "stop", before money is spent.
# Once Book has been tapped there is no second try: the answer is a code or "unclear".
PAYMENT='LOG 2000k'
UNCLEAR='Không rõ đã đặt hay chưa: kiểm tra app Grab trước khi đặt lại.'
DETAILS='Delivery Details|How.d you like it delivered\?'
# Our list gives an order up 10 minutes after handing it out, and staff may then order it again. So
# Book is never pressed near that limit, and an order takes up to 5 minutes to get there.
START_BY=240 BOOK_BY=540
late() { local s=$(($(date +%s) - ${O[claimed]:-0})); [ $s -lt 0 ] || [ $s -gt $1 ]; } # seconds since it was handed out
stop() { WHY=$1; log "stopped: $(printf %s "$1" | plain)"; return 1; }

open_express() { # closed first, so nothing is left in the form from the last order or a person
  local i
  on "am force-stop $G"
  for i in 1 2; do
    on "am start -a android.intent.action.VIEW -d 'grab://open?screenType=EXPRESS' $G >/dev/null"
    wait_for 30 text 'Need last-minute delivery\?|How will you use GrabExpress\?'
    has id profile_skip_button && { tap id profile_skip_button; wait_for 10 text 'Need last-minute delivery\?'; }
    has text 'Need last-minute delivery\?' && return 0
  done
  stop "Không mở được Grab Express trên điện thoại."
}

# The search page has two boxes, 1 = pickup and 2 = drop-off. A tap on the home page may open
# it on either one, so the box is always chosen by its own id and what was typed is read back.
open_search() {
  local i y
  for i in 1 2; do # a touch on the screen can scroll the page away: once more from the start
    [ $i = 1 ] || open_express || return 1
    y=$(find text 'Need last-minute delivery\?' | cut -d' ' -f2)
    [ -n "$y" ] && touch_at $(px 340) $((y + $(px 210)))
    wait_for 12 id poi_first_search_space && return 0
  done
  stop "Không mở được trang tìm địa chỉ của Grab."
}
box_text() { awk -F'\t' -v n="$1" '$4 == "EditText" && ++i == n { print $5 }' "$WORK/s"; }

search() { # search BOX TEXT FILE -> results in $WORK/FILE, where to tap them in $WORK/ys
  local t old i; t=$(clean "$2")
  : > "$WORK/$3"; [ -n "$t" ] || return 1
  for i in 1 2 3; do
    old=$(box_text "$1"); type_over ${#old} "$t"; sleep 2
    read_screen && [ "$(box_text "$1")" = "$t" ] && { result_rows > "$WORK/$3"; return 0; }
  done
  log "typed text is not in box $1"; return 1
}

right_one() { awk -v name="$(clean "$name")" -v address="$(clean "$address")" -v has_gps=$has_gps -f "$HERE/match.awk" "$WORK/near" "$WORK/found"; }

# choose BOX NAME ADDRESS GPS: pick the one right place, or stop.
choose() {
  local box=$1 name=$2 address=$3 gps=$4 row y has_gps=0 q side='nơi lấy' id=poi_first_search_space
  [ "$box" = 2 ] && side='nơi giao' id=poi_second_search_space
  tap id $id && read_screen || { stop "Grab không hiện ô tìm địa chỉ ($side)."; return 1; }
  : > "$WORK/near"
  if [ -n "$gps" ]; then search $box "$gps" near && [ -s "$WORK/near" ] && has_gps=1; fi
  row="NO Grab khong tra ket qua"
  # The GPS point decides (user, 2026-12-28): our own address if Grab lists it there, else the
  # first place it lists, which can be next door (D014: 509, not 495). place_note tells the
  # driver which building it really is.
  if [ $has_gps = 1 ]; then
    cp "$WORK/near" "$WORK/found"; row=$(right_one)
    case "$row" in NO*|'') row=1; log "$name: nearest place at the point, not the exact address" ;; esac
  fi
  # No point, or Grab lists nothing there: house number and street, then a PSC code (saved in
  # Grab for a few of them), then the full address.
  while IFS= read -r q; do
    case "$row" in NO*) ;; *) break ;; esac
    [ -n "$q" ] || continue
    search $box "$q" found || continue
    row=$(right_one)
  done <<<"$(awk -v query=1 -v address="$(clean "$address")" -f "$HERE/match.awk" "$WORK/near"
    case "$name" in D[0-9][0-9][0-9]) echo "$name" ;; esac; echo "$address")"
  case "$row" in NO*|'') stop "Grab không có đúng địa chỉ $side: ${row#NO }. Đặt tay hoặc sửa địa chỉ."; return 1 ;; esac
  y=$(sed -n "${row}p" "$WORK/ys"); PICKED=$(sed -n "${row}p" "$WORK/found" | cut -f1)
  touch_at $(px 340) "$y"
  for q in 1 2 3 4 5; do # until the place is in its box, or the details page has opened
    read_screen
    # "This looks similar to a place you saved. Is the location below the right one?" Yes, if the
    # place below is the one just chosen.
    if has text 'Hmm, this looks similar to .*'; then
      shows "$(clean "$PICKED")" && tap text Yes || { stop "Grab hỏi lại địa chỉ $side, không chắc là đúng. Đặt tay."; return 1; }
    elif [ "$box" = 1 ]; then [ "$(box_text 1)" = "$(clean "$PICKED")" ] && break
    else has text "$DETAILS" && break; fi
  done
  return 0 # delivery_details compares both places again
}

# A new order starts on the account holder's own card: switch to Work -> LOG 2000k. Whether it
# worked is judged by check_review, from the page itself.
company_pays() {
  has text "$PAYMENT" && has text 'Bill to company' && return
  has text Personal && tap text Personal && wait_for 10 text 'Payment Methods' || return
  tap text Work; wait_for 10 text "$PAYMENT" && tap text "$PAYMENT"
  wait_for 10 text 'Book delivery'
}

# The review page, the last look before money: both people first, then further down who pays.
shows() { grep -qF -- "	$1	" "$WORK/s"; } # a whole text, taken literally
check_review() {
  local i
  shows "$(clean "${O[pickup_contact]}") - ${O[pickup_phone]}" && shows "$(clean "${O[dropoff_contact]}") - ${O[dropoff_phone]}" ||
    { stop "Trang xem lại của Grab không đúng người gửi hoặc người nhận. Chưa đặt."; return 1; }
  for i in 1 2 3; do
    has text 'Payment details' && has text 'Bill to company|Personal' && break
    on "input swipe $(px 360) $(px 1000) $(px 360) $(px 500) 500"; read_screen
  done
  company_pays
  has text "$PAYMENT" && has text 'Bill to company' || { stop "Grab không để thanh toán $PAYMENT. Chưa đặt."; return 1; }
  has text 'Book delivery' || { stop "Không thấy nút đặt đơn của Grab. Chưa đặt."; return 1; }
  FARE=$(by_id express_revamp_displayed_fare | tail -1 | tr -cd 0-9)
  [ -n "$FARE" ] || { stop "Không đọc được giá cước. Chưa đặt."; return 1; }
}

book() { # the only place that spends money
  [ "$BOOK" = yes ] || { stop "Chạy thử: đã tới bước cuối, giá $FARE, không đặt."; return 1; }
  late $BOOK_BY && { stop "Điện thoại làm quá lâu. Chưa đặt Grab, có thể bấm Đặt lại."; return 1; }
  : > "$WORK/pressed" || { stop "Điện thoại không ghi nhớ được đơn. Chưa đặt Grab."; return 1; }
  TAPPED=yes; tap text 'Book delivery'
  local end=$((SECONDS + 100))
  while [ $SECONDS -lt $end ]; do
    sleep 3; read_screen || continue
    has text '.*([Ss]elfie|[Vv]erify it.s you|[Ff]ace verification).*' && { stop "Không rõ đã đặt hay chưa: Grab đòi chụp selfie trên điện thoại. Kiểm tra app Grab trước khi đặt lại."; return 1; }
    CODE=$(by_id order_id | grep -E '^IN-' | tail -1)
    [ -n "$CODE" ] && return 0
    # The code sits below the map on the tracking page.
    has text 'Order ID|Finding.*|Pick-up.*|Driver.*|Estimated pick-up time' && on "input swipe $(px 360) $(px 1100) $(px 360) $(px 500) 400"
  done
  stop "$UNCLEAR"
}
