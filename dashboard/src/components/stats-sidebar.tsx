"use client";

import type { DeploymentBeat } from "@/lib/smart-log-kv";

interface ServiceStatusProps {
  mappingCount: number;
  pscRouteCount: number;
  lastChecked: string | null;
  /** One per deployment that pinged in the last 24h. Empty on a single-account
   *  setup, which keeps the pill on its original shared-heartbeat behaviour. */
  deployments?: DeploymentBeat[];
}

function hhmm(ts: string): string {
  return new Date(ts).toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  });
}

/**
 * The engine's heartbeat, worked out for the on/off switch that shows it
 * (2026-12-08: the separate "Cập nhật" pill beside the switch said the same
 * thing twice). `fresh` = every deployment beat in the last ~6 min (2 missed
 * cron pings), or the shared stamp did when there is only one deployment.
 */
export function serviceHeartbeat({ mappingCount, pscRouteCount, lastChecked, deployments = [] }: ServiceStatusProps) {
  const label = lastChecked ? hhmm(lastChecked) : null;
  const checkedMs = lastChecked ? new Date(lastChecked).getTime() : 0;
  const staleCount = deployments.filter((d) => !d.fresh).length;
  const fresh = deployments.length > 0
    ? staleCount === 0
    : checkedMs > 0 && Date.now() - checkedMs < 6 * 60 * 1000;
  const tooltip = [
    fresh
      ? `Lượt tự động gán gần nhất: ${label ?? "—"}`
      : `Không có lượt tự động gán nào từ ${label ?? "—"} (quá 6 phút)`,
    ...(deployments.length > 1
      ? [`${deployments.length - staleCount}/${deployments.length} máy chủ có tín hiệu`, ...deployments.map((d) => `${d.id}: ${d.fresh ? "OK" : "mất tín hiệu"} (${hhmm(d.ts)})`)]
      : []),
    `${mappingCount} mapping(s) · ${pscRouteCount} PSC route(s) loaded`,
  ].join("\n");
  return { fresh, label, tooltip };
}
