# Grab Express's "Delivery Details" page. Sourced by helper.sh.
service_standard() { # the sheet opens by itself, on the dearer "Priority"
  has id tv_delivery_type_title || return 0
  tap text 'Standard' && sleep 1 && read_screen && tap text 'Select Delivery Type' && sleep 2
  read_screen; ! has id tv_delivery_type_title || { stop "Không chọn được loại giao Standard."; return 1; }
}

delivery_details() {
  wait_for 25 text 'Delivery Details|How.d you like it delivered\?' || { stop "Grab không mở trang chi tiết đơn."; return 1; }
  service_standard || return 1
  # Both places must still be the ones chosen.
  [ "$(by_id primary_text | sed -n 1p)" = "$FROM" ] && [ "$(by_id primary_text | sed -n 2p)" = "$TO" ] ||
    { stop "Địa chỉ trên Grab không khớp với địa chỉ đã chọn."; return 1; }
  contacts_and_item || return 1
  read_screen; tap text 'Review Order'
  wait_for 15 text 'Book delivery' || { stop "Grab không mở trang xem lại đơn."; return 1; }
}

# field LABEL: the text box under that label, as "x y current text"
field() { awk -F'\t' -v l="$1" '$4 == "EditText" && seen { print $1, $2, $5; exit } $5 == l { seen = 1 }' <(sheet); }
# The page under a form is in the dump as well; a form starts at its own title.
sheet() { awk -F'\t' -v t="$TITLE" '{ l[NR] = $0 } $5 == t { from = NR } END { if (from) for (i = from; i <= NR; i++) print l[i] }' "$WORK/s"; }
retype() { type_over ${#1} "$2"; read_screen; } # retype OLD NEW: into the box that has the cursor
fill() { # fill LABEL VALUE: replace what is there, then read it back
  local x y old v; v=$(clean "$2")
  read -r x y old <<<"$(field "$1")"; [ -n "$y" ] || return 1
  [ "$old" = "$v" ] && return 0
  touch_at "$x" "$y"; sleep 1; retype "$old" "$v"
  read -r x y old <<<"$(field "$1")"; [ "$old" = "$v" ]
}
# The name box is on screen but missing from the dump: it is always 95 above "Contact number".
# Tapping it opens a small pop-up with its own box; Grab may ask for the phone's contacts, always no.
BOOK_BOX=express_phone_book_search_box
fill_name() {
  local y i quiet=0; y=$(find text 'Contact number' | cut -d' ' -f2); [ -n "$y" ] || return 1
  touch_at 360 $((y - 95))
  # Grab's question about the phone's contacts can come up a moment after the box does: answer
  # it with "Don't allow", and go on only when the box has been alone on two reads in a row.
  for i in 1 2 3 4 5 6; do
    read_screen
    if has id "$DENY"; then refuse_permission; quiet=0; sleep 1
    elif has id $BOOK_BOX; then quiet=$((quiet + 1)); [ $quiet = 2 ] && break; fi
  done
  [ $quiet = 2 ] || { log 'name box did not settle'; return 1; }
  retype "$(by_id $BOOK_BOX)" "$1"
  [ "$(by_id $BOOK_BOX)" = "$1" ] || retype "$(by_id $BOOK_BOX)" "$1"
  [ "$(by_id $BOOK_BOX)" = "$1" ] || { log 'name was not typed right'; return 1; }
  # Only the keyboard's own "Done" keeps the name: Back drops it, Enter and a tap outside do nothing.
  touch_at 657 1392; sleep 1; read_screen; ! has id $BOOK_BOX
}
# An open keyboard covers the buttons, yet the dump lists them as if it were not there.
hide_keyboard() { on "dumpsys input_method 2>/dev/null | grep -q mInputShown=true && input keyevent KEYCODE_BACK; sleep 1"; read_screen; }
nth() { awk -F'\t' -v i="$1" -v n="$2" '$3 == i && ++c == n { print $1, $2, $5 }' "$WORK/s"; }

# Grab fills in the account holder for both people, so both are always replaced.
# The national ID box on this form is optional and is never touched.
person() { # person 1|2 NAME PHONE
  local n=$1 name phone=$3 side='người gửi' p; name=$(clean "$2"); TITLE=Sender
  [ "$n" = 2 ] && TITLE='Recipient 1' side='người nhận'
  p=$(nth secondary_text "$n" | cut -d' ' -f1,2); [ -n "$p" ] || p=$(find id proceed_text)
  [ -n "$p" ] && touch_at $p && wait_for 10 text "$TITLE" || { stop "Grab không mở thông tin $side."; return 1; }
  fill_name "$name" && fill 'Contact number' "$phone" || { stop "Không điền được thông tin $side."; return 1; }
  hide_keyboard; tap text Confirm; sleep 2; read_screen
  # Back on the details page, it must show this name and this number.
  p=$(nth secondary_text "$n")
  case "$p" in *"$name"*"${phone#0}") ;; *) stop "Grab không nhận thông tin $side."; return 1 ;; esac
}
# Saving the sender makes Grab open "Item details" by itself, so the item is filled in between.
contacts_and_item() {
  person 1 "${O[pickup_contact]}" "${O[pickup_phone]}" && item && person 2 "${O[dropoff_contact]}" "${O[dropoff_phone]}"
}

# Small, 1 kg, Medical, and the guarantee that is included: Grab preselects one that costs extra.
medical_on() { awk -F'\t' '$5 == "Medical" && $6 == "checked" { ok = 1 } END { exit !ok }' "$WORK/s"; }
type_on() { medical_on || { tap text Medical && sleep 1 && read_screen && medical_on; }; } # a second tap would switch it off
WEIGHT=item_weight_text_input_edit_text
item() {
  local i y bad="Không điền được thông tin hàng hóa."
  if ! has text 'Item details'; then tap text 'Add item details' && wait_for 10 text 'Item details' || { stop "$bad"; return 1; }; fi
  on "input swipe 360 1000 360 500 400; sleep 1"; read_screen
  for i in 1 2 3 4; do
    has text Medical && break
    y=$(find text 'Food|Clothing|Electronics|Fragile' | cut -d' ' -f2); [ -n "$y" ] || break
    on "input swipe 560 $y 200 $y 900; sleep 1"; read_screen
  done
  # The page moves after each choice, so it is read again before the next tap.
  type_on && tap text Basic && sleep 1 && read_screen && tap id $WEIGHT || { stop "$bad"; return 1; }
  retype "$(by_id $WEIGHT)" 1; hide_keyboard
  [ "$(by_id $WEIGHT)" = 1 ] || { stop "$bad"; return 1; }
  tap text Confirm; sleep 2; read_screen
  ! has text 'Item details' && has text 'S - 1kg - .*' && has text 'Delivery Guarantee - 1 Basic *' || { stop "Grab không nhận thông tin hàng hóa."; return 1; }
}
