# Reading the phone's screen and touching it. Sourced by helper.sh; runs in Termux on the phone.
G=com.grabtaxi.passenger
HERE=${HERE:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}
WORK=${WORK:-$HOME/.grab}; mkdir -p "$WORK"; chmod 700 "$WORK"

log() { echo "$(date '+%d/%m %H:%M:%S') $*" >> "$WORK/log"; }          # never names, phones or the token
on() { timeout 40 adb -s "127.0.0.1:$PORT" shell "$@" </dev/null; }
plain() { sed -f "$HERE/ascii.sed"; }

# read_screen: what is showing now -> $WORK/rows (as written) and $WORK/s (plain letters)
# The wake key first: the screen sleeps after 30 s without a touch, even while being read.
# Then away with "Swipe up to unlock", which some phones show even with no lock set.
read_screen() {
  local i
  for i in 1 2 3; do
    on "input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; rm -f /sdcard/.g.xml; timeout 12 uiautomator dump /sdcard/.g.xml >/dev/null 2>&1; cat /sdcard/.g.xml 2>/dev/null; rm -f /sdcard/.g.xml" > "$WORK/x"
    if grep -q '</hierarchy>' "$WORK/x"; then
      awk -f "$HERE/screen.awk" "$WORK/x" > "$WORK/rows"; rm -f "$WORK/x"; plain < "$WORK/rows" > "$WORK/s"
      # News about an order already on its way ("Your GrabExpress Driver is nearby.") covers any page.
      has text 'Your GrabExpress .*' && has text OK && [ $i -lt 3 ] && { tap text OK; sleep 1; continue; }
      return 0
    fi
    sleep 1
  done
  rm -f "$WORK/x"; : > "$WORK/rows"; : > "$WORK/s"; return 1
}
# find WHAT PATTERN: the topmost line whose id / text / desc matches PATTERN whole. Prints "x y".
find() { P="^($2)$" awk -F'\t' -v k="$1" '{ v = k == "id" ? $3 : k == "text" ? $5 : $6 } v ~ ENVIRON["P"] { r = $1 " " $2 } END { if (r) print r }' "$WORK/s"; }
has() { [ -n "$(find "$1" "$2")" ]; }
by_id() { awk -F'\t' -v i="$1" '$3 == i { print $5 }' "${2:-$WORK/s}"; }
# A reading takes about 3 s and first waits until the screen has been still for a second, so no pause
# is needed before one, except where Grab fetches something (the search list).
# wait_for SECONDS WHAT PATTERN: read until it shows. on_page: the same, but the last reading may do.
on_page() { has "$2" "$3" || wait_for "$@"; }
gone() { local end=$((SECONDS + $1)); while has "$2" "$3"; do [ $SECONDS -ge $end ] && return 1; read_screen; done; }
wait_for() { local end=$((SECONDS + $1)); while :; do read_screen && has "$2" "$3" && return 0; [ $SECONDS -ge $end ] && return 1; sleep 0.3; done; }
# The few fixed distances were measured on a 280 dpi screen; px N gives the same distance on this
# one. helper.sh asks the phone for DPI once, at the start.
px() { echo $(($1 * ${DPI:-280} / 280)); }
# The keyboard's "Done" key, as "x y": it depends on the phone and its keyboard, so ~/.grab/config sets it.
DONE=${DONE:-657 1392}
# Taps land only on Grab. The one exception is "Don't allow" on Android's own question.
touch_at() { on "dumpsys window displays | grep mCurrentFocus | grep -q $G/ && input tap $1 $2"; }
tap() { local p; p=$(find "$1" "$2"); [ -n "$p" ] && touch_at $p; }
# The button has another id from the second time on ("permission_deny_and_dont_ask_again_button").
DENY='permission_deny.*_button'
refuse_permission() { local p; p=$(find id "$DENY"); [ -n "$p" ] && on "input tap $p"; }
# Only plain letters ever reach the phone's shell, so an address can never be a command.
clean() { printf %s "$1" | plain | tr -c 'A-Za-z0-9 ,./()+-' ' ' | sed 's/  */ /g; s/^ //; s/ $//'; }

