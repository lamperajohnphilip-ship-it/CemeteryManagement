/**
 * Canonical Mortality & Cemetery Records Analytics Engine
 * Pure TypeScript analytical engine computing:
 * - Most common causes of death (ranked distribution, share %, average age, peak year per cause)
 * - Yearly death trends (peak mortality year, YoY deltas, chronological series, top cause per year)
 * - Monthly seasonality & section/block distribution
 * - Dynamic plain-English analytical insights
 */

export const STANDARD_CAUSES_OF_DEATH = [
  'Cardiovascular Disease',
  'Respiratory Illness / COVID-19',
  'Pneumonia',
  'Cancer / Malignancy',
  'Stroke / Cerebrovascular Disease',
  'Diabetes Complications',
  'Kidney / Renal Failure',
  'Old Age / Natural Causes',
  'Liver Disease',
  'Infection / Sepsis',
  'Accident / Trauma',
  'Other / Specified',
] as const;

export const UNSPECIFIED_CAUSE_LABEL = 'Not Recorded';

const CAUSE_PALETTE = [
  '#14532D', // Deep Emerald
  '#347B58', // Mint Sage
  '#C59B5F', // Warm Brass
  '#2F5D62', // Slate Pine
  '#5B9A7A', // Eucalyptus
  '#9A743B', // Deep Brass
  '#4A7C8C', // Dusty Garden Blue
  '#A85D63', // Muted Rosewood
  '#6B8E4E', // Olive Moss
  '#B87352', // Terracotta Clay
  '#4B6356', // Muted Sage
  '#1E6B45', // Forest Leaf
];

const UNSPECIFIED_COLOR = '#94A39B';

export interface AnalyticsDeceasedInput {
  id: string;
  REF_NO: string;
  NAME_OF_DECEASED: string;
  DATE_OF_BIRTH?: Date | string | null;
  DATE_OF_DEATH?: Date | string | null;
  burialDate?: Date | string | null;
  YEAR?: number | null;
  ageAtDeath?: number | null;
  gender?: string | null;
  sectionBlock?: string | null;
  graveLocation?: string | null;
  causeOfDeath?: string | null;
  isArchived?: boolean;
}

export interface AnalyticsRecordRow {
  id: string;
  refNo: string;
  name: string;
  deathDate: string | null;
  deathYear: number | null;
  deathMonth: number | null; // 0-11
  ageAtDeath: number | null;
  gender: string;
  sectionBlock: string;
  graveLocation: string;
  causeOfDeath: string | null;
  normalizedCause: string;
  isArchived: boolean;
}

export interface CauseDistributionItem {
  cause: string;
  count: number;
  shareOfRecordedPct: number;
  shareOfTotalPct: number;
  color: string;
  isUnspecified: boolean;
  peakYearForCause: number | null;
  avgAgeAtDeath: number | null;
}

export interface YearlyDeathItem {
  year: number;
  count: number;
  shareOfTotalPct: number;
  prevYear: number | null;
  prevYearCount: number | null;
  yoyDelta: number | null;
  yoyChangePct: number | null;
  isPeakYear: boolean;
  topCause: string | null;
  topCauseCount: number;
  causesBreakdown: Array<{ cause: string; count: number }>;
}

export interface MonthlyDeathItem {
  monthIndex: number;
  monthShort: string;
  monthFull: string;
  count: number;
  sharePct: number;
}

export interface SectionDistributionItem {
  section: string;
  count: number;
  sharePct: number;
}

export interface AnalyticsInsight {
  id: string;
  tone: 'gold' | 'emerald' | 'amber' | 'sky';
  title: string;
  detail: string;
}

