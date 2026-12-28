# Reading the phone's screen and touching it. Sourced by helper.sh; runs in Termux on the phone.
G=com.grabtaxi.passenger
HERE=${HERE:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}
WORK=${WORK:-$HOME/.grab}; mkdir -p "$WORK"; chmod 700 "$WORK"

log() { echo "$(date '+%d/%m %H:%M:%S') $*" >> "$WORK/log"; }          # never names, phones or the token
on() { timeout 40 adb -s "127.0.0.1:$PORT" shell "$@" </dev/null; }
plain() { sed -f "$HERE/ascii.sed"; }

# read_screen: what is showing now -> $WORK/rows (as written) and $WORK/s (plain letters)
# The wake key first: the screen sleeps after 30 s without a touch, even while being read.
read_screen() {
  local i
  for i in 1 2 3; do
    on "input keyevent KEYCODE_WAKEUP; rm -f /sdcard/.g.xml; timeout 12 uiautomator dump /sdcard/.g.xml >/dev/null 2>&1; cat /sdcard/.g.xml 2>/dev/null; rm -f /sdcard/.g.xml" > "$WORK/x"
    if grep -q '</hierarchy>' "$WORK/x"; then
      awk -f "$HERE/screen.awk" "$WORK/x" > "$WORK/rows"; rm -f "$WORK/x"; plain < "$WORK/rows" > "$WORK/s"; return 0
    fi
    sleep 1
  done
  rm -f "$WORK/x"; : > "$WORK/rows"; : > "$WORK/s"; return 1
}
# find WHAT PATTERN: the topmost line whose id / text / desc matches PATTERN whole. Prints "x y".
find() { P="^($2)$" awk -F'\t' -v k="$1" '{ v = k == "id" ? $3 : k == "text" ? $5 : $6 } v ~ ENVIRON["P"] { r = $1 " " $2 } END { if (r) print r }' "$WORK/s"; }
has() { [ -n "$(find "$1" "$2")" ]; }
by_id() { awk -F'\t' -v i="$1" '$3 == i { print $5 }' "${2:-$WORK/s}"; }
# wait_for SECONDS WHAT PATTERN
wait_for() { local end=$((SECONDS + $1)); while :; do read_screen && has "$2" "$3" && return 0; [ $SECONDS -ge $end ] && return 1; sleep 1; done; }
# Taps land only on Grab. The one exception is "Don't allow" on Android's own question.
touch_at() { on "dumpsys window | grep mCurrentFocus | grep -q $G/ && input tap $1 $2"; }
tap() { local p; p=$(find "$1" "$2"); [ -n "$p" ] && touch_at $p; }
# The button has another id from the second time on ("permission_deny_and_dont_ask_again_button").
DENY='permission_deny.*_button'
refuse_permission() { local p; p=$(find id "$DENY"); [ -n "$p" ] && on "input tap $p"; }
# Only plain letters ever reach the phone's shell, so an address can never be a command.
clean() { printf %s "$1" | plain | tr -c 'A-Za-z0-9 ,./()+-' ' ' | sed 's/  */ /g; s/^ //; s/ $//'; }

# type_over N TEXT: rub out N characters and type TEXT, only while Grab itself is in front with the
# keyboard up. Android's permission question can appear at any moment, and a typed space presses
# "Allow" on it: on 2026-12-28 that gave Grab the phone's contacts. Checked again between words,
# so a question that appears halfway gets nothing.
type_over() {
  local w cmd ok="dumpsys window | grep mCurrentFocus | grep -q $G/"
  cmd="for i in 1 2 3 4 5 6; do dumpsys input_method 2>/dev/null | grep -q mInputShown=true && break; sleep 0.5; done; sleep 0.7
    $ok || exit 1; input keyevent KEYCODE_MOVE_END; input keyevent $(printf '67 %.0s' $(seq $(($1 + 3))))"
  for w in $2; do cmd="$cmd; $ok || exit 1; input text '$sp$w'"; local sp=%s; done
  on "$cmd; sleep 1"
}

front() { on "dumpsys window | grep mCurrentFocus"; }
wake() { on "input keyevent KEYCODE_WAKEUP; sleep 1; wm dismiss-keyguard; sleep 1"; ! front | grep -q NotificationShade; }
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
