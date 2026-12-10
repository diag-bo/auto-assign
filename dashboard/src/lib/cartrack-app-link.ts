/**
 * A link that opens the Cartrack Driver App, whose refresh sends a new position at
 * once — offered wherever the server found the app's last fix missing or old
 * (one-tap chấm công, Báo kẹt xe). The page itself asks the browser for nothing.
 * Android: an intent that launches the app (Play Store if it is not installed).
 * iOS has no public link into the app, so its App Store page, which shows "Mở".
 */
const ANDROID_APP = "com.cartrack.driverapp";
const IOS_APP_STORE = "https://apps.apple.com/vn/app/id1609405696";

export function cartrackAppLink(): string {
  if (typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)) {
    const store = encodeURIComponent(`https://play.google.com/store/apps/details?id=${ANDROID_APP}`);
    return `intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${ANDROID_APP};S.browser_fallback_url=${store};end`;
  }
  return IOS_APP_STORE;
}
