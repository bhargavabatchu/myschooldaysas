import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  ArrowRight,
  Activity,
  Bell,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronRight,
  Clock3,
  CreditCard,
  FileText,
  Flame,
  GraduationCap,
  Lightbulb,
  LayoutDashboard,
  UserRound,
  X,
  Menu,
  IndianRupee,
  Plus,
  Radio,
  Search,
} from 'lucide-react';
import {
  useGetAnnouncements,
  useGetCalendar,
  useGetLearningReportCards,
  useGetMyFeeInvoices,
  useGetMyLearningAssignments,
  useGetMySchoolAttendance,
  useGetSections,
  useGetTimetable,
} from '@workspace/api-client-react';
import { PLATFORM_NAME, SCHOOL_NAME } from '@/lib/branding';
import { LatestSchoolHighlights } from '@/components/highlights/highlights-page';
import { usePhotoObjectUrl } from '@/components/academic/use-photo-object-url';

type StudentMobileDashboardProps = {
  userName: string;
};

type AcademicsCard = {
  label: string;
  href: string;
  subtitle: string;
  value: string | null;
  icon: typeof GraduationCap;
  tone: string;
  testId: string | null;
};

type LocalClock = {
  weekday: number;
  minutes: number;
  dateLabel: string;
  dateKey: string;
  nowMs: number;
  greeting: string;
};

const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const dailyThoughts = [
  { thought: 'Curiosity helps learning grow.', prompt: 'Ask one question about something you notice today.' },
  { thought: 'Kindness makes a classroom stronger.', prompt: 'Include someone and offer help when you can.' },
  { thought: 'Every expert started as a beginner.', prompt: 'Try a new task one step at a time.' },
  { thought: 'Mistakes are part of learning.', prompt: 'Think about what you can try differently next time.' },
  { thought: 'Small efforts add up.', prompt: 'Give your attention to one thing you can improve today.' },
  { thought: 'Good ideas grow when we share.', prompt: 'Listen carefully and make room for others to share.' },
  { thought: 'Practice helps confidence grow.', prompt: 'Keep going, even when a skill feels new.' },
  { thought: 'A thoughtful question can open a new path.', prompt: 'Stay curious in class and beyond.' },
  { thought: 'Everyone has something valuable to contribute.', prompt: 'Notice and appreciate what a classmate brings.' },
  { thought: 'Patience gives good ideas room to grow.', prompt: 'Take your time with one thing that feels challenging.' },
  { thought: 'Respect helps everyone feel they belong.', prompt: 'Use words and actions that help others feel welcome.' },
  { thought: 'One helpful choice can brighten someone’s day.', prompt: 'Look for a small way to be helpful today.' },
  { thought: 'Learning happens one step at a time.', prompt: 'Celebrate the progress you make, however small.' },
  { thought: 'The best way to begin is to try.', prompt: 'Choose one task and give it your best effort.' },
];

function thoughtForSchoolDate(dateKey: string) {
  const dayNumber = Math.floor(Date.parse(`${dateKey}T00:00:00Z`) / 86_400_000);
  const index = ((dayNumber % dailyThoughts.length) + dailyThoughts.length) % dailyThoughts.length;
  return dailyThoughts[index];
}

function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

