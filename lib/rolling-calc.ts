import { calculateDeductions, TaxConfig } from './tax-module';

export interface Shift {
  id: string;
  jobId: string;
  clockIn: Date;
  clockOut: Date | null;
  breakDurationMinutes: number;
  hourlyRate: number;
}

export interface RollingPaySummary {
  totalHours: number;
  grossPay: number;
  cppEstimated: number;
  cpp2Estimated: number;
  eiEstimated: number;
  taxFederalEstimated: number;
  taxProvincialEstimated: number;
  netPay: number;
}

/**
 * Calculates rolling biweekly (14-day) earnings.
 * Handles shifts that cross the 14-day boundary by prorating the hours.
 */
export function calculateRollingBiweekly(
  shifts: Shift[],
  endTime: Date = new Date(),
  taxConfig?: TaxConfig
): RollingPaySummary {
  const startTime = new Date(endTime.getTime() - 14 * 24 * 60 * 60 * 1000); // T - 14 Days
  
  let totalHours = 0;
  let grossPay = 0;

  shifts.forEach(shift => {
    // Determine the actual end of shift (handling active clock-ins safely)
    const shiftEnd = shift.clockOut ? new Date(shift.clockOut) : new Date(endTime);
    const shiftStart = new Date(shift.clockIn);

    // If shift is entirely outside the 14-day window, ignore
    if (shiftEnd <= startTime || shiftStart >= endTime) {
      return;
    }

    // Determine overlapping segment within the 14-day window
    const overlapStart = shiftStart < startTime ? startTime : shiftStart;
    const overlapEnd = shiftEnd > endTime ? endTime : shiftEnd;

    const overlapDurationMs = overlapEnd.getTime() - overlapStart.getTime();
    if (overlapDurationMs <= 0) return;

    // Prorate the break duration if shift is cut by the 14-day boundary
    const fullShiftDurationMs = shiftEnd.getTime() - shiftStart.getTime();
    const breakRatio = fullShiftDurationMs > 0 ? overlapDurationMs / fullShiftDurationMs : 1;
    const proratedBreakMinutes = shift.breakDurationMinutes * breakRatio;

    const netHours = (overlapDurationMs / (1000 * 60 * 60)) - (proratedBreakMinutes / 60);
    const positiveHours = Math.max(0, netHours);

    totalHours += positiveHours;
    grossPay += positiveHours * shift.hourlyRate;
  });

  // Since we are looking at a 14-day window, the period factor is exactly 26 (26 * 14 days = 364 days)
  const periodFactor = 26;
  
  // Calculate annualized deductions using the modular Tax Engine
  const taxResults = calculateDeductions(grossPay, periodFactor, taxConfig);

  return {
    totalHours: Number(totalHours.toFixed(2)),
    grossPay: Number(grossPay.toFixed(2)),
    cppEstimated: Number(taxResults.cppDeduction.toFixed(2)),
    cpp2Estimated: Number(taxResults.cpp2Deduction.toFixed(2)),
    eiEstimated: Number(taxResults.eiDeduction.toFixed(2)),
    taxFederalEstimated: Number(taxResults.federalTax.toFixed(2)),
    taxProvincialEstimated: Number(taxResults.provincialTax.toFixed(2)),
    netPay: Number(taxResults.netPayForPeriod.toFixed(2))
  };
}
