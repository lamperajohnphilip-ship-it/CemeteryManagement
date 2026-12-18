/**
 * Canonical Normalization, Formatting, Validation, and Data Integrity Helpers
 * Shared across Deceased Information, Payment Records, Payor Management, and APIs.
 */

export const KNOWN_SECTIONS = [
  'Lower Cemetery',
  'Upper Cemetery',
] as const;

export type CemeterySectionType = (typeof KNOWN_SECTIONS)[number];

export const GRAVE_STATUSES = [
  'Occupied',
  'Available',
] as const;

export type GraveStatusType = (typeof GRAVE_STATUSES)[number];

export function isValidCemeterySection(value: string | null | undefined): value is CemeterySectionType {
  if (!value) return false;
  const norm = value.trim().toLowerCase();
  return norm === 'lower cemetery' || norm === 'upper cemetery';
}

export function normalizeCemeterySection(value: string | null | undefined): CemeterySectionType | null {
  if (!value) return null;
  const norm = value.trim().toLowerCase();
  if (norm === 'lower cemetery' || norm === 'lower') return 'Lower Cemetery';
  if (norm === 'upper cemetery' || norm === 'upper') return 'Upper Cemetery';
  return null;
}

export function normalizeAllowedGraveStatus(value: string | null | undefined): GraveStatusType | null {
  if (!value) return null;
  const norm = value.trim().toLowerCase();
  if (norm === 'occupied') return 'Occupied';
  if (norm === 'available') return 'Available';
  return null;
}

/**
 * Standardizes spacing and casing for person names while preserving suffixes (Jr., Sr., II, III).
 */
