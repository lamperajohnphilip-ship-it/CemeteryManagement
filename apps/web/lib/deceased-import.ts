/**
 * Flexible, dynamic Deceased Information import parser, column auto-detector,
 * strict date/number validator, and preview builder for CSV, XLS, and XLSX files.
 */

export type ImportSystemFieldKey =
  | 'NAME_OF_DECEASED'
  | 'FIRST_NAME'
  | 'MIDDLE_NAME'
  | 'LAST_NAME'
  | 'REF_NO'
  | 'DATE_OF_BIRTH'
  | 'DATE_OF_DEATH'
  | 'burialDate'
  | 'YEAR'
  | 'ageAtDeath'
  | 'gender'
  | 'civilStatus'
  | 'nationality'
  | 'causeOfDeath'
  | 'sectionBlock'
  | 'lotNumber'
  | 'graveLocation'
  | 'graveStatus'
  | 'PAYORS_NAME'
  | 'CONTACT_NO'
  | 'ADDRESS'
  | 'relationship'
  | 'annualRentalRate'
  | 'TOTAL_DUE'
  | 'PAID'
  | 'REMARKS'
  | 'additionalInfo';

export interface ImportSystemFieldDef {
  key: ImportSystemFieldKey;
  label: string;
  group: 'Identity' | 'Vital Dates' | 'Grave Location' | 'Payor & Contact' | 'Financial & Notes';
  description: string;
}

export const IMPORT_SYSTEM_FIELDS: ImportSystemFieldDef[] = [
  {
    key: 'NAME_OF_DECEASED',
    label: 'Deceased Full Name',
    group: 'Identity',
    description: 'Full name of the deceased person',
  },
  {
    key: 'FIRST_NAME',
    label: 'First Name (Deceased)',
    group: 'Identity',
    description: 'Combined automatically with Middle & Last Name if Full Name is not mapped',
  },
  {
    key: 'MIDDLE_NAME',
    label: 'Middle Name (Deceased)',
    group: 'Identity',
    description: 'Optional middle name / initial combined with First & Last Name',
  },
  {
    key: 'LAST_NAME',
    label: 'Last Name (Deceased)',
    group: 'Identity',
    description: 'Combined automatically with First & Middle Name if Full Name is not mapped',
  },
  {
    key: 'REF_NO',
    label: 'Deceased ID / Ref No.',
    group: 'Identity',
    description: 'Unique reference ID (auto-generated if blank)',
  },
  {
    key: 'gender',
    label: 'Gender / Sex',
    group: 'Identity',
    description: 'Male, Female, or blank if unspecified',
  },
  {
    key: 'civilStatus',
    label: 'Civil Status',
    group: 'Identity',
    description: 'Single, Married, Widowed, Separated',
  },
  {
    key: 'nationality',
    label: 'Nationality',
    group: 'Identity',
    description: 'Nationality / Citizenship',
  },
  {
    key: 'causeOfDeath',
    label: 'Cause of Death',
    group: 'Identity',
    description: 'Recorded cause of death for analytics',
  },
  {
    key: 'DATE_OF_BIRTH',
    label: 'Date of Birth',
    group: 'Vital Dates',
    description: 'Birth date (YYYY-MM-DD, MM/DD/YYYY, etc.)',
  },
  {
    key: 'DATE_OF_DEATH',
    label: 'Date of Death',
    group: 'Vital Dates',
    description: 'Date of passing',
  },
  {
    key: 'burialDate',
    label: 'Burial / Interment Date',
    group: 'Vital Dates',
    description: 'Date of burial or interment',
  },
  {
    key: 'YEAR',
    label: 'Death / Burial Year',
    group: 'Vital Dates',
    description: '4-digit year',
  },
  {
    key: 'ageAtDeath',
    label: 'Age at Death',
    group: 'Vital Dates',
    description: 'Age in years (0–130)',
  },
  {
    key: 'sectionBlock',
    label: 'Section / Block',
    group: 'Grave Location',
    description: 'Cemetery section or block',
  },
  {
    key: 'lotNumber',
    label: 'Grave / Lot Number',
    group: 'Grave Location',
    description: 'Lot, plot, or niche number',
  },
  {
    key: 'graveLocation',
    label: 'Grave Location (Combined)',
    group: 'Grave Location',
    description: 'Combined section & plot label (e.g. Section A - Plot 12)',
  },
  {
    key: 'graveStatus',
    label: 'Grave Status',
    group: 'Grave Location',
    description: 'Occupied, Reserved, Available, Needs Verification',
  },
  {
    key: 'PAYORS_NAME',
    label: 'Responsible Payor',
    group: 'Payor & Contact',
    description: 'Name of responsible family member / payor',
  },
  {
    key: 'CONTACT_NO',
    label: 'Contact Number',
    group: 'Payor & Contact',
    description: 'Mobile or telephone number',
  },
  {
    key: 'ADDRESS',
    label: 'Address / Barangay',
    group: 'Payor & Contact',
    description: 'Residential address',
  },
  {
    key: 'relationship',
    label: 'Relationship to Payor',
    group: 'Payor & Contact',
    description: 'e.g. Spouse, Child, Parent, Relative',
  },
  {
    key: 'annualRentalRate',
    label: 'Annual Rental Rate',
    group: 'Financial & Notes',
    description: 'Annual cemetery rental rate',
  },
  {
    key: 'TOTAL_DUE',
    label: 'Total Fee Due',
    group: 'Financial & Notes',
    description: 'Total fee assessment',
  },
  {
    key: 'PAID',
    label: 'Amount Paid',
    group: 'Financial & Notes',
    description: 'Actual paid amount (creates payment record only if > 0)',
  },
  {
    key: 'REMARKS',
    label: 'Remarks',
    group: 'Financial & Notes',
    description: 'Short remarks or reference notes',
  },
  {
    key: 'additionalInfo',
    label: 'Additional Information / Notes',
    group: 'Financial & Notes',
    description: 'Extended notes or additional details',
  },
];

export type ColumnMapping = Record<number, ImportSystemFieldKey | ''>;

