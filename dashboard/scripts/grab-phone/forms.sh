# Grab Express's "Delivery Details" page. Sourced by helper.sh.
service_standard() { # the sheet opens by itself, on the dearer "Priority"
  on_page 5 id tv_delivery_type_title && tap text 'Standard' && read_screen && tap text 'Select Delivery Type' && read_screen
  gone 8 id tv_delivery_type_title && on_page 8 text '.* - Standard' || { stop "Không chọn được loại giao Standard."; return 1; }
}

delivery_details() {
  on_page 25 text "$DETAILS" || { stop "Grab không mở trang chi tiết đơn."; return 1; }
  service_standard || return 1
  # Both places must still be the ones chosen.
  [ "$(by_id primary_text | sed -n 1p)" = "$FROM" ] && [ "$(by_id primary_text | sed -n 2p)" = "$TO" ] ||
    { stop "Địa chỉ trên Grab không khớp với địa chỉ đã chọn."; return 1; }
  contacts_and_item || return 1
  offer || return 1
  tap text 'Review Order'
  wait_for 15 text 'Book delivery' || { stop "Grab không mở trang xem lại đơn."; return 1; }
}

# The first discount Grab lists for this booking (user, 2026-12-29). Below the discounts sit gift
# codes and the account holder's own GrabCoins: never those, nor an offer that costs coins. No
# discount is no reason to stop, only not getting back to the form is.
offer() {
  local p i name
  tap text 'Use Offers to get discounts' || return 0 # none offered, or one is on already
  if wait_for 10 id promo_code_edittext; then
    p=$(awk -F'\t' '$3 == "promo_code_edittext" { on = 1; next } $5 ~ /GrabGifts|GrabCoins|^Up to / { exit } on && $5 ~ /[0-9].* off( |$)/ { print $1, $2; exit }' "$WORK/s")
    if [ -n "$p" ] && touch_at $p && wait_for 10 id btn_offer_details; then
      name=$(by_id offer_details_title | tail -1)
      [ "$(by_id text_points | tail -1)" = 0 ] && tap id btn_offer_details && wait_for 8 text Apply && tap text Apply && wait_for 8 text "$DETAILS" && log "offer: $name"
    fi
  fi
  for i in 1 2 3; do on_page 3 text "$DETAILS" && return 0; on "input keyevent KEYCODE_BACK"; done
  on_page 5 text "$DETAILS" || stop "Grab không quay lại đơn sau khi xem ưu đãi."
}

