# The office phone that orders Grab

A Bash program in Termux on the shared Android phone. It takes requests from Điều chỉnh job → Gửi qua Grab, orders them in the Grab app, and writes back the code, fare and driver. No Grab API, no computer, nothing paid.

**State (2026-12-28): ready for a first real order, none placed by it yet.** A full trial ran on the phone alone, from an empty form to the review page, in about 5 minutes with "Book delivery" locked off. Not proven yet: the tap on "Book delivery" and what follows it, a phone restart, and running for hours.

## How it decides

- Asks Supabase (`grab_phone_claim`) every 20 s with its own token; the database holds only the token's hash. It is given nothing while the dashboard switch is off, and nothing older than 30 minutes.
- Skips its turn while someone has an app open on a lit screen: staff also book by hand on this phone.
- Address: a PSC by its place saved in Grab under its code, anything else by the same house number and street in the ward around our GPS point (`match.awk`). No exact match, no order.
- Item: S, 1 kg, Medical, "Basic" guarantee. Grab preselects "Light", which adds 1.000đ to each order.
- Service: Bike, Standard.
- Both contacts are always replaced: Grab fills in the account holder. The national ID box is left empty, and Grab's request to read the phone's contacts is declined.
- A new order starts on the account holder's own card. The helper switches to Work → LOG 2000k and books only if the review page then says "LOG 2000k / Bill to company" and shows both names and numbers asked for.
- After Book is tapped there is no retry. No code seen, or a selfie asked for: the request says "Không rõ đã đặt hay chưa" and a person checks the app.

## Running it

On the phone: Developer options → Wireless debugging on (allowed once with Termux itself, `adb pair`). The port changes every time it is switched on or the phone restarts.

    bash ~/grab-phone/helper.sh PORT

`~/.grab/config` (never in this repository) holds `URL`, `KEY` (publishable) and `TOKEN`. `bash helper.sh PORT try FILE` walks through one order without tapping Book.

Tests, no phone needed: `bash match.test.sh`, `bash lib.test.sh`.