export function normalizePersonName(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
  if (!cleaned) return '';

  // Format each word to Title Case while preserving roman numerals and initials
  return cleaned
    .split(' ')
    .map((word) => {
      if (!word) return word;
      const upperNoPunct = word.replace(/[.,]/g, '').toUpperCase();
      if (['II', 'III', 'IV', 'VI', 'VII', 'VIII'].includes(upperNoPunct)) {
        return word.toUpperCase();
      }
      if (['JR', 'SR'].includes(upperNoPunct)) {
        return upperNoPunct.charAt(0) + upperNoPunct.slice(1).toLowerCase() + (word.includes('.') ? '.' : '') + (word.endsWith(',') ? ',' : '');
      }
      // Handle hyphenated names like "DUMA-OG"
      if (word.includes('-')) {
        return word
          .split('-')
          .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : part))
          .join('-');
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

/**
 * Parses a raw graveLocation string (e.g. "Section B - Plot 48", "Lower Cemetery, Lot 12")
 * or combines explicit sectionBlock + lotNumber into standardized components.
 */
export function parseAndNormalizeGrave(params: {
  graveLocation?: string | null;
  sectionBlock?: string | null;
  lotNumber?: string | null;
}): {
  sectionBlock: string | null;
  lotNumber: string | null;
  graveLocation: string;
  isVerifiedFormat: boolean;
} {
  let sec = params.sectionBlock?.replace(/\s+/g, ' ').trim() || '';
  let lot = params.lotNumber?.replace(/\s+/g, ' ').trim() || '';
  const raw = params.graveLocation?.replace(/\s+/g, ' ').trim() || '';

  if ((!sec || !lot) && raw) {
    // Check common separators: " - ", " – ", ", ", " / "
    const sepMatch = raw.match(/^(.+?)\s*(?:[-–,/])\s*(.+)$/);
    if (sepMatch && sepMatch[1] && sepMatch[2]) {
      if (!sec) sec = sepMatch[1].trim();
      if (!lot) lot = sepMatch[2].trim();
    } else {
      // Check if it starts with Section / Block / Lower Cemetery
      const secPrefixMatch = raw.match(/^(Section\s+[A-Za-z0-9]+|Block\s+[A-Za-z0-9]+|Lower Cemetery|Upper Cemetery)\s+(.+)$/i);
      if (secPrefixMatch && secPrefixMatch[1] && secPrefixMatch[2]) {
        if (!sec) sec = normalizeTitlePhrase(secPrefixMatch[1]);
        if (!lot) lot = normalizeTitlePhrase(secPrefixMatch[2]);
      } else if (!lot && raw && raw.toLowerCase() !== 'unassigned plot') {
        lot = raw;
      }
    }
  }

  if (sec) sec = normalizeTitlePhrase(sec);
  if (lot) {
    // Standardize pure numeric lot or "plot 5" -> "Plot 5"
    if (/^\d+$/.test(lot)) {
      lot = `Plot ${lot}`;
    } else {
      lot = normalizeTitlePhrase(lot);
    }
  }

  let combined = '';
  if (sec && lot) {
    combined = `${sec} - ${lot}`;
  } else if (lot) {
    combined = lot;
  } else if (sec) {
    combined = sec;
  } else {
    combined = 'Unassigned Plot';
  }

  const lowerComb = combined.toLowerCase();
  const isPlaceholderPlot =
    !combined ||
    lowerComb === 'unassigned plot' ||
    lowerComb === 'unassigned' ||
    lowerComb === 'n/a' ||
    combined.length < 3 ||
    /^(sas|test|none|unknown|1|0)$/i.test(combined);

  return {
    sectionBlock: sec || null,
    lotNumber: lot || null,
    graveLocation: combined,
    isVerifiedFormat: !isPlaceholderPlot && Boolean(sec && lot),
  };
}

function normalizeTitlePhrase(str: string): string {
  return str
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => {
      if (/^[A-Za-z]\d*$/.test(w) && w.length <= 2) return w.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');
}

/**
 * Safely parses a date string or Date object into a valid Date, returning null if invalid.
 */
export function parseSafeDate(value: string | Date | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;

  // Handle Excel serial dates (between year ~1954 and ~2064)
  if (typeof value === 'number' && Number.isFinite(value) && value >= 20000 && value <= 60000) {
    const epoch = new Date(Date.UTC(1899, 11, 30));
    epoch.setUTCDate(epoch.getUTCDate() + Math.floor(value));
    return Number.isNaN(epoch.getTime()) ? null : epoch;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const trimmed = String(value).trim();
  if (!trimmed || trimmed === '—' || trimmed.toLowerCase() === 'n/a' || trimmed.toLowerCase() === 'null') {
    return null;
  }

  // Numeric string representing Excel serial
  if (/^\d{5}(\.\d+)?$/.test(trimmed)) {
    const num = parseFloat(trimmed);
    if (num >= 20000 && num <= 60000) {
      const epoch = new Date(Date.UTC(1899, 11, 30));
      epoch.setUTCDate(epoch.getUTCDate() + Math.floor(num));
      return Number.isNaN(epoch.getTime()) ? null : epoch;
    }
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  if (parsed.getUTCFullYear() < 1850 || parsed.getUTCFullYear() > 2100) return null;
  return parsed;
}

/**
 * Computes age at death in completed years when both DOB and DOD are valid and DOD >= DOB.
 */
export function calculateAgeAtDeath(
  dob: Date | string | null | undefined,
  dod: Date | string | null | undefined
): number | null {
  const birth = parseSafeDate(dob);
  const death = parseSafeDate(dod);
  if (!birth || !death) return null;
  if (death.getTime() < birth.getTime()) return null;

  let age = death.getUTCFullYear() - birth.getUTCFullYear();
  const monthDiff = death.getUTCMonth() - birth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && death.getUTCDate() < birth.getUTCDate())) {
    age--;
  }

  if (age < 0 || age > 130) return null;
  return age;
}

/**
 * Formats a date consistently as YYYY-MM-DD for inputs or "MMM DD, YYYY" for display.
 */
export function formatDateISO(value: Date | string | null | undefined): string {
  const d = parseSafeDate(value);
  if (!d) return '';
  return d.toISOString().split('T')[0] || '';
}

export function formatDateDisplay(value: Date | string | null | undefined): string {
  const d = parseSafeDate(value);
  if (!d) return 'Not Provided';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  });
}

/**
 * Standardizes balance and status calculation from totalDue and totalPaid.
 */
export function calculateFinancialStatus(totalDueInput: number, totalPaidInput: number) {
  const totalDue = Math.max(0, Number.isFinite(totalDueInput) ? totalDueInput : 0);
  const totalPaid = Math.max(0, Number.isFinite(totalPaidInput) ? totalPaidInput : 0);
  const balance = Math.max(0, totalDue - totalPaid);

  let status: 'PAID' | 'PARTIAL' | 'UNPAID' = 'UNPAID';
  if (balance === 0 && (totalDue > 0 || totalPaid > 0)) {
    status = 'PAID';
  } else if (totalPaid > 0 && balance > 0) {
    status = 'PARTIAL';
  } else if (totalDue === 0 && totalPaid === 0) {
    status = 'PAID';
  } else {
    status = 'UNPAID';
  }

  return { totalDue, totalPaid, balance, status };
}

/**
 * Evaluates a deceased record for missing, inconsistent, or unverified data WITHOUT deleting anything.
 */
export function evaluateDeceasedDataQuality(record: {
  REF_NO?: string | null;
  NAME_OF_DECEASED?: string | null;
  DATE_OF_BIRTH?: Date | string | null;
  DATE_OF_DEATH?: Date | string | null;
  burialDate?: Date | string | null;
  gender?: string | null;
  sectionBlock?: string | null;
  lotNumber?: string | null;
  graveLocation?: string | null;
  graveStatus?: string | null;
  payorId?: string | null;
  PAYORS_NAME?: string | null;
  CONTACT_NO?: string | null;
  TOTAL_DUE?: number | null;
  PAID?: number | null;
  BALANCE?: number | null;
  STATUS?: string | null;
  existingFlags?: string[] | null;
}): {
  needsReview: boolean;
  reviewFlags: string[];
} {
  const flags: string[] = [];

  const name = (record.NAME_OF_DECEASED || '').trim();
  if (!name) {
    flags.push('Missing Deceased Full Name');
  } else if (name.length < 4) {
    flags.push('Incomplete Deceased Full Name');
  }

  const dob = parseSafeDate(record.DATE_OF_BIRTH);
  const dod = parseSafeDate(record.DATE_OF_DEATH);
  const burial = parseSafeDate(record.burialDate);

  if (!dob) {
    flags.push('Missing Date of Birth');
  }
  if (!dod) {
    flags.push('Missing Date of Death');
  }
  if (dob && dod && dod.getTime() < dob.getTime()) {
    flags.push('Date of Death precedes Date of Birth');
  }
  if (dob && dod && dob.toISOString().slice(0, 10) === dod.toISOString().slice(0, 10)) {
    flags.push('Birth Date and Death Date are identical');
  }
  if (dod && burial && burial.getTime() < dod.getTime()) {
    flags.push('Burial Date precedes Date of Death');
  }

  if (!record.gender || record.gender === 'Unknown') {
    flags.push('Missing Gender');
  }

  const graveParsed = parseAndNormalizeGrave({
    graveLocation: record.graveLocation,
    sectionBlock: record.sectionBlock,
    lotNumber: record.lotNumber,
  });

  if (!graveParsed.isVerifiedFormat || record.graveStatus === 'Needs Verification') {
    flags.push('Unverified Grave/Lot or Section/Block');
  }

  const payorName = (record.PAYORS_NAME || '').trim().toLowerCase();
  if (!record.payorId || !payorName || payorName === 'unassigned' || payorName === 'unknown') {
    flags.push('Unassigned Payor');
  }

  const contact = (record.CONTACT_NO || '').trim().toLowerCase();
  if (!contact || contact === 'n/a' || contact === '—' || contact === 'none') {
    flags.push('Missing Payor Contact Number');
  }

  const due = Number(record.TOTAL_DUE || 0);
  const paid = Number(record.PAID || 0);
  const bal = Number(record.BALANCE || 0);
  if (due > 20000 || paid > 20000) {
    flags.push('High/Legacy Payment Amount — Verify Fee');
  }
  if (Math.abs(Math.max(0, due - paid) - bal) > 0.01) {
    flags.push('Balance Mismatch');
  }

  const validStatuses = ['PAID', 'PARTIAL', 'UNPAID'];
  if (!record.STATUS || !validStatuses.includes(record.STATUS.toUpperCase())) {
    flags.push('Invalid Payment Status');
  }

  // Keep any explicit historical import/audit warning notes if not already resolved
  if (Array.isArray(record.existingFlags)) {
    for (const f of record.existingFlags) {
      if ((f.startsWith('Legacy:') || f.startsWith('Import:')) && !flags.includes(f)) {
        flags.push(f);
      }
    }
  }

  return {
    needsReview: flags.length > 0,
    reviewFlags: flags,
  };
}
