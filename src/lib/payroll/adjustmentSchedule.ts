import {addDays,isISODate,PayrollError,type PeriodSummary} from "./calendar";

export type AdjustmentTiming={
  targetPeriodStart?:string|null;
  recurring?:boolean;
  recurringEndDate?:string|null;
  lastAppliedPeriod?:string|null;
  processed?:boolean;
  deletedAt?:Date|string|null;
};
export function adjustmentTargets(periods:PeriodSummary[],today:string){
  const pending=periods.find(p=>!p.run);
  // If payroll is late, the incoming period is the current/future accrual
  // period, not another already overdue period.
  const incoming=pending&&periods.find(p=>!p.run&&p.start>pending.start&&p.end>today);
  return {pending:pending??null,incoming:incoming??null};
}
export function appliesToPeriod(a:AdjustmentTiming,periodStart:string,firstUnprocessed:string){
  if(a.processed||a.deletedAt)return false;
  if(a.recurring){
    return !!a.targetPeriodStart&&a.targetPeriodStart<=periodStart&&
      (!a.recurringEndDate||periodStart<=a.recurringEndDate)&&
      (!a.lastAppliedPeriod||a.lastAppliedPeriod<periodStart);
  }
  // Unassigned legacy/system-created entries get the next unprocessed run,
  // regardless of when they were created. Assigned one-time entries remain
  // outstanding if their employee was excluded when the target was processed.
  return a.targetPeriodStart===periodStart||
    (periodStart===firstUnprocessed&&(!a.targetPeriodStart||a.targetPeriodStart<periodStart));
}
export function timingInput(body:any,periods:PeriodSummary[],today:string,existing?:AdjustmentTiming){
  const {pending,incoming}=adjustmentTargets(periods,today);
  if(!pending)throw new PayrollError("Configure your payroll schedule first",409);
  const recurring=body.recurring??existing?.recurring??false;
  if(typeof recurring!=="boolean")throw new PayrollError("Invalid recurring adjustment setting");
  const used=!!existing?.lastAppliedPeriod;
  if(used&&recurring!==existing?.recurring)throw new PayrollError("An adjustment already used in payroll must keep its recurring type",409);
  const target=body.targetPeriodStart??existing?.targetPeriodStart??pending.start;
  const unchanged=existing?.targetPeriodStart===target;
  // An existing target remains valid for an edit even if now in the past.
  // Changing the target is limited to a currently offered unprocessed period.
  if(!isISODate(target)||(!unchanged&&target!==pending.start&&target!==incoming?.start))
    throw new PayrollError("The selected payroll period is no longer available. Refresh and choose another.",409);
  if(used&&!unchanged)throw new PayrollError("The first payroll of an existing recurrence cannot be changed",409);
  const rawEnd=Object.prototype.hasOwnProperty.call(body,"recurringEndDate")?body.recurringEndDate:existing?.recurringEndDate;
  const recurringEndDate=recurring&&rawEnd?rawEnd:null;
  // An early cancellation can intentionally precede its original start.
  const unchangedEnd=unchanged&&existing?.recurring===recurring&&existing?.recurringEndDate===recurringEndDate;
  if(recurringEndDate!==null&&(!isISODate(recurringEndDate)||(!unchangedEnd&&(recurringEndDate<target||
    (used&&recurringEndDate<existing!.lastAppliedPeriod!)))))throw new PayrollError("End date cannot be before the first or last applied payroll");
  return {targetPeriodStart:target,recurring,recurringEndDate};
}
export function stopRecurrence(a:AdjustmentTiming,stopBefore:string,periods:PeriodSummary[],today:string){
  if(!a.recurring||a.processed||a.deletedAt)throw new PayrollError("Only recurring adjustments can be ended",409);
  const {pending,incoming}=adjustmentTargets(periods,today);
  if(!pending||![pending.start,incoming?.start].includes(stopBefore))throw new PayrollError("Select a currently available payroll to stop before",409);
  const end=addDays(stopBefore,-1);
  if(a.lastAppliedPeriod&&end<a.lastAppliedPeriod)throw new PayrollError("Cannot end before a previously processed payroll",409);
  // Never extend a rule that was already scheduled to end earlier.
  return a.recurringEndDate&&a.recurringEndDate<end?a.recurringEndDate:end;
}
