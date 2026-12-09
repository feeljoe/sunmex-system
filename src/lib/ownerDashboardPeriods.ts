import { DateTime } from "luxon";
export const OWNER_ZONE = "America/Phoenix";
export type OwnerPeriod = "week" | "lastWeek" | "month" | "lastMonth" | "year" | "custom";
export type DateRange = { start: DateTime; end: DateTime };
export function ownerRanges(params: URLSearchParams, now = DateTime.now().setZone(OWNER_ZONE)) {
  const period = params.get("period") || "week";
  const min = (a: DateTime, b: DateTime) => a.toMillis() < b.toMillis() ? a : b;
  let start: DateTime, end: DateTime, previousStart: DateTime, previousEnd: DateTime;
  switch (period) {
    case "week":
      start = now.startOf("week"); end = now;
      previousStart = start.minus({weeks: 1}); previousEnd = end.minus({weeks: 1}); break;
    case "lastWeek":
      end = now.startOf("week"); start = end.minus({weeks: 1});
      previousStart = start.minus({weeks: 1}); previousEnd = start; break;
    case "month":
      start = now.startOf("month"); end = now;
      previousStart = start.minus({months: 1}); previousEnd = min(start, previousStart.plus({milliseconds: end.toMillis() - start.toMillis()})); break;
    case "lastMonth":
      end = now.startOf("month"); start = end.minus({months: 1});
      previousStart = start.minus({months: 1}); previousEnd = start; break;
    case "year":
      start = now.startOf("year"); end = now;
      previousStart = start.minus({years: 1}); previousEnd = min(start, previousStart.plus({milliseconds: end.toMillis() - start.toMillis()})); break;
    case "custom": {
      const a = params.get("startDate") || "", b = params.get("endDate") || "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) throw new Error("Enter both dates as YYYY-MM-DD");
      start = DateTime.fromISO(a, {zone: OWNER_ZONE}).startOf("day");
      const last = DateTime.fromISO(b, {zone: OWNER_ZONE}).startOf("day");
      if (!start.isValid || !last.isValid || last.toMillis() < start.toMillis() || last.toMillis() > now.startOf("day").toMillis() || last.diff(start, "days").days > 365) throw new Error("Select a valid range of up to 366 days, ending today or earlier");
      end = min(last.plus({days: 1}), now);
      previousStart = start.minus({days: last.diff(start, "days").days + 1});
      previousEnd = previousStart.plus({milliseconds: end.toMillis() - start.toMillis()}); break;
    }
    default: throw new Error("Invalid period");
  }
  return { current: {start, end}, previous: {start: previousStart, end: previousEnd} };
}
