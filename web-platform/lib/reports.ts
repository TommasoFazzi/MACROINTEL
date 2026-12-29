import type { ReportType } from '@/types/dashboard';

export const REPORT_TYPE_LABEL: Record<ReportType, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  recap: 'Monthly',
};

/** Months are "YYYY-MM" and days "YYYY-MM-DD", in UTC like the API. */
const iso = (date: Date) => date.toISOString().slice(0, 10);

export function shiftDay(day: string, days: number): string {
  return iso(new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000));
}

export function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split('-').map(Number);
  return iso(new Date(Date.UTC(year, number - 1 + by, 1))).slice(0, 7);
}

/** First and last day of a month. */
export function monthRange(month: string): [string, string] {
  return [`${month}-01`, shiftDay(`${shiftMonth(month, 1)}-01`, -1)];
}

export function monthName(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** The days of a month, with a null for each empty cell before the first (weeks start on Monday). */
export function daysOfMonth(month: string): Array<string | null> {
  const [first, last] = monthRange(month);
  const gaps = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  return [
    ...Array<null>(gaps).fill(null),
    ...Array.from({ length: Number(last.slice(8)) }, (_, i) => shiftDay(first, i)),
  ];
}
