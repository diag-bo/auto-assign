# The helper's watcher. helper.sh starts it through adb, so it runs outside Termux: the phone's
# app freezer, which stopped one step of an order for good on 2026-12-29, does not touch it.
#   sh watch.sh PORT
# A piece of Termux found frozen twice, 20 s apart, is stuck: Termux is closed and the helper is
# started again. It never orders anything: the helper knows how far the interrupted order got.
PORT=$1; FROZEN=${FROZEN:-/dev/freezer/frozen/cgroup.procs}; W=${W:-/data/local/tmp/grab-watch}; T=com.termux
front() { dumpsys window displays | grep mCurrentFocus; }
frozen() { # the frozen pieces of Termux, by number
  local u p; u=$(stat -c %u /data/data/$T 2>/dev/null)
  for p in $(cat "$FROZEN" 2>/dev/null); do [ -n "$u" ] && [ "$(stat -c %u /proc/$p 2>/dev/null)" = "$u" ] && echo $p; done
}
# Without those a restart has already closed: frozen, they only go away when the phone lets them, and
# on 2026-12-31 they probably set off the second restart, 50 s after the first.
stuck() {
  local p all; all=" $(frozen | tr '\n' ' ')"
  for p in $(cat $W.dead 2>/dev/null); do case "$all" in *" $p "*) echo $p ;; esac; done > $W.left; mv $W.left $W.dead
  for p in $all; do grep -qx $p $W.dead || echo $p; done
}
# Only with the screen off: lit, someone is using the phone or a driver is ringing.
asleep() { dumpsys power | grep -q mWakefulness=Asleep; }
again() {
  echo "$(date '+%d/%m %H:%M:%S') frozen, started again" >> $W.log
  am force-stop $T; sleep 1; frozen > $W.dead; input keyevent KEYCODE_WAKEUP; sleep 1; wm dismiss-keyguard
  am start -n $T/.app.TermuxActivity >/dev/null 2>&1; sleep 4
  front | grep -q $T/ || return 1
  input text "bash%s~/grab-phone/helper.sh%s$PORT%sagain"; input keyevent KEYCODE_ENTER; sleep 5
  front | grep -q $T/ && input keyevent KEYCODE_HOME && input keyevent KEYCODE_SLEEP
  return 0
}
echo $$ > $W.pid; before=
# A newer watcher takes over by writing its own number.
while sleep 20; [ "$(cat $W.pid 2>/dev/null)" = $$ ]; do
  now=" $(stuck | tr '\n' ' ')"; same=
  for p in $now; do case "$before" in *" $p "*) same=1 ;; esac; done
  before=$now
  [ -n "$same" ] && asleep && { again; before=; sleep 60; }
done
