"use client";

import { useEffect, useState, type ReactNode } from "react";

export type LabcenterUser = { email: string; name: string };

const rememberKey = (endpoint: string) => `labcenter-gate:${endpoint}`;
/** Who was signed in on this device last time (name + email only; the cookie is the login). */
function remember(endpoint: string, user: LabcenterUser | null) {
  try {
    if (user) localStorage.setItem(rememberKey(endpoint), JSON.stringify({ email: user.email, name: user.name }));
    else localStorage.removeItem(rememberKey(endpoint));
  } catch { /* storage off: the page just waits for the check next time */ }
}

/** Sign-in with the person's own Labcenter account in front of a page — /sales
 *  (`/api/sales/login`) and the điều phối dashboard (`/api/dashboard-login`). The
 *  server keeps only the confirmed email + name in a signed cookie; this form is the
 *  screen, the API checks are the lock. */
export function LabcenterGate({ endpoint, label, children, inline, hint }: {
  endpoint: string;
  label: string;
  /** A section of a page rather than the whole screen (/pharmacy: the calculator above is open). */
  inline?: boolean;
  hint?: string;
  children: (user: LabcenterUser, logout: () => void) => ReactNode;
}) {
  const [user, setUser] = useState<LabcenterUser | null | undefined>(undefined);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Asked on open AND whenever the page comes back to the screen: a home-screen app stays
  // open for days, and each ask renews the login (7 days), so it never runs out under it.
  //
  // The page does not wait for that answer when this device was signed in last time:
  // the remembered name opens it at once and its own loads start in parallel with the
  // check. Only the screen is optimistic — every API checks the cookie itself — and a
  // "no" from the check swaps the page for the form a moment later.
  useEffect(() => {
    const key = rememberKey(endpoint);
    let remembered: LabcenterUser | null = null;
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "null");
      if (v && typeof v.email === "string" && typeof v.name === "string") remembered = { email: v.email, name: v.name };
    } catch { /* storage off or junk: just wait for the check */ }
    if (remembered) setUser(remembered);
    const check = (first: boolean) => fetch(endpoint).then((r) => r.json())
      .then((d) => { setUser(d.user ?? null); remember(endpoint, d.user ?? null); })
      // Offline on open: a remembered sign-in stays (its loads fail on their own).
      .catch(() => { if (first && !remembered) setUser(null); });
    check(true);
    const onShow = () => { if (document.visibilityState === "visible") check(false); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [endpoint]);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) { setUser(data.user); remember(endpoint, data.user); setPassword(""); }
      else setError(data.error ?? "Đăng nhập thất bại");
    } catch {
      setError("Không kết nối được máy chủ");
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await fetch(endpoint, { method: "DELETE" }).catch(() => {});
    remember(endpoint, null);
    setUser(null);
  };

  if (user === undefined) return <div className={inline ? "h-24" : "min-h-screen bg-slate-100"} />;
  if (user) return children(user, logout);

  return (
    <div className={inline ? "p-3 sm:p-4" : "min-h-screen bg-slate-100 flex flex-col items-center p-4"}>
      <form onSubmit={login} className={`w-full max-w-sm bg-white rounded-2xl shadow border p-6 space-y-4 ${inline ? "" : "mt-12"}`}>
        <div>
          <p className="text-xs font-medium text-slate-400 uppercase tracking-wide">{label}</p>
          <h1 className="text-xl font-bold text-slate-800 mt-0.5">Đăng nhập Labcenter</h1>
          <p className="text-xs text-slate-400 mt-1">{hint ?? "Dùng tài khoản Labcenter (Sapoche) của bạn!"}</p>
        </div>
        <label className="block">
          <span className="block text-sm font-semibold text-slate-700 mb-1">Email</span>
          <input
            type="email" autoComplete="username" required value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full border rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
          />
        </label>
        <label className="block">
          <span className="block text-sm font-semibold text-slate-700 mb-1">Mật khẩu</span>
          <input
            type="password" autoComplete="current-password" required value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full border rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
          />
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <button
          type="submit" disabled={busy}
          className="w-full bg-blue-600 text-white rounded-xl py-2.5 text-sm font-semibold hover:bg-blue-700 disabled:opacity-60"
        >
          {busy ? "Đang đăng nhập..." : "Đăng nhập"}
        </button>
      </form>
    </div>
  );
}