function formatTime(value: string): string {
  const [hours, minutes] = value.split(':').map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return value;
  const hour = hours % 12 || 12;
  return `${hour}:${String(minutes).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
}

function formatDueDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Date not set';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(date);
}

function addCalendarDays(dateKey: string, amount: number): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function formatRupees(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toUpperCase() || 'S';
}

export function StudentDashboard({ userName }: StudentMobileDashboardProps) {
  const sections = useGetSections();
  const timetable = useGetTimetable();
  const assignments = useGetMyLearningAssignments();
  const attendance = useGetMySchoolAttendance();
  const invoices = useGetMyFeeInvoices();
  const reportCards = useGetLearningReportCards(undefined);
  const announcements = useGetAnnouncements({ unread: true });
  const [clock, setClock] = useState<LocalClock | null>(null);
  const calendarParams = useMemo(() => clock
    ? { from: clock.dateKey, to: addCalendarDays(clock.dateKey, 60) }
    : { from: '2000-01-01', to: '2000-01-02' }, [clock?.dateKey]);
  const calendar = useGetCalendar(calendarParams, { query: { enabled: clock !== null } });
  // The school can add a photo for a student; without one the initials show.
  const photoSrc = usePhotoObjectUrl('/api/academic/students/me/photo');

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const dateParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(now);
      const part = (type: string) => dateParts.find(item => item.type === type)?.value ?? '';
      const dateKey = `${part('year')}-${part('month')}-${part('day')}`;
      const timeParts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(now);
      const timePart = (type: string) => Number(timeParts.find(item => item.type === type)?.value ?? 0);
      const hour = timePart('hour');
      const weekdayName = new Intl.DateTimeFormat('en-US', {
        weekday: 'long',
        timeZone: 'Asia/Kolkata',
      }).format(now);
      setClock({
        weekday: weekdayNames.indexOf(weekdayName),
        minutes: hour * 60 + timePart('minute'),
        dateLabel: new Intl.DateTimeFormat('en-IN', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          timeZone: 'Asia/Kolkata',
        }).format(now),
        dateKey,
        nowMs: now.getTime(),
        greeting: hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening',
      });
    };

    updateClock();
    const timer = window.setInterval(updateClock, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const studentName = userName.trim() || 'Student';
  const firstName = studentName.split(/\s+/)[0];
  const thoughtOfTheDay = clock ? thoughtForSchoolDate(clock.dateKey) : null;
  const currentSection = sections.data?.items[0];
  const sectionLabel = currentSection
    ? `${currentSection.className} · Section ${currentSection.name}`
    : 'Your class details will appear here';
  const assignmentItems = assignments.data?.items ?? [];
  const publishedAssignments = assignmentItems.filter(item => item.status === 'published');
  const submittedAssignments = publishedAssignments.filter(item => item.mySubmission !== null).length;
  const assignmentProgress = publishedAssignments.length
    ? Math.round((submittedAssignments / publishedAssignments.length) * 100)
    : null;
  const outstandingInvoices = (invoices.data?.items ?? []).filter(invoice => invoice.status !== 'void' && invoice.balancePaise > 0);
  const outstandingBalancePaise = outstandingInvoices.reduce((total, invoice) => total + invoice.balancePaise, 0);
  const overdueInvoices = clock
    ? outstandingInvoices.filter(invoice => invoice.dueDate < clock.dateKey)
    : [];
  const latestReportCard = [...(reportCards.data?.items ?? [])]
    .filter(card => card.published)
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))[0];
  const unreadAnnouncements = (announcements.data?.items ?? []).filter(item => !item.readAt);
  const nextCalendarEvent = (calendar.data?.items ?? [])
    .filter(event => event.endDate >= (clock?.dateKey ?? ''))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];

  const todaySlots = useMemo(() => {
    if (clock === null) return [];
    return [...(timetable.data?.items ?? [])]
      .filter(slot => slot.weekday === clock.weekday)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }, [clock, timetable.data]);

  const currentSlot = clock
    ? todaySlots.find(slot => timeToMinutes(slot.startTime) <= clock.minutes && clock.minutes < timeToMinutes(slot.endTime))
    : undefined;
  const nextSlot = clock && !currentSlot
    ? todaySlots.find(slot => timeToMinutes(slot.startTime) > clock.minutes)
    : undefined;
  const pendingAssignments = [...publishedAssignments]
    .filter(item => !item.mySubmission)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .slice(0, 2);
  const pendingAssignmentCount = publishedAssignments.filter(item => !item.mySubmission).length;
  const overdueAssignmentCount = clock
    ? publishedAssignments.filter(item => !item.mySubmission && item.dueAt.slice(0, 10) < clock.dateKey).length
    : 0;

  const attendanceSummary = attendance.data?.summary;
  const attendanceValue = attendance.isLoading
    ? 'Loading'
    : attendance.isError
      ? 'Unavailable'
      : attendanceSummary?.attendancePercent === null || attendanceSummary?.attendancePercent === undefined
        ? 'Not recorded'
        : `${Math.round(attendanceSummary.attendancePercent)}%`;
  const attendanceDetail = attendance.isError
    ? 'Open attendance to retry'
    : attendanceSummary?.countedDays
      ? `${attendanceSummary.presentDays} present of ${attendanceSummary.countedDays} marked days`
      : 'No attendance has been recorded yet';
  const assignmentValue = assignments.isLoading
    ? 'Loading'
    : assignments.isError
      ? 'Unavailable'
      : String(pendingAssignmentCount);
  const assignmentDetail = assignments.isError
    ? 'Open learning to retry'
    : overdueAssignmentCount
      ? `${overdueAssignmentCount} overdue · ${pendingAssignmentCount} pending`
      : pendingAssignmentCount
        ? 'Pending work to complete'
        : 'You’re caught up';
  const resultsValue = reportCards.isLoading
    ? 'Loading'
    : reportCards.isError
      ? 'Unavailable'
      : latestReportCard?.overallPercent !== null && latestReportCard?.overallPercent !== undefined
        ? `${Math.round(latestReportCard.overallPercent)}%`
        : latestReportCard?.overallGrade ?? (latestReportCard ? 'Published' : 'Not published');
  const resultsDetail = reportCards.isError
    ? 'Open results to retry'
    : latestReportCard
      ? `${latestReportCard.termName}${latestReportCard.overallGrade ? ` · Grade ${latestReportCard.overallGrade}` : ''}`
      : 'Published results will appear here';
  const feesValue = invoices.isLoading
    ? 'Loading'
    : invoices.isError
      ? 'Unavailable'
      : outstandingBalancePaise > 0
        ? formatRupees(outstandingBalancePaise)
        : 'All clear';
  const feesDetail = invoices.isError
    ? 'Open fees to retry'
    : overdueInvoices.length
      ? `${overdueInvoices.length} overdue invoice${overdueInvoices.length === 1 ? '' : 's'}`
      : outstandingBalancePaise > 0
        ? `${outstandingInvoices.length} balance${outstandingInvoices.length === 1 ? '' : 's'} due`
        : invoices.data?.items.length
          ? 'No balance due'
          : 'No invoices yet';

  const academicsCards: AcademicsCard[] = [
    {
      label: 'Assignments',
      href: '/learning',
      subtitle: assignmentDetail,
      value: assignmentValue,
      icon: BookOpen,
      tone: 'bg-[hsl(var(--brand-mint))] text-[hsl(var(--brand-mint-ink))]',
      testId: 'student-assignment-value',
    },
    {
      label: 'Attendance',
      href: '/attendance',
      subtitle: attendanceDetail,
      value: attendanceValue,
      icon: CalendarDays,
      tone: 'bg-[hsl(var(--status-good-bg))] text-[hsl(var(--brand-mint-ink))]',
      testId: 'student-attendance-value',
    },
    {
      label: 'Time Table',
      href: '/timetable',
      subtitle: currentSlot
        ? `Now: ${currentSlot.subjectName}`
        : nextSlot
          ? `Next: ${nextSlot.subjectName} at ${formatTime(nextSlot.startTime)}`
          : todaySlots.length
            ? `${todaySlots.length} period${todaySlots.length === 1 ? '' : 's'} today`
            : 'Class period schedule',
      value: null,
      icon: Clock3,
      tone: 'bg-[hsl(var(--secondary))] text-[hsl(var(--primary))]',
      testId: null,
    },
    {
      label: 'Exam Reports',
      href: '/results',
      subtitle: resultsDetail,
      value: resultsValue,
      icon: FileText,
      tone: 'bg-[hsl(var(--accent)/.16)] text-[hsl(var(--foreground))]',
      testId: 'student-results-value',
    },
    {
      label: 'Fees',
      href: '/fees',
      subtitle: feesDetail,
      value: feesValue,
      icon: CreditCard,
      tone: 'bg-[hsl(var(--accent)/.16)] text-[hsl(var(--foreground))]',
      testId: 'student-fees-value',
    },
    {
      label: 'Announcements',
      href: '/announcements',
      subtitle: unreadAnnouncements.length
        ? `${unreadAnnouncements.length} unread update${unreadAnnouncements.length === 1 ? '' : 's'}`
        : 'You’re up to date',
      value: null,
      icon: Radio,
      tone: 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]',
      testId: null,
    },
    {
      label: 'School Calendar',
      href: '/calendar',
      subtitle: nextCalendarEvent ? nextCalendarEvent.title : 'Upcoming events & holidays',
      value: null,
      icon: Activity,
      tone: 'bg-[hsl(var(--brand-mint))] text-[hsl(var(--brand-mint-ink))]',
      testId: null,
    },
    {
      label: 'Highlights',
      href: '/highlights',
      subtitle: 'School photos & moments',
      value: null,
      icon: Lightbulb,
      tone: 'bg-[hsl(var(--secondary))] text-[hsl(var(--primary))]',
      testId: null,
    },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 pb-3 md:space-y-8" data-testid="student-overview-dashboard">
      <section
        className="relative overflow-hidden rounded-[20px] bg-[hsl(var(--brand-forest))] px-4 pb-3.5 pt-3 text-[hsl(var(--brand-inverse))] shadow-sm md:px-6 md:pb-4 md:pt-4"
        aria-label="School and student"
        data-testid="student-hero-card"
      >
        <div className="pointer-events-none absolute -right-10 -top-14 h-32 w-32 rounded-full border border-white/10" />
        <div className="relative flex items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-white text-[hsl(var(--brand-forest))] md:h-11 md:w-11">
            <GraduationCap size={21} strokeWidth={1.8} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="m-0 truncate text-[13px] font-extrabold uppercase tracking-[.06em] md:text-[14px]">{SCHOOL_NAME}</p>
            <p className="m-0 mt-0.5 flex items-center gap-1.5 truncate text-[12px] font-bold text-white/85">
              <UserRound size={13} className="shrink-0" aria-hidden="true" />
              <span className="truncate">{studentName.toUpperCase()}</span>
            </p>
          </div>
          <Link
            href="/announcements"
            aria-label={`Open announcements${unreadAnnouncements.length ? `, ${unreadAnnouncements.length} unread` : ''}`}
            className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/12 text-[hsl(var(--brand-inverse))] transition active:scale-95"
          >
            <Bell size={17} strokeWidth={1.8} />
            {unreadAnnouncements.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[hsl(var(--brand-accent))] px-1 text-[10px] font-extrabold text-[hsl(var(--brand-forest))]">
                {unreadAnnouncements.length > 9 ? '9+' : unreadAnnouncements.length}
              </span>
            )}
          </Link>
          <div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-white/70 bg-[hsl(var(--brand-mint))] text-[13px] font-extrabold text-[hsl(var(--brand-mint-ink))]">
            {photoSrc
              ? <img src={photoSrc} alt={`${studentName}'s photo`} className="h-full w-full object-cover" />
              : initials(studentName)}
          </div>
        </div>
        <div className="relative mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-white/12 px-2.5 py-1 text-[10px] font-bold tracking-tight">
            {sections.isLoading ? 'Loading class…' : sectionLabel}
          </span>
          <span className="rounded-full bg-white/12 px-2.5 py-1 text-[10px] font-bold tracking-tight" data-testid="student-assignment-value">
            {assignmentValue === 'Loading' ? 'Assignments loading…' : `${pendingAssignmentCount} pending assignment${pendingAssignmentCount === 1 ? '' : 's'}`}
          </span>
        </div>
      </section>
      {thoughtOfTheDay && (
        <section
          className="flex items-center gap-2.5 px-1"
          aria-labelledby="student-thought-title"
          data-testid="student-thought-of-the-day"
        >
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[10px] bg-[hsl(var(--accent)/.18)] text-[hsl(var(--brand-accent))]">
            <Lightbulb size={14} strokeWidth={2} />
          </span>
          <h2 id="student-thought-title" className="m-0 line-clamp-2 text-[12px] font-semibold leading-snug text-[hsl(var(--muted-foreground))]">
            <span className="font-extrabold uppercase tracking-[.1em] text-[hsl(var(--brand-accent))]">Thought of the day: </span>
            {thoughtOfTheDay.thought} {thoughtOfTheDay.prompt}
          </h2>
        </section>
      )}


      <section
        className="relative overflow-hidden rounded-[20px] border border-[hsl(var(--brand-mint))] bg-[hsl(var(--paper))] p-4 md:p-6"
        aria-label="Student welcome"
      >
        <div className="pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full border border-[hsl(var(--brand-mint))]" />
        <div className="pointer-events-none absolute -bottom-10 -left-6 h-24 w-24 rounded-full bg-[hsl(var(--brand-mint)/.5)]" />
        <div className="relative flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="m-0 text-[11px] font-bold text-[hsl(var(--muted-foreground))]">
              {clock?.greeting ?? 'Welcome'} · {clock?.dateLabel ?? 'Your school day'}
            </p>
            <h1 className="display m-0 mt-1 text-[26px] font-extrabold leading-tight tracking-[-.02em] text-[hsl(var(--brand-ink))] md:text-[30px]">
              {studentName}
            </h1>
            <p className="m-0 mt-0.5 text-[12px] font-semibold text-[hsl(var(--muted-foreground))]">
              {sections.isLoading ? 'Loading your class…' : sectionLabel}
            </p>
          </div>
          {photoSrc && (
            <img
              src={photoSrc}
              alt={`${studentName}'s photo`}
              data-testid="student-photo"
              className="h-24 w-24 shrink-0 rounded-full border-4 border-[hsl(var(--card))] bg-[hsl(var(--brand-mint))] object-cover shadow-sm md:h-28 md:w-28"
            />
          )}
        </div>
        <div className="relative mt-3.5 flex flex-wrap items-center gap-2">
          <Link
            href="/fees"
            className="inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--card))] px-3 py-1.5 text-[11px] font-extrabold text-[hsl(var(--foreground))] shadow-sm transition active:scale-95"
            aria-label={`Fee balance: ${feesValue}. ${feesDetail}`}
          >
            <IndianRupee size={13} strokeWidth={2.2} />
            <span data-testid="student-fees-value">
              {feesValue === 'Loading' ? 'Checking fees…' : feesValue === 'Unavailable' ? 'Fees unavailable' : feesValue === 'All clear' ? 'No fees due' : `Fee due ${feesValue}`}
            </span>
          </Link>
          <Link
            href="/attendance"
            className="inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--card))] px-3 py-1.5 text-[11px] font-extrabold text-[hsl(var(--foreground))] shadow-sm transition active:scale-95"
            aria-label={`Attendance: ${attendanceValue}. ${attendanceDetail}`}
          >
            <Flame size={13} strokeWidth={2.2} className="text-[hsl(var(--brand-accent))]" />
            <span data-testid="student-attendance-value">
              {attendanceValue === 'Loading' ? 'Checking attendance…' : attendanceValue === 'Unavailable' ? 'Attendance unavailable' : attendanceValue === 'Not recorded' ? 'No attendance yet' : `${attendanceValue} attendance`}
            </span>
          </Link>
        </div>
      </section>

      <AcademicsGrid cards={academicsCards} />

      <div className="grid gap-5 lg:grid-cols-[1.15fr_.85fr]">
        <div className="space-y-5">
      <section aria-labelledby="student-today-title">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <p className="m-0 text-[9px] font-bold uppercase tracking-[.18em] text-[hsl(var(--primary))]">Your day</p>
            <h2 id="student-today-title" className="display m-0 mt-1 text-[18px] font-extrabold tracking-[-.03em]">Today’s classes</h2>
          </div>
          <Link href="/timetable" className="mb-0.5 inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-[hsl(var(--primary))]">
            Full timetable <ArrowRight size={13} />
          </Link>
        </div>

        {timetable.isLoading || clock === null ? (
          <div className="space-y-2" aria-label="Loading today’s timetable">
            <div className="skeleton h-[78px]" />
            <div className="skeleton h-[78px]" />
          </div>
        ) : timetable.isError ? (
          <div role="alert" className="surface p-4 text-[11px] text-[hsl(var(--destructive))]">
            <p className="m-0">We couldn’t load your timetable.</p>
            <button className="mt-2 font-bold underline underline-offset-2" onClick={() => timetable.refetch()}>Try again</button>
          </div>
        ) : todaySlots.length === 0 ? (
          <div className="surface p-5 text-center">
            <CalendarDays className="mx-auto mb-2 text-[hsl(var(--primary))]" size={21} />
            <p className="m-0 text-[11px] font-bold">No classes scheduled for {weekdayNames[clock.weekday]}.</p>
            <p className="m-0 mt-1 text-[10px] text-[hsl(var(--muted-foreground))]">Your timetable will show any lessons added by your school.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {todaySlots.slice(0, 4).map(slot => {
              const status = currentSlot?.id === slot.id ? 'Now' : nextSlot?.id === slot.id ? 'Next' : null;
              return (
                <article key={slot.id} className="surface flex items-center gap-3 p-3">
                  <div className="w-[52px] shrink-0 text-center">
                    <p className="m-0 text-[12px] font-extrabold tabular-nums">{formatTime(slot.startTime)}</p>
                    <p className="m-0 mt-1 text-[8px] font-bold uppercase tracking-[.1em] text-[hsl(var(--muted-foreground))]">{formatTime(slot.endTime)}</p>
                  </div>
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-[14px] bg-[hsl(var(--brand-mint))] text-[hsl(var(--brand-mint-ink))]">
                    <BookOpen size={17} strokeWidth={1.8} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="m-0 truncate text-[12px] font-extrabold">{slot.subjectName}</h3>
                    <p className="m-0 mt-1 truncate text-[9px] text-[hsl(var(--muted-foreground))]">
                      {[slot.room, slot.teacherName].filter(Boolean).join(' · ') || slot.sectionName}
                    </p>
                  </div>
                  {status ? (
                    <span className={`rounded-full px-2 py-1 text-[8px] font-extrabold uppercase tracking-[.08em] ${status === 'Now' ? 'bg-[hsl(var(--status-good-bg))] text-[hsl(var(--brand-mint-ink))]' : 'bg-[hsl(var(--secondary))] text-[hsl(var(--primary))]'}`}>
                      {status}
                    </span>
                  ) : <ChevronRight size={15} className="shrink-0 text-[hsl(var(--muted-foreground))]" />}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section aria-labelledby="student-assignments-title">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <p className="m-0 text-[9px] font-bold uppercase tracking-[.18em] text-[hsl(var(--primary))]">Keep moving</p>
            <h2 id="student-assignments-title" className="display m-0 mt-1 text-[18px] font-extrabold tracking-[-.03em]">Assignments to focus on</h2>
          </div>
          <Link href="/learning" className="mb-0.5 inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-[hsl(var(--primary))]">
            All work <ArrowRight size={13} />
          </Link>
        </div>
        {assignments.isLoading ? (
          <div className="skeleton h-[86px]" aria-label="Loading assignments" />
        ) : assignments.isError ? (
          <div role="alert" className="surface p-4 text-[11px] text-[hsl(var(--destructive))]">
            <p className="m-0">We couldn’t load your assignments.</p>
            <button className="mt-2 font-bold underline underline-offset-2" onClick={() => assignments.refetch()}>Try again</button>
          </div>
        ) : pendingAssignments.length === 0 ? (
          <div className="surface flex items-start gap-3 p-4">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[hsl(var(--status-good-bg))] text-[hsl(var(--brand-mint-ink))]"><Check size={17} /></div>
            <div>
              <p className="m-0 text-[11px] font-bold">{publishedAssignments.length ? 'You’re caught up.' : 'No assignments yet.'}</p>
              <p className="m-0 mt-1 text-[10px] leading-relaxed text-[hsl(var(--muted-foreground))]">
                {publishedAssignments.length ? 'You’ve submitted all your published assignments.' : 'New work shared by your teachers will appear here.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {pendingAssignments.map(item => (
              <Link key={item.id} href="/learning" className="surface flex items-center gap-3 p-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[hsl(var(--secondary))] text-[hsl(var(--primary))]"><FileText size={16} /></div>
                <div className="min-w-0 flex-1">
                  <p className="m-0 truncate text-[11px] font-bold">{item.title}</p>
                  <p className="m-0 mt-1 flex items-center gap-1 text-[9px] text-[hsl(var(--muted-foreground))]">
                    <Clock3 size={11} /> Due {formatDueDate(item.dueAt)}
                  </p>
                </div>
                <ChevronRight size={15} className="shrink-0 text-[hsl(var(--muted-foreground))]" />
              </Link>
            ))}
          </div>
        )}
      </section>
        </div>

        <div className="space-y-5">
          <LatestSchoolHighlights />
          <section className="surface p-4 md:p-5" aria-labelledby="student-calendar-title">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[hsl(var(--secondary))] text-[hsl(var(--primary))]"><Activity size={17}/></span>
                <div>
                  <p className="m-0 text-[9px] font-bold uppercase tracking-[.16em] text-[hsl(var(--primary))]">Coming up</p>
                  <h2 id="student-calendar-title" className="display m-0 mt-1 text-[16px] font-extrabold">School calendar</h2>
                </div>
              </div>
              <Link href="/calendar" className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-[hsl(var(--primary))]">
                Full calendar <ArrowRight size={13}/>
              </Link>
            </div>
            {calendar.isLoading ? (
              <div className="skeleton h-[74px]" aria-label="Loading school calendar"/>
            ) : calendar.isError ? (
              <div role="alert" className="rounded-xl border border-[hsl(var(--border))] p-3 text-[10px] text-[hsl(var(--destructive))]">
                <p className="m-0">Calendar events could not be loaded.</p>
                <button type="button" className="mt-2 font-bold underline underline-offset-2" onClick={() => calendar.refetch()}>Try again</button>
              </div>
            ) : nextCalendarEvent ? (
              <Link href="/calendar" className="flex items-center gap-3 rounded-xl border border-[hsl(var(--border))] p-3 transition hover:border-[hsl(var(--primary)/.35)]">
                <span className="min-w-[52px] rounded-lg bg-[hsl(var(--accent)/.16)] px-2 py-2 text-center text-[10px] font-extrabold text-[hsl(var(--foreground))]">
                  {formatDueDate(nextCalendarEvent.startDate)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-bold">{nextCalendarEvent.title}</span>
                  <span className="mt-1 block truncate text-[9px] text-[hsl(var(--muted-foreground))]">
                    {nextCalendarEvent.kind.replaceAll('_', ' ')}{nextCalendarEvent.scopeName ? ` · ${nextCalendarEvent.scopeName}` : ''}
                  </span>
                </span>
                <ChevronRight size={15} className="shrink-0 text-[hsl(var(--muted-foreground))]"/>
              </Link>
            ) : (
              <div className="rounded-xl border border-dashed border-[hsl(var(--border))] p-4 text-center text-[10px] text-[hsl(var(--muted-foreground))]">
                No school dates are scheduled in the next two months.
              </div>
            )}
          </section>

          <section className="surface p-4 md:p-5" aria-labelledby="student-updates-title">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[hsl(var(--brand-mint))] text-[hsl(var(--brand-mint-ink))]"><Bell size={17}/></span>
                <div>
                  <p className="m-0 text-[9px] font-bold uppercase tracking-[.16em] text-[hsl(var(--primary))]">For you</p>
                  <h2 id="student-updates-title" className="display m-0 mt-1 text-[16px] font-extrabold">Unread announcements</h2>
                </div>
              </div>
              <Link href="/announcements" className="inline-flex shrink-0 items-center gap-1 text-[10px] font-bold text-[hsl(var(--primary))]">
                All updates <ArrowRight size={13}/>
              </Link>
            </div>
            {announcements.isLoading ? (
              <div className="skeleton h-[74px]" aria-label="Loading announcements"/>
            ) : announcements.isError ? (
              <div role="alert" className="rounded-xl border border-[hsl(var(--border))] p-3 text-[10px] text-[hsl(var(--destructive))]">
                <p className="m-0">Announcements could not be loaded.</p>
                <button type="button" className="mt-2 font-bold underline underline-offset-2" onClick={() => announcements.refetch()}>Try again</button>
              </div>
            ) : unreadAnnouncements.length ? (
              <div className="space-y-2">
                {unreadAnnouncements.slice(0, 3).map(item => (
                  <Link key={item.id} href="/announcements" className="flex items-start gap-3 rounded-xl border border-[hsl(var(--border))] p-3 transition hover:border-[hsl(var(--primary)/.35)]">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[hsl(var(--primary))]" aria-hidden="true"/>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11px] font-bold">{item.title}</span>
                      <span className="mt-1 block text-[9px] text-[hsl(var(--muted-foreground))]">{formatDueDate(item.publishedAt)}</span>
                    </span>
                    <ChevronRight size={15} className="mt-1 shrink-0 text-[hsl(var(--muted-foreground))]"/>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[hsl(var(--border))] p-4 text-center text-[10px] text-[hsl(var(--muted-foreground))]">
                You’re up to date. New announcements will appear here.
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

// Phones get a search box over a four-across icon grid; wider screens keep the
// two-column list with live subtitles.
function AcademicsGrid({ cards }: { cards: AcademicsCard[] }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const visible = term ? cards.filter(card => card.label.toLowerCase().includes(term)) : cards;

  return (
    <section aria-labelledby="student-academics-title">
      <h2
        id="student-academics-title"
        className="m-0 mb-2.5 text-[11px] font-extrabold uppercase tracking-[.18em] text-[hsl(var(--muted-foreground))]"
      >
        Academics
      </h2>
      <label className="mb-3 flex items-center gap-2 rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3.5 py-2.5 md:hidden">
        <Search size={16} className="shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Search features… (fees, marks, bus)"
          aria-label="Search features"
          className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-[hsl(var(--foreground))] outline-none placeholder:text-[hsl(var(--muted-foreground))]"
        />
      </label>
      <div className="grid grid-cols-4 gap-2 md:hidden">
        {visible.map(({ label, href, subtitle, icon: Icon, tone, testId }) => (
          <Link
            key={href}
            href={href}
            className="flex flex-col items-center gap-2 rounded-[18px] border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-1 py-3.5 text-center transition hover:border-[hsl(var(--primary)/.35)] active:scale-[.97]"
            aria-label={`${label}: ${subtitle}`}
          >
            <span className={`grid h-11 w-11 place-items-center rounded-[14px] ${tone}`}>
              <Icon size={19} strokeWidth={1.9} />
            </span>
            <span className="text-[11px] font-extrabold leading-tight tracking-tight">{label}</span>
            {testId && <span data-testid={testId} className="hidden">{subtitle}</span>}
          </Link>
        ))}
        {visible.length === 0 && (
          <p className="col-span-4 m-0 rounded-2xl border border-dashed border-[hsl(var(--border))] p-4 text-center text-[12px] text-[hsl(var(--muted-foreground))]">
            No features match “{query.trim()}”.
          </p>
        )}
      </div>
      <div className="hidden gap-2.5 md:grid md:grid-cols-2">
        {cards.map(({ label, href, subtitle, value, icon: Icon, tone, testId }) => (
          <Link
            key={href}
            href={href}
            className="flex items-center gap-3.5 rounded-[20px] border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 transition hover:border-[hsl(var(--primary)/.35)] active:scale-[.99]"
            aria-label={`${label}: ${subtitle}`}
          >
            <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-[16px] ${tone}`}>
              <Icon size={20} strokeWidth={1.9} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-extrabold tracking-tight">{label}</span>
              <span className="mt-1 block truncate text-[11px] leading-relaxed text-[hsl(var(--muted-foreground))]">
                {value ? `${value} · ${subtitle}` : subtitle}
                {testId && <span data-testid={testId} className="hidden">{value}</span>}
              </span>
            </span>
            <ChevronRight size={17} className="shrink-0 text-[hsl(var(--muted-foreground))]" />
          </Link>
        ))}
      </div>
    </section>
  );
}

function NavItem({ item }: { item: { label: string; href: string; active: boolean; Icon: typeof LayoutDashboard } }) {
  const Icon = item.Icon;
  return (
    <Link
      href={item.href}
      aria-current={item.active ? 'page' : undefined}
      className={`flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-[9px] transition ${item.active ? 'font-extrabold text-[hsl(var(--primary))]' : 'font-semibold text-[hsl(var(--muted-foreground))]'}`}
    >
      <span className={`grid h-7 w-9 place-items-center rounded-full ${item.active ? 'bg-[hsl(var(--brand-mint))]' : ''}`}>
        <Icon size={17} strokeWidth={item.active ? 2.2 : 1.7} />
      </span>
      {item.label}
    </Link>
  );
}

// Solid tones only: pale tints look washed out against the dimmed backdrop.
const quickActions = [
  { label: 'Timetable', href: '/timetable', icon: CalendarDays, tone: 'bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]' },
  { label: 'Attendance', href: '/attendance', icon: CalendarCheck, tone: 'bg-[hsl(var(--brand-mint))] text-[hsl(var(--brand-mint-ink))]' },
  { label: 'Fees', href: '/fees', icon: IndianRupee, tone: 'bg-[hsl(var(--brand-accent))] text-[hsl(var(--brand-forest))]' },
  { label: 'Calendar', href: '/calendar', icon: CalendarRange, tone: 'bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]' },
  { label: 'News', href: '/announcements', icon: Bell, tone: 'bg-[hsl(var(--brand-mint))] text-[hsl(var(--brand-mint-ink))]' },
  { label: 'Photos', href: '/highlights', icon: Activity, tone: 'bg-[hsl(var(--brand-accent))] text-[hsl(var(--brand-forest))]' },
];

// Two rows of three above the button: { x, y } offsets from the button centre.
const fanPositions = quickActions.map((_, index) => ({
  x: ((index % 3) - 1) * 82,
  y: index < 3 ? 64 : 134,
}));

export function StudentMobileNavigation({
  path,
  onMore,
  menuOpen,
}: {
  path: string;
  onMore: () => void;
  menuOpen: boolean;
}) {
  const [quickOpen, setQuickOpen] = useState(false);
  const quickActive = path === '/timetable';

  useEffect(() => {
    setQuickOpen(false);
  }, [path]);

  useEffect(() => {
    if (!quickOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setQuickOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickOpen]);

  const items = [
    { label: 'Home', href: '/dashboard', Icon: LayoutDashboard, active: path === '/' || path === '/dashboard' },
    { label: 'Learn', href: '/learning', Icon: GraduationCap, active: path === '/learning' },
    { label: 'Results', href: '/results', Icon: FileText, active: path === '/results' || path === '/learning/reports' },
  ];

  return (
    <nav
      aria-label="Student navigation"
      className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-[hsl(var(--border))] bg-[hsl(var(--background)/.96)] px-2 pt-2 pb-[max(8px,env(safe-area-inset-bottom))] backdrop-blur-lg md:hidden"
    >
      {quickOpen && (
        <button
          type="button"
          aria-label="Close quick actions"
          className="absolute inset-x-0 bottom-0 z-0 h-dvh cursor-default bg-[hsl(var(--brand-ink)/.35)]"
          onClick={() => setQuickOpen(false)}
        />
      )}
      {items.slice(0, 2).map(item => (
        <NavItem key={item.href} item={item} />
      ))}
      <div className="relative z-10 flex justify-center">
        {quickOpen && (
          <>
            <div className="absolute bottom-full left-1/2 z-10 h-0 w-0" data-testid="student-quick-actions">
              {quickActions.map(({ label, href, icon: Icon, tone }, index) => (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setQuickOpen(false)}
                  className="absolute flex w-[78px] flex-col items-center gap-1.5 text-center transition-transform"
                  style={{
                    left: fanPositions[index].x,
                    bottom: fanPositions[index].y,
                    transform: 'translate(-50%, 50%)',
                  }}
                >
                  <span className={`grid h-12 w-12 place-items-center rounded-full shadow-lg ${tone}`}>
                    <Icon size={19} strokeWidth={2} />
                  </span>
                  <span className="rounded-full bg-[hsl(var(--background)/.92)] px-1.5 py-0.5 text-[9px] font-extrabold text-[hsl(var(--foreground))]">{label}</span>
                </Link>
              ))}
            </div>
          </>
        )}
        <button
          type="button"
          aria-label={quickOpen ? 'Close quick actions' : 'Open quick actions'}
          aria-expanded={quickOpen}
          data-testid="button-student-quick-actions"
          onClick={() => setQuickOpen(open => !open)}
          className={`relative z-10 -mt-7 grid h-14 w-14 place-items-center rounded-full text-[hsl(var(--primary-foreground))] shadow-lg transition active:scale-95 ${quickOpen || quickActive ? 'bg-[hsl(var(--primary))]' : 'bg-[hsl(var(--brand-forest))]'}`}
        >
          {quickOpen ? <X size={24} strokeWidth={2.4} /> : <Plus size={26} strokeWidth={2.4} />}
        </button>
      </div>
      {items.slice(2, 4).map(item => (
        <NavItem key={item.href} item={item} />
      ))}
      <button
        type="button"
        aria-label="Open menu"
        aria-expanded={menuOpen}
        onClick={onMore}
        className={`flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-[9px] transition ${menuOpen ? 'font-extrabold text-[hsl(var(--primary))]' : 'font-semibold text-[hsl(var(--muted-foreground))]'}`}
      >
        <span className={`grid h-7 w-9 place-items-center rounded-full ${menuOpen ? 'bg-[hsl(var(--brand-mint))]' : ''}`}><Menu size={17} /></span>
        More
      </button>
    </nav>
  );
}
