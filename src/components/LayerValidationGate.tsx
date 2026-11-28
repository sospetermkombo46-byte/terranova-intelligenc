import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  PauseCircle,
  RotateCcw,
  Wrench,
  X,
} from 'lucide-react';
import type { ImportPreviewResult } from '../gis/importers.ts';
import { formatCoordinateAsDms, parseUniversalCoordinatePair } from '../gis/spatialMath.ts';

export interface LayerValidationFix {
  rowNumber: number;
  lat: number;
  lon: number;
  dmsLat: string;
  dmsLon: string;
}

interface LayerValidationGateProps {
  layerName: string;
  preview: ImportPreviewResult;
  proceedLabel?: string;
  busy?: boolean;
  onApplyCoordinateFixes?: (fixes: LayerValidationFix[]) => void;
  onProceed: () => void | Promise<void>;
  onDiscard: () => void;
}

export const LayerValidationGate: React.FC<LayerValidationGateProps> = ({
  layerName,
  preview,
  proceedLabel = 'Proceed & Execute Analysis',
  busy = false,
  onApplyCoordinateFixes,
  onProceed,
  onDiscard,
}) => {
  const hasErrors = preview.invalidRows.length > 0;
  const hasWarnings = preview.warnings.length > 0;

  // Automatically pause if coordinate validation errors exist so analyst can inspect and repair them
  const [paused, setPaused] = useState<boolean>(hasErrors);
  const [fixInputs, setFixInputs] = useState<Record<number, string>>({});
  const [fixFeedback, setFixFeedback] = useState<string | null>(null);

  useEffect(() => {
    setPaused(preview.invalidRows.length > 0);
    setFixInputs({});
    setFixFeedback(null);
  }, [preview]);

  const handleApplyFixes = () => {
    const parsedFixes: LayerValidationFix[] = [];
    const failedRows: number[] = [];

    for (const [rowKey, rawVal] of Object.entries(fixInputs)) {
      const trimmed = rawVal.trim();
      if (!trimmed) continue;
      const rowNum = Number(rowKey);
      const parsed = parseUniversalCoordinatePair(trimmed);
      if (parsed && parsed.lat >= -12.5 && parsed.lat <= 0.5 && parsed.lon >= 28.5 && parsed.lon <= 41.5) {
        const dms = formatCoordinateAsDms(parsed.lat, parsed.lon);
        parsedFixes.push({
          rowNumber: rowNum,
          lat: parsed.lat,
          lon: parsed.lon,
          dmsLat: dms.latDms,
          dmsLon: dms.lonDms,
        });
      } else {
        failedRows.push(rowNum);
      }
    }

    if (failedRows.length > 0) {
      setFixFeedback(
        `Could not parse Tanzania coordinate for row(s): ${failedRows.join(', ')}. Use DD (-4.9878, 32.60973), DMS (4°59'16.08"S, 32°36'35.03"E), or UTM.`
      );
      return;
    }
    if (parsedFixes.length === 0) {
      setFixFeedback('Enter a replacement coordinate in at least one error row before applying fixes.');
      return;
    }

    onApplyCoordinateFixes?.(parsedFixes);
    setFixInputs({});
    setFixFeedback(`Repaired ${parsedFixes.length} coordinate row(s) and converted to WGS84 + DMS.`);
  };

  const canProceed = preview.validFeatures.length > 0 && !busy;

  return (
    <div
      className={`rounded-xl border-2 p-4 space-y-3 transition-colors ${
        paused || hasErrors
          ? 'border-amber-400 dark:border-amber-600 bg-amber-50/70 dark:bg-amber-950/30'
          : 'border-emerald-500 dark:border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30'
      }`}
    >
      {/* Top Gate Status Strip */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          {paused || hasErrors ? (
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="text-xs font-semibold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
              <span>
                Layer Validation Gate: {layerName} ({preview.format})
              </span>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] ${
                  paused
                    ? 'bg-amber-200 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200'
                    : 'bg-emerald-200 dark:bg-emerald-900/70 text-emerald-900 dark:text-emerald-200'
                }`}
              >
                {paused ? 'PAUSED FOR REVIEW / ERROR FIX' : 'VALIDATED · READY TO PROCEED'}
              </span>
            </div>
            <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 mt-1 tabular-nums">
              Fed: <strong>{preview.rawRowCount}</strong> · Valid Features:{' '}
              <strong className="text-emerald-700 dark:text-emerald-400">
                {preview.validFeatures.length}
              </strong>{' '}
              · Errors:{' '}
              <strong className={hasErrors ? 'text-rose-600' : 'text-slate-500'}>
                {preview.invalidRows.length}
              </strong>{' '}
              · Warnings: <strong>{preview.warnings.length}</strong>
            </div>
          </div>
        </div>

        {/* Action Controls: Pause to Fix Errors | Proceed | Discard */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPaused((v) => !v)}
            className={`px-3 py-2 text-xs font-medium rounded-lg border flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              paused
                ? 'bg-amber-600 text-white border-amber-700 hover:bg-amber-700'
                : 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 border-amber-400 dark:border-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/40'
            }`}
          >
            {paused ? <Wrench className="w-3.5 h-3.5" /> : <PauseCircle className="w-3.5 h-3.5" />}
            <span>{paused ? 'Editing / Paused (Hide Fixer)' : 'Pause to Fix Errors'}</span>
          </button>

          <button
            type="button"
            onClick={() => void onProceed()}
            disabled={!canProceed}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <span>{busy ? 'Processing...' : proceedLabel}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onDiscard}
            title="Discard staged layer"
            className="p-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Expanded Pause & Fix Errors Inspector */}
      {paused && (
        <div className="pt-3 border-t border-amber-300/70 dark:border-amber-700/60 space-y-3 text-xs">
          {hasWarnings && (
            <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-amber-200 dark:border-amber-800 space-y-1 text-amber-900 dark:text-amber-200">
              <div className="font-semibold text-[11px]">Validation Warnings &amp; DMS Notes:</div>
              {preview.warnings.map((w, i) => (
                <div key={i} className="text-[11px]">
                  • {w}
                </div>
              ))}
            </div>
          )}

          {hasErrors ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-rose-800 dark:text-rose-300">
                  {preview.invalidRows.length} Coordinate Error Row(s) Detected — Fix Inline or Proceed Without Them
                </div>
                {onApplyCoordinateFixes && (
                  <button
                    type="button"
                    onClick={handleApplyFixes}
                    className="px-3 py-1.5 text-[11px] font-medium rounded-md bg-slate-900 dark:bg-emerald-800 hover:bg-slate-800 text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Apply Coordinate Fixes &amp; Re-Validate</span>
                  </button>
                )}
              </div>

              {fixFeedback && (
                <div className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-200">
                  {fixFeedback}
                </div>
              )}

              <div className="overflow-x-auto max-h-56 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-950">
                <table className="w-full text-[11px]">
                  <thead className="bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200">
                    <tr>
                      <th className="text-left px-3 py-1.5 font-medium">Row #</th>
                      <th className="text-left px-3 py-1.5 font-medium">Error Reason</th>
                      <th className="text-left px-3 py-1.5 font-medium">Raw Source</th>
                      {onApplyCoordinateFixes && (
                        <th className="text-left px-3 py-1.5 font-medium">
                          Repair Coordinate (DD / DMS / UTM)
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {preview.invalidRows.slice(0, 25).map((errRow) => (
                      <tr key={errRow.rowNumber}>
                        <td className="px-3 py-1.5 font-mono font-semibold text-rose-700 dark:text-rose-300">
                          Row {errRow.rowNumber}
                        </td>
                        <td className="px-3 py-1.5 text-slate-700 dark:text-slate-300">
                          {errRow.reason}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-slate-500 max-w-[200px] truncate">
                          {errRow.raw}
                        </td>
                        {onApplyCoordinateFixes && (
                          <td className="px-3 py-1.5">
                            <input
                              type="text"
                              value={fixInputs[errRow.rowNumber] ?? ''}
                              onChange={(e) =>
                                setFixInputs((prev) => ({
                                  ...prev,
                                  [errRow.rowNumber]: e.target.value,
                                }))
                              }
                              placeholder="-4.9878, 32.60973"
                              className="w-48 px-2 py-1 text-[11px] font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                            />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.invalidRows.length > 25 && (
                <div className="text-[11px] text-slate-500">
                  Showing first 25 of {preview.invalidRows.length} invalid rows.
                </div>
              )}
            </div>
          ) : (
            <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-900 dark:text-emerald-200">
              No coordinate errors detected. All {preview.validFeatures.length} features are validated and converted to WGS84 + DMS. Adjust map/layer settings below if needed, then click <strong>{proceedLabel}</strong>.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
