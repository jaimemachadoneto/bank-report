import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';

/**
 * SheetJS is isolated behind this shape. Profiles never see SheetJS types, so
 * everything downstream is pure and testable from JSON.
 */
export interface CellRange {
  readonly startRow: number;
  readonly startCol: number;
  readonly endRow: number;
  readonly endCol: number;
}

export interface RawWorkbook {
  readonly sheetName: string;
  /** Dense grid, trimmed to the *computed* used range — never DIMENSIONS. */
  readonly grid: readonly (readonly unknown[])[];
  readonly merges: readonly CellRange[];
  readonly numberFormats: Readonly<Record<string, string>>;
  readonly props: Readonly<{ author?: string; company?: string; title?: string }>;
  readonly date1904: boolean;
  readonly contentHash: string;
  /** Rows present in DIMENSIONS but empty; kept for the PHANTOM_ROWS_TRIMMED diagnostic. */
  readonly declaredRowCount: number;
}

function isEmptyCell(value: unknown): boolean {
  return (
    value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
  );
}

export function readWorkbook(bytes: Buffer): RawWorkbook {
  // cellDates:false is load-bearing. With cellDates:true SheetJS builds Date
  // objects in local time, and toISOString().slice(0,10) in Europe/Madrid
  // shifts a midnight-local date back a day.
  const wb = XLSX.read(bytes, {
    type: 'buffer',
    cellDates: false,
    cellNF: true,
    cellStyles: true,
    sheetStubs: false,
  });

  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error('workbook has no sheets');
  const sheet = wb.Sheets[sheetName];
  if (!sheet) throw new Error(`sheet ${sheetName} missing`);

  const declaredRange = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']) : null;
  const declaredRowCount = declaredRange ? declaredRange.e.r - declaredRange.s.r + 1 : 0;

  // Do not trust !ref: it is derived from DIMENSIONS, which these files inflate
  // with thousands of MULBLANK records. Recompute from cells that actually exist.
  let maxRow = -1;
  let maxCol = -1;
  const numberFormats: Record<string, string> = {};

  for (const address of Object.keys(sheet)) {
    if (address.startsWith('!')) continue;
    const cell = sheet[address] as XLSX.CellObject | undefined;
    if (!cell || isEmptyCell(cell.v)) continue;
    const { r, c } = XLSX.utils.decode_cell(address);
    if (r > maxRow) maxRow = r;
    if (c > maxCol) maxCol = c;
    if (cell.z) numberFormats[address] = String(cell.z);
  }

  const grid: unknown[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const row: unknown[] = new Array(maxCol + 1).fill(null);
    for (let c = 0; c <= maxCol; c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
      row[c] = cell && !isEmptyCell(cell.v) ? (cell.v as unknown) : null;
    }
    grid.push(row);
  }

  const merges: CellRange[] = (sheet['!merges'] ?? []).map((m) => ({
    startRow: m.s.r,
    startCol: m.s.c,
    endRow: m.e.r,
    endCol: m.e.c,
  }));

  const props = wb.Props ?? {};

  return {
    sheetName,
    grid,
    merges,
    numberFormats,
    props: {
      ...(props.Author ? { author: String(props.Author) } : {}),
      ...(props.Company ? { company: String(props.Company) } : {}),
      ...(props.Title ? { title: String(props.Title) } : {}),
    },
    date1904: Boolean((wb.Workbook?.WBProps as { date1904?: boolean } | undefined)?.date1904),
    contentHash: createHash('sha256').update(bytes).digest('hex'),
    declaredRowCount,
  };
}

/** The value of a cell, following a merge back to its anchor. */
export function cellAt(wb: RawWorkbook, row: number, col: number): unknown {
  const direct = wb.grid[row]?.[col];
  if (!isEmptyCell(direct)) return direct;
  for (const m of wb.merges) {
    if (row >= m.startRow && row <= m.endRow && col >= m.startCol && col <= m.endCol) {
      return wb.grid[m.startRow]?.[m.startCol] ?? null;
    }
  }
  return null;
}

/**
 * The next non-empty cell to the right of `col` in `row`.
 * Never col+1: the header block is merged such that a label at B5 has its
 * value at D5, two columns over.
 */
export function nextValueInRow(wb: RawWorkbook, row: number, col: number): unknown {
  const width = wb.grid[row]?.length ?? 0;
  for (let c = col + 1; c < width; c++) {
    const v = cellAt(wb, row, c);
    if (!isEmptyCell(v)) return v;
  }
  return null;
}

export function rowIsBlank(wb: RawWorkbook, row: number): boolean {
  const cells = wb.grid[row];
  if (!cells) return true;
  return cells.every((v) => isEmptyCell(v));
}

export { isEmptyCell };
