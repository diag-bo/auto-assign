# The Gmail script that reads Grab's receipts

A Google Apps Script in the Gmail inbox that gets Grab's "Hoá đơn GrabExpress của bạn" mails. Every 5 minutes it reads the order code, the fare and the two addresses of each new receipt and gives them to Supabase (`grab_mail_receipt`). Free, no server of ours, no Vercel CPU.

- The order is on "Gửi qua Grab" → it becomes "Đã giao", and `src/lib/grab-settle.ts` completes its Cartrack job on the engine's next ping.
- Nobody wrote the order down → the receipt is shown there under "hóa đơn Grab chưa gắn với job" for 7 days. Nothing on Cartrack changes until an admin gives it a job.
- Our list says cancelled → a red warning.

It only accepts a mail that Gmail itself confirms came from grab.com, that says "Hàng đã được giao", and that holds one order code and one total. Anything else is skipped and noted under "Executions" in Apps Script. So a **forwarded** receipt, or one in another language, does not count. It does not know about cancelled orders: only the office phone does, for its own.

## Setup, once per inbox

1. Sign in to that Gmail, open https://script.google.com, "New project".
2. Project Settings → tick "Show "appsscript.json" manifest file in editor". Replace that file with `appsscript.json` from here.
3. Replace `Code.gs` with ours, with the three `PASTE_…` values filled in. They are never saved in this repository.
4. Choose `setUp`, press Run, and allow what Google asks: read (not send or delete) this inbox, call an outside service, run by itself.
5. "Executions" shows each run. Google mails the inbox's owner when runs fail.

Use an inbox that gets only Grab's mail: Google's permission is for the whole inbox. The database keeps only the token's hash (`grab_phone.mail_token_hash`); a new hash stops an old script. Several inboxes can use the same token.

Test, no Google needed: `npx --no-install tsx scripts/grab-mail/Code.test.mts`.
