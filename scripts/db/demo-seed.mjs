// Demo seed: fills Grade 1 sections with a realistic month of attendance,
// a term-fee cycle (some paid, some partial, some overdue) and a few school
// announcements, so dashboards look alive during a sales demo.
//
// Run from the repo root, against the LOCAL app:
//   node --env-file=.env scripts/db/demo-seed.mjs --email admin@gmail.com --password 123456789012
// Or against the live app:
//   node scripts/db/demo-seed.mjs --email ... --password ... --base https://<app>.vercel.app/api
//
// Run it ONCE per term. Running it again creates another fee cycle, and
// re-marking attendance for the same dates overwrites the register.
import { createClient } from "@supabase/supabase-js";

function arg(name, fallback) {
  const flag = process.argv.find(a => a === `--${name}`);
  if (flag) return process.argv[process.argv.indexOf(flag) + 1];
  const inline = process.argv.find(a => a.startsWith(`--${name}=`));
  return inline ? inline.split("=").slice(1).join("=") : fallback;
}

const BASE = arg("base", "http://localhost:19557/api");
const EMAIL = arg("email");
const PASSWORD = arg("password");
const SECTIONS = arg("sections", "A").split(",").map(s => s.trim().toUpperCase());
const DAYS = Number(arg("days", 15));
const TERM_FEE = Number(arg("fee", 25000)); // rupees per student
const ACADEMIC_YEAR = arg("year", "2026-27");
if (!EMAIL || !PASSWORD) {
  console.error("Usage: node --env-file=.env scripts/db/demo-seed.mjs --email admin@gmail.com --password <password>");
  process.exit(2);
}

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
const { data, error } = await supabase.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
if (error || !data?.session) { console.error("Admin sign-in failed:", error?.message ?? "no session"); process.exit(1); }
const token = data.session.access_token;
const api = async (method, path, body) => {
  const response = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}: ${text.slice(0, 300)}`);
  return json;
};

// Deterministic pseudo-random so two runs on the same day look identical.
let seed = 42;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const dateKey = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

const today = new Date();
const sections = await api("GET", "/academic/sections");
const grade1 = sections.items.filter(s => s.className === "Grade 1" && SECTIONS.includes(s.name.toUpperCase()));
if (!grade1.length) throw new Error("No matching Grade 1 sections: " + sections.items.map(s => `${s.className}/${s.name}`).join(", "));

// ---- 1. Attendance: the last working days (weekdays only, up to yesterday).
const days = [];
let cursor = addDays(today, -1);
while (days.length < DAYS) {
  const weekday = cursor.getUTCDay();
  if (weekday !== 0 && weekday !== 6) days.push(dateKey(cursor));
  cursor = addDays(cursor, -1);
}
days.reverse();
let marksSent = 0;
for (const section of grade1) {
  const roster = await api("GET", `/academic/students?sectionId=${section.id}&limit=200`);
  const studentIds = roster.items.map(s => s.id);
  if (!studentIds.length) { console.log(`section ${section.name}: no students, skipping attendance`); continue; }
  for (const day of days) {
    const marks = studentIds.map(id => {
      const roll = rand();
      const status = roll < 0.92 ? "present" : roll < 0.96 ? "late" : "absent";
      return { studentId: id, status, remark: status === "absent" ? "Demo seed" : "" };
    });
    await api("PUT", "/school/attendance", { sectionId: section.id, date: day, marks });
    marksSent += marks.length;
  }
  console.log(`attendance: section ${section.name} — ${studentIds.length} students × ${days.length} days`);
}

// ---- 2. Fees: one term invoice per student, then varied payment history.
const dueDate = dateKey(addDays(today, -12)); // past due so "overdue" shows
for (const section of grade1) {
  const result = await api("POST", "/fees/invoices/generate", {
    sectionId: section.id,
    academicYear: ACADEMIC_YEAR,
    period: "Term 1",
    description: "Term 1 fee (demo)",
    amountPaise: TERM_FEE * 100,
    dueDate,
  });
  const created = result.items ?? [];
  let paid = 0, partial = 0, unpaid = 0;
  for (const invoice of created) {
    if (invoice.status !== "unpaid") continue;
    const balance = invoice.balancePaise ?? invoice.amountPaise ?? TERM_FEE * 100;
    const roll = rand();
    if (roll < 0.6) {
      await api("POST", `/fees/invoices/${invoice.id}/payments`, { amountPaise: balance, paymentMethod: roll < 0.3 ? "upi" : "cash", receivedOn: dateKey(addDays(today, -Math.floor(rand() * 20) - 1)) });
      paid += 1;
    } else if (roll < 0.78) {
      await api("POST", `/fees/invoices/${invoice.id}/payments`, { amountPaise: Math.round(balance * 0.4), paymentMethod: "cash", receivedOn: dateKey(addDays(today, -Math.floor(rand() * 15) - 1)) });
      partial += 1;
    } else {
      unpaid += 1;
    }
  }
  console.log(`fees: section ${section.name} — ${created.length} invoices (${paid} paid, ${partial} partial, ${unpaid} unpaid)`);
}

// ---- 3. A few school announcements.
const announcements = [
  { title: "Parent–Teacher Meeting this Saturday", body: "Class teachers will meet parents from 9:00 AM to 12:00 PM in the school hall. Please bring your ward's diary." },
  { title: "Annual Sports Day registrations open", body: "Students may register for track, kabaddi, and kho-kho events with their class teachers until Friday." },
  { title: "Term 1 fee receipts now available", body: "Fee receipts for Term 1 can be collected from the school office or downloaded from the Fees page." },
];
for (const a of announcements) {
  await api("POST", "/announcements", { ...a, audience: "school" });
}
console.log(`announcements: ${announcements.length} posted`);

console.log(`\nDemo seed complete — ${marksSent} attendance marks across ${grade1.length} section(s), fee cycle and announcements in place.`);
await supabase.auth.signOut();
