#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if [[ "${NODE_ENV:-development}" == "production" ]]; then
  echo "Refusing to run development migration script in production." >&2
  exit 1
fi

: "${MIGRATOR_DATABASE_URL:?MIGRATOR_DATABASE_URL is required}"

psql -d "$MIGRATOR_DATABASE_URL" -v ON_ERROR_STOP=1 -c \
  "CREATE TABLE IF NOT EXISTS public.schema_migrations (
     version text PRIMARY KEY,
     applied_at timestamptz NOT NULL DEFAULT now()
   )"

while IFS='|' read -r version migration; do
  [[ -z "$version" ]] && continue
  applied="$(psql -d "$MIGRATOR_DATABASE_URL" -tAc \
    "SELECT 1 FROM public.schema_migrations WHERE version = '$version'")"
  if [[ "$applied" == "1" ]]; then
    echo "Already applied: $version"
    continue
  fi
  psql -d "$MIGRATOR_DATABASE_URL" --single-transaction -v ON_ERROR_STOP=1 -f "$migration"
  psql -d "$MIGRATOR_DATABASE_URL" -v ON_ERROR_STOP=1 -c \
    "INSERT INTO public.schema_migrations (version) VALUES ('$version') ON CONFLICT (version) DO NOTHING"
  echo "Applied: $version"
done <<'MIGRATIONS'
identity:001|services/identity/migrations/001_identity.sql
identity:002|services/identity/migrations/002_identity_org_fk.sql
identity:003|services/identity/migrations/003_guardian_privacy_flags.sql
identity:004|services/identity/migrations/004_student_profiles.sql
identity:005|services/identity/migrations/005_auth_sessions.sql
identity:006|services/identity/migrations/006_supabase_auth.sql
identity:007|services/identity/migrations/007_campus_profile_rpc.sql
identity:008|services/identity/migrations/008_records.sql
identity:009|services/identity/migrations/009_payroll.sql
identity:010|services/identity/migrations/010_staff_categories.sql
academic:001|services/academic/migrations/001_academic.sql
academic:002|services/academic/migrations/002_consents.sql
academic:003|services/academic/migrations/003_subjects.sql
academic:004|services/academic/migrations/004_section_capacity_timetable.sql
academic:005|services/academic/migrations/005_guardian_consent_reviews.sql
academic:006|services/academic/migrations/006_enrollment_transitions.sql
academic:007|services/academic/migrations/007_graduation_reason.sql
academic:008|services/academic/migrations/008_class_section_archive.sql
academic:009|services/academic/migrations/009_section_subjects.sql
academic:010|services/academic/migrations/010_withdrawn_reason.sql
school:001|services/school/migrations/001_attendance.sql
school:002|services/school/migrations/002_announcements.sql
school:003|services/school/migrations/003_calendar_events.sql
school:004|services/school/migrations/004_school_highlights.sql
school:005|services/school/migrations/005_stored_files.sql
live:001|services/live/migrations/001_live.sql
board:001|services/board/migrations/001_board.sql
board:002|services/board/migrations/002_realtime.sql
live:002|services/live/migrations/002_classroom.sql
live:003|services/live/migrations/003_mic_permissions.sql
learning:001|services/learning/migrations/001_learning.sql
learning:002|services/learning/migrations/002_report_cards.sql
learning:003|services/learning/migrations/003_syllabus.sql
fees:001|services/fees/migrations/001_fees.sql
fees:002|services/fees/migrations/002_fee_concessions.sql
fees:003|services/fees/migrations/003_partial_manual_payments.sql
fees:004|services/fees/migrations/004_concession_attachments.sql
academic:011|services/academic/migrations/011_academic_years.sql
registry:001|services/registry/migrations/001_admissions.sql
registry:002|services/registry/migrations/002_admission_followup_history.sql
identity:011|services/identity/migrations/011_student_photo.sql
MIGRATIONS
school:006|services/school/migrations/006_certificate_log.sql
