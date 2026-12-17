"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetTimetableQueryKey,
  useCreateTimetableSlot,
  useDeleteTimetableSlot,
  useGetAcademicTeacherAssignments,
  useGetSections,
  useGetTimetable,
} from "@workspace/api-client-react";
import { Link } from "wouter";
import { BookOpen, CalendarDays, CalendarPlus, Clock3, MapPin, Trash2, UserRound } from "lucide-react";

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const readableError = (error: unknown) => error instanceof Error ? error.message : "Something went wrong.";

export function TimetablePage({ canManage, isStudent = false }: { canManage: boolean; isStudent?: boolean }) {
  const queryClient = useQueryClient();
  const timetable = useGetTimetable();
  const assignments = useGetAcademicTeacherAssignments(undefined, { query: { enabled: canManage } });
  const sections = useGetSections();
  const create = useCreateTimetableSlot({
    mutation: {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetTimetableQueryKey() }),
    },
  });
  const remove = useDeleteTimetableSlot({
    mutation: {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetTimetableQueryKey() }),
    },
  });
  const [assignmentId, setAssignmentId] = useState("");
  const [weekday, setWeekday] = useState(1);
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("08:45");
  const [room, setRoom] = useState("");
  const [filterClassId, setFilterClassId] = useState("");
  const [filterSectionId, setFilterSectionId] = useState("");
  const assignment = useMemo(
    () => assignments.data?.items.find((item) => item.id === assignmentId),
    [assignments.data, assignmentId],
  );
  const sectionLabels = useMemo(
    () => new Map((sections.data?.items ?? []).map(section => [section.id, `${section.className} · ${section.name}`])),
    [sections.data],
  );
  const sectionById = useMemo(
    () => new Map((sections.data?.items ?? []).map((section) => [section.id, section])),
    [sections.data],
  );
  const classOptions = useMemo(
    () => Array.from(new Map(
      (sections.data?.items ?? []).map((section) => [
        section.classId,
        { id: section.classId, name: section.className },
      ]),
    ).values()),
    [sections.data],
  );
  const sectionOptions = useMemo(
    () => (sections.data?.items ?? []).filter((section) => section.classId === filterClassId),
    [sections.data, filterClassId],
  );
  const studentSectionLabel = sections.data?.items[0]
    ? `${sections.data.items[0].className} · ${sections.data.items[0].name}`
    : timetable.data?.items[0]?.sectionName ?? "";
  const sorted = [...(timetable.data?.items ?? [])].sort(
    (a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime),
  );
  const filteredSlots = sorted.filter((slot) => {
    if (filterSectionId && slot.sectionId !== filterSectionId) return false;
    if (filterClassId && sectionById.get(slot.sectionId)?.classId !== filterClassId) return false;
    return true;
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assignment || endTime <= startTime) return;
    create.mutate({
      data: {
        sectionId: assignment.sectionId,
        subjectId: assignment.subjectId,
        teacherId: assignment.teacherId,
        weekday,
        startTime,
        endTime,
        room: room.trim() || null,
      },
    });
  }

  return (
    <div className="timetable-page">
      <header className="mb-7">
        <div className="mb-2 text-[10px] font-bold uppercase tracking-[.2em] text-[hsl(var(--primary))]">Academic schedule</div>
        <h1 className="display m-0 text-[30px] font-extrabold leading-tight tracking-[-.045em] md:text-[36px]">Timetable</h1>
        <p className="mb-0 mt-2 max-w-2xl text-[13px] text-[hsl(var(--muted-foreground))]">View class schedules, assigned teachers, subjects, and rooms.</p>
      </header>

      {canManage && (
        <>
        <form onSubmit={submit} className="surface mb-5 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
          <label className="text-xs font-semibold lg:col-span-2">
            Teaching assignment
            <select
              className="field mt-1.5"
              value={assignmentId}
              onChange={(event) => setAssignmentId(event.target.value)}
              required
              aria-label="Teaching assignment"
            >
              <option value="">Choose class, subject, and teacher</option>
              {assignments.data?.items.map((item) => (
                <option key={item.id} value={item.id}>
                    {sectionLabels.get(item.sectionId) ?? item.sectionName} · {item.subjectName} · {item.teacherName}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold">
            Day
            <select className="field mt-1.5" value={weekday} onChange={(event) => setWeekday(Number(event.target.value))}>
              {weekdays.map((day, index) => <option key={day} value={index}>{day}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold">
            Start
            <input className="field mt-1.5" type="time" value={startTime} onChange={(event) => setStartTime(event.target.value)} required />
          </label>
          <label className="text-xs font-semibold">
            End
            <input className="field mt-1.5" type="time" value={endTime} onChange={(event) => setEndTime(event.target.value)} required />
          </label>
          <label className="text-xs font-semibold">
            Room
            <input className="field mt-1.5" maxLength={80} value={room} onChange={(event) => setRoom(event.target.value)} placeholder="Optional" />
          </label>
          <button className="btn btn-primary sm:col-span-2 lg:col-span-6" disabled={!assignment || endTime <= startTime || create.isPending}>
            <CalendarPlus size={15} />{create.isPending ? "Adding…" : "Add timetable slot"}
          </button>
          {(create.isError || assignments.isError) && (
            <p role="alert" className="text-xs text-[hsl(var(--destructive))] sm:col-span-2 lg:col-span-6">
              {readableError(create.error ?? assignments.error)}
            </p>
          )}
        </form>
        {assignments.data?.items.length === 0 && !assignments.isLoading && (
          <div className="surface mb-5 flex flex-col gap-3 p-4 text-xs text-[hsl(var(--muted-foreground))] sm:flex-row sm:items-center sm:justify-between">
            <p className="m-0">Assign a teacher to a section subject before scheduling its lessons.</p>
            <Link className="btn btn-muted min-h-9" href="/learning">Set up subjects &amp; teachers</Link>
          </div>
        )}
        </>
      )}

      {!isStudent && <section className="surface mb-5 grid gap-3 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="text-xs font-semibold">
          Class
          <select
            className="field mt-1.5"
            value={filterClassId}
            onChange={(event) => {
              setFilterClassId(event.target.value);
              setFilterSectionId("");
            }}
            disabled={sections.isLoading || classOptions.length === 0}
            aria-label="Filter timetable by class"
          >
            <option value="">All classes</option>
            {classOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold">
          Section
          <select
            className="field mt-1.5"
            value={filterSectionId}
            onChange={(event) => setFilterSectionId(event.target.value)}
            disabled={!filterClassId || sections.isLoading}
            aria-label="Filter timetable by section"
          >
            <option value="">All sections in class</option>
            {sectionOptions.map((section) => (
              <option key={section.id} value={section.id}>{section.name}</option>
            ))}
          </select>
        </label>
        <button
          className="btn btn-muted min-h-10"
          type="button"
          onClick={() => {
            setFilterClassId("");
            setFilterSectionId("");
          }}
          disabled={!filterClassId && !filterSectionId}
        >
          Clear filters
        </button>
      </section>}

      {timetable.isLoading ? (
        <div className="skeleton h-40" aria-label="Loading timetable" />
      ) : timetable.isError ? (
        <div className="surface p-5 text-sm text-[hsl(var(--destructive))]" role="alert">
          {readableError(timetable.error)}
        </div>
      ) : isStudent ? (
        filteredSlots.length === 0 ? (
          <div className="surface flex flex-col items-center p-8 text-center sm:p-10">
            <CalendarDays className="mb-3 text-[hsl(var(--primary))]" size={24} aria-hidden="true" />
            <h2 className="display m-0 text-lg font-bold">Your timetable isn’t available yet</h2>
            <p className="mb-0 mt-2 max-w-md text-sm leading-6 text-[hsl(var(--muted-foreground))]">
              Your school’s timetable will appear here when it has been added.
            </p>
          </div>
        ) : (
          <StudentWeeklyTimetable slots={filteredSlots} sectionLabel={studentSectionLabel} />
        )
      ) : filteredSlots.length === 0 ? (
        <div className="surface p-8 text-center text-sm text-[hsl(var(--muted-foreground))]">
          {filterClassId || filterSectionId
            ? "No timetable slots match these filters."
            : "No timetable slots are available for your account yet."}
        </div>
      ) : (
        <div className="surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left">
              <thead className="bg-[hsl(var(--muted))] text-[10px] uppercase tracking-[.12em] text-[hsl(var(--muted-foreground))]">
                <tr>
                  <th className="px-4 py-3">Day & time</th>
                  <th className="px-4 py-3">Class</th>
                  <th className="px-4 py-3">Subject</th>
                  <th className="px-4 py-3">Teacher</th>
                  <th className="px-4 py-3">Room</th>
                  {canManage && <th className="px-4 py-3">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filteredSlots.map((slot) => (
                  <tr key={slot.id} className="border-t border-[hsl(var(--border))]">
                    <td className="px-4 py-3 text-xs font-semibold">{weekdays[slot.weekday]} · {slot.startTime}–{slot.endTime}</td>
                    <td className="px-4 py-3 text-xs">{sectionLabels.get(slot.sectionId) ?? slot.sectionName}</td>
                    <td className="px-4 py-3 text-xs">{slot.subjectName}</td>
                    <td className="px-4 py-3 text-xs">{slot.teacherName}</td>
                    <td className="px-4 py-3 text-xs">{slot.room || "—"}</td>
                    {canManage && (
                      <td className="px-4 py-3">
                        <button
                          className="btn btn-muted min-h-8 px-2 text-[11px]"
                          aria-label={`Delete ${slot.subjectName} timetable slot`}
                          disabled={remove.isPending}
                          onClick={() => {
                            if (window.confirm(`Remove the ${slot.subjectName} slot for ${weekdays[slot.weekday]}?`)) {
                              remove.mutate({ slotId: slot.id });
                            }
                          }}
                        >
                          <Trash2 size={14} />Remove
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {remove.isError && <p role="alert" className="p-3 text-xs text-[hsl(var(--destructive))]">{readableError(remove.error)}</p>}
        </div>
      )}
    </div>
  );
}

type StudentTimetableSlot = {
  id: string;
  weekday: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  teacherName: string;
  room: string | null;
};

// Colours cycle through the school palette so neighbouring periods read apart.
const periodTones = [
  { badge: "bg-[hsl(var(--brand-mint))] text-[hsl(var(--brand-mint-ink))]", bar: "border-[hsl(var(--brand-mint-ink))]", avatar: "bg-[hsl(var(--brand-mint))] text-[hsl(var(--brand-mint-ink))]" },
  { badge: "bg-[hsl(var(--brand-accent))] text-[hsl(var(--brand-forest))]", bar: "border-[hsl(var(--brand-accent))]", avatar: "bg-[hsl(var(--accent)/.2)] text-[hsl(var(--foreground))]" },
  { badge: "bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]", bar: "border-[hsl(var(--primary))]", avatar: "bg-[hsl(var(--secondary))] text-[hsl(var(--primary))]" },
  { badge: "bg-[hsl(var(--status-good))] text-white", bar: "border-[hsl(var(--status-good))]", avatar: "bg-[hsl(var(--status-good-bg))] text-[hsl(var(--brand-mint-ink))]" },
  { badge: "bg-[hsl(var(--board-green))] text-white", bar: "border-[hsl(var(--board-green))]", avatar: "bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]" },
];

const shortWeekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function kolkataWeekday(): number {
  return weekdays.indexOf(
    new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "Asia/Kolkata" }).format(new Date()),
  );
}

function teacherInitials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? "").join("").toUpperCase() || "T";
}

function formatPeriodTime(value: string): string {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return value;
  const hour = hours % 12 || 12;
  return `${hour}:${String(minutes).padStart(2, "0")} ${hours >= 12 ? "PM" : "AM"}`;
}

// One day at a time: a header card, a row of day tabs (today marked) and the
// periods of the chosen day as a numbered list.
function StudentWeeklyTimetable({ slots, sectionLabel }: { slots: StudentTimetableSlot[]; sectionLabel: string }) {
  const schedule = weekdays
    .map((day, weekday) => ({
      day,
      weekday,
      lessons: slots.filter(slot => slot.weekday === weekday).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    }))
    .filter(item => item.lessons.length > 0);

  const today = kolkataWeekday();
  const [selected, setSelected] = useState(() => {
    const todaysSchedule = schedule.find(item => item.weekday === today);
    return (todaysSchedule ?? schedule[0])?.weekday ?? 1;
  });
  const active = schedule.find(item => item.weekday === selected) ?? schedule[0];

  if (!active) return null;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4" data-testid="student-weekly-timetable">
      <section
        className="relative overflow-hidden rounded-[22px] bg-[hsl(var(--brand-forest))] p-5 text-[hsl(var(--brand-inverse))] shadow-sm"
        aria-label="Class time table"
      >
        <div className="pointer-events-none absolute -right-5 -top-5 grid h-28 w-28 place-items-center rounded-full border border-white/15">
          <Clock3 size={40} strokeWidth={1.6} className="text-white/30" />
        </div>
        <div className="relative">
          <h2 className="display m-0 text-[22px] font-extrabold leading-tight tracking-[-.02em] sm:text-[26px]">Class time table</h2>
          <p className="mb-0 mt-1 text-[12px] font-semibold text-white/75">
            {[sectionLabel, `${schedule.length}-day week`].filter(Boolean).join(" · ")}
          </p>
          <span className="mt-3 inline-flex rounded-full bg-white/20 px-3.5 py-1.5 text-[12px] font-extrabold">
            {active.lessons.length} {active.lessons.length === 1 ? "period" : "periods"} on {active.day}
          </span>
        </div>
      </section>

      <div className="flex gap-2" role="tablist" aria-label="School day">
        {schedule.map(({ day, weekday, lessons }) => {
          const isSelected = weekday === active.weekday;
          const isToday = weekday === today;
          return (
            <button
              key={weekday}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-label={`${day}: ${lessons.length} lessons${isToday ? ", today" : ""}`}
              onClick={() => setSelected(weekday)}
              className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl border px-1 py-2 text-[13px] font-bold transition active:scale-95 ${isSelected ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))] text-[hsl(var(--primary-foreground))]" : "border-[hsl(var(--border))] bg-[hsl(var(--card))] text-[hsl(var(--muted-foreground))]"}`}
            >
              {shortWeekdays[weekday]}
              <span className={`text-[9px] font-extrabold tracking-wide ${isToday ? (isSelected ? "text-[hsl(var(--brand-accent))]" : "text-[hsl(var(--primary))]") : "text-transparent"}`}>
                Today
              </span>
            </button>
          );
        })}
      </div>

      <ol className="m-0 list-none space-y-2.5 p-0" aria-label={`Periods on ${active.day}`}>
        {active.lessons.map((slot, index) => {
          const tone = periodTones[index % periodTones.length];
          return (
            <li key={slot.id} className="flex items-center gap-3">
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[13px] font-extrabold tabular-nums ${tone.badge}`}>
                {index + 1}
              </span>
              <div className={`flex min-w-0 flex-1 items-center gap-3 rounded-[18px] border border-l-4 border-[hsl(var(--border))] bg-[hsl(var(--card))] py-2.5 pl-3.5 pr-3 shadow-sm ${tone.bar}`}>
                <div className="min-w-0 flex-1">
                  <p className="m-0 truncate text-[15px] font-extrabold tracking-tight">{slot.subjectName}</p>
                  <p className="mb-0 mt-0.5 flex items-center gap-1 text-[12px] font-medium text-[hsl(var(--muted-foreground))]">
                    <UserRound size={13} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{slot.teacherName}</span>
                  </p>
                  <p className="mb-0 mt-0.5 text-[11px] font-semibold tabular-nums text-[hsl(var(--muted-foreground))]">
                    {formatPeriodTime(slot.startTime)} – {formatPeriodTime(slot.endTime)}{slot.room ? ` · ${slot.room}` : ""}
                  </p>
                </div>
                <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-[14px] font-extrabold ${tone.avatar}`} aria-hidden="true">
                  {teacherInitials(slot.teacherName)}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
