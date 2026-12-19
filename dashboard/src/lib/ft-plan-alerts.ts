// Admins appear as full-time drivers in Cartrack but do not follow a driver plan.
const adminCodes = new Set([
  "DC102229", // Nguyen Thanh Long
  "DC101911", // Tran Thanh Van
]);

export function showPlanAlert(finding: { employee_code: string }) {
  return !adminCodes.has(finding.employee_code);
}

// Snapshots may predate the exclusion list.
export function visiblePlanCheck<T extends { findings: { employee_code: string }[] }>(check?: T) {
  return check ? { ...check, findings: check.findings.filter(showPlanAlert) } : null;
}
