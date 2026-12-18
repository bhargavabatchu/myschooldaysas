import { Link } from 'wouter';
import {
  ArrowRight,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  Check,
  Clock3,
  Flame,
  Lock,
  Sparkles,
} from 'lucide-react';
import { currentStreak, formatLongDate, type AttendanceDay } from '@/components/attendance/attendance-insights';

export type TodayClassSlot = {
  id: string;
  subjectName: string;
  teacherName: string | null;
  startTime: string;
  endTime: string;
};

export type TodayHomeworkItem = { id: string; title: string; dueAt: string };

export type TodayEvent = { title: string; startDate: string };

function formatTime(value: string): string {
  const [hours, minutes] = value.split(':').map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return value;
  const hour = hours % 12 || 12;
  return `${hour}:${String(minutes).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
}

export function TodayPanel({
  dateLabel,
  currentSlot,
  nextSlot,
  todaySlotCount,
  classesLoading,
  homeworkCount,
  nearestHomework,
  homeworkState,
  nextEvent,
}: {
  dateLabel: string | null;
  currentSlot?: TodayClassSlot;
  nextSlot?: TodayClassSlot;
  todaySlotCount: number;
  classesLoading: boolean;
  homeworkCount: number;
  nearestHomework?: TodayHomeworkItem;
  homeworkState: 'loading' | 'error' | 'ready';
  nextEvent?: TodayEvent;
}) {
  const upcoming = currentSlot ?? nextSlot;
  const classLine = classesLoading
    ? 'Checking your timetable…'
    : upcoming
      ? `${upcoming.subjectName} at ${formatTime(upcoming.startTime)}`
      : todaySlotCount
        ? 'No more classes today'
        : 'No classes scheduled today';
  const classDetail = upcoming
    ? `${currentSlot ? 'Now' : 'Next'}${upcoming.teacherName ? ` · ${upcoming.teacherName}` : ''} · until ${formatTime(upcoming.endTime)}`
    : undefined;
  const homeworkLine = homeworkState === 'loading'
    ? 'Checking homework…'
    : homeworkState === 'error'
      ? 'Homework unavailable'
      : homeworkCount
        ? `${homeworkCount} to do${nearestHomework ? ` · next due ${formatLongDate(nearestHomework.dueAt.slice(0, 10), false)}` : ''}`
        : 'All caught up';
  const eventLine = nextEvent ? `${nextEvent.title} · ${formatLongDate(nextEvent.startDate, false)}` : 'Nothing on the calendar';

  const rows = [
    { key: 'class', href: '/timetable', Icon: Clock3, label: 'Class', line: classLine, detail: classDetail, done: false },
    { key: 'homework', href: '/learning', Icon: BookOpen, label: 'Homework', line: homeworkLine, detail: nearestHomework?.title, done: homeworkState === 'ready' && homeworkCount === 0 },
    { key: 'event', href: '/calendar', Icon: CalendarDays, label: 'Coming up', line: eventLine, done: false },
  ];

  return (
    <section className="surface p-4 md:p-5" aria-label="Your day" data-testid="student-today-panel">
      <div className="mb-1 flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow mb-1">Your day</p>
          <h2 className="display m-0 text-[18px] font-extrabold tracking-[-.03em]">Today</h2>
          {dateLabel && <p className="mb-0 mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">{dateLabel}</p>}
        </div>
        <Link href="/timetable" className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-[hsl(var(--primary))]">
          Timetable <ArrowRight size={13} />
        </Link>
      </div>
      <ul className="m-0 list-none divide-y divide-[hsl(var(--border))] p-0">
        {rows.map(({ key, href, Icon, label, line, detail, done }) => (
          <li key={key}>
            <Link href={href} className="flex items-center gap-3 py-3 transition active:scale-[.99]">
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-[12px] ${done ? 'bg-[hsl(var(--status-good-bg))] text-[hsl(var(--brand-mint-ink))]' : 'bg-[hsl(var(--secondary))] text-[hsl(var(--primary))]'}`}>
                {done ? <Check size={17} strokeWidth={2.2} /> : <Icon size={17} strokeWidth={1.9} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[9px] font-bold uppercase tracking-[.14em] text-[hsl(var(--muted-foreground))]">{label}</span>
                <span className="block truncate text-[13px] font-extrabold">{line}</span>
                {detail && <span className="block truncate text-[11px] text-[hsl(var(--muted-foreground))]">{detail}</span>}
              </span>
              <ArrowRight size={15} className="shrink-0 text-[hsl(var(--muted-foreground))]" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export type Badge = {
  key: string;
  label: string;
  hint: string;
  earned: boolean;
  // Shown as "current / target" while the badge is still locked.
  current?: number;
  target?: number;
};

// Badges come only from what the school already records: attendance marks and
// published assignments. Nothing here is entered by hand.
export function studentBadges(input: {
  days: readonly AttendanceDay[];
  countedDays: number;
  lateDays: number;
  attendancePercent: number | null;
  publishedAssignments: number;
  pendingAssignments: number;
}): { streak: number; badges: Badge[] } {
  const { days, countedDays, lateDays, attendancePercent, publishedAssignments, pendingAssignments } = input;
  const streak = currentStreak(days);

  // The last five recorded days that were not leave, oldest first.
  const recent = days.filter(day => day.status !== 'leave').slice(0, 5).reverse();
  const perfectWeekDays = recent.filter(day => day.status === 'present' || day.status === 'late').length;
  const perfectWeekReady = recent.length === 5;

  const earnedCount = days.filter(day => day.status === 'present' || day.status === 'late').length;

  const badges: Badge[] = [
    { key: 'streak-5', label: 'On a roll', hint: 'Be present 5 school days in a row', earned: streak >= 5, current: streak, target: 5 },
    { key: 'streak-10', label: 'Steady', hint: 'Be present 10 school days in a row', earned: streak >= 10, current: streak, target: 10 },
    { key: 'streak-20', label: 'Dedicated', hint: 'Be present 20 school days in a row', earned: streak >= 20, current: streak, target: 20 },
    {
      key: 'perfect-week',
      label: 'Perfect week',
      hint: 'Present on the last 5 recorded school days',
      earned: perfectWeekReady && perfectWeekDays === 5,
      current: perfectWeekDays,
      target: 5,
    },
    { key: 'present-30', label: '30 days', hint: 'Be present on 30 school days in total', earned: earnedCount >= 30, current: earnedCount, target: 30 },
    {
      key: 'punctual',
      label: 'Punctual',
      hint: 'No late arrivals in at least 5 recorded days',
      earned: countedDays >= 5 && lateDays === 0,
      current: countedDays,
      target: 5,
    },
    {
      key: 'attendance-90',
      label: '90% club',
      hint: 'Reach 90% attendance over 10 or more recorded days',
      earned: countedDays >= 10 && attendancePercent !== null && attendancePercent >= 90,
      current: countedDays,
      target: 10,
    },
    {
      key: 'caught-up',
      label: 'All caught up',
      hint: 'Have homework set and none of it outstanding',
      earned: publishedAssignments > 0 && pendingAssignments === 0,
    },
  ];
  return { streak, badges };
}

export function BadgesPanel({ streak, badges }: { streak: number; badges: Badge[] }) {
  const earned = badges.filter(badge => badge.earned).length;
  return (
    <section className="surface p-4 md:p-5" aria-label="Streaks and badges" data-testid="student-badges-panel">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow mb-1">Your progress</p>
          <h2 className="display m-0 text-[18px] font-extrabold tracking-[-.03em]">Streaks &amp; badges</h2>
          <p className="mb-0 mt-0.5 text-[11px] text-[hsl(var(--muted-foreground))]">
            {earned} of {badges.length} earned · compete with your own last month, not with classmates
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[hsl(var(--accent)/.18)] px-3 py-1.5 text-[12px] font-extrabold text-[hsl(var(--brand-mint-ink))]">
          <Flame size={14} strokeWidth={2.2} className="text-[hsl(var(--brand-accent))]" />
          {streak} day{streak === 1 ? '' : 's'}
        </span>
      </div>
      <ul className="m-0 grid list-none grid-cols-4 gap-2 p-0 sm:grid-cols-8">
        {badges.map(badge => (
          <li key={badge.key} className="flex flex-col items-center gap-1.5 text-center" title={badge.hint}>
            <span className={`grid h-11 w-11 place-items-center rounded-full border ${badge.earned ? 'border-[hsl(var(--brand-accent))] bg-[hsl(var(--accent)/.2)] text-[hsl(var(--brand-mint-ink))]' : 'border-[hsl(var(--border))] bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]'}`}>
              {badge.earned ? <Sparkles size={18} strokeWidth={2} /> : <Lock size={15} strokeWidth={2} />}
            </span>
            <span className={`text-[10px] font-extrabold leading-tight ${badge.earned ? '' : 'text-[hsl(var(--muted-foreground))]'}`}>{badge.label}</span>
            {!badge.earned && badge.target && (
              <span className="text-[9px] font-semibold tabular-nums text-[hsl(var(--muted-foreground))]">
                {Math.min(badge.current ?? 0, badge.target)}/{badge.target}
              </span>
            )}
          </li>
        ))}
      </ul>
      <Link href="/attendance" className="mt-3 inline-flex items-center gap-1 text-[11px] font-bold text-[hsl(var(--primary))]">
        <CalendarCheck size={13} /> See your attendance <ArrowRight size={13} />
      </Link>
    </section>
  );
}
