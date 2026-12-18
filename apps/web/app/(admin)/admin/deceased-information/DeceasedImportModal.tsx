'use client';

import { useState, useMemo, useEffect } from 'react';
import styles from './page.module.css';
import {
  IMPORT_SYSTEM_FIELDS,
  buildColumnsAndAutoMapping,
  buildImportPreview,
  type ColumnMapping,
  type ImportSystemFieldKey,
  type ParsedSpreadsheetFile,
} from '../../../../lib/deceased-import';
import {
  bulkImportDeceasedRecords,
  type BulkImportSummary,
} from '../../../actions/deceased';

interface DeceasedImportModalProps {
  parsedFile: ParsedSpreadsheetFile;
  onClose: () => void;
  onImportComplete: (payload: {
    importedRecords: unknown[];
    summary: BulkImportSummary;
    totalDeceased?: number;
  }) => Promise<void> | void;
  onReviewIncomplete: () => void;
}

type PreviewTab = 'all' | 'complete' | 'incomplete' | 'unimportable';

const FIELD_GROUPS = [
  'Identity',
  'Vital Dates',
  'Grave Location',
  'Payor & Contact',
  'Financial & Notes',
] as const;

export default function DeceasedImportModal({
  parsedFile,
  onClose,
  onImportComplete,
  onReviewIncomplete,
}: DeceasedImportModalProps) {
  const [selectedSheetName, setSelectedSheetName] = useState<string>(parsedFile.defaultSheetName);

  const activeSheet = useMemo(
    () => parsedFile.sheets.find((s) => s.name === selectedSheetName) ?? parsedFile.sheets[0]!,
    [parsedFile, selectedSheetName]
  );

  const [headerRowIndex, setHeaderRowIndex] = useState<number>(activeSheet.suggestedHeaderRowIndex);
  const [hasHeaderRow, setHasHeaderRow] = useState<boolean>(activeSheet.suggestedHasHeaderRow);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>(() => {
    return buildColumnsAndAutoMapping(
      activeSheet.matrix,
      activeSheet.suggestedHeaderRowIndex,
      activeSheet.suggestedHasHeaderRow
    ).mapping;
  });

  const [allowIncomplete, setAllowIncomplete] = useState<boolean>(true);
  const [reconcileExisting, setReconcileExisting] = useState<boolean>(true);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('all');
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [importError, setImportError] = useState<string>('');
  const [importResult, setImportResult] = useState<{
    summary: BulkImportSummary;
    totalDeceased?: number;
  } | null>(null);

  // When switching worksheet, re-detect header row and column mappings
  useEffect(() => {
    setHeaderRowIndex(activeSheet.suggestedHeaderRowIndex);
    setHasHeaderRow(activeSheet.suggestedHasHeaderRow);
    const { mapping } = buildColumnsAndAutoMapping(
      activeSheet.matrix,
      activeSheet.suggestedHeaderRowIndex,
      activeSheet.suggestedHasHeaderRow
    );
    setColumnMapping(mapping);
    setImportError('');
  }, [activeSheet]);

  const handleHeaderConfigChange = (nextHeaderRow: number, nextHasHeader: boolean) => {
    setHeaderRowIndex(nextHeaderRow);
    setHasHeaderRow(nextHasHeader);
    const { mapping } = buildColumnsAndAutoMapping(
      activeSheet.matrix,
      nextHeaderRow,
      nextHasHeader
    );
    setColumnMapping(mapping);
  };

  const handleAutoDetect = () => {
    const { mapping } = buildColumnsAndAutoMapping(
      activeSheet.matrix,
      headerRowIndex,
      hasHeaderRow
    );
    setColumnMapping(mapping);
  };

  const handleMappingChange = (colIndex: number, targetField: ImportSystemFieldKey | '') => {
    setColumnMapping((prev) => {
      const next: ColumnMapping = { ...prev };
      // Prevent two columns from fighting over the exact same system field
      if (targetField) {
        for (const [k, v] of Object.entries(next)) {
          if (Number(k) !== colIndex && v === targetField) {
            next[Number(k)] = '';
          }
        }
      }
      next[colIndex] = targetField;
      return next;
    });
  };

  const preview = useMemo(
    () => buildImportPreview(activeSheet, headerRowIndex, hasHeaderRow, columnMapping),
    [activeSheet, headerRowIndex, hasHeaderRow, columnMapping]
  );

  const filteredPreviewRows = useMemo(() => {
    if (previewTab === 'all') return preview.rows;
    return preview.rows.filter((r) => r.status === previewTab);
  }, [preview.rows, previewTab]);

  const rowsReadyToSubmit = useMemo(() => {
    return preview.rows.filter((r) => {
      if (r.status === 'unimportable' || !r.payload) return false;
      if (!allowIncomplete && r.status === 'incomplete') return false;
      return true;
    });
  }, [preview.rows, allowIncomplete]);

  const maxHeaderOption = Math.min(Math.max(1, activeSheet.matrix.length), 15);

  const handleConfirmImport = async () => {
    setImportError('');
    if (rowsReadyToSubmit.length === 0) {
      setImportError(
        allowIncomplete
          ? 'No importable rows are mapped yet. Please map at least one column containing data.'
          : 'No complete rows found. Enable "Allow importing incomplete records" to import records with missing fields for later completion.'
      );
      return;
    }

    setIsImporting(true);
    try {
      const unimportableRows = preview.rows
        .filter((r) => r.status === 'unimportable')
        .map((r) => ({
          rowNumber: r.sourceRowNumber,
          label: `Row ${r.sourceRowNumber}`,
          reason: r.unimportableReason || 'No usable data found in mapped columns.',
        }));

      const res = await bulkImportDeceasedRecords({
        rows: rowsReadyToSubmit.map((r) => r.payload!),
        allowIncomplete,
        reconcileExisting,
        emptyRowsSkipped: preview.emptyRowsSkipped,
        unimportableRows,
      });

      if (!res.success || !('summary' in res) || !res.summary) {
        setImportError(('error' in res && typeof res.error === 'string' && res.error) || 'Failed to import records.');
        return;
      }

      setImportResult({
        summary: res.summary,
        totalDeceased: res.totalDeceased,
      });

      await onImportComplete({
        importedRecords: Array.isArray(res.records) ? res.records : [],
        summary: res.summary,
        totalDeceased: res.totalDeceased,
      });
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : 'Unexpected error during import.');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div
      className={styles.modal}
      onClick={() => {
        if (!isImporting) onClose();
      }}
    >
      <div
        className={`${styles.modalContent} ${styles.importModalBox}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className={styles.modalHeader}>
          <div className={styles.modalHeaderTitle}>
            <h3>
              {importResult
                ? 'Import Summary & Results'
                : 'Import Deceased Information — Preview & Column Mapping'}
            </h3>
            <p className={styles.importModalSub}>
              File: <strong>{parsedFile.fileName}</strong> ({parsedFile.fileType.toUpperCase()}) ·{' '}
              {importResult
                ? 'Database updated dynamically'
                : 'Verify detected columns, adjust mappings if needed, and preview records before importing'}
            </p>
          </div>
          <button
            type="button"
            className={styles.modalClose}
            onClick={onClose}
            disabled={isImporting}
            aria-label="Close import modal"
          >
            ×
          </button>
        </div>

        {/* Body */}
        <div className={`${styles.modalBody} ${styles.importModalBody}`}>
          {importResult ? (
            /* ============================================================
               POST-IMPORT RESULTS SUMMARY
               ============================================================ */
            <div className={styles.importResultWrap}>
              <div className={styles.importStatGrid}>
                <div className={styles.importStatCard}>
                  <span className={styles.importStatLabel}>Total Rows Detected</span>
                  <strong className={styles.importStatVal}>
                    {importResult.summary.totalRowsDetected.toLocaleString()}
                  </strong>
                </div>
                <div className={`${styles.importStatCard} ${styles.importStatOk}`}>
                  <span className={styles.importStatLabel}>Successfully Imported</span>
                  <strong className={styles.importStatVal}>
                    {importResult.summary.imported.toLocaleString()}
                  </strong>
                  <span className={styles.importStatSub}>
                    {importResult.summary.completeImported.toLocaleString()} complete
                    {importResult.summary.updatedExisting > 0
                      ? ` · ${importResult.summary.updatedExisting.toLocaleString()} updated`
                      : ''}
                  </span>
                </div>
                <div className={`${styles.importStatCard} ${styles.importStatWarn}`}>
                  <span className={styles.importStatLabel}>Incomplete Imported</span>
                  <strong className={styles.importStatVal}>
                    {importResult.summary.incompleteImported.toLocaleString()}
                  </strong>
                  <span className={styles.importStatSub}>
                    {importResult.summary.missingNameImported > 0
                      ? `${importResult.summary.missingNameImported} missing name · flagged`
                      : 'Flagged for review'}
                  </span>
                </div>
                <div className={styles.importStatCard}>
                  <span className={styles.importStatLabel}>Empty Rows Skipped</span>
                  <strong className={styles.importStatVal}>
                    {importResult.summary.emptyRowsSkipped.toLocaleString()}
                  </strong>
                </div>
                <div className={styles.importStatCard}>
                  <span className={styles.importStatLabel}>Duplicates Skipped</span>
                  <strong className={styles.importStatVal}>
                    {importResult.summary.skippedDuplicates.toLocaleString()}
                  </strong>
                </div>
                <div
                  className={`${styles.importStatCard} ${
                    importResult.summary.failedCount > 0 ? styles.importStatErr : ''
                  }`}
                >
                  <span className={styles.importStatLabel}>Failed / Unimportable</span>
                  <strong className={styles.importStatVal}>
                    {importResult.summary.failedCount.toLocaleString()}
                  </strong>
                </div>
              </div>

              {typeof importResult.totalDeceased === 'number' && (
                <div className={styles.importBannerOk}>
                  <span>
                    Updated <strong>Total Deceased</strong> count in database:{' '}
                    <strong>{importResult.totalDeceased.toLocaleString()}</strong> active records.
                    {importResult.summary.incompleteImported > 0 &&
                      ' Incomplete records have been safely saved without invented data and marked with an Alert badge for later completion.'}
                  </span>
                </div>
              )}

              {importResult.summary.failedRows.length > 0 && (
                <div className={styles.importFailedBox}>
                  <h5>
                    Failed / Skipped Rows ({importResult.summary.failedRows.length})
                  </h5>
                  <div className={styles.importFailedList}>
                    {importResult.summary.failedRows.map((item, idx) => (
                      <div key={`${item.rowNumber}-${idx}`} className={styles.importFailedItem}>
                        <span className={styles.importRowTag}>Row {item.rowNumber}</span>
                        <span className={styles.importFailedLabel}>{item.label}</span>
                        <span className={styles.importFailedReason}>{item.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* ============================================================
               PRE-IMPORT WORKSHEET, COLUMN MAPPING & LIVE PREVIEW
               ============================================================ */
            <>
              {importError && <div className={styles.modalErrorBanner}>{importError}</div>}

              {/* Sheet & Header Controls */}
              <div className={styles.importControlsBar}>
                {parsedFile.sheets.length > 1 && (
                  <div className={styles.importControlGroup}>
                    <label htmlFor="import-sheet-select">Worksheet</label>
                    <select
                      id="import-sheet-select"
                      className={styles.filterSelect}
                      value={selectedSheetName}
                      onChange={(e) => setSelectedSheetName(e.target.value)}
                    >
                      {parsedFile.sheets.map((s) => (
                        <option key={s.name} value={s.name}>
                          {s.name} ({s.nonEmptyRowCount} rows)
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className={styles.importControlGroup}>
                  <label htmlFor="import-header-row">Header Row</label>
                  <select
                    id="import-header-row"
                    className={styles.filterSelect}
                    value={headerRowIndex}
                    disabled={!hasHeaderRow}
                    onChange={(e) => handleHeaderConfigChange(Number(e.target.value), hasHeaderRow)}
                  >
                    {Array.from({ length: maxHeaderOption }, (_, idx) => (
                      <option key={idx} value={idx}>
                        Row {idx + 1}
                      </option>
                    ))}
                  </select>
                </div>

                <label className={styles.importCheckLabel}>
                  <input
                    type="checkbox"
                    checked={hasHeaderRow}
                    onChange={(e) =>
                      handleHeaderConfigChange(
                        e.target.checked ? headerRowIndex : 0,
                        e.target.checked
                      )
                    }
                  />
                  <span>File includes column headers</span>
                </label>

                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.btnCompact}`}
                  onClick={handleAutoDetect}
                >
                  Auto-Detect Columns
                </button>
              </div>

              {/* Live Detection Summary Strip */}
              <div className={styles.importStatGrid}>
                <div className={styles.importStatCard}>
                  <span className={styles.importStatLabel}>Total Rows</span>
                  <strong className={styles.importStatVal}>
                    {preview.totalRowsDetected.toLocaleString()}
                  </strong>
                </div>
                <div className={`${styles.importStatCard} ${styles.importStatOk}`}>
                  <span className={styles.importStatLabel}>Complete</span>
                  <strong className={styles.importStatVal}>
                    {preview.completeCount.toLocaleString()}
                  </strong>
                </div>
                <div className={`${styles.importStatCard} ${styles.importStatWarn}`}>
                  <span className={styles.importStatLabel}>Incomplete (Flagged)</span>
                  <strong className={styles.importStatVal}>
                    {preview.incompleteCount.toLocaleString()}
                  </strong>
                  {preview.missingNameCount > 0 && (
                    <span className={styles.importStatSub}>
                      {preview.missingNameCount} missing name
                    </span>
                  )}
                </div>
                <div className={styles.importStatCard}>
                  <span className={styles.importStatLabel}>Empty Skipped</span>
                  <strong className={styles.importStatVal}>
                    {preview.emptyRowsSkipped.toLocaleString()}
                  </strong>
                </div>
                <div
                  className={`${styles.importStatCard} ${
                    preview.unimportableCount > 0 ? styles.importStatErr : ''
                  }`}
                >
                  <span className={styles.importStatLabel}>Cannot Import</span>
                  <strong className={styles.importStatVal}>
                    {preview.unimportableCount.toLocaleString()}
                  </strong>
                </div>
              </div>

              {!preview.hasNameMapping && (
                <div className={styles.importNoticeWarn}>
                  <strong>Deceased Name column not yet mapped:</strong> Select the column containing
                  deceased names below (or map First Name &amp; Last Name). If your file genuinely
                  omits names, you can still proceed with{' '}
                  <em>Allow importing incomplete records</em> enabled and fill them in later.
                </div>
              )}

              {/* Column Mapping Section */}
              <div className={styles.importSection}>
                <div className={styles.importSectionHead}>
                  <h5>
                    1. Column Mapping ({preview.columns.length} detected column
                    {preview.columns.length === 1 ? '' : 's'})
                  </h5>
                  <span className={styles.importSectionHint}>
                    Match each file column to a Deceased Information field, or leave unmapped to skip
                  </span>
                </div>

                <div className={styles.mappingGrid}>
                  {preview.columns.map((col) => {
                    const currentTarget = columnMapping[col.index] || '';
                    return (
                      <div
                        key={col.index}
                        className={`${styles.mappingRow} ${
                          currentTarget ? styles.mappingRowMapped : ''
                        }`}
                      >
                        <div className={styles.mappingSource}>
                          <div className={styles.mappingSourceTop}>
                            <span className={styles.mappingColLetter}>Col {col.letter}</span>
                            <strong className={styles.mappingHeaderName} title={col.header}>
                              {col.header}
                            </strong>
                            {currentTarget && col.autoMappedField === currentTarget && (
                              <span
                                className={
                                  col.matchConfidence === 'exact'
                                    ? styles.matchBadgeExact
                                    : styles.matchBadgeFuzzy
                                }
                              >
                                {col.matchConfidence === 'exact' ? 'Auto' : 'Suggested'}
                              </span>
                            )}
                          </div>
                          <div className={styles.mappingSamples}>
                            {col.sampleValues.length > 0
                              ? col.sampleValues.slice(0, 2).join(' · ')
                              : 'No sample values in rows'}
                          </div>
                        </div>

                        <span className={styles.mappingArrow}>→</span>

                        <select
                          aria-label={`Map column ${col.header}`}
                          className={styles.mappingSelect}
                          value={currentTarget}
                          onChange={(e) =>
                            handleMappingChange(
                              col.index,
                              e.target.value as ImportSystemFieldKey | ''
                            )
                          }
                        >
                          <option value="">— Skip / Do Not Import —</option>
                          {FIELD_GROUPS.map((group) => (
                            <optgroup key={group} label={group}>
                              {IMPORT_SYSTEM_FIELDS.filter((f) => f.group === group).map((f) => (
                                <option key={f.key} value={f.key}>
                                  {f.label}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Preview Table Section */}
              <div className={styles.importSection}>
                <div className={styles.importSectionHead}>
                  <h5>2. Data Preview ({filteredPreviewRows.length} rows)</h5>
                  <div className={styles.importPreviewTabs}>
                    <button
                      type="button"
                      className={`${styles.filterPill} ${
                        previewTab === 'all' ? styles.filterPillActive : ''
                      }`}
                      onClick={() => setPreviewTab('all')}
                    >
                      All ({preview.rows.length})
                    </button>
                    <button
                      type="button"
                      className={`${styles.filterPill} ${
                        previewTab === 'complete' ? styles.filterPillActive : ''
                      }`}
                      onClick={() => setPreviewTab('complete')}
                    >
                      Complete ({preview.completeCount})
                    </button>
                    <button
                      type="button"
                      className={`${styles.filterPill} ${
                        previewTab === 'incomplete' ? styles.filterPillActive : ''
                      }`}
                      onClick={() => setPreviewTab('incomplete')}
                    >
                      Incomplete ({preview.incompleteCount})
                    </button>
                    {preview.unimportableCount > 0 && (
                      <button
                        type="button"
                        className={`${styles.filterPill} ${
                          previewTab === 'unimportable' ? styles.filterPillActive : ''
                        }`}
                        onClick={() => setPreviewTab('unimportable')}
                      >
                        Cannot Import ({preview.unimportableCount})
                      </button>
                    )}
                  </div>
                </div>

                <div className={styles.importPreviewTableWrap}>
                  <table className={styles.importPreviewTable}>
                    <thead>
                      <tr>
                        <th>Row</th>
                        <th>Status</th>
                        <th>Deceased Full Name</th>
                        <th>Vital Dates</th>
                        <th>Grave / Plot</th>
                        <th>Payor</th>
                        <th>Notes / Missing Fields</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPreviewRows.length === 0 ? (
                        <tr>
                          <td colSpan={7} className={styles.importPreviewEmpty}>
                            No rows in this category.
                          </td>
                        </tr>
                      ) : (
                        filteredPreviewRows.slice(0, 100).map((row) => {
                          const p = row.payload;
                          const plotSummary = p
                            ? [p.sectionBlock, p.lotNumber].filter(Boolean).join(' - ') ||
                              p.graveLocation ||
                              ''
                            : '';

                          return (
                            <tr
                              key={row.sourceRowNumber}
                              className={
                                row.status === 'unimportable'
                                  ? styles.importTrErr
                                  : row.status === 'incomplete'
                                    ? styles.importTrWarn
                                    : ''
                              }
                            >
                              <td className={styles.tdNumeric}>#{row.sourceRowNumber}</td>
                              <td>
                                {row.status === 'complete' && (
                                  <span className={styles.importBadgeOk}>Complete</span>
                                )}
                                {row.status === 'incomplete' && (
                                  <span className={styles.importBadgeWarn}>Incomplete</span>
                                )}
                                {row.status === 'unimportable' && (
                                  <span className={styles.importBadgeErr}>Cannot Import</span>
                                )}
                                {row.isDuplicateInFile && (
                                  <span className={styles.importBadgeDup}>Dup in file</span>
                                )}
                              </td>
                              <td>
                                {p?.NAME_OF_DECEASED ? (
                                  <strong>{p.NAME_OF_DECEASED}</strong>
                                ) : row.status === 'unimportable' ? (
                                  <span className={styles.importMuted}>—</span>
                                ) : (
                                  <span className={styles.importMissingName}>
                                    Missing Name (Flagged)
                                  </span>
                                )}
                              </td>
                              <td className={styles.tdNumeric}>
                                {p?.DATE_OF_BIRTH || p?.DATE_OF_DEATH ? (
                                  <span>
                                    {p.DATE_OF_BIRTH || '?'} → {p.DATE_OF_DEATH || '?'}
                                  </span>
                                ) : (
                                  <span className={styles.importMuted}>—</span>
                                )}
                              </td>
                              <td>
                                {plotSummary || <span className={styles.importMuted}>—</span>}
                              </td>
                              <td>
                                {p?.PAYORS_NAME || <span className={styles.importMuted}>—</span>}
                              </td>
                              <td>
                                {row.unimportableReason ? (
                                  <span className={styles.importReasonText}>
                                    {row.unimportableReason}
                                  </span>
                                ) : (
                                  <div className={styles.importNotesCell}>
                                    {row.missingFields.length > 0 && (
                                      <span className={styles.importMissingText}>
                                        Missing: {row.missingFields.join(', ')}
                                      </span>
                                    )}
                                    {row.warnings.map((w, i) => (
                                      <span key={i} className={styles.importWarnText}>
                                        {w}
                                      </span>
                                    ))}
                                    {row.missingFields.length === 0 &&
                                      row.warnings.length === 0 && (
                                        <span className={styles.importOkText}>Ready to import</span>
                                      )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                  {filteredPreviewRows.length > 100 && (
                    <div className={styles.importPreviewMore}>
                      Showing first 100 of {filteredPreviewRows.length.toLocaleString()} rows. All{' '}
                      {rowsReadyToSubmit.length.toLocaleString()} selected rows will be processed on
                      import.
                    </div>
                  )}
                </div>
              </div>

              {/* Allow incomplete & reconcile toggles */}
              <div className={styles.importOptionFooter} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label className={styles.importCheckLabel}>
                  <input
                    type="checkbox"
                    checked={reconcileExisting}
                    onChange={(e) => setReconcileExisting(e.target.checked)}
                  />
                  <span>
                    <strong>Reconcile &amp; restore missing dates/years on matching existing records</strong> (matches by Deceased ID or Full Name, fills only blank Birth Date / Date of Death and corrects mismatched Years without duplicating records)
                  </span>
                </label>
                <label className={styles.importCheckLabel}>
                  <input
                    type="checkbox"
                    checked={allowIncomplete}
                    onChange={(e) => setAllowIncomplete(e.target.checked)}
                  />
                  <span>
                    <strong>Allow importing incomplete records</strong> (records with missing fields
                    or missing names are saved safely without invented values and flagged for later
                    completion)
                  </span>
                </label>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className={styles.modalFooter}>
          {importResult ? (
            <>
              <div className={styles.wizardFooterLeft}>
                {importResult.summary.incompleteImported > 0 && (
                  <button
                    type="button"
                    className={styles.btnOutline}
                    onClick={onReviewIncomplete}
                  >
                    Review Incomplete Records ({importResult.summary.incompleteImported})
                  </button>
                )}
              </div>
              <button type="button" className={styles.btnGold} onClick={onClose}>
                Done
              </button>
            </>
          ) : (
            <>
              <div className={styles.wizardFooterLeft}>
                <span className={styles.wizardStepCounter}>
                  {rowsReadyToSubmit.length.toLocaleString()} row
                  {rowsReadyToSubmit.length === 1 ? '' : 's'} ready to import
                  {preview.duplicateInFileCount > 0
                    ? ` · ${preview.duplicateInFileCount} duplicate${
                        preview.duplicateInFileCount === 1 ? '' : 's'
                      } in file will be skipped`
                    : ''}
                </span>
              </div>
              <div className={styles.modalFooterActions}>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={onClose}
                  disabled={isImporting}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.btnGold}
                  onClick={handleConfirmImport}
                  disabled={isImporting || rowsReadyToSubmit.length === 0}
                >
                  {isImporting
                    ? `Importing ${rowsReadyToSubmit.length.toLocaleString()} Row(s)…`
                    : `Import ${rowsReadyToSubmit.length.toLocaleString()} Record${
                        rowsReadyToSubmit.length === 1 ? '' : 's'
                      }`}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
