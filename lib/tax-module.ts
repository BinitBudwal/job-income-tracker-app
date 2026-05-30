export interface TaxBracket {
  threshold: number;
  rate: number;
}

export interface TaxConfig {
  year: number;
  federalBrackets: TaxBracket[];
  provincialBrackets: TaxBracket[]; // Dynamic provincial brackets
  federalBPA: number;
  provincialBPA: number;            // Dynamic provincial BPA
  cppRate: number;
  cppExemption: number;
  cppMaxContributionBase: number;
  cppYMPE: number;       // Year's Maximum Pensionable Earnings
  cpp2Rate: number;
  cpp2Ceiling: number;   // Second Earnings Ceiling
  eiRate: number;
  eiMaxContribution: number;
  eiMaxEarnings: number;
}

// 2026 Canadian Provincial Tax Configurations (Offline/Caching Static Fallback)
export const PROV_TAX_CONFIGS: Record<string, { bpa: number; brackets: TaxBracket[] }> = {
  'Manitoba': {
    bpa: 15780.00,
    brackets: [
      { threshold: 0, rate: 0.1080 },
      { threshold: 47000, rate: 0.1275 },
      { threshold: 100000, rate: 0.1740 }
    ]
  },
  'Ontario': {
    bpa: 12300.00,
    brackets: [
      { threshold: 0, rate: 0.0505 },
      { threshold: 53891, rate: 0.0915 },
      { threshold: 107785, rate: 0.1116 },
      { threshold: 150000, rate: 0.1216 },
      { threshold: 220000, rate: 0.1316 }
    ]
  },
  'British Columbia': {
    bpa: 13216.00,
    brackets: [
      { threshold: 0, rate: 0.0560 },
      { threshold: 50363, rate: 0.0770 },
      { threshold: 100728, rate: 0.1050 },
      { threshold: 115648, rate: 0.1229 },
      { threshold: 140430, rate: 0.1470 },
      { threshold: 190405, rate: 0.1680 },
      { threshold: 265545, rate: 0.2050 }
    ]
  },
  'Alberta': {
    bpa: 22769.00,
    brackets: [
      { threshold: 0, rate: 0.0800 },
      { threshold: 61200, rate: 0.1000 },
      { threshold: 154259, rate: 0.1200 },
      { threshold: 185111, rate: 0.1300 },
      { threshold: 246813, rate: 0.1400 },
      { threshold: 370220, rate: 0.1500 }
    ]
  },
  'Quebec': {
    bpa: 18000.00,
    brackets: [
      { threshold: 0, rate: 0.1400 },
      { threshold: 54345, rate: 0.1900 },
      { threshold: 108680, rate: 0.2400 },
      { threshold: 132245, rate: 0.2575 }
    ]
  }
};

// Official 2026 Canadian Federal Base Tax Configuration
export const TAX_CONFIG_2026_BASE = {
  year: 2026,
  federalBrackets: [
    { threshold: 0, rate: 0.1400 },
    { threshold: 58523, rate: 0.2050 },
    { threshold: 117045, rate: 0.2600 },
    { threshold: 181440, rate: 0.2900 },
    { threshold: 258482, rate: 0.3300 }
  ],
  federalBPA: 16452,      // Max Basic Personal Amount for 2026
  cppRate: 0.0595,        // 5.95% employee contribution
  cppExemption: 3500,     // Annual basic exemption
  cppMaxContributionBase: 4230.45,
  cppYMPE: 74600,         // 2026 YMPE
  cpp2Rate: 0.0400,       // 4.00% on CPP2 band
  cpp2Ceiling: 85000,     // 2026 Second Ceiling
  eiRate: 0.0163,         // 1.63% employee premium
  eiMaxContribution: 1123.07,
  eiMaxEarnings: 68900    // 2026 Maximum Insurable Earnings
};

// Default 2026 Config using Manitoba
export const TAX_CONFIG_2026: TaxConfig = {
  ...TAX_CONFIG_2026_BASE,
  provincialBrackets: PROV_TAX_CONFIGS['Manitoba'].brackets,
  provincialBPA: PROV_TAX_CONFIGS['Manitoba'].bpa
};

/**
 * Resolves full TaxConfig for any given province dynamically.
 */
export function getTaxConfigForProvince(provinceName: string): TaxConfig {
  const provConfig = PROV_TAX_CONFIGS[provinceName] || PROV_TAX_CONFIGS['Manitoba'];
  return {
    ...TAX_CONFIG_2026_BASE,
    provincialBrackets: provConfig.brackets,
    provincialBPA: provConfig.bpa
  };
}

