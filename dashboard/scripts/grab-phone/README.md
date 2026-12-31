# The office phone that orders Grab

A Bash program in Termux on the shared Android phone. It takes requests from Điều chỉnh job → Gửi qua Grab, orders them in the Grab app, and writes back the code, fare and driver. No Grab API, no computer, nothing paid.

**State (2026-12-29): ready for a first real order, none placed by it yet.** The office phone is now a OnePlus 8T. A full trial ran on it alone, from an empty form to the review page, in under 3 minutes with "Book delivery" locked off. Not proven yet: the tap on "Book delivery" and what follows it, a phone restart, and running for hours.

## How it decides

- Asks Supabase (`grab_phone_claim`) every 20 s with its own token; the database holds only the token's hash. It is given nothing while the dashboard switch is off, and nothing older than 30 minutes.
- Skips its turn while someone has an app open on a lit screen: staff also book by hand on this phone.
- Address: our GPS point decides. Grab lists the places there; it takes our own house number and street if listed, else the first one, which can be next door. Only without a point, or with nothing listed, does it search by address, then by our PSC code, and then it wants an exact match (`match.awk`). A wrong point in our records therefore sends the driver to the wrong place.
- Driver's note: "Đến Diag Laboratories D001" (or the client's name on Cartrack, no address) goes in "Note to driver" of both stops, so the driver knows which building it is. At the drop-off it ends with "Gửi trực tiếp cho nhân viên hoặc lễ tân" (`HAND_OVER` in `forms.sh`). The note written on our page is internal and is not sent to Grab. It is pasted, because Android can type only plain letters, and it replaces what the phone's clipboard held. If the box does not read back exactly, the same note is typed without accents.
- Item: S, 1 kg, Medical, "Basic" guarantee. Grab preselects "Light", which adds 1.000đ to each order.
- Service: Bike, Standard. No order unless the page itself says Standard: Grab opens on the dearer Priority.
- Both contacts are always replaced: Grab fills in the account holder. The national ID box is left empty, and Grab's request to read the phone's contacts is declined.
- A new order starts on the account holder's own card. The helper switches to Work → LOG 2000k and books only if the review page then says "LOG 2000k / Bill to company" and shows both names and numbers asked for.
- After Book is tapped there is no retry. No code seen, or a selfie asked for: the request says "Không rõ đã đặt hay chưa" and a person checks the app.

## Running it

The phone needs USB debugging on, no screen lock, Grab signed in with the account that has LOG 2000k, Termux from Google Play with its `android-tools` package, and Android's own keyboard as the default (Laban Key swaps digits and commas). Termux must be allowed to always run in the background, or the phone stops it from asking for work while the screen is off: answer Android's own question with "Allow", and on a OnePlus also turn on Settings → Apps → Termux → Battery usage → "Allow background activity" (without it Termux is frozen about 10 seconds after the screen goes off).

A computer with a cable sets the fixed port once. It stays until the phone restarts, and Wireless debugging can be off:

    adb tcpip 5555

Then in Termux:

    bash ~/grab-phone/helper.sh 5555

The helper starts `watch.sh` on the phone, outside Termux. If the phone's battery saver freezes a piece of Termux, which it can do in the middle of an order with both settings above on, the watcher closes Termux and starts the helper again within about a minute of the screen going off. The helper notes the moment before it presses Book. Cut short before that, nothing was bought: it does the order once more by itself, if our list handed it out less than 4 minutes ago, and otherwise says "Chưa đặt Grab". Cut short after that, it never orders again: the request says "Không rõ đã đặt hay chưa" and a person checks the app. Its record is `/data/local/tmp/grab-watch.log`.

`~/.grab/config` (never in this repository) holds `URL`, `KEY` (publishable) and `TOKEN`, plus `DONE="x y"`: where the keyboard's "Done" key is on this phone's screen. `bash helper.sh PORT try FILE` walks through one order without tapping Book. `bash helper.sh PORT look CODE RECIPIENT` reads in Grab how one order ended.

Before booking, the phone takes the first discount Grab lists for the order (`offer` in `forms.sh`), never gift codes or GrabCoins. After booking, it looks each order up in Grab's history every 5 minutes for 12 hours (`follow.sh`) and reports delivered or cancelled; what that does to the Cartrack job is `src/lib/grab-settle.ts`.

Tests, no phone needed: `bash match.test.sh`, `bash lib.test.sh`, `bash watch.test.sh`.