# field LABEL: the text box under that label, as "x y current text"; with $WORK/rows, as written
field() { awk -F'\t' -v l="$1" '$4 == "EditText" && seen { print $1, $2, $5; exit } $5 == l { seen = 1 }' <(sheet "$2"); }
# The page under a form is in the dump as well; a form starts at its own title.
sheet() { awk -F'\t' -v t="$TITLE" '{ l[NR] = $0 } $5 == t { from = NR } END { if (from) for (i = from; i <= NR; i++) print l[i] }' "${1:-$WORK/s}"; }
retype() { type_over ${#1} "$2"; read_screen; } # retype OLD NEW: into the box that has the cursor
fill() { # fill LABEL VALUE: replace what is there, then read it back
  local x y old v i; v=$(clean "$2")
  for i in 1 2 3; do
    read -r x y old <<<"$(field "$1")"; [ -n "$y" ] || return 1
    [ "$old" = "$v" ] && return 0
    touch_at "$x" "$y"; sleep 0.4; retype "$old" "$v"
  done
  read -r x y old <<<"$(field "$1")"; [ "$old" = "$v" ]
}
# The note keeps its accents when it can be pasted. If the box then reads anything else, plain letters.
write_note() { # write_note TEXT, already copied when COPIED=yes
  local x y old
  read -r x y old <<<"$(field 'Note to driver')"
  if [ "$COPIED" = yes ] && [ -n "$y" ]; then
    touch_at "$x" "$y"; sleep 0.4; paste_over ${#old}; read_screen
    read -r x y old <<<"$(field 'Note to driver' "$WORK/rows")"; [ "$old" = "$1" ] && return 0
  fi
  log 'note not pasted, typing it without accents'; fill 'Note to driver' "$1"
}
# The name box is on screen but missing from the dump: it is always px 95 above "Contact number".
# Tapping it opens a small pop-up with its own box; Grab may ask for the phone's contacts, always no.
BOOK_BOX=express_phone_book_search_box
fill_name() { # fill_name NAME, already copied when COPIED=yes; without accents if that does not take
  local y i quiet=0 plain_name; plain_name=$(clean "$1"); y=$(find text 'Contact number' | cut -d' ' -f2); [ -n "$y" ] || return 1
  touch_at $(px 360) $((y - $(px 95)))
  # Grab's question about the phone's contacts can come up a moment after the box does: answer
  # it with "Don't allow", and go on only when the box has been alone on two reads in a row.
  for i in 1 2 3 4 5 6; do
    read_screen
    if has id "$DENY"; then refuse_permission; quiet=0; sleep 1
    elif has id $BOOK_BOX; then quiet=$((quiet + 1)); [ $quiet = 2 ] && break; fi
  done
  [ $quiet = 2 ] || { log 'name box did not settle'; return 1; }
  i=$(by_id $BOOK_BOX); [ "$COPIED" = yes ] && { paste_over ${#i}; read_screen; }
  if [ "$COPIED" != yes ] || [ "$(by_id $BOOK_BOX "$WORK/rows")" != "$1" ]; then
    log 'name not pasted, typing it without accents'
    for i in 1 2; do [ "$(by_id $BOOK_BOX)" = "$plain_name" ] || retype "$(by_id $BOOK_BOX)" "$plain_name"; done
    [ "$(by_id $BOOK_BOX)" = "$plain_name" ] || { log 'name was not typed right'; return 1; }
  fi
  # Only the keyboard's own "Done" keeps the name: Back drops it, Enter and a tap outside do nothing.
  touch_at $DONE; read_screen; gone 5 id $BOOK_BOX
}
# An open keyboard covers the buttons, yet the dump lists them as if it were not there.
hide_keyboard() { on "dumpsys input_method 2>/dev/null | grep -q mInputShown=true && input keyevent KEYCODE_BACK"; read_screen; }
nth() { awk -F'\t' -v i="$1" -v n="$2" '$3 == i && ++c == n { print $1, $2, $5 }' "$WORK/s"; }

# "Confirm" floats over the lower boxes: a tap on a box behind it would press Confirm instead.
clear_of_confirm() { # clear_of_confirm LABEL: scroll until the box under LABEL is well above the button
  local i x y rest confirm
  for i in 1 2 3 4; do
    read -r x y rest <<<"$(field "$1")"; confirm=$(sheet | awk -F'\t' '$5 == "Confirm" { print $2; exit }')
    [ -n "$y" ] && [ -n "$confirm" ] && [ "$y" -lt $((confirm - $(px 100))) ] && return 0
    on "input swipe $(px 360) $(px 800) $(px 360) $(px 500) 500"; read_screen
  done
  return 1
}
# Grab fills in the account holder for both people, so both are always replaced.
# The national ID box on this form is optional and is never touched.
person() { # person 1|2 NAME PHONE NOTE
  local n=$1 name phone=$3 note=$4 side='người gửi' p; name=$(clean "$2"); TITLE=Sender
  [ "$n" = 2 ] && TITLE='Recipient 1' side='người nhận'
  p=$(nth secondary_text "$n" | cut -d' ' -f1,2); [ -n "$p" ] || p=$(find id proceed_text)
  has text "$TITLE" || { [ -n "$p" ] && touch_at $p && wait_for 10 text "$TITLE"; } || { stop "Grab không mở thông tin $side."; return 1; }
  # Only a name that reads the same without its accents is pasted: the later checks compare plain letters.
  COPIED=no; [ "$(printf %s "$2" | plain)" = "$name" ] && copy "$2" && COPIED=yes
  fill_name "$2" || { stop "Không điền được thông tin $side."; return 1; }
  # Grab comes back from a copy with the keyboard open on the last box used, and that keyboard covers
  # the note's box (2026-12-29: the note landed in the phone number). So: copy, close it, go on.
  COPIED=no; copy "$note" && COPIED=yes
  hide_keyboard
  fill 'Contact number' "$phone" || { stop "Không điền được thông tin $side."; return 1; }
  hide_keyboard
  clear_of_confirm 'Note to driver' && write_note "$note" || { stop "Không ghi được chỉ dẫn cho tài xế ($side)."; return 1; }
  hide_keyboard; tap text Confirm
  # Back on the details page, it must show this name and this number.
  for p in 1 2 3; do
    read_screen; case "$(nth secondary_text "$n")" in *"$name"*"${phone#0}") return 0 ;; esac
  done
  # Seen 2026-12-31: a 48-letter clinic name, "Please enter a valid name". The dump does not hold Grab's reason.
  stop "Grab không nhận thông tin $side. Kiểm tra tên (ngắn, ví dụ Nhân viên y tế) và số điện thoại."
}
# What the driver reads at each stop, in the "Note to driver" box (120 characters): the map
# point can be next door, this is the building.
place_note() { # place_note NAME ADDRESS
  local name=$1 address=$2 n
  case "$name" in D[0-9][0-9][0-9]) name="Diag Laboratories $name"; address=${address#Diag Laboratories, } ;; esac
  # Cartrack addresses often open with the client's name again, which pushed the street out of the box.
  case "${address:${#name}:1}" in
    ''|,) [ "$(clean "${address:0:${#name}}" | tr A-Z a-z)" != "$(clean "$name" | tr A-Z a-z)" ] || { address=${address:${#name}+1}; address=${address# }; } ;;
  esac
  n=$(printf %s "Đến $name${address:+, $address}" | tr '\000-\037' ' ' | sed 's/  */ /g; s/^ //; s/ $//'); while [ ${#n} -gt 120 ] && [ "${n%,*}" != "$n" ]; do n=${n%,*}; done
  n=${n:0:120}; echo "${n% }"
}
# Saving the sender makes Grab open the next form by itself: the recipient, or "Item details" if it
# already filled in a recipient.
sender() { person 1 "${O[pickup_contact]}" "${O[pickup_phone]}" "$(place_note "${O[pickup_name]}" "${O[pickup_address]}")"; }
recipient() { person 2 "${O[dropoff_contact]}" "${O[dropoff_phone]}" "$(place_note "${O[dropoff_name]}" "${O[dropoff_address]}")"; }
contacts_and_item() {
  sender || return 1
  on_page 6 text 'Recipient 1|Item details'
  if has text 'Item details'; then item && recipient; else recipient && item; fi
}

# Small, 1 kg, Medical, and the guarantee that is included: Grab preselects one that costs extra.
medical_on() { awk -F'\t' '$5 == "Medical" && $6 == "checked" { ok = 1 } END { exit !ok }' "$WORK/s"; }
type_on() { medical_on || { tap text Medical && read_screen && medical_on; }; } # a second tap would switch it off
WEIGHT=item_weight_text_input_edit_text
item() {
  local i y bad="Không điền được thông tin hàng hóa."
  if ! has text 'Item details'; then tap text 'Add item details' && wait_for 10 text 'Item details' || { stop "$bad"; return 1; }; fi
  on "input swipe $(px 360) $(px 1000) $(px 360) $(px 500) 400"; read_screen
  for i in 1 2 3 4; do
    has text Medical && break
    y=$(find text 'Food|Clothing|Electronics|Fragile' | cut -d' ' -f2); [ -n "$y" ] || break
    on "input swipe $(px 560) $y $(px 200) $y 900"; read_screen
  done
  # The page moves after each choice, so it is read again before the next tap.
  type_on && tap text Basic && read_screen && tap id $WEIGHT || { stop "$bad"; return 1; }
  retype "$(by_id $WEIGHT)" 1; hide_keyboard
  [ "$(by_id $WEIGHT)" = 1 ] || { stop "$bad"; return 1; }
  tap text Confirm; read_screen
  gone 5 text 'Item details' && on_page 5 text 'S - 1kg - .*' && has text 'Delivery Guarantee - 1 Basic *' || { stop "Grab không nhận thông tin hàng hóa."; return 1; }
}
