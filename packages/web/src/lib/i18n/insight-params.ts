/** What an insight sentence receives: the server's params, and the reader's formatters. */
export type InsightParams = Readonly<Record<string, string | number>>;

export interface InsightFormat {
  readonly money: (cents: number) => string;
  readonly date: (iso: string) => string;
}

export const num = (value: string | number | undefined): number => Number(value ?? 0);
export const str = (value: string | number | undefined): string => String(value ?? '');
