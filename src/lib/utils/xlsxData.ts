import type { CellObject, Row, SheetData } from 'write-excel-file/node';

export type ExcelPrimitive = string | number | boolean | Date | null | undefined;

function toSafeCell(value: ExcelPrimitive, bold = false): CellObject | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return { type: Number, value, ...(bold ? { fontWeight: 'bold' as const } : {}) };
  }
  if (typeof value === 'boolean') {
    return { type: Boolean, value, ...(bold ? { fontWeight: 'bold' as const } : {}) };
  }
  if (value instanceof Date) {
    return { type: Date, value, ...(bold ? { fontWeight: 'bold' as const } : {}) };
  }
  return {
    type: String,
    value: String(value),
    ...(bold ? { fontWeight: 'bold' as const } : {}),
  };
}

/**
 * Convert an array of plain records into write-excel-file SheetData
 * with a bold header row and explicit cell types (immune to formula injection).
 */
export function recordsToSheetData<T extends Record<string, ExcelPrimitive>>(
  records: T[],
  fallbackHeaders: string[] = [],
): SheetData {
  const headers = records.length > 0 ? Object.keys(records[0]) : fallbackHeaders;
  if (headers.length === 0) {
    return [[]];
  }

  const headerRow: Row = headers.map((h) => toSafeCell(h, true));
  const dataRows: Row[] = records.map((record) =>
    headers.map((header) => toSafeCell(record[header]))
  );

  return [headerRow, ...dataRows];
}

/**
 * Convert a 2D array (AOA) into write-excel-file SheetData with explicit cell types.
 */
export function matrixToSheetData(matrix: ExcelPrimitive[][]): SheetData {
  return matrix.map((row) => row.map((cell) => toSafeCell(cell)));
}