export interface ParsedSheetMatrix {
  name: string;
  matrix: unknown[][];
  suggestedHeaderRowIndex: number;
  suggestedHasHeaderRow: boolean;
  nonEmptyRowCount: number;
}

export interface ParsedSpreadsheetFile {
  fileName: string;
  fileType: 'csv' | 'xls' | 'xlsx';
  sheets: ParsedSheetMatrix[];
  defaultSheetName: string;
}

export interface DetectedColumnInfo {
  index: number;
  letter: string;
  header: string;
  sampleValues: string[];
  autoMappedField: ImportSystemFieldKey | '';
  matchConfidence: 'exact' | 'fuzzy' | 'none';
}

export interface NormalizedImportPayloadRow {
  sourceRowNumber: number;
  REF_NO?: string;
  NAME_OF_DECEASED: string;
  PAYORS_NAME: string;
  CONTACT_NO: string;
  ADDRESS: string;
  DATE_OF_BIRTH: string | null;
  DATE_OF_DEATH: string | null;
  burialDate: string | null;
  YEAR: number | null;
  ageAtDeath: number | null;
  gender: string | null;
  civilStatus: string | null;
  nationality: string | null;
  causeOfDeath: string | null;
  sectionBlock: string | null;
  lotNumber: string | null;
  graveLocation: string | null;
  graveStatus: string | null;
  relationship: string | null;
  annualRentalRate: number | null;
  TOTAL_DUE: number;
  PAID: number;
  REMARKS: string | null;
  additionalInfo: string | null;
  validationWarnings: string[];
  missingFields: string[];
  isIncomplete: boolean;
  missingName: boolean;
  rowFingerprint: string;
}

export interface ImportPreviewRow {
  sourceRowNumber: number;
  status: 'complete' | 'incomplete' | 'unimportable';
  payload: NormalizedImportPayloadRow | null;
  rawPreview: Record<string, string>;
  missingFields: string[];
  warnings: string[];
  unimportableReason?: string;
  isDuplicateInFile?: boolean;
}

export interface ImportPreviewSummary {
  sheetName: string;
  headerRowIndex: number;
  hasHeaderRow: boolean;
  columns: DetectedColumnInfo[];
  totalRowsDetected: number;
  emptyRowsSkipped: number;
  completeCount: number;
  incompleteCount: number;
  missingNameCount: number;
  unimportableCount: number;
  duplicateInFileCount: number;
  importableCount: number;
  hasNameMapping: boolean;
  rows: ImportPreviewRow[];
}

// ============================================================================
// Header Normalization & Flexible Synonym Matching
// ============================================================================

const EXACT_FIELD_ALIASES: Record<ImportSystemFieldKey, string[]> = {
  NAME_OF_DECEASED: [
    'deceased full name',
    'full name',
    'deceased name',
    'name of deceased',
    'name of the deceased',
    'deceased',
    'name',
    'complete name',
    'deceased complete name',
    'deceased person',
    'deceaseds full name',
    'deceaseds name',
    'burial name',
    'interred name',
    'buried person',
    'name of buried',
    'name of interred',
    'deceased individual',
    'dec name',
    'dec full name',
    'fullname',
    'completename',
    'nameofdeceased',
    'deceasedfullname',
    'deceasedname',
    'person name',
    'resident name',
  ],
  FIRST_NAME: [
    'first name',
    'given name',
    'fname',
    'first',
    'deceased first name',
    'firstname',
    'givenname',
  ],
  MIDDLE_NAME: [
    'middle name',
    'middle initial',
    'mname',
    'mi',
    'middle',
    'deceased middle name',
    'middlename',
    'middleinitial',
  ],
  LAST_NAME: [
    'last name',
    'surname',
    'lname',
    'last',
    'deceased last name',
    'lastname',
    'family surname',
  ],
  REF_NO: [
    'ref no',
    'refno',
    'reference no',
    'reference number',
    'deceased id',
    'deceasedid',
    'record id',
    'record no',
    'ref',
    'id no',
    'id number',
    'registry no',
    'registry number',
    'control no',
    'control number',
    'id',
  ],
  DATE_OF_BIRTH: [
    'date of birth',
    'dateofbirth',
    'birth date',
    'birthdate',
    'dob',
    'born',
    'date born',
    'birthday',
    'bday',
  ],
  DATE_OF_DEATH: [
    'date of death',
    'dateofdeath',
    'death date',
    'deathdate',
    'dod',
    'died',
    'date died',
    'date of passing',
    'passed away',
  ],
  burialDate: [
    'burial date',
    'burialdate',
    'date buried',
    'date of burial',
    'interment date',
    'date of interment',
    'burial',
    'interment',
  ],
  YEAR: ['year', 'death year', 'burial year', 'yr', 'year of death'],
  ageAtDeath: ['age at death', 'ageatdeath', 'age', 'death age', 'years old'],
  gender: ['gender', 'sex', 'm f', 'male female'],
  civilStatus: ['civil status', 'civilstatus', 'marital status', 'maritalstatus'],
  nationality: ['nationality', 'citizenship'],
  causeOfDeath: [
    'cause of death',
    'causeofdeath',
    'cause',
    'death cause',
    'cod',
    'reason of death',
  ],
  sectionBlock: [
    'section block',
    'sectionblock',
    'section',
    'block',
    'section no',
    'block no',
    'cemetery section',
    'zone',
    'area',
  ],
  lotNumber: [
    'lot number',
    'lotnumber',
    'grave lot number',
    'grave lot no',
    'lot no',
    'plot no',
    'plot number',
    'grave no',
    'grave number',
    'lot',
    'plot',
    'niche no',
    'niche number',
    'tomb no',
  ],
  graveLocation: [
    'grave location',
    'gravelocation',
    'burial location',
    'location',
    'grave site',
    'burial site',
    'plot location',
    'grave',
  ],
  graveStatus: ['grave status', 'gravestatus', 'plot status', 'lot status', 'burial status'],
  PAYORS_NAME: [
    'payors name',
    'payor name',
    'payor',
    'payer',
    'payers name',
    'responsible payor',
    'responsible payer',
    'claimant',
    'claimant name',
    'contact person',
    'next of kin',
    'family contact',
    'guardian',
    'owner',
    'lot owner',
  ],
  CONTACT_NO: [
    'contact no',
    'contactno',
    'contact number',
    'contact',
    'phone',
    'phone no',
    'phone number',
    'mobile',
    'mobile no',
    'mobile number',
    'cellphone',
    'cell no',
    'tel',
    'telephone',
  ],
  ADDRESS: [
    'address',
    'residence',
    'home address',
    'residential address',
    'barangay',
    'brgy',
    'municipality',
    'city',
  ],
  relationship: ['relationship', 'relation', 'relationship to deceased', 'relationship to payor'],
  annualRentalRate: [
    'annual rental rate',
    'rental rate',
    'annual rate',
    'annual fee',
    'yearly rate',
    'yearly fee',
  ],
  TOTAL_DUE: [
    'total due',
    'totaldue',
    'amount due',
    'total amount',
    'total fee',
    'fee',
    'due',
    'assessment',
    'total assessment',
  ],
  PAID: ['paid', 'amount paid', 'amountpaid', 'payment', 'total paid', 'initial payment'],
  REMARKS: ['remarks', 'remark', 'comment', 'comments', 'status remarks'],
  additionalInfo: [
    'additional information',
    'additional info',
    'additionalinfo',
    'notes',
    'note',
    'other info',
    'details',
    'description',
  ],
};

