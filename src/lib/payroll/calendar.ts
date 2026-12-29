// Payroll dates are inclusive Phoenix calendar dates, not UTC instants.
import { DateTime } from "luxon";

export const PAYROLL_ZONE = "America/Phoenix";
export type Frequency = "weekly" | "biweekly";
export type Schedule = {
  start: string;
  firstEnd: string;
  frequency: Frequency;
  workdays: number[]; // Sunday=0, Monday=1, ..., Saturday=6
  daysUntilPayday: number;
};
export type Period = {
  start: string; end: string; payday: string; frequency: Frequency;
  workdays: number[]; businessDays: number;
};
export class PayrollError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export const todayISO = () => DateTime.now().setZone(PAYROLL_ZONE).toISODate()!;
export function isISODate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    DateTime.fromISO(value,{zone:"utc"}).toISODate() === value;
}
export function addDays(date: string, days: number) {
  return DateTime.fromISO(date,{zone:"utc"}).plus({days}).toISODate()!;
}
export function daysBetween(start:string,end:string) {
  return DateTime.fromISO(end,{zone:"utc"}).diff(DateTime.fromISO(start,{zone:"utc"}),"days").days;
}
export const interval = (frequency: Frequency) => frequency === "weekly" ? 7 : 14;
export function countDays(start: string,end: string,workdays: number[]) {
  let result=0;
  for(let date=start;date<=end;date=addDays(date,1)) {
    const dow=DateTime.fromISO(date,{zone:"utc"}).weekday % 7;
    if(workdays.includes(dow)) result++;
  }
  return result;
}
export function validateSchedule(input: any): Schedule {
  if (!input || !["weekly","biweekly"].includes(input.frequency)) throw new PayrollError("Select a payroll frequency");
  if (!isISODate(input.start) || !isISODate(input.firstEnd) || input.start < "2000-01-01" ||
    input.firstEnd < input.start || input.firstEnd > addDays(input.start,interval(input.frequency)-1)) {
    throw new PayrollError("Select a valid initial period of up to one regular payroll cycle");
  }
  if (!Array.isArray(input.workdays) || !input.workdays.length || input.workdays.some((d:unknown)=>!Number.isInteger(d)||Number(d)<0||Number(d)>6) || new Set(input.workdays).size!==input.workdays.length) {
    throw new PayrollError("Select at least one valid paid workday");
  }
  if (!Number.isInteger(input.daysUntilPayday) || input.daysUntilPayday < 0 || input.daysUntilPayday > 30) throw new PayrollError("Payday must be 0–30 calendar days after the period ends");
  return {start:input.start,firstEnd:input.firstEnd,frequency:input.frequency,workdays:[...input.workdays].sort((a,b)=>a-b),daysUntilPayday:input.daysUntilPayday};
}
export function makePeriods(schedules: Schedule[], today: string): Period[] {
  if (!schedules.length) return [];
  const rules=schedules.map(validateSchedule);
  if (rules[0].start>today) throw new PayrollError("First payroll cannot start in the future",409);
  const periods: Period[]=[];
  let start=rules[0].start, ruleIndex=0;
  // Include the open period and the next period; every past period is retained.
  for(let n=0;n<10000;n++) {
    if (ruleIndex+1<rules.length && rules[ruleIndex+1].start===start) ruleIndex++;
    const rule=rules[ruleIndex];
    const end=start===rule.start?rule.firstEnd:addDays(start,interval(rule.frequency)-1);
    const next=rules[ruleIndex+1];
    if (next && next.start<=end) throw new PayrollError("Payroll schedules overlap or are not aligned",409);
    periods.push({start,end,payday:addDays(end,rule.daysUntilPayday),frequency:rule.frequency,workdays:rule.workdays,businessDays:countDays(start,end,rule.workdays)});
    if (start>today) return periods;
    start=addDays(end,1);
  }
  throw new PayrollError("Payroll history exceeds the supported calendar range",409);
}
export function nextScheduleStart(periods: Period[],today: string) {
  return periods.find(p=>p.start>today)?.start;
}
export function periodBounds(period: Pick<Period,"start"|"end">) {
  return {
    startDate:DateTime.fromISO(period.start,{zone:PAYROLL_ZONE}).startOf("day").toUTC().toJSDate(),
    endExclusive:DateTime.fromISO(period.end,{zone:PAYROLL_ZONE}).plus({days:1}).startOf("day").toUTC().toJSDate(),
  };
}
export type RunSummary = {start:string; status:"processed"|"paid"; totalDue:number; paidAmount:number; employeeCount:number; paidCount:number};
export type PeriodSummary = Period & {status:"upcoming"|"inProgress"|"ready"|"overdue"|"processed"|"paid"; overdue:boolean; run?:RunSummary};
export function summarizePeriods(periods:Period[],runs:RunSummary[],today:string):PeriodSummary[] {
  const byStart=new Map(runs.map(r=>[r.start,r]));
  return periods.map(p=>{
    const run=byStart.get(p.start);
    const overdue=today>p.payday&&run?.status!=="paid";
    const status:PeriodSummary["status"]=run?.status??(p.start>today?"upcoming":today<p.end?"inProgress":overdue?"overdue":"ready");
    return {...p,status,overdue,run};
  });
}
export function defaultPeriod(periods:PeriodSummary[],today:string) {
  return periods.find(p=>p.end<=today && p.status!=="paid") ?? periods.find(p=>p.status==="inProgress") ?? periods.find(p=>p.status==="upcoming") ?? periods[periods.length-1];
}
