# How an order ended, read from Grab's own history. Sourced by helper.sh. It only reads: "Rebook",
# "Rate" and "Report an Issue" are on the same page and are never touched. Anything unexpected
# means "not known yet": the order is looked up again five minutes later.

# past_cards: the Express orders on screen as "STATUS<TAB>x y<TAB>recipient". Every order has the
# same recipient ("Nhân viên y tế"), so cards dated before yesterday are left out ("29 Dec"): each
# one left in is opened to read its code. A date that cannot be read stays in. ANY_DATE=yes: all.
past_cards() {
  awk -F'\t' -v days="|$(LC_ALL=C date '+%-d %b')|$(LC_ALL=C date -d yesterday '+%-d %b')|" -v any="${ANY_DATE:-}" '
    $3 == "tvHeaderSub" { s = $5; d = "" } $3 == "tvHeaderUpdateDate" { d = $5 }
    $3 == "tvRecipientName" { if (s != "" && (any == "yes" || d !~ /^[0-9]+ [A-Z][a-z][a-z]$/ || index(days, "|" d "|"))) print s "\t" $1 " " $2 "\t" $5; s = "" }' "$WORK/s"
}

open_past() {
  local i
  on "am force-stop $G; am start -a android.intent.action.VIEW -d 'grab://open?screenType=ACTIVITY' $G >/dev/null"
  wait_for 30 text 'View History' && tap text 'View History' && wait_for 15 text 'Activity History' || return 1
  for i in 1 2 3; do has text Express && break; on "input swipe $(px 520) $(px 214) $(px 120) $(px 214) 400"; read_screen; done
  tap text Express && wait_for 15 text Past
}
# Slowly, and less than a screen: a card counts only with its heading and its recipient both showing.
down() { on "input swipe $(px 315) $(px 1100) $(px 315) $(px 600) 1500"; }
# Grab folds the list each time an order is closed: open it and go down to page N again.
page_of_past() { local i; on_page 10 text Past && tap text Past && wait_for 15 id tvHeaderSub || return 1; for i in $(seq 2 "$1"); do down; done; [ "$1" = 1 ] || read_screen; }

# find_ending CODE RECIPIENT -> ENDING=delivered|cancelled and PAID, or 1. The list says how it
# ended, the order's own page says which order it is; both must agree.
find_ending() {
  local code=$1 who status at name page n; who=$(clean "$2"); ENDING=''; PAID=''
  open_past && page_of_past 1 || { log "follow: Grab's list of past orders did not open"; return 1; }
  for page in 1 2 3; do
    [ $page = 1 ] || { down; read_screen; }
    n=0
    while :; do # the n-th order to this recipient on this page
      n=$((n + 1)); status=''
      IFS=$'\t' read -r status at name <<<"$(past_cards | awk -F'\t' -v w="$who" -v n=$n '$3 == w && ++i == n')"
      [ -n "$status" ] || break
      touch_at $at; wait_for 15 id booking_code_value || { log "follow: an order did not open"; return 1; }
      if [ "$(by_id booking_code_value | tail -1)" = "$code" ]; then
        PAID=$(by_id tv_fare_price | tail -1 | tr -cd 0-9)
        case "$status" in
          Completed) has text 'Booking cancelled' || [ -z "$PAID" ] || ENDING=delivered ;;
          Cancelled) has text 'Booking cancelled' && ENDING=cancelled ;;
        esac
        [ -n "$ENDING" ] && return 0
        log "follow: the list and the order do not agree"; return 1
      fi
      on "input keyevent KEYCODE_BACK"; wait_for 10 text 'Activity History' && page_of_past $page || { log "follow: the list did not come back"; return 1; }
    done
  done
  return 1
}