export function normalizeHeaderText(raw: unknown): string {
  return String(raw ?? '')
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactHeaderText(raw: unknown): string {
  return normalizeHeaderText(raw).replace(/\s+/g, '');
}

export function columnIndexToLetter(index: number): string {
  let col = '';
  let n = index + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

const PLACEHOLDER_EMPTY_VALUES = new Set([
  '',
  '-',
  '--',
  '—',
  '–',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'not provided',
  'not recorded',
]);

export function cleanCellString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isPlaceholderEmpty(val: string): boolean {
  return PLACEHOLDER_EMPTY_VALUES.has(val.trim().toLowerCase());
}

/**
 * Matches a single column header to a system field with exact or fuzzy confidence.
 */
export function matchHeaderToSystemField(
  header: string,
  allNormalizedHeaders: string[] = []
): { field: ImportSystemFieldKey | ''; confidence: 'exact' | 'fuzzy' | 'none' } {
  const norm = normalizeHeaderText(header);
  const compact = compactHeaderText(header);
  if (!norm || compact.length === 0) return { field: '', confidence: 'none' };

  // Special disambiguation: "family name" -> LAST_NAME if first name exists, otherwise PAYORS_NAME
  if (norm === 'family name' || compact === 'familyname') {
    const hasFirst = allNormalizedHeaders.some(
      (h) => h.includes('first name') || h === 'first' || h === 'given name' || h === 'fname'
    );
    return { field: hasFirst ? 'LAST_NAME' : 'PAYORS_NAME', confidence: 'exact' };
  }

  // Tier 1: Exact normalized or compact synonym match
  for (const fieldDef of IMPORT_SYSTEM_FIELDS) {
    const aliases = EXACT_FIELD_ALIASES[fieldDef.key];
    for (const alias of aliases) {
      if (norm === alias || compact === alias.replace(/\s+/g, '')) {
        return { field: fieldDef.key, confidence: 'exact' };
      }
    }
  }

  // Tier 2: Fuzzy token-based matching for custom/composite column headings
  const words = norm.split(' ');
  const hasWord = (w: string) => words.includes(w);
  const hasSub = (s: string) => norm.includes(s);

  // Payor must be checked before generic "name" so "Payor Full Name" maps to PAYORS_NAME
  if (hasSub('payor') || hasSub('payer') || hasSub('claimant') || hasSub('next of kin')) {
    if (hasSub('contact') || hasSub('phone') || hasSub('mobile')) {
      return { field: 'CONTACT_NO', confidence: 'fuzzy' };
    }
    if (hasSub('address')) {
      return { field: 'ADDRESS', confidence: 'fuzzy' };
    }
    return { field: 'PAYORS_NAME', confidence: 'fuzzy' };
  }

  // Cause of death must be checked before date of death
  if (hasSub('cause') && (hasSub('death') || hasSub('dying') || hasSub('mortality'))) {
    return { field: 'causeOfDeath', confidence: 'fuzzy' };
  }

  // Age at death must be checked before date of death
  if (hasWord('age')) {
    return { field: 'ageAtDeath', confidence: 'fuzzy' };
  }

  // Deceased name parts
  if (hasSub('first') && hasSub('name')) return { field: 'FIRST_NAME', confidence: 'fuzzy' };
  if (hasSub('middle') && (hasSub('name') || hasSub('initial'))) {
    return { field: 'MIDDLE_NAME', confidence: 'fuzzy' };
  }
  if ((hasSub('last') || hasSub('sur')) && hasSub('name')) {
    return { field: 'LAST_NAME', confidence: 'fuzzy' };
  }

  // Deceased full name
  if (
    (hasSub('deceased') || hasSub('buried') || hasSub('interred')) &&
    (hasSub('name') || hasWord('person') || hasWord('full') || hasWord('complete'))
  ) {
    return { field: 'NAME_OF_DECEASED', confidence: 'fuzzy' };
  }
  if ((hasWord('full') || hasWord('complete')) && hasWord('name')) {
    return { field: 'NAME_OF_DECEASED', confidence: 'fuzzy' };
  }

  // Vital dates
  if (hasSub('birth') || hasWord('dob') || hasWord('born')) {
    return { field: 'DATE_OF_BIRTH', confidence: 'fuzzy' };
  }
  if (hasSub('death') || hasWord('dod') || hasWord('died') || hasSub('passing')) {
    if (hasWord('year') || hasWord('yr')) return { field: 'YEAR', confidence: 'fuzzy' };
    return { field: 'DATE_OF_DEATH', confidence: 'fuzzy' };
  }
  if (hasSub('burial') || hasSub('interment') || hasSub('buried')) {
    if (hasSub('status')) return { field: 'graveStatus', confidence: 'fuzzy' };
    if (hasSub('loc') || hasSub('site') || hasSub('plot') || hasSub('lot')) {
      return { field: 'graveLocation', confidence: 'fuzzy' };
    }
    if (hasWord('year')) return { field: 'YEAR', confidence: 'fuzzy' };
    return { field: 'burialDate', confidence: 'fuzzy' };
  }

  // Grave location / section / lot
  if (hasSub('grave') && hasSub('status')) return { field: 'graveStatus', confidence: 'fuzzy' };
  if (hasSub('section') || hasSub('block')) return { field: 'sectionBlock', confidence: 'fuzzy' };
  if ((hasSub('lot') || hasSub('plot') || hasSub('niche') || hasSub('tomb')) && !hasSub('status')) {
    if (hasSub('location')) return { field: 'graveLocation', confidence: 'fuzzy' };
    return { field: 'lotNumber', confidence: 'fuzzy' };
  }
  if (hasSub('grave') || hasSub('location')) return { field: 'graveLocation', confidence: 'fuzzy' };

  // Contact / address / demographics
  if (hasSub('contact') || hasSub('phone') || hasSub('mobile') || hasSub('cell') || hasWord('tel')) {
    return { field: 'CONTACT_NO', confidence: 'fuzzy' };
  }
  if (hasSub('address') || hasSub('barangay') || hasSub('residence')) {
    return { field: 'ADDRESS', confidence: 'fuzzy' };
  }
  if (hasWord('gender') || hasWord('sex')) return { field: 'gender', confidence: 'fuzzy' };
  if (hasSub('civil') || hasSub('marital')) return { field: 'civilStatus', confidence: 'fuzzy' };
  if (hasSub('national') || hasSub('citizen')) return { field: 'nationality', confidence: 'fuzzy' };
  if (hasSub('relation')) return { field: 'relationship', confidence: 'fuzzy' };

  // Financials
  if (hasSub('rental') && hasSub('rate')) return { field: 'annualRentalRate', confidence: 'fuzzy' };
  if (hasSub('paid') || hasSub('payment')) {
    if (!hasSub('status') && !hasSub('date')) return { field: 'PAID', confidence: 'fuzzy' };
  }
  if (hasSub('due') || hasSub('assessment') || (hasSub('total') && hasSub('fee'))) {
    return { field: 'TOTAL_DUE', confidence: 'fuzzy' };
  }

  // Reference / ID
  if (hasSub('ref') || (hasSub('deceased') && hasWord('id')) || hasSub('registry')) {
    return { field: 'REF_NO', confidence: 'fuzzy' };
  }

  if (hasSub('remark') || hasSub('comment')) return { field: 'REMARKS', confidence: 'fuzzy' };
  if (hasSub('note') || hasSub('additional')) return { field: 'additionalInfo', confidence: 'fuzzy' };

  return { field: '', confidence: 'none' };
}

/**
 * Scores candidate rows in the top of a sheet to detect the actual column header row,
 * skipping title banners (like "MUNICIPALITY OF JASAAN - CEMETERY RECORDS") and blank rows.
 */
export function detectHeaderRow(matrix: unknown[][]): {
  headerRowIndex: number;
  hasHeaderRow: boolean;
} {
  const maxScan = Math.min(matrix.length, 20);
  let bestRowIdx = 0;
  let bestScore = -Infinity;
  let bestMatchCount = 0;
  let firstNonEmptyIdx = -1;

  for (let r = 0; r < maxScan; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;

    const cells = row.map(cleanCellString);
    const nonEmpty = cells.filter((c) => c.length > 0);
    if (nonEmpty.length === 0) continue;
    if (firstNonEmptyIdx === -1) firstNonEmptyIdx = r;

    const normCells = cells.map(normalizeHeaderText);
    let exactMatches = 0;
    let fuzzyMatches = 0;
    let numericOrDateLike = 0;
    const matchedFields = new Set<string>();

    for (const c of nonEmpty) {
      if (/^[\d,.\-/$₱%]+$/.test(c) || /^\d{4}-\d{2}-\d{2}$/.test(c)) {
        numericOrDateLike++;
        continue;
      }
      const m = matchHeaderToSystemField(c, normCells);
      if (m.field && !matchedFields.has(m.field)) {
        matchedFields.add(m.field);
        if (m.confidence === 'exact') exactMatches++;
        else if (m.confidence === 'fuzzy') fuzzyMatches++;
      }
    }

    const totalMatches = exactMatches + fuzzyMatches;
    // Penalize single-cell title banners and heavily numeric rows
    const singleCellPenalty = nonEmpty.length === 1 ? -10 : 0;
    const score =
      exactMatches * 5 +
      fuzzyMatches * 3 +
      Math.min(nonEmpty.length, 10) * 0.3 -
      numericOrDateLike * 2.5 +
      singleCellPenalty -
      r * 0.1;

    if (score > bestScore) {
      bestScore = score;
      bestRowIdx = r;
      bestMatchCount = totalMatches;
    }
  }

  if (firstNonEmptyIdx === -1) {
    return { headerRowIndex: 0, hasHeaderRow: true };
  }

  // If no row matched any recognizable header at all, still check whether row looks like headers or raw data
  if (bestMatchCount === 0) {
    const firstRow = (matrix[firstNonEmptyIdx] || []).map(cleanCellString).filter(Boolean);
    const looksLikeData = firstRow.some(
      (v) =>
        /^\d{4}-\d{2}-\d{2}$/.test(v) ||
        /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(v) ||
        /^09\d{9}$/.test(v.replace(/\D/g, ''))
    );
    return {
      headerRowIndex: firstNonEmptyIdx,
      hasHeaderRow: !looksLikeData,
    };
  }

  return { headerRowIndex: bestRowIdx, hasHeaderRow: true };
}

/**
 * Extracts column metadata and default automatic mapping for a given sheet and header row.
 */
export function buildColumnsAndAutoMapping(
  matrix: unknown[][],
  headerRowIndex: number,
  hasHeaderRow: boolean
): { columns: DetectedColumnInfo[]; mapping: ColumnMapping } {
  const dataStartIndex = hasHeaderRow ? headerRowIndex + 1 : headerRowIndex;
  const headerRow = hasHeaderRow && Array.isArray(matrix[headerRowIndex]) ? matrix[headerRowIndex]! : [];

  let maxCols = headerRow.length;
  const scanEnd = Math.min(matrix.length, dataStartIndex + 50);
  for (let r = dataStartIndex; r < scanEnd; r++) {
    const row = matrix[r];
    if (Array.isArray(row) && row.length > maxCols) {
      maxCols = row.length;
    }
  }

  const rawHeaders: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    const h = hasHeaderRow ? cleanCellString(headerRow[c]) : '';
    rawHeaders.push(h || `Column ${columnIndexToLetter(c)}`);
  }
  const allNorm = rawHeaders.map(normalizeHeaderText);

  const usedFields = new Set<ImportSystemFieldKey>();
  const columns: DetectedColumnInfo[] = [];
  const mapping: ColumnMapping = {};

  // First pass: exact matches get priority over fuzzy matches
  const candidateMatches = rawHeaders.map((header) =>
    hasHeaderRow ? matchHeaderToSystemField(header, allNorm) : { field: '' as const, confidence: 'none' as const }
  );

  // Assign exact matches first
  for (let c = 0; c < maxCols; c++) {
    const m = candidateMatches[c]!;
    if (m.confidence === 'exact' && m.field && !usedFields.has(m.field)) {
      usedFields.add(m.field);
      mapping[c] = m.field;
    }
  }

  // Assign fuzzy matches next
  for (let c = 0; c < maxCols; c++) {
    if (mapping[c]) continue;
    const m = candidateMatches[c]!;
    if (m.confidence === 'fuzzy' && m.field && !usedFields.has(m.field)) {
      usedFields.add(m.field);
      mapping[c] = m.field;
    } else {
      mapping[c] = '';
    }
  }

  for (let c = 0; c < maxCols; c++) {
    const samples: string[] = [];
    for (let r = dataStartIndex; r < matrix.length && samples.length < 3; r++) {
      const row = matrix[r];
      if (!Array.isArray(row)) continue;
      const val = cleanCellString(row[c]);
      if (val && !samples.includes(val)) {
        samples.push(val);
      }
    }

    const mapped = mapping[c] || '';
    const matchInfo = candidateMatches[c]!;
    columns.push({
      index: c,
      letter: columnIndexToLetter(c),
      header: rawHeaders[c]!,
      sampleValues: samples,
      autoMappedField: mapped,
      matchConfidence: mapped ? matchInfo.confidence : 'none',
    });
  }

  return { columns, mapping };
}

// ============================================================================
// Strict Date & Number Validators (Never Silently Alter Invalid Values)
// ============================================================================

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1800 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function toIsoDateString(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export function parseStrictImportDate(
  raw: unknown,
  fieldLabel: string
): { isoDate: string | null; warning: string | null } {
  if (raw === null || raw === undefined || raw === '') {
    return { isoDate: null, warning: null };
  }

  // Excel numeric serial date (days since 1899-12-30)
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw >= 1 && raw <= 100000) {
      const epoch = new Date(Date.UTC(1899, 11, 30));
      epoch.setUTCDate(epoch.getUTCDate() + Math.floor(raw));
      const y = epoch.getUTCFullYear();
      const m = epoch.getUTCMonth() + 1;
      const d = epoch.getUTCDate();
      if (isValidCalendarDate(y, m, d)) {
        return { isoDate: toIsoDateString(y, m, d), warning: null };
      }
    }
    return {
      isoDate: null,
      warning: `Invalid ${fieldLabel} "${raw}" (not saved — please verify)`,
    };
  }

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      return { isoDate: null, warning: `Invalid ${fieldLabel} date value` };
    }
    const y = raw.getUTCFullYear();
    const m = raw.getUTCMonth() + 1;
    const d = raw.getUTCDate();
    if (!isValidCalendarDate(y, m, d)) {
      return { isoDate: null, warning: `Invalid ${fieldLabel} date range` };
    }
    return { isoDate: toIsoDateString(y, m, d), warning: null };
  }

  const str = cleanCellString(raw);
  if (!str || isPlaceholderEmpty(str)) {
    return { isoDate: null, warning: null };
  }

  // Numeric string representing Excel serial
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const num = parseFloat(str);
    if (num >= 20000 && num <= 75000) {
      const epoch = new Date(Date.UTC(1899, 11, 30));
      epoch.setUTCDate(epoch.getUTCDate() + Math.floor(num));
      const y = epoch.getUTCFullYear();
      const m = epoch.getUTCMonth() + 1;
      const d = epoch.getUTCDate();
      if (isValidCalendarDate(y, m, d)) {
        return { isoDate: toIsoDateString(y, m, d), warning: null };
      }
    }
  }

  // ISO format: YYYY-MM-DD or YYYY/MM/DD (optional time suffix)
  const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return { isoDate: toIsoDateString(y, m, d), warning: null };
    }
    return {
      isoDate: null,
      warning: `Invalid ${fieldLabel} "${str}" (calendar date does not exist — left blank)`,
    };
  }

  // Slash or dash numeric: MM/DD/YYYY or DD/MM/YYYY
  const slashMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    if (p1 <= 12 && isValidCalendarDate(y, p1, p2)) {
      return { isoDate: toIsoDateString(y, p1, p2), warning: null };
    }
    if (p1 > 12 && p2 <= 12 && isValidCalendarDate(y, p2, p1)) {
      return { isoDate: toIsoDateString(y, p2, p1), warning: null };
    }
    return {
      isoDate: null,
      warning: `Invalid ${fieldLabel} "${str}" (calendar date does not exist — left blank)`,
    };
  }

  // Named month formats: "Jan 15, 2020", "January 15 2020", "15 Jan 2020", "15-Jan-2020"
  const mdyText = str.match(/^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (mdyText) {
    const m = MONTH_NAME_MAP[mdyText[1]!.toLowerCase()];
    const d = Number(mdyText[2]);
    const y = Number(mdyText[3]);
    if (m && isValidCalendarDate(y, m, d)) {
      return { isoDate: toIsoDateString(y, m, d), warning: null };
    }
    return {
      isoDate: null,
      warning: `Invalid ${fieldLabel} "${str}" (left blank for review)`,
    };
  }

  const dmyText = str.match(/^(\d{1,2})[\s-]+([A-Za-z]+)\.?[\s-,]+(\d{4})$/);
  if (dmyText) {
    const d = Number(dmyText[1]);
    const m = MONTH_NAME_MAP[dmyText[2]!.toLowerCase()];
    const y = Number(dmyText[3]);
    if (m && isValidCalendarDate(y, m, d)) {
      return { isoDate: toIsoDateString(y, m, d), warning: null };
    }
    return {
      isoDate: null,
      warning: `Invalid ${fieldLabel} "${str}" (left blank for review)`,
    };
  }

  return {
    isoDate: null,
    warning: `Unrecognized ${fieldLabel} "${str}" (left blank — not altered)`,
  };
}

