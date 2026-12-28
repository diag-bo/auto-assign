# Which of Grab's search results is the address we were given? Prints its row number, or
# "NO <reason>". Never guesses: a wrong pick is a paid trip to another city.
#   awk -v name=D014 -v address="495 Cach Mang Thang 8, ..." -v has_gps=1 -f match.awk near.txt found.txt
# near.txt  = what Grab lists around our GPS point; found.txt = what it lists for the address.
# With -v query=1 it prints what to type instead: number, street and each ward around the point.
# Grab finds a place far better that way than by our full address.
# Rows are "title<TAB>address", plain ASCII. Grab writes an address as
# "495 Cach Mang Thang 8, P.Thu Dau Mot, TP.Ho Chi Minh, 75000, Vietnam".
function norm(s) {
  s = tolower(s); gsub(/[.()]/, " ", s); gsub(/[ \t]+/, " ", s); gsub(/^ | $/, "", s); return s
}
# "175a duong le hong phong" -> num "175a", street "le hong phong". "414 - 420 cao thang" -> 414.
function house(s,   n, t) {
  s = norm(s); sub(/^so (nha )?/, "", s); num = ""; street = ""
  if (!match(s, /^[0-9]+[a-z]?(\/[0-9]+[a-z]?)*/)) return 0
  num = substr(s, 1, RLENGTH); t = substr(s, RLENGTH + 1)
  if (t != "" && t !~ /^[ -]/) return 0
  sub(/^ *- *[0-9]+[a-z]?/, "", t)
  gsub(/^ +/, "", t); sub(/^(duong|d|đ) /, "", t); sub(/ (street|st)$/, "", t); gsub(/^ | $/, "", t)
  street = t; return t != ""
}
# The ward is the part before "city, postcode, Vietnam".
function ward(a,   n, p, w) {
  n = split(a, p, ","); if (n < 4) return ""
  w = norm(p[n - 3]); sub(/^(p|phuong|x|xa|tt|dac khu) /, "", w); sub(/ (ward|commune)$/, "", w); return w
}
BEGIN {
  FS = "\t"; n = split(address, part, ",")
  for (i = 1; i <= n && !want; i++) if (house(part[i])) { want = num; road = street }
  rest = " " norm(address) " "; gsub(/,/, " ", rest); gsub(/ +/, " ", rest)
}
{ file = FILENAME == ARGV[1] ? 1 : 2 }
file == 1 { w = ward($2); if (w != "" && !(w in around)) { around[w] = 1; if (query && want && ++asked <= 2) print want " " road ", " w }; next }
{
  row++; if (pick) next
  w = ward($2); if (w == "") next
  split($2, p, ",")
  # A place saved in Grab under our PSC code was put there by us.
  same = (name ~ /^D[0-9][0-9][0-9]$/ && $1 == name)
  if (!same && want && house(p[1])) same = (num == want && street == road)
  if (!same) next
  hits++
  if (has_gps ? (w in around) : index(rest, " " w " ")) pick = row
}
END {
  if (query) exit
  if (pick) print pick
  else if (!want && !hits) print "NO dia chi khong co so nha va ten duong"
  else if (!hits) print "NO Grab khong co dung so nha nay"
  else print "NO dia chi trung ten nhung o khu vuc khac"
}
