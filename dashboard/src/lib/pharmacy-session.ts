/**
 * Sign-in for /pharmacy → "Doanh thu" (the cash report names patients and what they
 * paid). Same Labcenter login and signed cookie as /sales and the dashboard, its own
 * cookie and kind, so a pharmacist's sign-in never opens the điều phối dashboard.
 * Let in: Labcenter's "pharmacist" role (the people who need the report, user
 * 2026-12-11) and "delivery-admin" (a dashboard sign-in already counts too).
 */
import type { NextRequest } from "next/server";
import { adminUser } from "./admin-session";
import { SALES_COOKIE_MAX_AGE, signUserToken, verifyUserToken, type SalesUser } from "./sales-session";

export const PHARMACY_COOKIE = "pharmacy_session";
export const PHARMACY_ROLES = ["pharmacist", "delivery-admin"];

export const PHARMACY_COOKIE_OPTS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production",
  maxAge: SALES_COOKIE_MAX_AGE, // 7 days, renewed whenever the tab opens
};

export const signPharmacySession = (user: SalesUser) => signUserToken("pharmacy", user);
export const verifyPharmacySession = (token: string | undefined | null) => verifyUserToken("pharmacy", token);

/** The pharmacy sign-in, or the dashboard's. null = neither. */
export const pharmacyUser = (req: NextRequest): SalesUser | null =>
  verifyPharmacySession(req.cookies.get(PHARMACY_COOKIE)?.value) ?? adminUser(req);