export interface TaxDeductionResult {
  grossAnnualized: number;
  federalTax: number;
  provincialTax: number;
  cppDeduction: number;
  cpp2Deduction: number;
  eiDeduction: number;
  totalDeductions: number;
  netAnnualized: number;
  netPayForPeriod: number; // Scaled down to the biweekly/hourly period
}

/**
 * Calculates standard payroll deductions (CPP, EI, Federal & Provincial Income Tax)
 * and returns net pay estimates based on annualized gross earnings.
 */
export function calculateDeductions(
  grossIncome: number,
  periodFactor: number, // 26 for biweekly, 52 for weekly, or (annual_hours / hours_worked)
  config: TaxConfig = TAX_CONFIG_2026
): TaxDeductionResult {
  // 1. Annualize the gross income for bracket calculations
  const grossAnnual = grossIncome * periodFactor;

  // 2. CPP Calculation (Base + CPP2)
  let cppDeduction = 0;
  if (grossAnnual > config.cppExemption) {
    const pensionableEarnings = Math.min(grossAnnual, config.cppYMPE);
    cppDeduction = (pensionableEarnings - config.cppExemption) * config.cppRate;
    cppDeduction = Math.min(cppDeduction, config.cppMaxContributionBase);
  }

  // CPP2 Calculation (Earnings between YMPE and Second Ceiling)
  let cpp2Deduction = 0;
  if (grossAnnual > config.cppYMPE) {
    const cpp2Earnings = Math.min(grossAnnual, config.cpp2Ceiling) - config.cppYMPE;
    cpp2Deduction = cpp2Earnings * config.cpp2Rate;
    const maxCPP2 = (config.cpp2Ceiling - config.cppYMPE) * config.cpp2Rate; // $416.00
    cpp2Deduction = Math.min(cpp2Deduction, maxCPP2);
  }

  // 3. EI Calculation
  const insurableEarnings = Math.min(grossAnnual, config.eiMaxEarnings);
  let eiDeduction = insurableEarnings * config.eiRate;
  eiDeduction = Math.min(eiDeduction, config.eiMaxContribution);

  // 4. Federal Income Tax Calculation (with BPA credit)
  let federalTax = calculateProgressiveTax(grossAnnual, config.federalBrackets);
  // Apply non-refundable BPA tax credit (14.0% federal base bracket rate in 2026)
  const federalBPACredit = config.federalBPA * config.federalBrackets[0].rate;
  federalTax = Math.max(0, federalTax - federalBPACredit);

  // 5. Provincial Income Tax Calculation (with BPA credit)
  let provincialTax = calculateProgressiveTax(grossAnnual, config.provincialBrackets);
  // Apply non-refundable provincial BPA tax credit (using lowest provincial bracket rate)
  const provincialBPACredit = config.provincialBPA * config.provincialBrackets[0].rate;
  provincialTax = Math.max(0, provincialTax - provincialBPACredit);

  // 6. Annual Totals
  const totalDeductionsAnnual = federalTax + provincialTax + cppDeduction + cpp2Deduction + eiDeduction;
  const netAnnual = Math.max(0, grossAnnual - totalDeductionsAnnual);

  // 7. De-annualize back to the requested pay period
  return {
    grossAnnualized: grossAnnual,
    federalTax: federalTax / periodFactor,
    provincialTax: provincialTax / periodFactor,
    cppDeduction: cppDeduction / periodFactor,
    cpp2Deduction: cpp2Deduction / periodFactor,
    eiDeduction: eiDeduction / periodFactor,
    totalDeductions: totalDeductionsAnnual / periodFactor,
    netAnnualized: netAnnual,
    netPayForPeriod: netAnnual / periodFactor
  };
}

function calculateProgressiveTax(annualIncome: number, brackets: TaxBracket[]): number {
  let tax = 0;
  for (let i = 0; i < brackets.length; i++) {
    const currentBracket = brackets[i];
    const nextBracketThreshold = i + 1 < brackets.length ? brackets[i + 1].threshold : Infinity;
    
    if (annualIncome > currentBracket.threshold) {
      const taxableAmountInBracket = Math.min(annualIncome, nextBracketThreshold) - currentBracket.threshold;
      tax += taxableAmountInBracket * currentBracket.rate;
    } else {
      break;
    }
  }
  return tax;
}
