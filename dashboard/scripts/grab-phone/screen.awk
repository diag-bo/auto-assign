# uiautomator XML -> one line per thing on screen: x <TAB> y <TAB> id <TAB> class <TAB> text <TAB> description
# x,y is the middle, where a finger would tap. Later lines are drawn on top of earlier ones.
BEGIN { RS = "<node "; OFS = "\t" }
function at(k,   s) { if (!match($0, " " k "=\"[^\"]*\"")) return ""; s = substr($0, RSTART + length(k) + 3, RLENGTH - length(k) - 4); gsub(/[\t\r\n]|&#1[03];/, " ", s); return s }
NR > 1 {
  $0 = " " $0; b = at("bounds"); gsub(/[^0-9]+/, " ", b); split(b, p, " ")
  if (p[3] - p[1] < 4 || p[4] - p[2] < 4) next
  id = at("resource-id"); sub(/.*:id\//, "", id); c = at("class"); sub(/.*\./, "", c); t = at("text"); d = at("content-desc"); if (d == "" && at("checked") == "true") d = "checked"
  if (t == "" && d == "" && id == "" && c != "EditText") next
  print int((p[1] + p[3]) / 2), int((p[2] + p[4]) / 2), id, c, t, d
}