export interface MortalityAnalyticsResult {
  summary: {
    totalDeaths: number;
    recordedCauseCount: number;
    unspecifiedCauseCount: number;
    causeCompletenessPct: number;
    leadingCause: {
      cause: string;
      count: number;
      shareOfRecordedPct: number;
      shareOfTotalPct: number;
    } | null;
    peakYear: {
      year: number;
      count: number;
      shareOfTotalPct: number;
      prevYearCount: number | null;
      yoyChangePct: number | null;
      topCause: string | null;
    } | null;
    lowestYear: {
      year: number;
      count: number;
    } | null;
    distinctYearsCount: number;
    yearSpan: { minYear: number; maxYear: number } | null;
    averageDeathsPerYear: number;
    latestYearStats: {
      year: number;
      count: number;
      prevYearCount: number | null;
      yoyChangePct: number | null;
    } | null;
    recordsWithExactDeathDate: number;
  };
  causeDistribution: CauseDistributionItem[];
  yearlyTrends: YearlyDeathItem[];
  monthlyDistribution: MonthlyDeathItem[];
  sectionDistribution: SectionDistributionItem[];
  insights: AnalyticsInsight[];
  records: AnalyticsRecordRow[];
  availableYears: number[];
  availableSections: string[];
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function round1(n: number): number {
  return Math.round((n + Number.EPSILON) * 10) / 10;
}

function parseDateSafe(val?: Date | string | null): Date | null {
  if (!val) return null;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val;
  }
  const s = String(val).trim();
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Normalizes a cause-of-death string cleanly (trims, collapses spaces, maps common aliases to standard labels).
 */
export function normalizeCauseOfDeath(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  if (
    lower === 'n/a' ||
    lower === 'na' ||
    lower === 'none' ||
    lower === 'unknown' ||
    lower === 'unspecified' ||
    lower === 'not recorded' ||
    lower === '-' ||
    lower === '—'
  ) {
    return null;
  }

  // Exact case-insensitive match against standard taxonomy
  const exactStd = STANDARD_CAUSES_OF_DEATH.find((c) => c.toLowerCase() === lower);
  if (exactStd) return exactStd;

  // Common clinical alias mapping for clean grouping
  if (/\b(heart attack|myocardial|cardiac|heart failure|hypertension|cardiovascular)\b/i.test(lower)) {
    return 'Cardiovascular Disease';
  }
  if (/\b(covid|coronavirus|respiratory|copd|asthma|pulmonary)\b/i.test(lower)) {
    return 'Respiratory Illness / COVID-19';
  }
  if (/\b(pneumonia)\b/i.test(lower)) {
    return 'Pneumonia';
  }
  if (/\b(cancer|carcinoma|tumor|malignan|leukemia|lymphoma)\b/i.test(lower)) {
    return 'Cancer / Malignancy';
  }
  if (/\b(stroke|cerebrovascular|cva|aneurysm)\b/i.test(lower)) {
    return 'Stroke / Cerebrovascular Disease';
  }
  if (/\b(diabetes|diabetic)\b/i.test(lower)) {
    return 'Diabetes Complications';
  }
  if (/\b(kidney|renal|ckd|dialysis)\b/i.test(lower)) {
    return 'Kidney / Renal Failure';
  }
  if (/\b(old age|natural cause|senility)\b/i.test(lower)) {
    return 'Old Age / Natural Causes';
  }
  if (/\b(liver|cirrhosis|hepatic)\b/i.test(lower)) {
    return 'Liver Disease';
  }
  if (/\b(sepsis|septicemia|infection)\b/i.test(lower)) {
    return 'Infection / Sepsis';
  }
  if (/\b(accident|trauma|vehicular|drowning|injury|fall)\b/i.test(lower)) {
    return 'Accident / Trauma';
  }

  // Preserve custom cause in clean Title Case if all lowercase
  if (cleaned === lower) {
    return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return cleaned;
}

export function computeMortalityAnalytics(
  rawRecords: AnalyticsDeceasedInput[],
  options: {
    yearStart?: number | null;
    yearEnd?: number | null;
    sectionBlock?: string | null;
    includeUnspecifiedInChart?: boolean;
  } = {}
): MortalityAnalyticsResult {
  const currentYear = new Date().getFullYear();

  // First normalize all rows so we can collect available filter ranges
  const allNormalized: AnalyticsRecordRow[] = rawRecords.map((r) => {
    const dod = parseDateSafe(r.DATE_OF_DEATH);
    const dob = parseDateSafe(r.DATE_OF_BIRTH);
    const burial = parseDateSafe(r.burialDate);

    let deathYear: number | null = null;
    let deathMonth: number | null = null;
    let deathDateIso: string | null = null;

    if (dod && dod.getUTCFullYear() >= 1900 && dod.getUTCFullYear() <= currentYear + 1) {
      deathYear = dod.getUTCFullYear();
      deathMonth = dod.getUTCMonth();
      deathDateIso = dod.toISOString().split('T')[0] || null;
    } else if (
      typeof r.YEAR === 'number' &&
      Number.isInteger(r.YEAR) &&
      r.YEAR >= 1900 &&
      r.YEAR <= currentYear + 1
    ) {
      deathYear = r.YEAR;
    } else if (burial && burial.getUTCFullYear() >= 1900 && burial.getUTCFullYear() <= currentYear + 1) {
      deathYear = burial.getUTCFullYear();
    }

    let age: number | null =
      typeof r.ageAtDeath === 'number' && Number.isFinite(r.ageAtDeath) && r.ageAtDeath >= 0 && r.ageAtDeath <= 130
        ? Math.round(r.ageAtDeath)
        : null;
    if (age === null && dob && dod && dod.getTime() >= dob.getTime()) {
      const diffY = dod.getUTCFullYear() - dob.getUTCFullYear();
      const beforeBday =
        dod.getUTCMonth() < dob.getUTCMonth() ||
        (dod.getUTCMonth() === dob.getUTCMonth() && dod.getUTCDate() < dob.getUTCDate());
      const calc = beforeBday ? diffY - 1 : diffY;
      if (calc >= 0 && calc <= 130) age = calc;
    }

    const cleanCause = normalizeCauseOfDeath(r.causeOfDeath);
    const section = r.sectionBlock?.trim() || 'Unassigned Section';

    return {
      id: r.id,
      refNo: r.REF_NO,
      name: r.NAME_OF_DECEASED,
      deathDate: deathDateIso,
      deathYear,
      deathMonth,
      ageAtDeath: age,
      gender: r.gender?.trim() || 'Unknown',
      sectionBlock: section,
      graveLocation: r.graveLocation?.trim() || 'Unassigned Plot',
      causeOfDeath: cleanCause,
      normalizedCause: cleanCause || UNSPECIFIED_CAUSE_LABEL,
      isArchived: Boolean(r.isArchived),
    };
  });

  const availableYears = Array.from(
    new Set(allNormalized.map((r) => r.deathYear).filter((y): y is number => y !== null))
  ).sort((a, b) => a - b);

  const availableSections = Array.from(new Set(allNormalized.map((r) => r.sectionBlock))).sort((a, b) =>
    a.localeCompare(b)
  );

  // Apply active filters
  const filtered = allNormalized.filter((r) => {
    if (options.yearStart && (r.deathYear === null || r.deathYear < options.yearStart)) return false;
    if (options.yearEnd && (r.deathYear === null || r.deathYear > options.yearEnd)) return false;
    if (options.sectionBlock && options.sectionBlock !== 'ALL' && r.sectionBlock !== options.sectionBlock) {
      return false;
    }
    return true;
  });

  const totalDeaths = filtered.length;
  const recordedCauseRows = filtered.filter((r) => r.causeOfDeath !== null);
  const recordedCauseCount = recordedCauseRows.length;
  const unspecifiedCauseCount = totalDeaths - recordedCauseCount;
  const causeCompletenessPct = totalDeaths > 0 ? round1((recordedCauseCount / totalDeaths) * 100) : 0;

  // 1. Cause of Death Distribution
  const causeMap = new Map<
    string,
    {
      count: number;
      isUnspecified: boolean;
      yearCounts: Map<number, number>;
      ages: number[];
    }
  >();

  for (const r of filtered) {
    const key = r.normalizedCause;
    const isUnspec = r.causeOfDeath === null;
    if (!causeMap.has(key)) {
      causeMap.set(key, { count: 0, isUnspecified: isUnspec, yearCounts: new Map(), ages: [] });
    }
    const entry = causeMap.get(key)!;
    entry.count++;
    if (r.deathYear !== null) {
      entry.yearCounts.set(r.deathYear, (entry.yearCounts.get(r.deathYear) || 0) + 1);
    }
    if (r.ageAtDeath !== null) {
      entry.ages.push(r.ageAtDeath);
    }
  }

  const sortedCauses = Array.from(causeMap.entries()).sort((a, b) => {
    // Keep specified causes ranked first, then Unspecified at bottom if included
    if (a[1].isUnspecified !== b[1].isUnspecified) return a[1].isUnspecified ? 1 : -1;
    if (b[1].count !== a[1].count) return b[1].count - a[1].count;
    return a[0].localeCompare(b[0]);
  });

  let paletteIdx = 0;
  const causeDistribution: CauseDistributionItem[] = sortedCauses.map(([cause, info]) => {
    let peakY: number | null = null;
    let peakYC = 0;
    for (const [yr, c] of info.yearCounts.entries()) {
      if (c > peakYC || (c === peakYC && (peakY === null || yr > peakY))) {
        peakY = yr;
        peakYC = c;
      }
    }
    const avgAge =
      info.ages.length > 0
        ? round1(info.ages.reduce((s, a) => s + a, 0) / info.ages.length)
        : null;

    const color = info.isUnspecified
      ? UNSPECIFIED_COLOR
      : CAUSE_PALETTE[paletteIdx++ % CAUSE_PALETTE.length]!;

    return {
      cause,
      count: info.count,
      shareOfRecordedPct:
        !info.isUnspecified && recordedCauseCount > 0
          ? round1((info.count / recordedCauseCount) * 100)
          : 0,
      shareOfTotalPct: totalDeaths > 0 ? round1((info.count / totalDeaths) * 100) : 0,
      color,
      isUnspecified: info.isUnspecified,
      peakYearForCause: peakY,
      avgAgeAtDeath: avgAge,
    };
  });

  const topRecordedCause = causeDistribution.find((c) => !c.isUnspecified) || null;

  // 2. Yearly Trends
  const yearMap = new Map<number, { count: number; causes: Map<string, number> }>();
  for (const r of filtered) {
    if (r.deathYear === null) continue;
    if (!yearMap.has(r.deathYear)) {
      yearMap.set(r.deathYear, { count: 0, causes: new Map() });
    }
    const yEntry = yearMap.get(r.deathYear)!;
    yEntry.count++;
    if (r.causeOfDeath) {
      yEntry.causes.set(r.causeOfDeath, (yEntry.causes.get(r.causeOfDeath) || 0) + 1);
    }
  }

  const sortedYears = Array.from(yearMap.entries()).sort((a, b) => a[0] - b[0]);
  let maxYearCount = 0;
  for (const [, info] of sortedYears) {
    if (info.count > maxYearCount) maxYearCount = info.count;
  }

  const yearlyTrends: YearlyDeathItem[] = sortedYears.map(([year, info], idx) => {
    const prev = idx > 0 ? sortedYears[idx - 1]! : null;
    const prevYear = prev ? prev[0] : null;
    const prevYearCount = prev ? prev[1].count : null;
    const yoyDelta = prevYearCount !== null ? info.count - prevYearCount : null;
    const yoyChangePct =
      prevYearCount !== null && prevYearCount > 0
        ? round1(((info.count - prevYearCount) / prevYearCount) * 100)
        : null;

    const causesBreakdown = Array.from(info.causes.entries())
      .map(([cause, count]) => ({ cause, count }))
      .sort((a, b) => b.count - a.count || a.cause.localeCompare(b.cause));

    const topC = causesBreakdown[0] || null;

    return {
      year,
      count: info.count,
      shareOfTotalPct: totalDeaths > 0 ? round1((info.count / totalDeaths) * 100) : 0,
      prevYear,
      prevYearCount,
      yoyDelta,
      yoyChangePct,
      isPeakYear: maxYearCount > 0 && info.count === maxYearCount,
      topCause: topC ? topC.cause : null,
      topCauseCount: topC ? topC.count : 0,
      causesBreakdown,
    };
  });

  // Identify Peak Year (if tie, choose most recent peak year)
  const peakYearItem =
    yearlyTrends.length > 0
      ? [...yearlyTrends].sort((a, b) => b.count - a.count || b.year - a.year)[0]!
      : null;

  const lowestYearItem =
    yearlyTrends.length > 0
      ? [...yearlyTrends].sort((a, b) => a.count - b.count || a.year - b.year)[0]!
      : null;

  const latestYearItem = yearlyTrends.length > 0 ? yearlyTrends[yearlyTrends.length - 1]! : null;

  const distinctYearsCount = yearlyTrends.length;
  const averageDeathsPerYear =
    distinctYearsCount > 0 ? round1(totalDeaths / distinctYearsCount) : 0;

  // 3. Monthly Distribution (exact Date of Death records)
  const monthCounts = Array.from({ length: 12 }, () => 0);
  let recordsWithExactDeathDate = 0;
  for (const r of filtered) {
    if (r.deathMonth !== null && r.deathMonth >= 0 && r.deathMonth <= 11) {
      monthCounts[r.deathMonth]!++;
      recordsWithExactDeathDate++;
    }
  }
  const monthlyDistribution: MonthlyDeathItem[] = monthCounts.map((count, i) => ({
    monthIndex: i,
    monthShort: MONTH_SHORT[i]!,
    monthFull: MONTH_FULL[i]!,
    count,
    sharePct: recordsWithExactDeathDate > 0 ? round1((count / recordsWithExactDeathDate) * 100) : 0,
  }));

  // 4. Section Distribution
  const secMap = new Map<string, number>();
  for (const r of filtered) {
    secMap.set(r.sectionBlock, (secMap.get(r.sectionBlock) || 0) + 1);
  }
  const sectionDistribution: SectionDistributionItem[] = Array.from(secMap.entries())
    .map(([section, count]) => ({
      section,
      count,
      sharePct: totalDeaths > 0 ? round1((count / totalDeaths) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count || a.section.localeCompare(b.section));

  // 5. Dynamic Plain-English Insights
  const insights: AnalyticsInsight[] = [];

  if (peakYearItem) {
    const yoyText =
      peakYearItem.prevYearCount !== null && peakYearItem.yoyChangePct !== null
        ? ` — a ${peakYearItem.yoyChangePct >= 0 ? '+' : ''}${peakYearItem.yoyChangePct}% change compared to ${peakYearItem.prevYear} (${peakYearItem.prevYearCount} ${peakYearItem.prevYearCount === 1 ? 'death' : 'deaths'})`
        : '';
    insights.push({
      id: 'peak-year',
      tone: 'gold',
      title: `Peak Mortality Year: ${peakYearItem.year}`,
      detail: `${peakYearItem.year} recorded the highest number of deaths with ${peakYearItem.count} ${peakYearItem.count === 1 ? 'case' : 'cases'} (${peakYearItem.shareOfTotalPct}% of analyzed records)${yoyText}.`,
    });
  }

  if (topRecordedCause) {
    insights.push({
      id: 'leading-cause',
      tone: 'emerald',
      title: `Leading Cause: ${topRecordedCause.cause}`,
      detail: `Accounts for ${topRecordedCause.count} ${topRecordedCause.count === 1 ? 'death' : 'deaths'} (${topRecordedCause.shareOfRecordedPct}% of records with a specified cause${topRecordedCause.peakYearForCause ? `, peaking in ${topRecordedCause.peakYearForCause}` : ''}).`,
    });
  } else if (totalDeaths > 0) {
    insights.push({
      id: 'missing-causes',
      tone: 'amber',
      title: 'Cause of Death Data Needed',
      detail: `${unspecifiedCauseCount} of ${totalDeaths} records do not yet have a recorded Cause of Death. Use "Assign Causes of Death" above or edit records in Deceased Information to populate cause analytics.`,
    });
  }

  if (yearlyTrends.length >= 3) {
    const top3 = [...yearlyTrends].sort((a, b) => b.count - a.count).slice(0, 3);
    const top3Total = top3.reduce((s, y) => s + y.count, 0);
    const top3Pct = totalDeaths > 0 ? round1((top3Total / totalDeaths) * 100) : 0;
    insights.push({
      id: 'concentration',
      tone: 'sky',
      title: 'Multi-Year Concentration',
      detail: `The top 3 years (${top3.map((y) => y.year).join(', ')}) account for ${top3Total} deaths (${top3Pct}% of total), averaging ${averageDeathsPerYear} deaths per active year.`,
    });
  }

  if (recordsWithExactDeathDate > 0) {
    const peakMonth = [...monthlyDistribution].sort((a, b) => b.count - a.count)[0];
    if (peakMonth && peakMonth.count > 0) {
      insights.push({
        id: 'seasonality',
        tone: 'sky',
        title: `Highest Monthly Volume: ${peakMonth.monthFull}`,
        detail: `${peakMonth.monthFull} has the most deaths with exact death dates (${peakMonth.count} ${peakMonth.count === 1 ? 'case' : 'cases'}, ${peakMonth.sharePct}% of dated records).`,
      });
    }
  }

  return {
    summary: {
      totalDeaths,
      recordedCauseCount,
      unspecifiedCauseCount,
      causeCompletenessPct,
      leadingCause: topRecordedCause
        ? {
            cause: topRecordedCause.cause,
            count: topRecordedCause.count,
            shareOfRecordedPct: topRecordedCause.shareOfRecordedPct,
            shareOfTotalPct: topRecordedCause.shareOfTotalPct,
          }
        : null,
      peakYear: peakYearItem
        ? {
            year: peakYearItem.year,
            count: peakYearItem.count,
            shareOfTotalPct: peakYearItem.shareOfTotalPct,
            prevYearCount: peakYearItem.prevYearCount,
            yoyChangePct: peakYearItem.yoyChangePct,
            topCause: peakYearItem.topCause,
          }
        : null,
      lowestYear: lowestYearItem
        ? { year: lowestYearItem.year, count: lowestYearItem.count }
        : null,
      distinctYearsCount,
      yearSpan:
        yearlyTrends.length > 0
          ? {
              minYear: yearlyTrends[0]!.year,
              maxYear: yearlyTrends[yearlyTrends.length - 1]!.year,
            }
          : null,
      averageDeathsPerYear,
      latestYearStats: latestYearItem
        ? {
            year: latestYearItem.year,
            count: latestYearItem.count,
            prevYearCount: latestYearItem.prevYearCount,
            yoyChangePct: latestYearItem.yoyChangePct,
          }
        : null,
      recordsWithExactDeathDate,
    },
    causeDistribution,
    yearlyTrends,
    monthlyDistribution,
    sectionDistribution,
    insights,
    records: filtered,
    availableYears,
    availableSections,
  };
}
