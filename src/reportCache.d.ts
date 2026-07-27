import type { ReportPeriod } from "./api";

export interface ReportPrefetchItem {
  offset: number;
  anchor: string;
  key: string;
}

export function canonicalReportAnchor(
  period: ReportPeriod,
  anchor: string,
): string;

export function reportCacheKey(
  period: ReportPeriod,
  anchor: string,
): string;

export function affectedReportCacheKeys(
  ...dates: Array<string | null | undefined>
): string[];

export function reportPrefetchPlan(
  period: ReportPeriod,
  centerAnchor: string,
  radius?: number,
): ReportPrefetchItem[];

export function reportPrefetchAnchors(
  period: ReportPeriod,
  centerAnchor: string,
  radius?: number,
): string[];

export function reportNavigationLabel(
  period: ReportPeriod,
  anchor: string,
  today: string,
): string;