# type_over N TEXT: rub out N characters and type TEXT, only while Grab itself is in front with the
# keyboard up. Android's permission question can appear at any moment, and a typed space presses
# "Allow" on it: on 2026-12-28 that gave Grab the phone's contacts. Checked again between words,
# so a question that appears halfway gets nothing. Whoever calls this reads the box back.
# The phone's keyboard must be a plain one: Laban Key holds digits back, so "10, " became ",10 ".
IN_GRAB="dumpsys window displays | grep mCurrentFocus | grep -q $G/"
rub_out() { # rub_out N: the phone command that waits for the keyboard and empties the box
  echo "for i in 1 2 3 4 5 6; do dumpsys input_method 2>/dev/null | grep -q mInputShown=true && break; sleep 0.3; done; sleep 0.4
    $IN_GRAB || exit 1; input keyevent KEYCODE_MOVE_END; input keyevent $(printf '67 %.0s' $(seq $(($1 + 3)))); sleep 0.4"
}
type_over() {
  local w sp= cmd; cmd=$(rub_out "$1")
  for w in $2; do cmd="$cmd; $IN_GRAB || exit 1; input text '$sp$w'"; sp=%s; done
  on "$cmd"
}
# "input text" knows only plain letters, so Vietnamese is pasted. Android lets Termux copy only while
# Termux is in front: a second there and back, the way the home screen does it, and Grab keeps its form.
# The text goes to Termux's own window as base64, never into a command.
TTY=${TTY:-/dev/tty}
copy() { # copy TEXT
  on "$IN_GRAB || exit 1; am start -n com.termux/.app.TermuxActivity >/dev/null 2>&1; for i in 1 2 3 4 5 6 7 8 9 10; do dumpsys window displays | grep mCurrentFocus | grep -q com.termux/ && exit 0; sleep 0.1; done; exit 1" || return 1
  sleep 0.3; printf '\033]52;c;%s\a' "$(printf %s "$1" | base64 | tr -d '\n')" > "$TTY"; sleep 0.3
  on "am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -f 0x10200000 -n \$(cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER $G | tail -1) >/dev/null 2>&1; for i in 1 2 3 4 5 6 7 8 9 10; do $IN_GRAB && exit 0; sleep 0.1; done; exit 1"
}
paste_over() { on "$(rub_out "$1"); $IN_GRAB && input keyevent KEYCODE_PASTE"; } # paste_over N: as type_over, with what was copied

front() { on "dumpsys window displays | grep mCurrentFocus"; }
wake() { on "input keyevent KEYCODE_WAKEUP; sleep 1; wm dismiss-keyguard; sleep 1"; ! front | grep -q NotificationShade; }
# Grab's own call screen: a driver is ringing. Nothing may touch the phone then.
ringing() { read_screen && has text Accept && has text Decline; }
# Staff also book by hand on this phone. An app open on a lit screen is somebody's.
in_use() {
  on "dumpsys power | grep mWakefulness=" | grep -q Awake || return 1
  ! front | grep -qE 'launcher|NotificationShade|com\.termux|=null'
}

# The page behind the search is in the dump too, before the search box, and shows other addresses:
# everything read before the last search box is thrown away.
# result_rows: search results as "title<TAB>address" and their y, from $WORK/s
result_rows() {
  awk -F'\t' -v ys="$WORK/ys" '
    $3 ~ /^poi_.*search_space$/ { n = 0; t = ""; next }
    $5 == "" || $2 < 200 || $4 == "EditText" { next }
    $5 ~ /, (Vietnam|Viet Nam)$/ { if (t != "") { row[++n] = t "\t" $5; at[n] = y }; t = ""; next }
    { t = $5; y = $2 }
    END { printf "" > ys; for (i = 1; i <= n; i++) { print row[i]; print at[i] > ys } }' "$WORK/s"
}

call() { # call FUNCTION JSON -> the answer as plain text
  local r
  r=$(curl -sS --fail --max-time 25 -X POST "$URL/rest/v1/rpc/$1" -H "apikey: $KEY" -H 'Content-Type: application/json' --data-binary @- <<<"$2" 2>>"$WORK/log") || return 1
  r=${r#\"}; r=${r%\"}; printf '%b\n' "$r"
}
json() { local s=${1//\\/ }; s=${s//\"/ }; printf '"%s"' "$(printf %s "$s" | tr '\000-\037' ' ')"; }