export function parseStrictImportNumber(
  raw: unknown,
  fieldLabel: string,
  opts?: { allowNegative?: boolean; integer?: boolean; min?: number; max?: number }
): { value: number | null; warning: string | null } {
  if (raw === null || raw === undefined || raw === '') {
    return { value: null, warning: null };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return { value: null, warning: `Invalid ${fieldLabel} "${raw}"` };
    }
    if (!opts?.allowNegative && raw < 0) {
      return { value: null, warning: `${fieldLabel} cannot be negative ("${raw}")` };
    }
    if (opts?.integer && !Number.isInteger(raw)) {
      return { value: null, warning: `${fieldLabel} must be a whole number ("${raw}")` };
    }
    if (opts?.min !== undefined && raw < opts.min) {
      return { value: null, warning: `${fieldLabel} out of valid range ("${raw}")` };
    }
    if (opts?.max !== undefined && raw > opts.max) {
      return { value: null, warning: `${fieldLabel} out of valid range ("${raw}")` };
    }
    return { value: raw, warning: null };
  }

  const str = cleanCellString(raw);
  if (!str || isPlaceholderEmpty(str)) {
    return { value: null, warning: null };
  }

  // Strip currency prefixes (₱, PHP, $) and thousand commas, then verify strictly numeric
  const stripped = str.replace(/^(?:PHP|Php|php|₱|\$)\s*/i, '').replace(/,/g, '').trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(stripped)) {
    return {
      value: null,
      warning: `Invalid ${fieldLabel} "${str}" (expected numeric value — left blank)`,
    };
  }
  const parsed = Number(stripped);
  return parseStrictImportNumber(parsed, fieldLabel, opts);
}

