#!/usr/bin/env bash
# The office phone's Grab helper. Runs in Termux ON the phone (setup: README.md here).
#   bash helper.sh PORT            wait for requests from the dashboard and order them
#   bash helper.sh PORT try FILE   walk through one order from a file, never tap Book
#   bash helper.sh PORT look CODE RECIPIENT   how did this order end? Only reads Grab
# PORT is the fixed adb port, 5555 (README.md). ~/.grab/config holds URL, KEY,
# and TOKEN; the dashboard's switch decides whether it is given anything to order.
PORT=$1; HERE=$(cd "$(dirname "$0")" && pwd)
case "$PORT" in ''|*[!0-9]*) echo "Thiếu số port. Ví dụ: bash helper.sh 5555"; exit 1 ;; esac
. "$HERE/lib.sh"; . "$HERE/order.sh"; . "$HERE/forms.sh"; . "$HERE/follow.sh"

take() { # take TEXT: the order's fields into O[...]
  local k v; declare -gA O=()
  while IFS='=' read -r k v; do [ -n "$k" ] && O[$k]=$v; done <<<"$1"
}

place_order() {
  WHY=''; CODE=''; FARE=''; TAPPED=no
  wake || { stop "Điện thoại đang khóa màn hình, cần mở khóa."; return 1; }
  open_express || return 1
  open_search || return 1
  choose 1 "${O[pickup_name]}" "${O[pickup_address]}" "${O[pickup_gps]}" || return 1; FROM=$PICKED
  choose 2 "${O[dropoff_name]}" "${O[dropoff_address]}" "${O[dropoff_gps]}" || return 1; TO=$PICKED
  delivery_details || return 1
  check_review || return 1
  book
}

report() { # report STATUS [CODE FARE DRIVER PLATE NOTE]; the order is real, so keep trying to say so
  local i body
  body="{\"p_token\":$(json "$TOKEN"),\"p_id\":${O[id]},\"p_status\":\"$1\",\"p_order_code\":$(json "$2"),\"p_fare\":${3:-null},\"p_driver\":$(json "$4"),\"p_plate\":$(json "$5"),\"p_note\":$(json "$6")}"
  for i in 1 2 3 4 5 6; do call grab_phone_report "$body" >/dev/null && return 0; sleep 10; done
  log "could not report order ${O[id]}: $1 $2"; return 1
}

driver() { # who Grab sent; asked for a few minutes, the order stands without it
  local i name plate
  for i in $(seq 12); do
    read_screen && name=$(by_id deliveries_driver_name "$WORK/rows" | tail -1) && plate=$(by_id deliveries_driver_info_card_number_plate "$WORK/rows" | tail -1)
    [ -n "$name" ] && { report booked "$CODE" "$FARE" "$name" "${plate%% *}"; return; }
    on "input swipe $(px 360) $(px 700) $(px 360) $(px 1200) 400"; sleep 15
  done
}

# An order this program was in the middle of when it was stopped: nobody knows how far it got.
unfinished() {
  local id; id=$(cat "$WORK/ordering" 2>/dev/null); [ -n "$id" ] || return 0
  declare -gA O=([id]=$id); log "order $id was interrupted"; report failed "" "" "" "" "$UNCLEAR" && rm -f "$WORK/ordering"
}
start_watch() { # on the phone itself, not in Termux, so it cannot be frozen with it
  adb -s "127.0.0.1:$PORT" push "$HERE/watch.sh" /data/local/tmp/grab-watch.sh >/dev/null 2>&1 &&
    on "setsid sh /data/local/tmp/grab-watch.sh $PORT </dev/null >/dev/null 2>&1 &" || log "no watcher"
}
leave() { if ringing; then log "a driver is calling"; else on "input keyevent KEYCODE_HOME; input keyevent KEYCODE_SLEEP"; fi; rm -f "$WORK"/{x,rows,s,near,found,ys}; }

adb connect "127.0.0.1:$PORT" >/dev/null 2>&1; on true || { echo "Không nối được với điện thoại ở port $PORT."; exit 1; }
[ -r "$WORK/config" ] && . "$WORK/config"
DPI=$(on "wm density" | grep -oE '[0-9]+' | tail -1)

if [ "$2" = try ]; then
  BOOK=no; take "$(cat "$3")"; place_order; echo "$WHY"; leave; exit
fi

if [ "$2" = look ]; then ANY_DATE=yes find_ending "$3" "$4"; echo "${ENDING:-not known} $PAID"; leave; exit; fi

[ -n "$TOKEN" ] || { echo "Thiếu file cấu hình ~/.grab/config"; exit 1; }
# "again": watch.sh has just closed Termux. A frozen piece that is already marked to die still holds the lock.
[ "$2" = again ] && rm -f "$WORK/lock"
exec 9>"$WORK/lock"; flock -n 9 || { echo "Đang chạy rồi."; exit 1; }
command -v termux-wake-lock >/dev/null && termux-wake-lock
echo "Đang chờ đơn. Để nguyên cửa sổ này."; log "started"
start_watch; unfinished
state=; now_is() { [ "$state" = "$1" ] || log "now: $1"; state=$1; } # written once per change
while :; do
  sleep 20
  # No link to the screen, or someone is using the phone: do not ask, so nothing is taken.
  # The dashboard then shows the phone as away and the request keeps waiting.
  on true || { now_is "no link to the screen"; adb connect "127.0.0.1:$PORT" >/dev/null 2>&1; continue; }
  in_use && { now_is "phone in use: $(front | grep -oE '[a-z.]+/' | head -1)"; continue; }
  answer=$(call grab_phone_claim "{\"p_token\":$(json "$TOKEN")}") || { now_is "no answer from our list"; continue; }
  now_is "${answer%%$'\n'*}"
  if [ "${answer%%$'\n'*}" = state=follow ]; then # an order on its way: has Grab finished with it?
    take "$answer"
    wake && find_ending "${O[code]}" "${O[dropoff_contact]}" && { log "order ${O[id]} $ENDING"; report "$ENDING" "${O[code]}" "$PAID"; }
    leave; continue
  fi
  [ "${answer%%$'\n'*}" = state=order ] || continue
  take "$answer"; BOOK=yes; log "order ${O[id]}"; echo "${O[id]}" > "$WORK/ordering"
  if place_order; then log "order ${O[id]} booked"; report booked "$CODE" "$FARE" && rm -f "$WORK/ordering"; driver
  else report failed "" "" "" "" "$WHY" && rm -f "$WORK/ordering"; fi
  leave
done
