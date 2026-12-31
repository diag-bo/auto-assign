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
is "closed pieces still frozen: no second restart" "$(run '71 71 71 71 71 -' Asleep com.termux)" "$RESTART"
is "a new piece frozen after a restart" "$(run '71 71 71,72 71,72 -' Asleep com.termux)" "$RESTART$RESTART"
# An order cut short. go ANSWERS: the real loop, over the files the last run left; what it reports and places.
# CUT: where the phone stops the program: "early" before Book, "pressed" after it.
. <(sed -n '/^START_BY=/p;/^late()/p' order.sh); UNCLEAR=unclear
go() { ( WORK=$D; set -- "$@"; answers=("$@"); n=0; log() { :; }; adb() { :; }; json() { echo x; }; on() { :; }; leave() { :; }; driver() { :; }; front() { :; }
  in_use() { [ -n "$BUSY" ]; }; report() { echo "${O[id]} $1 $6"; return ${LOST:-0}; }
  call() { cat "$D/answer" 2>/dev/null; rm -f "$D/answer"; }
  place_order() { WHY=refused; CODE=c; late $BOOK_BY && return 1; echo "${O[id]} placing to ${O[dropoff_name]}"; [ "$CUT" = early ] && exit; : > "$WORK/pressed"; [ "$CUT" != pressed ] || exit; }
  sleep() { [ $((n += 1)) -le 3 ] || exit; [ $n = 1 ] || [ -z "$AGE" ] || O[claimed]=$((O[claimed] - AGE)); }
  eval "$(sed -n '/^take()/,/^}/p;/^begin()/,/^}/p;/^NOT_BOUGHT=/p;/^unfinished()/,/^}/p;/^give_up()/p' helper.sh)"; NOT_BOUGHT=notbought
  unfinished; eval "$(sed -n '/^state=; now_is/,$p' helper.sh)" ) | tr '\n' '|'; [ -e "$D/ordering" ] && echo kept; }
order() { rm -f "$D"/*; printf 'state=order\nid=8\ndropoff_name=D 016\n' > "$D/answer"; }
age() { sed -i "s/^claimed=.*/claimed=$(($(date +%s) - $1))/" "$D/ordering"; }
order; is "an order, whole" "$(go)" "8 placing to D 016|8 booked |"
order; is "cut before Book" "$(CUT=early go)" "8 placing to D 016|kept"
is "once more, the same order" "$(go)" "8 placing to D 016|8 booked |"
is "then it is over" "$(go)" ""
order; CUT=early go >/dev/null; is "cut a second time" "$(CUT=early go)" "8 placing to D 016|kept"
is "not a third time" "$(go)" "8 failed notbought|"
order; is "cut after Book" "$(CUT=pressed go)" "8 placing to D 016|kept"; is "never placed again" "$(go)" "8 failed unclear|"
order; CUT=early go >/dev/null; CUT=pressed go >/dev/null; is "the second try cut after Book" "$(go)" "8 failed unclear|"
order; CUT=early go >/dev/null; age 300; is "too old to start again" "$(go)" "8 failed notbought|"
order; CUT=early go >/dev/null; is "someone uses the phone: waits, then gives up" "$(BUSY=1 AGE=200 go)" "8 failed notbought|"
order; CUT=early go >/dev/null; age -500; is "the clock went back" "$(go)" "8 failed notbought|"
order; CUT=pressed go >/dev/null; is "our list did not hear it: kept" "$(LOST=1 go)" "8 failed unclear|kept"
order; CUT=pressed go >/dev/null; printf 'state=order\nid=9\ndropoff_name=D 001\n' > "$D/answer"; is "the next order starts clean" "$(go)|$([ -e "$D/again" ] && echo again)" "8 failed unclear|9 placing to D 001|9 booked ||"
rm -f "$D"/*; echo 8 > "$D/ordering"; is "a record from the old program" "$(go)" "8 failed unclear|"
[ $bad = 0 ] && echo "grab-phone watch: ok"; exit $bad