// ============================================================================
// Multi-Format File Parser (CSV, XLS, XLSX)
// ============================================================================

export function parseSpreadsheetBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName: string,
  XLSXLib: typeof import('xlsx')
): ParsedSpreadsheetFile {
  const lower = fileName.toLowerCase();
  const fileType: 'csv' | 'xls' | 'xlsx' = lower.endsWith('.csv')
    ? 'csv'
    : lower.endsWith('.xls')
      ? 'xls'
      : 'xlsx';

  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

  let wb: import('xlsx').WorkBook;
  if (fileType === 'csv') {
    const text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    wb = XLSXLib.read(text, { type: 'string', raw: true });
  } else {
    wb = XLSXLib.read(bytes, { type: 'array', raw: true });
  }

  const sheets: ParsedSheetMatrix[] = [];
  let bestSheetName = wb.SheetNames[0] || '';
  let bestSheetRank = -1;

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;

    const matrix = XLSXLib.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      blankrows: true,
      raw: true,
    });

    const nonEmptyRowCount = matrix.filter(
      (row) => Array.isArray(row) && row.some((cell) => cleanCellString(cell) !== '')
    ).length;

    const { headerRowIndex, hasHeaderRow } = detectHeaderRow(matrix);
    const { columns } = buildColumnsAndAutoMapping(matrix, headerRowIndex, hasHeaderRow);
    const mappedCount = columns.filter((c) => c.autoMappedField !== '').length;

    const rank = nonEmptyRowCount > 0 ? mappedCount * 100 + Math.min(nonEmptyRowCount, 50) : 0;
    if (rank > bestSheetRank) {
      bestSheetRank = rank;
      bestSheetName = sheetName;
    }

    sheets.push({
      name: sheetName,
      matrix,
      suggestedHeaderRowIndex: headerRowIndex,
      suggestedHasHeaderRow: hasHeaderRow,
      nonEmptyRowCount,
    });
  }

  return {
    fileName,
    fileType,
    sheets,
    defaultSheetName: bestSheetName,
  };
}

