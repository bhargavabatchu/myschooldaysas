export type AttendanceDay = { date: string; status: 'present' | 'absent' | 'late' | 'leave' };

export type CellState = 'present' | 'absent' | 'leave' | 'unrecorded' | 'future';

export type MonthAbsence = { key: string; label: string; count: number };

const WEEKDAY_LABELS = ['M', 'T', 'W', 'T', 'F', 'S'];
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WEEKS_SHOWN = 18;

// "YYYY-MM-DD" -> days since 1970-01-01 (the date is read as UTC midnight).
function dayNumber(dateKey: string): number {
  return Math.floor(Date.parse(`${dateKey}T00:00:00Z`) / 86_400_000);
}

function dateKeyFromDayNumber(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

export function todayKeyInKolkata(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function formatLongDate(dateKey: string, withYear = true): string {
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(new Date(`${dateKey}T00:00:00Z`));
}

export function shortMonthLabel(monthKey: string): string {
  return MONTH_LABELS[Number(monthKey.slice(5, 7)) - 1] ?? monthKey;
}

/** Consecutive recorded days present (a late arrival counts as present), counting back from the newest record. Leave days are skipped. */
export function currentStreak(days: readonly AttendanceDay[]): number {
  let streak = 0;
  for (const day of days) {
    if (day.status === 'present' || day.status === 'late') streak += 1;
    else if (day.status === 'absent') break;
  }
  return streak;
}

/** Oldest-first list of the weeks shown, each a Monday-anchored list of date keys. */
function weekWindow(today: string): string[][] {
  const todayNumber = dayNumber(today);
  // 0 = Sunday in JS; shift so a week starts on Monday.
  const offsetIntoWeek = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const lastMonday = todayNumber - offsetIntoWeek;
  const weeks: string[][] = [];
  for (let week = WEEKS_SHOWN - 1; week >= 0; week -= 1) {
    const monday = lastMonday - week * 7;
    weeks.push([0, 1, 2, 3, 4, 5].map(day => dateKeyFromDayNumber(monday + day)));
  }
  return weeks;
}

/**
 * One row per school weekday (Monday first) across the last 18 weeks, oldest
 * week on the left. Saturday is only a row when something has ever been
 * recorded on a Saturday. Sundays and future days are left out.
 */
export function buildWeekGrid(days: readonly AttendanceDay[], today: string) {
  const byDate = new Map(days.map(day => [day.date, day.status]));
  const weeks = weekWindow(today);
  const showSaturday = days.some(day => new Date(`${day.date}T00:00:00Z`).getUTCDay() === 6);
  const rowCount = showSaturday ? 6 : 5;
  const rows = WEEKDAY_LABELS.slice(0, rowCount).map((label, row) => ({
    label,
    cells: weeks.map<CellState>(week => {
      const date = week[row];
      if (date > today) return 'future';
      const status = byDate.get(date);
      if (!status) return 'unrecorded';
      return status === 'late' ? 'present' : status;
    }),
  }));
  return { rows, weeks };
}

/** Absences per calendar month from the first recorded month to the last, capped at the most recent 12. */
export function monthlyAbsences(days: readonly AttendanceDay[], today: string): MonthAbsence[] {
  const absences = new Map<string, number>();
  let first = today.slice(0, 7);
  for (const day of days) {
    if (day.date < `${first}-01`) first = day.date.slice(0, 7);
    if (day.status === 'absent') absences.set(day.date.slice(0, 7), (absences.get(day.date.slice(0, 7)) ?? 0) + 1);
  }
  const months: MonthAbsence[] = [];
  let [year, month] = [Number(first.slice(0, 4)), Number(first.slice(5, 7))];
  const [lastYear, lastMonth] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  while ((year < lastYear || (year === lastYear && month <= lastMonth)) && months.length < 36) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    months.push({ key, label: shortMonthLabel(key), count: absences.get(key) ?? 0 });
    month += 1;
    if (month === 13) { month = 1; year += 1; }
  }
  return months.slice(-12);
}
