#!/usr/bin/env bash
# bash scripts/grab-phone/watch.test.sh — when the watcher restarts the helper, and what an interrupted order says.
# No phone needed: the phone's commands below only record what they are asked.
cd "$(dirname "$0")" || exit 1; D=$(mktemp -d); trap 'rm -rf "$D"' EXIT; bad=0
is() { [ "$2" = "$3" ] || { echo "FAIL $1: wanted [$3], got [$2]"; bad=1; }; }
# run LOOKS SCREEN FRONT: LOOKS = frozen pieces at each look, "-" for none; 7x are Termux's, 9x another app's
run() {
  rm -f "$D"/*; printf '%s\n' $1 > "$D/looks"; echo "$2" > "$D/screen"
  ( export FROZEN="$D/frozen" W="$D/w" SCREEN=$2 FRONT=$3 D
    sleep() { [ "$1" = 20 ] || return 0; [ -s "$D/looks" ] || { echo 0 > "$W.pid"; return 0; }; head -1 "$D/looks" | tr ',-' '\n ' > "$FROZEN"; sed -i 1d "$D/looks"; }
    stat() { case "$3" in /data/data/*|/proc/7*) echo 100 ;; *) echo 200 ;; esac; }
    dumpsys() { [ "$1" = power ] && echo "mWakefulness=$SCREEN" || echo "mCurrentFocus=$FRONT/x"; }
    am() { echo "am $1" >> "$D/did"; }; input() { echo "$*" >> "$D/did"; }; wm() { :; }
    set -- 5555; . ./watch.sh )
  [ ! -e "$D/did" ] || tr '\n' '|' < "$D/did"
}
RESTART='am force-stop|keyevent KEYCODE_WAKEUP|am start|text bash%s~/grab-phone/helper.sh%s5555%sagain|keyevent KEYCODE_ENTER|keyevent KEYCODE_HOME|keyevent KEYCODE_SLEEP|'
is "nothing frozen" "$(run '- - -' Asleep com.termux)" ""
is "frozen once, then free" "$(run '71 - 71 -' Asleep com.termux)" ""
is "the same piece twice" "$(run '71 71 -' Asleep com.termux)" "$RESTART"
is "among other apps" "$(run '91,71 92,71,91 -' Asleep com.termux)" "$RESTART"
is "another piece each time" "$(run '71 72 73' Asleep com.termux)" ""
is "only other apps frozen" "$(run '91 91 91' Asleep com.termux)" ""
is "screen on: hands off" "$(run '71 71 71' Awake com.termux)" ""
is "Termux does not open: nothing typed" "$(run '71 71 -' Asleep com.other)" 'am force-stop|keyevent KEYCODE_WAKEUP|am start|'
# An order that was cut short is reported as unclear, once, and never placed again.
cut_short() { ( WORK=$D; UNCLEAR=unclear; log() { :; }; report() { echo "${O[id]} $1 $6"; return $OK; }
  eval "$(sed -n '/^unfinished()/,/^}/p' helper.sh)"; OK=$2; [ -n "$1" ] && echo "$1" > "$WORK/ordering"; unfinished; [ -e "$WORK/ordering" ] && echo kept ); }
rm -f "$D"/*
is "no order was under way" "$(cut_short '' 0)" ""
is "interrupted order" "$(cut_short 8 0)" "8 failed unclear"
is "not told yet: said again next time" "$(cut_short 8 1)" "$(printf '8 failed unclear\nkept')"
[ $bad = 0 ] && echo "grab-phone watch: ok"; exit $bad
