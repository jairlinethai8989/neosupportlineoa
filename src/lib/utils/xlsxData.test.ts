import { describe, expect, it } from 'vitest';
import { matrixToSheetData, recordsToSheetData } from './xlsxData';

describe('xlsxData (Safe write-excel-file conversion)', () => {
  it('converts plain records into bold headers + explicitly typed cells', () => {
    const sheet = recordsToSheetData([
      { Name: 'Hospital A', Count: 12, Active: true, FormulaLike: '=CMD|calc' },
    ]);

    expect(sheet).toHaveLength(2);
    expect(sheet[0]).toEqual([
      { type: String, value: 'Name', fontWeight: 'bold' },
      { type: String, value: 'Count', fontWeight: 'bold' },
      { type: String, value: 'Active', fontWeight: 'bold' },
      { type: String, value: 'FormulaLike', fontWeight: 'bold' },
    ]);
    expect(sheet[1]).toEqual([
      { type: String, value: 'Hospital A' },
      { type: Number, value: 12 },
      { type: Boolean, value: true },
      // Explicitly typed as String (never 'Formula') to prevent Excel formula injection
      { type: String, value: '=CMD|calc' },
    ]);
  });

  it('uses fallback headers when record list is empty', () => {
    const sheet = recordsToSheetData([], ['No.', 'Subject']);
    expect(sheet).toEqual([
      [
        { type: String, value: 'No.', fontWeight: 'bold' },
        { type: String, value: 'Subject', fontWeight: 'bold' },
      ],
    ]);
  });

  it('converts 2D matrix preserving empty rows and null cells', () => {
    const sheet = matrixToSheetData([['Header', 100], [], [null, 'End']]);
    expect(sheet).toHaveLength(3);
    expect(sheet[0]).toEqual([
      { type: String, value: 'Header' },
      { type: Number, value: 100 },
    ]);
    expect(sheet[1]).toEqual([]);
    expect(sheet[2]).toEqual([null, { type: String, value: 'End' }]);
  });
});
