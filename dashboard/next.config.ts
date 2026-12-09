import type { NextConfig } from "next";
import path from "node:path";
// The version tag beside "Fleet" in the dashboard header: which merge this build is
// (PR number from the squash-merge title, short commit) and when it was built, VN
// time. Baked in at build time, so it costs no request; a page left open keeps
// showing the build it loaded until it is reloaded.
const commitTitle=(process.env.VERCEL_GIT_COMMIT_MESSAGE??"").split("\n")[0].trim();
const builtAt=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Ho_Chi_Minh",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date()).replace(",","");
const nextConfig:NextConfig={
  env:{
    NEXT_PUBLIC_BUILD_PR:commitTitle.match(/\(#(\d+)\)$/)?.[1]??"",
    NEXT_PUBLIC_BUILD_SHA:(process.env.VERCEL_GIT_COMMIT_SHA??"").slice(0,7)||"local",
    NEXT_PUBLIC_BUILD_TITLE:commitTitle,
    NEXT_PUBLIC_BUILD_AT:builtAt,
  },
  outputFileTracingRoot:path.resolve(process.cwd(),".."),
  serverExternalPackages:["@sparticuz/chromium-min","playwright-core","otplib"],
  outputFileTracingIncludes:{"/api/morning-sync":["./node_modules/playwright-core/browsers.json"],"/api/misa-sync/**/*":["./node_modules/playwright-core/browsers.json"],"/api/misa-sync":["./node_modules/playwright-core/browsers.json"],"/api/overtime":["./node_modules/playwright-core/browsers.json"],"/api/overtime/**/*":["./node_modules/playwright-core/browsers.json"]},
};
export default nextConfig;