// ============================================================================
// Deterministic Row Fingerprint & Duplicate Matching Helper
// ============================================================================

export function buildImportRowFingerprint(row: {
  REF_NO?: string | null;
  NAME_OF_DECEASED?: string | null;
  PAYORS_NAME?: string | null;
  DATE_OF_BIRTH?: string | null;
  DATE_OF_DEATH?: string | null;
  burialDate?: string | null;
  sectionBlock?: string | null;
  lotNumber?: string | null;
  graveLocation?: string | null;
  CONTACT_NO?: string | null;
  ADDRESS?: string | null;
  REMARKS?: string | null;
  TOTAL_DUE?: number;
  PAID?: number;
}): string {
  const norm = (v?: string | null) => (v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return [
    norm(row.REF_NO),
    norm(row.NAME_OF_DECEASED),
    norm(row.PAYORS_NAME),
    norm(row.DATE_OF_BIRTH),
    norm(row.DATE_OF_DEATH),
    norm(row.burialDate),
    norm(row.sectionBlock),
    norm(row.lotNumber),
    norm(row.graveLocation),
    norm(row.CONTACT_NO),
    norm(row.ADDRESS),
    norm(row.REMARKS),
    String(row.TOTAL_DUE || 0),
    String(row.PAID || 0),
  ].join('|');
}

function buildWithinFileDuplicateKey(payload: NormalizedImportPayloadRow): string | null {
  if (payload.REF_NO) {
    return `ref:${payload.REF_NO.toLowerCase()}`;
  }
  const name = payload.NAME_OF_DECEASED.trim().toLowerCase();
  if (name) {
    // Only treat two named rows as duplicates if corroborating fields also match (avoiding false positives on similar names)
    if (payload.DATE_OF_DEATH) {
      return `name-dod:${name}|${payload.DATE_OF_DEATH}|${(payload.DATE_OF_BIRTH || '').toLowerCase()}`;
    }
    if (payload.DATE_OF_BIRTH) {
      return `name-dob:${name}|${payload.DATE_OF_BIRTH}`;
    }
    const loc = [payload.sectionBlock, payload.lotNumber, payload.graveLocation]
      .filter(Boolean)
      .join('|')
      .toLowerCase();
    if (loc) {
      return `name-loc:${name}|${loc}`;
    }
    // If no vital dates or plot info exist, use full row fingerprint so exact duplicate rows are caught
    return `fp:${payload.rowFingerprint}`;
  }

  // Missing deceased name: only treat as duplicate if exact row fingerprint matches
  return `fp:${payload.rowFingerprint}`;
}

// ============================================================================
// Preview & Validation Builder
// ============================================================================

export function buildImportPreview(
  sheet: ParsedSheetMatrix,
  headerRowIndex: number,
  hasHeaderRow: boolean,
  columnMapping: ColumnMapping
): ImportPreviewSummary {
  const { columns: detectedColumns } = buildColumnsAndAutoMapping(
    sheet.matrix,
    headerRowIndex,
    hasHeaderRow
  );

  // Build reverse index: field -> column indices
  const fieldToCol = new Map<ImportSystemFieldKey, number>();
  for (const [colIdxStr, fieldKey] of Object.entries(columnMapping)) {
    const colIdx = Number(colIdxStr);
    if (fieldKey && Number.isInteger(colIdx) && colIdx >= 0) {
      fieldToCol.set(fieldKey, colIdx);
    }
  }

  const hasNameMapping =
    fieldToCol.has('NAME_OF_DECEASED') ||
    fieldToCol.has('FIRST_NAME') ||
    fieldToCol.has('LAST_NAME');

  const dataStartIndex = hasHeaderRow ? headerRowIndex + 1 : headerRowIndex;
  const todayIso = new Date().toISOString().slice(0, 10);

  let emptyRowsSkipped = 0;
  let completeCount = 0;
  let incompleteCount = 0;
  let missingNameCount = 0;
  let unimportableCount = 0;
  let duplicateInFileCount = 0;

  const seenKeys = new Set<string>();
  const rows: ImportPreviewRow[] = [];

  for (let r = dataStartIndex; r < sheet.matrix.length; r++) {
    const rawRow = sheet.matrix[r];
    const sourceRowNumber = r + 1;

    if (!Array.isArray(rawRow)) {
      emptyRowsSkipped++;
      continue;
    }

    // Check if the entire row is blank/whitespace
    const hasAnyCellContent = rawRow.some((cell) => cleanCellString(cell) !== '');
    if (!hasAnyCellContent) {
      emptyRowsSkipped++;
      continue;
    }

    const rawPreview: Record<string, string> = {};
    for (const col of detectedColumns) {
      rawPreview[col.header] = cleanCellString(rawRow[col.index]);
    }

    const getCell = (field: ImportSystemFieldKey): unknown => {
      const idx = fieldToCol.get(field);
      if (idx === undefined) return '';
      return rawRow[idx];
    };

    const getText = (field: ImportSystemFieldKey): string => {
      const str = cleanCellString(getCell(field));
      return isPlaceholderEmpty(str) ? '' : str;
    };

    // Assemble deceased full name without inventing anything
    const directName = getText('NAME_OF_DECEASED');
    const firstName = getText('FIRST_NAME');
    const middleName = getText('MIDDLE_NAME');
    const lastName = getText('LAST_NAME');
    const assembledName = directName || [firstName, middleName, lastName].filter(Boolean).join(' ').trim();

    const refNoRaw = getText('REF_NO');
    const refNo = refNoRaw || undefined;

    const payorName = getText('PAYORS_NAME');
    const contactNo = getText('CONTACT_NO');
    const address = getText('ADDRESS');
    const genderRaw = getText('gender');
    const civilStatus = getText('civilStatus') || null;
    const nationality = getText('nationality') || null;
    const causeOfDeath = getText('causeOfDeath') || null;
    const sectionBlock = getText('sectionBlock') || null;
    const lotNumber = getText('lotNumber') || null;
    const graveLocation = getText('graveLocation') || null;
    const graveStatus = getText('graveStatus') || null;
    const relationship = getText('relationship') || null;
    const remarks = getText('REMARKS') || null;
    const additionalInfo = getText('additionalInfo') || null;

    // Normalize valid gender values only when provided (do NOT invent 'Unknown')
    let normalizedGender: string | null = null;
    const warnings: string[] = [];
    if (genderRaw) {
      const gl = genderRaw.toLowerCase();
      if (gl === 'm' || gl === 'male') normalizedGender = 'Male';
      else if (gl === 'f' || gl === 'female') normalizedGender = 'Female';
      else if (gl === 'unknown') normalizedGender = null;
      else {
        normalizedGender = genderRaw;
      }
    }

    // Strict date parsing without silently altering invalid dates
    const dobParsed = parseStrictImportDate(getCell('DATE_OF_BIRTH'), 'Date of Birth');
    const dodParsed = parseStrictImportDate(getCell('DATE_OF_DEATH'), 'Date of Death');
    const burialParsed = parseStrictImportDate(getCell('burialDate'), 'Burial Date');

    if (dobParsed.warning) warnings.push(dobParsed.warning);
    if (dodParsed.warning) warnings.push(dodParsed.warning);
    if (burialParsed.warning) warnings.push(burialParsed.warning);

    let dobIso = dobParsed.isoDate;
    let dodIso = dodParsed.isoDate;
    const burialIso = burialParsed.isoDate;

    if (dobIso && dobIso > todayIso) {
      warnings.push(`Date of Birth "${dobIso}" is in the future (left blank for review)`);
      dobIso = null;
    }
    if (dodIso && dodIso > todayIso) {
      warnings.push(`Date of Death "${dodIso}" is in the future (left blank for review)`);
      dodIso = null;
    }
    if (dobIso && dodIso && dodIso < dobIso) {
      warnings.push(`Date of Death (${dodIso}) precedes Date of Birth (${dobIso}) — flagged for review`);
    }
    if (dodIso && burialIso && burialIso < dodIso) {
      warnings.push(`Burial Date (${burialIso}) precedes Date of Death (${dodIso}) — flagged for review`);
    }

    // Strict numeric parsing
    const yearParsed = parseStrictImportNumber(getCell('YEAR'), 'Year', {
      integer: true,
      min: 1800,
      max: new Date().getFullYear() + 1,
    });
    const ageParsed = parseStrictImportNumber(getCell('ageAtDeath'), 'Age at Death', {
      integer: true,
      min: 0,
      max: 130,
    });
    const rentalParsed = parseStrictImportNumber(getCell('annualRentalRate'), 'Annual Rental Rate', {
      min: 0,
    });
    const dueParsed = parseStrictImportNumber(getCell('TOTAL_DUE'), 'Total Fee Due', {
      min: 0,
    });
    const paidParsed = parseStrictImportNumber(getCell('PAID'), 'Amount Paid', {
      min: 0,
    });

    if (yearParsed.warning) warnings.push(yearParsed.warning);
    if (ageParsed.warning) warnings.push(ageParsed.warning);
    if (rentalParsed.warning) warnings.push(rentalParsed.warning);
    if (dueParsed.warning) warnings.push(dueParsed.warning);
    if (paidParsed.warning) warnings.push(paidParsed.warning);

    const totalDue = dueParsed.value ?? 0;
    const paid = paidParsed.value ?? 0;

    // Check if the row has ANY meaningful mapped data at all
    const hasAnyMappedData = Boolean(
      assembledName ||
        refNo ||
        payorName ||
        contactNo ||
        address ||
        dobIso ||
        dodIso ||
        burialIso ||
        yearParsed.value !== null ||
        ageParsed.value !== null ||
        normalizedGender ||
        civilStatus ||
        nationality ||
        causeOfDeath ||
        sectionBlock ||
        lotNumber ||
        graveLocation ||
        remarks ||
        additionalInfo ||
        totalDue > 0 ||
        paid > 0
    );

    if (!hasAnyMappedData) {
      unimportableCount++;
      rows.push({
        sourceRowNumber,
        status: 'unimportable',
        payload: null,
        rawPreview,
        missingFields: ['No mapped fields contain usable values'],
        warnings,
        unimportableReason:
          warnings.length > 0
            ? `No usable values remained after validation (${warnings[0]})`
            : 'All mapped columns are empty in this row. Map additional columns above if this row contains valid data.',
      });
      continue;
    }

    // Identify missing fields transparently (for admin review)
    const missingFields: string[] = [];
    const missingName = assembledName.length === 0;
    if (missingName) missingFields.push('Deceased Full Name');
    if (!dobIso) missingFields.push('Date of Birth');
    if (!dodIso) missingFields.push('Date of Death');
    if (!sectionBlock && !lotNumber && !graveLocation) missingFields.push('Grave / Plot Location');
    if (!payorName) missingFields.push('Responsible Payor');

    const isIncomplete = missingName || missingFields.length > 0 || warnings.length > 0;

    const rowFingerprint = buildImportRowFingerprint({
      REF_NO: refNo,
      NAME_OF_DECEASED: assembledName,
      PAYORS_NAME: payorName,
      DATE_OF_BIRTH: dobIso,
      DATE_OF_DEATH: dodIso,
      burialDate: burialIso,
      sectionBlock,
      lotNumber,
      graveLocation,
      CONTACT_NO: contactNo,
      ADDRESS: address,
      REMARKS: remarks,
      TOTAL_DUE: totalDue,
      PAID: paid,
    });

    const payload: NormalizedImportPayloadRow = {
      sourceRowNumber,
      REF_NO: refNo,
      NAME_OF_DECEASED: assembledName,
      PAYORS_NAME: payorName,
      CONTACT_NO: contactNo,
      ADDRESS: address,
      DATE_OF_BIRTH: dobIso,
      DATE_OF_DEATH: dodIso,
      burialDate: burialIso,
      YEAR: yearParsed.value,
      ageAtDeath: ageParsed.value,
      gender: normalizedGender,
      civilStatus,
      nationality,
      causeOfDeath,
      sectionBlock,
      lotNumber,
      graveLocation,
      graveStatus,
      relationship,
      annualRentalRate: rentalParsed.value,
      TOTAL_DUE: totalDue,
      PAID: paid,
      REMARKS: remarks,
      additionalInfo,
      validationWarnings: warnings,
      missingFields,
      isIncomplete,
      missingName,
      rowFingerprint,
    };

    const dupKey = buildWithinFileDuplicateKey(payload);
    let isDuplicateInFile = false;
    if (dupKey) {
      if (seenKeys.has(dupKey)) {
        isDuplicateInFile = true;
        duplicateInFileCount++;
      } else {
        seenKeys.add(dupKey);
      }
    }

    if (missingName) missingNameCount++;
    if (isIncomplete) incompleteCount++;
    else completeCount++;

    rows.push({
      sourceRowNumber,
      status: isIncomplete ? 'incomplete' : 'complete',
      payload,
      rawPreview,
      missingFields,
      warnings,
      isDuplicateInFile,
    });
  }

  return {
    sheetName: sheet.name,
    headerRowIndex,
    hasHeaderRow,
    columns: detectedColumns,
    totalRowsDetected: rows.length + emptyRowsSkipped,
    emptyRowsSkipped,
    completeCount,
    incompleteCount,
    missingNameCount,
    unimportableCount,
    duplicateInFileCount,
    importableCount: completeCount + incompleteCount,
    hasNameMapping,
    rows,
  };
}
