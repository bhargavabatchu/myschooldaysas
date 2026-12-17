"use client";

import { useMemo } from "react";
import { useGetMySchoolAttendance } from "@workspace/api-client-react";
import { CalendarX2, Check, Grid3x3, RefreshCw } from "lucide-react";
import { Link } from "wouter";
import {
  buildWeekGrid,
  currentStreak,
  formatLongDate,
  monthlyAbsences,
  shortMonthLabel,
  todayKeyInKolkata,
  type CellState,
} from "./attendance-insights";
import "../fees/school-work-pages.css";

const cellStyle: Record<CellState, string> = {
  present: "bg-[hsl(var(--status-good))]",
  absent: "bg-[hsl(var(--destructive))]",
  leave: "bg-[hsl(var(--accent)/.35)]",
  unrecorded: "bg-[hsl(var(--muted))]",
  future: "bg-transparent",
};

const statusStyle: Record<string, string> = {
  present: "bg-[hsl(var(--status-good-bg))] text-[hsl(var(--brand-mint-ink))]",
  late: "bg-[hsl(var(--accent)/.14)] text-[hsl(var(--accent))]",
  absent: "bg-[hsl(var(--destructive)/.1)] text-[hsl(var(--destructive))]",
  leave: "bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]",
};

export function StudentAttendanceView() {
  const attendance = useGetMySchoolAttendance();
  const data = attendance.data;
  const summary = data?.summary;
  const today = useMemo(() => todayKeyInKolkata(), []);
  const days = data?.days ?? [];
  const streak = useMemo(() => currentStreak(days), [days]);
  const grid = useMemo(() => buildWeekGrid(days, today), [days, today]);
  const months = useMemo(() => monthlyAbsences(days, today), [days, today]);
  const absentThisMonth = months.at(-1)?.key === today.slice(0, 7) ? months.at(-1)?.count ?? 0 : 0;
  const recentAbsences = (data?.items ?? []).filter(item => item.status === "absent").slice(0, 5);
  const maxMonthlyAbsences = Math.max(1, ...months.map(month => month.count));

  return (
    <div className="attendance-page space-y-4">
      <header>
        <div>
          <div className="mb-2 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.2em] text-[hsl(var(--primary))]">
            <span className="h-px w-7 bg-[hsl(var(--accent))]" />
            My attendance
          </div>
          <h1 className="display m-0 text-[28px] font-extrabold tracking-[-.04em] sm:text-[34px]">Attendance</h1>
        </div>
      </header>

      {attendance.isError && (
        <div role="alert" className="surface flex flex-wrap items-center gap-3 p-4 text-sm text-[hsl(var(--destructive))]">
          <span>Attendance could not be loaded. Please try again.</span>
          <button type="button" className="btn btn-muted btn-sm ml-auto" onClick={() => attendance.refetch()}>
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      )}

      {attendance.isLoading ? (
        <div className="space-y-4">
          <div className="skeleton h-36 rounded-[20px]" />
          <div className="surface skeleton h-56" />
        </div>
      ) : data && summary ? (
        <>
          <section
            className="relative overflow-hidden rounded-[20px] bg-[hsl(var(--status-good))] p-4 text-white shadow-sm sm:p-5"
            aria-label="Attendance streak"
            data-testid="attendance-streak"
          >
            <div className="pointer-events-none absolute -right-6 -top-6 grid h-28 w-28 place-items-center rounded-full border border-white/25">
              <Check size={44} strokeWidth={3} className="text-white/40" />
            </div>
            <div className="relative">
              <p className="display m-0 text-[40px] font-extrabold leading-none tracking-tight sm:text-[46px]">
                {streak}<span className="ml-1.5 text-[22px] font-extrabold">day streak</span>
              </p>
              <p className="mb-0 mt-2 text-[13px] font-semibold text-white/90">
                {days.length === 0
                  ? "No attendance has been recorded yet."
                  : streak > 0
                    ? `Great! ${streak} working ${streak === 1 ? "day" : "days"} present in a row.`
                    : "Your next recorded day starts a new streak."}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-white/20 px-3 py-1.5 text-[11px] font-extrabold" data-testid="attendance-absent-this-month">
                  {absentThisMonth} absent this month
                </span>
                <span className="rounded-full bg-white/20 px-3 py-1.5 text-[11px] font-extrabold">
                  {summary.countedDays} total recorded
                </span>
                {summary.attendancePercent !== null && (
                  <span className="rounded-full bg-[hsl(var(--brand-accent))] px-3 py-1.5 text-[11px] font-extrabold text-[hsl(var(--brand-forest))]">
                    {summary.attendancePercent}% attendance
                  </span>
                )}
              </div>
            </div>
          </section>

          <section className="surface p-4 sm:p-5" aria-label="Last 18 weeks" data-testid="attendance-week-grid">
            <h2 className="display m-0 flex items-center gap-2 text-[15px] font-extrabold">
              <Grid3x3 size={16} className="text-[hsl(var(--primary))]" />
              Last {grid.weeks.length} weeks
            </h2>
            {days.length === 0 ? (
              <p className="mb-0 mt-3 text-xs text-[hsl(var(--muted-foreground))]">Your recorded days will fill this in once the school marks attendance.</p>
            ) : (
              <div className="mt-4 overflow-hidden">
                <div
                  className="grid gap-1"
                  style={{ gridTemplateColumns: `18px repeat(${grid.weeks.length}, minmax(0, 1fr))` }}
                >
                  {grid.rows.map((row, rowIndex) => (
                    <div key={rowIndex} className="contents">
                      <span className="grid place-items-center text-[10px] font-bold text-[hsl(var(--muted-foreground))]">{row.label}</span>
                      {row.cells.map((cell, cellIndex) => (
                        <span
                          key={cellIndex}
                          className={`aspect-square w-full rounded-[4px] ${cellStyle[cell]}`}
                          aria-hidden="true"
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="mb-0 mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-semibold text-[hsl(var(--muted-foreground))]">
              <span className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded-[3px] ${cellStyle.present}`} />Present</span>
              <span className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded-[3px] ${cellStyle.absent}`} />Absent</span>
              <span className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded-[3px] ${cellStyle.unrecorded}`} />Holiday or not marked</span>
              <span className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded-[3px] ${cellStyle.leave}`} />Leave</span>
            </div>
          </section>

          <section className="surface p-4 sm:p-5" aria-label="Monthly absences" data-testid="attendance-monthly-absences">
            <h2 className="display m-0 flex items-center gap-2 text-[15px] font-extrabold">
              <CalendarX2 size={16} className="text-[hsl(var(--primary))]" />
              Monthly absences
            </h2>
            {months.length === 0 ? (
              <p className="mb-0 mt-3 text-xs text-[hsl(var(--muted-foreground))]">Absences by month will appear here once attendance is recorded.</p>
            ) : (
              <ul className="mb-0 mt-3 grid gap-2.5">
                {months.map(month => (
                  <li key={month.key} className="flex items-center gap-3 text-[12px] font-semibold">
                    <span className="w-9 shrink-0 text-[hsl(var(--muted-foreground))]">{shortMonthLabel(month.key)}</span>
                    <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[hsl(var(--muted))]">
                      <span
                        className="block h-full rounded-full bg-[hsl(var(--brand-accent))]"
                        style={{ width: `${Math.max(6, Math.round((month.count / maxMonthlyAbsences) * 100))}%` }}
                      />
                    </span>
                    <span className={`w-20 shrink-0 text-right font-extrabold ${month.count ? "text-[hsl(var(--destructive))]" : "text-[hsl(var(--muted-foreground))]"}`}>
                      {month.count} absent
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="surface overflow-hidden" aria-label="Recent absences">
            <div className="flex items-center justify-between gap-3 border-b border-[hsl(var(--border))] p-4 sm:p-5">
              <h2 className="display m-0 text-[15px] font-extrabold">Recent absences</h2>
            </div>
            {recentAbsences.length ? (
              <ul className="mb-0 divide-y divide-[hsl(var(--border))]">
                {recentAbsences.map(item => (
                  <li key={item.date}>
                    <Link href="/attendance" className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                      <span>
                        <span className="block text-[13px] font-bold">{formatLongDate(item.date)}</span>
                        <span className="mt-0.5 block text-[11px] text-[hsl(var(--muted-foreground))]">{item.className} · Section {item.sectionName}</span>
                      </span>
                      <span className={`rounded-full px-3 py-1.5 text-[10px] font-bold capitalize ${statusStyle[item.status] ?? statusStyle.leave}`}>Absent</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="p-6 text-center">
                <p className="display m-0 text-sm font-bold text-[hsl(var(--brand-mint-ink))]">No absences on record</p>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
