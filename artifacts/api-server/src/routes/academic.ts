import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import type { PoolClient } from "pg";
import {
  CreateClassBody,
  CreateStudentAdmissionsBody,
  CreateEnrollmentBody,
  CreateSectionBody,
  DeleteStudentPhotoParams,
  GetAvailableStudentsQueryParams,
  GetGuardianLinksQueryParams,
  GetStudentEnrollmentHistoryParams,
  GetStudentPhotoParams,
  GetStudentProfileParams,
  GetStudentsQueryParams,
  GraduateStudentEnrollmentBody,
  RestoreStudentEnrollmentBody,
  GrantConsentBody,
  RevokeConsentParams,
  UpdateGuardianLinkFlagsBody,
  UpdateGuardianLinkFlagsParams,
  UpdateEnrollmentYearBody,
  UpdateEnrollmentYearParams,
  UpdateSectionBody,
  UpdateSectionParams,
  UpdateStudentPhotoBody,
  UpdateStudentPhotoParams,
  UpdateStudentProfileBody,
  UpdateStudentProfileParams,
  WithdrawStudentEnrollmentBody,
  PreviewStudentAdmissionsBody,
  PromoteStudentsBody,
  TransferStudentEnrollmentBody,
  PreviewEnrollmentTransferBody,
  CommitEnrollmentTransferBody,
  PreviewEnrollmentPromotionBody,
  CommitEnrollmentPromotionBody,
  RemoveClassParams,
  RemoveSectionParams,
  SetClassActivityBody,
  SetClassActivityParams,
  CreateAcademicYearBody,
  SetCurrentAcademicYearParams,
  SetSectionActivityBody,
  SetSectionActivityParams,
} from "@workspace/api-zod";
import { withOrg } from "@workspace/db";
import { createRouteRegistrar } from "../lib/fastify-routes";
import { requireAuth, type CampusRole } from "../lib/auth";
import {
  adminCreateUser,
  adminDeleteUser,
  SupabaseUserExistsError,
} from "../lib/supabase-admin";
import { canManageAcademicSetup, sectionHasCapacity } from "../lib/academic-scheduling-policy";
import { generateTemporaryPassword } from "../lib/identity-security";
import { findAdmissionNameMatches } from "../lib/student-admission-policy";
import { hasForeignKeyReferences } from "../lib/foreign-key-usage";
import { addDefaultSectionSubjects } from "../lib/section-subjects";
import {
  normalizeStoredHighlightPhoto,
  parseHighlightPhotoDataUrl,
} from "../lib/highlight-photo.ts";
import { deleteFile, readFile, storeFile } from "../lib/object-store";

const routes: FastifyPluginAsync = async (fastify) => {
const router = createRouteRegistrar(fastify);

const adminRoles: CampusRole[] = ["super_admin", "org_admin", "campus_admin"];
const teachingRoles: CampusRole[] = ["teacher", "class_teacher", "hod"];
type ConsentPurpose = "live_view" | "recording" | "photo" | "data_processing";

router.get("/academic/years", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));

  try {
    const result = await withOrg(user.orgId, (client) =>
      client.query<{
        id: string;
        academic_year: string;
        status: "planned" | "current" | "completed";
        created_at: Date;
      }>(
        `SELECT id, academic_year, status, created_at
           FROM academic.academic_years
          WHERE org_id = $1
          ORDER BY CASE status WHEN 'current' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END,
                   academic_year DESC`,
        [user.orgId],
      ),
    );
    res.json({
      items: result.rows.map((row) => ({
        id: row.id,
        academicYear: row.academic_year,
        status: row.status,
        createdAt: row.created_at,
      })),
      total: result.rowCount ?? 0,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/years", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Administrator role required."));
  }
  const body = CreateAcademicYearBody.safeParse(req.body);
  if (!body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Enter an academic year label between 4 and 24 characters."));
  }
  const academicYear = body.data.academicYear.trim();
  if (academicYear.length < 4 || academicYear.length > 24) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Enter an academic year label between 4 and 24 characters."));
  }

  try {
    const result = await withOrg(user.orgId, (client) =>
      client.query<{
        id: string;
        academic_year: string;
        status: "planned" | "current" | "completed";
        created_at: Date;
      }>(
        `INSERT INTO academic.academic_years (org_id, academic_year, created_by)
         VALUES ($1, $2, $3)
         RETURNING id, academic_year, status, created_at`,
        [user.orgId, academicYear, user.id],
      ),
    );
    const row = result.rows[0]!;
    res.status(201).json({
      id: row.id,
      academicYear: row.academic_year,
      status: row.status,
      createdAt: row.created_at,
    });
  } catch (error: any) {
    if (error?.code === "23505") {
      return void res.status(409).json(errorBody("CONFLICT", "That academic year has already been added."));
    }
    next(error);
  }
});

router.patch("/academic/years/:yearId/current", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Administrator role required."));
  }
  const params = SetCurrentAcademicYearParams.safeParse(req.params);
  if (!params.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Choose a valid academic year."));
  }

  try {
    const result = await withOrg(user.orgId, async (client) => {
      await client.query("SELECT id FROM identity.organizations WHERE id = $1 FOR UPDATE", [user.orgId]);
      const target = await client.query<{ id: string }>(
        "SELECT id FROM academic.academic_years WHERE org_id = $1 AND id = $2 FOR UPDATE",
        [user.orgId, params.data.yearId],
      );
      if (!target.rowCount) return null;

      await client.query(
        `UPDATE academic.academic_years
            SET status = 'completed', updated_at = now()
          WHERE org_id = $1 AND status = 'current' AND id <> $2`,
        [user.orgId, params.data.yearId],
      );
      const updated = await client.query<{
        id: string;
        academic_year: string;
        status: "planned" | "current" | "completed";
        created_at: Date;
      }>(
        `UPDATE academic.academic_years
            SET status = 'current', updated_at = now()
          WHERE org_id = $1 AND id = $2
          RETURNING id, academic_year, status, created_at`,
        [user.orgId, params.data.yearId],
      );
      return updated.rows[0] ?? null;
    });
    if (!result) return void res.status(404).json(errorBody("NOT_FOUND", "Academic year not found."));
    res.json({
      id: result.id,
      academicYear: result.academic_year,
      status: result.status,
      createdAt: result.created_at,
    });
  } catch (error) {
    next(error);
  }
});

type AdmissionInputRow = {
  name: string;
  email: string;
  admissionNo: string;
  dateOfBirth?: string | Date;
  gender?: string;
  phone?: string;
  address?: string;
  bloodGroup?: string;
  guardianName?: string;
  guardianEmail?: string;
  guardianPhone?: string;
  guardianRelationship?: string;
};
type AdmissionRowError = { row: number; field: string; message: string };

async function inspectAdmissions(
  client: PoolClient,
  orgId: string,
  sectionId: string,
  academicYear: string,
  rows: AdmissionInputRow[],
  lockSection: boolean,
) {
  const sectionResult = await client.query<{ id: string; name: string; capacity: number | null }>(
    `SELECT id, name, capacity
       FROM academic.sections
      WHERE org_id = $1 AND id = $2${lockSection ? " FOR UPDATE" : ""}`,
    [orgId, sectionId],
  );
  const section = sectionResult.rows[0];
  if (!section) return null;

  const errors: AdmissionRowError[] = [];
  const items = rows.map((row, index) => ({
    row: index + 1,
    name: row.name.trim(),
    email: row.email.trim().toLowerCase(),
    admissionNo: row.admissionNo.trim().toUpperCase(),
    dateOfBirth: row.dateOfBirth instanceof Date
      ? row.dateOfBirth.toISOString().slice(0, 10)
      : row.dateOfBirth?.trim() || null,
    gender: row.gender?.trim() || null,
    phone: row.phone?.trim() || null,
    address: row.address?.trim() || null,
    bloodGroup: row.bloodGroup?.trim() || null,
    guardianName: row.guardianName?.trim() || null,
    guardianEmail: row.guardianEmail?.trim().toLowerCase() || null,
    guardianPhone: row.guardianPhone?.trim() || null,
    guardianRelationship: row.guardianRelationship?.trim() || null,
  }));
  const seenEmails = new Set<string>();
  const seenAdmissionNumbers = new Set<string>();
  for (const item of items) {
    if (!item.name) errors.push({ row: item.row, field: "name", message: "Student name is required." });
    if (!item.email) errors.push({ row: item.row, field: "email", message: "Email is required." });
    if (!item.admissionNo) errors.push({ row: item.row, field: "admissionNo", message: "Admission number is required." });
    if (item.dateOfBirth) {
      const parsedDate = new Date(`${item.dateOfBirth}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(item.dateOfBirth)
        || Number.isNaN(parsedDate.getTime())
        || parsedDate.toISOString().slice(0, 10) !== item.dateOfBirth) {
        errors.push({ row: item.row, field: "dateOfBirth", message: "Use a valid date in YYYY-MM-DD format." });
      }
    }
    if (item.guardianEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.guardianEmail)) {
      errors.push({ row: item.row, field: "guardianEmail", message: "Provide a valid guardian email address." });
    }
    const hasGuardianContact = !!(item.guardianName || item.guardianEmail || item.guardianPhone || item.guardianRelationship);
    if (hasGuardianContact && !item.guardianName) {
      errors.push({ row: item.row, field: "guardianName", message: "Guardian name is required when providing guardian contact details." });
    }
    if (hasGuardianContact && !item.guardianEmail && !item.guardianPhone) {
      errors.push({ row: item.row, field: "guardianPhone", message: "Provide a guardian email or phone number." });
    }
    if (seenEmails.has(item.email)) errors.push({ row: item.row, field: "email", message: "Email is repeated in this batch." });
    if (seenAdmissionNumbers.has(item.admissionNo)) {
      errors.push({ row: item.row, field: "admissionNo", message: "Admission number is repeated in this batch." });
    }
    seenEmails.add(item.email);
    seenAdmissionNumbers.add(item.admissionNo);
  }

  const emails = [...new Set(items.map((item) => item.email).filter(Boolean))];
  const admissionNumbers = [...new Set(items.map((item) => item.admissionNo).filter(Boolean))];
  if (emails.length) {
    const existingUsers = await client.query<{ email: string }>(
      `SELECT lower(email) AS email
         FROM identity.users
        WHERE org_id = $1 AND lower(email) = ANY($2::text[])`,
      [orgId, emails],
    );
    const existingEmails = new Set(existingUsers.rows.map((item) => item.email));
    for (const item of items) {
      if (existingEmails.has(item.email)) {
        errors.push({ row: item.row, field: "email", message: "An account already uses this email." });
      }
    }
  }
  if (admissionNumbers.length) {
    const existingAdmissions = await client.query<{ admission_no: string }>(
      `SELECT upper(admission_no) AS admission_no
         FROM academic.enrollments
        WHERE org_id = $1 AND academic_year = $2
          AND upper(admission_no) = ANY($3::text[])`,
      [orgId, academicYear, admissionNumbers],
    );
    const existingNumbers = new Set(existingAdmissions.rows.map((item) => item.admission_no));
    for (const item of items) {
      if (existingNumbers.has(item.admissionNo)) {
        errors.push({ row: item.row, field: "admissionNo", message: "This admission number is already used for the academic year." });
      }
    }
  }

  const normalizedNames = [...new Set(items.map((item) => item.name.trim().replace(/\s+/g, " ").toLowerCase()).filter(Boolean))];
  const existingNames = normalizedNames.length
    ? await client.query<{
      name: string;
      admission_no: string | null;
      class_name: string | null;
      section_name: string | null;
      academic_year: string | null;
    }>(
      `SELECT student.name, enrollment.admission_no, enrollment.class_name,
              enrollment.section_name, enrollment.academic_year
         FROM identity.users student
         LEFT JOIN LATERAL (
           SELECT e.admission_no, e.academic_year, school_class.name AS class_name,
                  section.name AS section_name
             FROM academic.enrollments e
             JOIN academic.sections section
               ON section.org_id = e.org_id AND section.id = e.section_id
             JOIN academic.classes school_class
               ON school_class.org_id = section.org_id AND school_class.id = section.class_id
            WHERE e.org_id = student.org_id AND e.student_user_id = student.id
            ORDER BY (e.status = 'active') DESC, e.academic_year DESC, e.created_at DESC, e.id DESC
            LIMIT 1
         ) enrollment ON true
        WHERE student.org_id = $1
          AND EXISTS (
            SELECT 1 FROM identity.user_roles role
             WHERE role.org_id = student.org_id AND role.user_id = student.id AND role.role = 'student'
          )
          AND regexp_replace(lower(btrim(student.name)), '[[:space:]]+', ' ', 'g') = ANY($2::text[])
        ORDER BY student.name, student.id`,
      [orgId, normalizedNames],
    )
    : { rows: [] as Array<{
      name: string;
      admission_no: string | null;
      class_name: string | null;
      section_name: string | null;
      academic_year: string | null;
    }> };
  const nameMatches = findAdmissionNameMatches(
    items.map((item) => ({ row: item.row, name: item.name })),
    existingNames.rows.map((student) => ({
      name: student.name,
      admissionNo: student.admission_no,
      className: student.class_name,
      sectionName: student.section_name,
      academicYear: student.academic_year,
    })),
  );

  const occupancy = await client.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count
       FROM academic.enrollments
      WHERE org_id = $1 AND section_id = $2 AND status = 'active'`,
    [orgId, section.id],
  );
  const activeEnrollmentCount = occupancy.rows[0]?.count ?? 0;
  const seatsAvailable = section.capacity == null ? null : Math.max(0, section.capacity - activeEnrollmentCount);
  if (seatsAvailable != null && items.length > seatsAvailable) {
    for (const item of items.slice(seatsAvailable)) {
      errors.push({ row: item.row, field: "sectionId", message: `Only ${seatsAvailable} seat(s) are currently available.` });
    }
  }

  return {
    section,
    activeEnrollmentCount,
    seatsAvailable,
    items,
    errors,
    nameMatches,
    valid: errors.length === 0,
  };
}

async function generateAdmissionPasswords(rows: AdmissionInputRow[]) {
  return rows.map((row) => ({ ...row, temporaryPassword: generateTemporaryPassword() }));
}
const unavailableConsentPurposes = new Set<ConsentPurpose>(["recording", "photo"]);

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

async function compensateSupabaseUsers(userIds: string[]) {
  await Promise.all(userIds.map((id) => adminDeleteUser(id).catch(() => undefined)));
}

type EnrollmentMoveInput =
  | { kind: "transfer"; studentId: string; sourceAcademicYear: string; targetSectionId: string; targetAcademicYear: string }
  | { kind: "promotion"; sourceClassId: string; sourceAcademicYear: string; targetAcademicYear: string; sectionMap: { sourceSectionId: string; targetSectionId: string }[] };

type EnrollmentMoveItem = {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  admissionNo: string;
  sourceSectionId: string;
  sourceSectionName: string;
  targetSectionId: string;
  targetSectionName: string;
  sourceAcademicYear: string;
  targetAcademicYear: string;
  eligible: boolean;
  conflicts: string[];
};

async function inspectEnrollmentMove(client: PoolClient, orgId: string, input: EnrollmentMoveInput, lock = false) {
  let sourceClassId: string | null = null;
  let sourceGrade: number | null = null;
  if (input.kind === "promotion") {
    const source = await client.query<{ id: string; grade_level: number }>(
      `SELECT id, grade_level FROM academic.classes WHERE org_id = $1 AND id = $2`,
      [orgId, input.sourceClassId],
    );
    if (!source.rows[0]) return { kind: "source_not_found" as const };
    sourceClassId = source.rows[0].id;
    sourceGrade = source.rows[0].grade_level;
  }

  const candidatesResult = input.kind === "transfer"
    ? await client.query<{
      enrollment_id: string; student_id: string; student_name: string; admission_no: string;
      source_section_id: string; source_section_name: string;
    }>(
      `SELECT e.id AS enrollment_id, u.id AS student_id, u.name AS student_name, e.admission_no,
              s.id AS source_section_id, s.name AS source_section_name
         FROM academic.enrollments e
         JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
         JOIN identity.users u ON u.org_id = e.org_id AND u.id = e.student_user_id
        WHERE e.org_id = $1 AND e.student_user_id = $2 AND e.academic_year = $3
          AND e.status = 'active'
        ${lock ? "FOR UPDATE OF e" : ""}`,
      [orgId, input.studentId, input.sourceAcademicYear],
    )
    : await client.query<{
      enrollment_id: string; student_id: string; student_name: string; admission_no: string;
      source_section_id: string; source_section_name: string;
    }>(
      `SELECT e.id AS enrollment_id, u.id AS student_id, u.name AS student_name, e.admission_no,
              s.id AS source_section_id, s.name AS source_section_name
         FROM academic.enrollments e
         JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
         JOIN identity.users u ON u.org_id = e.org_id AND u.id = e.student_user_id
        WHERE e.org_id = $1 AND s.class_id = $2 AND e.academic_year = $3
          AND e.status = 'active'
        ORDER BY s.name, u.name
        ${lock ? "FOR UPDATE OF e" : ""}`,
      [orgId, sourceClassId, input.sourceAcademicYear],
    );

  if (input.kind === "transfer" && !candidatesResult.rows.length) return { kind: "student_not_found" as const };
  if (input.kind === "promotion" && input.targetAcademicYear === input.sourceAcademicYear) {
    return { kind: "invalid_year" as const };
  }
  const sourceSectionIds = [...new Set(candidatesResult.rows.map((candidate) => candidate.source_section_id))];
  const mapping = input.kind === "transfer"
    ? new Map([[sourceSectionIds[0] ?? "", input.targetSectionId]])
    : new Map(input.sectionMap.map((entry) => [entry.sourceSectionId, entry.targetSectionId]));
  const targetIds = [...new Set(mapping.values())];
  const targets = targetIds.length
    ? await client.query<{ id: string; name: string; class_id: string; capacity: number | null; grade_level: number }>(
      `SELECT s.id, s.name, s.class_id, s.capacity, c.grade_level
         FROM academic.sections s
         JOIN academic.classes c ON c.org_id = s.org_id AND c.id = s.class_id
        WHERE s.org_id = $1 AND s.id = ANY($2::uuid[])
        ORDER BY s.id${lock ? " FOR UPDATE OF s" : ""}`,
      [orgId, targetIds],
    )
    : { rows: [] as { id: string; name: string; class_id: string; capacity: number | null; grade_level: number }[] };
  if (targets.rows.length !== targetIds.length) return { kind: "target_not_found" as const };
  const targetById = new Map(targets.rows.map((target) => [target.id, target]));
  const counts = new Map<string, number>();
  for (const targetId of targetIds) {
    const occupancy = await client.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM academic.enrollments
        WHERE org_id = $1 AND section_id = $2 AND status = 'active'`,
      [orgId, targetId],
    );
    counts.set(targetId, occupancy.rows[0]?.count ?? 0);
  }

  const items: EnrollmentMoveItem[] = [];
  for (const candidate of candidatesResult.rows) {
    const targetSectionId = mapping.get(candidate.source_section_id) ?? "";
    const target = targetById.get(targetSectionId);
    const conflicts: string[] = [];
    if (!target) conflicts.push("Choose a valid destination section for this student.");
    if (target && input.kind === "promotion" && target.grade_level <= (sourceGrade ?? target.grade_level)) {
      conflicts.push("Promotion destination must be a higher grade.");
    }
    if (target && target.id === candidate.source_section_id && input.targetAcademicYear === input.sourceAcademicYear) {
      conflicts.push("Student is already enrolled in this section for this year.");
    }
    if (target) {
      const duplicate = await client.query(
        `SELECT 1 FROM academic.enrollments
          WHERE org_id = $1 AND student_user_id = $2 AND academic_year = $3 AND status = 'active'
            AND id <> $4
          LIMIT 1`,
        [orgId, candidate.student_id, input.targetAcademicYear, candidate.enrollment_id],
      );
      if (duplicate.rowCount) conflicts.push("Student already has an active enrollment for the destination year.");
      const duplicateAdmission = await client.query(
        `SELECT 1 FROM academic.enrollments
          WHERE org_id = $1 AND admission_no = $2 AND academic_year = $3 AND status = 'active'
            AND id <> $4
          LIMIT 1`,
        [orgId, candidate.admission_no, input.targetAcademicYear, candidate.enrollment_id],
      );
      if (duplicateAdmission.rowCount) conflicts.push("Admission number is already active for the destination year.");
      const used = counts.get(target.id) ?? 0;
      if (target.capacity != null && used >= target.capacity) {
        conflicts.push(`Destination section capacity (${target.capacity}) would be exceeded.`);
      }
      if (!conflicts.length) counts.set(target.id, used + 1);
    }
    items.push({
      enrollmentId: candidate.enrollment_id,
      studentId: candidate.student_id,
      studentName: candidate.student_name,
      admissionNo: candidate.admission_no,
      sourceSectionId: candidate.source_section_id,
      sourceSectionName: candidate.source_section_name,
      targetSectionId,
      targetSectionName: target?.name ?? "Unavailable section",
      sourceAcademicYear: input.sourceAcademicYear,
      targetAcademicYear: input.targetAcademicYear,
      eligible: conflicts.length === 0,
      conflicts,
    });
  }
  return { kind: "ok" as const, items };
}

function movePreview(items: EnrollmentMoveItem[]) {
  return {
    total: items.length,
    eligibleCount: items.filter((item) => item.eligible).length,
    conflictCount: items.filter((item) => !item.eligible).length,
    items: items.map(({ enrollmentId: _enrollmentId, ...item }) => item),
  };
}

async function executeEnrollmentMove(client: PoolClient, orgId: string, input: EnrollmentMoveInput) {
  const inspection = await inspectEnrollmentMove(client, orgId, input, true);
  if (inspection.kind !== "ok") return inspection;
  const items: { studentId: string; studentName: string; succeeded: boolean; message: string; enrollmentId?: string }[] = [];
  for (const [index, item] of inspection.items.entries()) {
    if (!item.eligible) {
      items.push({ studentId: item.studentId, studentName: item.studentName, succeeded: false, message: item.conflicts.join(" ") });
      continue;
    }
    const savepoint = `move_student_${index}`;
    await client.query(`SAVEPOINT ${savepoint}`);
    try {
      await client.query(
        `UPDATE academic.enrollments
            SET status = 'disabled', ended_at = now(), ended_reason = $3
          WHERE org_id = $1 AND id = $2 AND status = 'active'`,
        [orgId, item.enrollmentId, input.kind === "transfer" ? "transferred" : "promoted"],
      );
      const created = await client.query<{ id: string }>(
        `INSERT INTO academic.enrollments (org_id, student_user_id, section_id, admission_no, academic_year)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [orgId, item.studentId, item.targetSectionId, item.admissionNo, item.targetAcademicYear],
      );
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      items.push({
        studentId: item.studentId,
        studentName: item.studentName,
        succeeded: true,
        message: "Enrollment moved successfully.",
        enrollmentId: created.rows[0]!.id,
      });
    } catch (error: any) {
      await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);
      items.push({
        studentId: item.studentId,
        studentName: item.studentName,
        succeeded: false,
        message: error?.code === "23505"
          ? "An active enrollment or admission number now conflicts. Review the student and try again."
          : "This enrollment could not be moved. Review the student and retry.",
      });
    }
  }
  return {
    kind: "ok" as const,
    succeeded: items.filter((item) => item.succeeded).length,
    failed: items.filter((item) => !item.succeeded).length,
    items,
  };
}

function roleFlags(roles: CampusRole[]) {
  return {
    isAdmin: roles.some((role) => adminRoles.includes(role)),
    isTeacher: roles.some((role) => teachingRoles.includes(role)),
    isStudent: roles.includes("student"),
    isParent: roles.includes("parent"),
  };
}

router.get("/academic/guardians", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!user.roles.some((role) => adminRoles.includes(role))) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Administrator role required."));
  }
  const parsed = GetGuardianLinksQueryParams.safeParse(req.query);
  if (!parsed.success) return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide valid guardian-list filters."));
  const { q, limit = 50, offset = 0 } = parsed.data;

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const count = await client.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
           FROM identity.guardian_links gl
           JOIN identity.users student
             ON student.org_id = gl.org_id AND student.id = gl.student_user_id
           JOIN identity.users guardian
             ON guardian.org_id = gl.org_id AND guardian.id = gl.guardian_user_id
          WHERE gl.org_id = $1
            AND ($2::text IS NULL OR student.name ILIKE '%' || $2 || '%'
              OR guardian.name ILIKE '%' || $2 || '%' OR guardian.email ILIKE '%' || $2 || '%')`,
        [user.orgId, q?.trim() || null],
      );
      const rows = await client.query<{
        student_id: string;
        student_name: string;
        guardian_id: string;
        guardian_name: string;
        guardian_email: string;
        relationship: string;
        can_view_live: boolean;
        can_pay_fees: boolean;
      }>(
        `SELECT gl.student_user_id AS student_id, student.name AS student_name,
                gl.guardian_user_id AS guardian_id, guardian.name AS guardian_name,
                guardian.email AS guardian_email, gl.relationship,
                gl.can_view_live, gl.can_pay_fees
           FROM identity.guardian_links gl
           JOIN identity.users student
             ON student.org_id = gl.org_id AND student.id = gl.student_user_id
           JOIN identity.users guardian
             ON guardian.org_id = gl.org_id AND guardian.id = gl.guardian_user_id
          WHERE gl.org_id = $1
            AND ($2::text IS NULL OR student.name ILIKE '%' || $2 || '%'
              OR guardian.name ILIKE '%' || $2 || '%' OR guardian.email ILIKE '%' || $2 || '%')
          ORDER BY student.name, guardian.name
          LIMIT $3 OFFSET $4`,
        [user.orgId, q?.trim() || null, limit, offset],
      );
      return {
        items: rows.rows.map((row) => ({
          studentId: row.student_id,
          studentName: row.student_name,
          guardianId: row.guardian_id,
          guardianName: row.guardian_name,
          guardianEmail: row.guardian_email,
          relationship: row.relationship,
          canViewLive: row.can_view_live,
          canPayFees: row.can_pay_fees,
        })),
        total: Number(count.rows[0]?.total ?? 0),
      };
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.patch("/academic/guardians/:studentId/:guardianId", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!user.roles.some((role) => adminRoles.includes(role))) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Administrator role required."));
  }
  const params = UpdateGuardianLinkFlagsParams.safeParse(req.params);
  const body = UpdateGuardianLinkFlagsBody.safeParse(req.body);
  if (!params.success || !body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide valid guardian-link flags."));
  }

  try {
    const link = await withOrg(user.orgId, async (client) => {
      const updated = await client.query(
        `UPDATE identity.guardian_links
            SET can_view_live = $4, can_pay_fees = $5
          WHERE org_id = $1 AND student_user_id = $2 AND guardian_user_id = $3`,
        [user.orgId, params.data.studentId, params.data.guardianId, body.data.canViewLive, body.data.canPayFees],
      );
      if ((updated.rowCount ?? 0) === 0) return null;
      const result = await client.query<{
        student_id: string;
        student_name: string;
        guardian_id: string;
        guardian_name: string;
        guardian_email: string;
        relationship: string;
        can_view_live: boolean;
        can_pay_fees: boolean;
      }>(
        `SELECT gl.student_user_id AS student_id, student.name AS student_name,
                gl.guardian_user_id AS guardian_id, guardian.name AS guardian_name,
                guardian.email AS guardian_email, gl.relationship,
                gl.can_view_live, gl.can_pay_fees
           FROM identity.guardian_links gl
           JOIN identity.users student
             ON student.org_id = gl.org_id AND student.id = gl.student_user_id
           JOIN identity.users guardian
             ON guardian.org_id = gl.org_id AND guardian.id = gl.guardian_user_id
          WHERE gl.org_id = $1 AND gl.student_user_id = $2 AND gl.guardian_user_id = $3`,
        [user.orgId, params.data.studentId, params.data.guardianId],
      );
      return result.rows[0] ?? null;
    });
    if (!link) return void res.status(404).json(errorBody("NOT_FOUND", "Guardian link not found."));
    res.json({
      studentId: link.student_id,
      studentName: link.student_name,
      guardianId: link.guardian_id,
      guardianName: link.guardian_name,
      guardianEmail: link.guardian_email,
      relationship: link.relationship,
      canViewLive: link.can_view_live,
      canPayFees: link.can_pay_fees,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/academic/classes", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  const flags = roleFlags(user.roles);
  const query = req.query as Record<string, unknown>;
  const includeArchived = query.includeArchived === true || query.includeArchived === "true";
  if (includeArchived && !flags.isAdmin) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can view archived classes."));
  }

  try {
    const result = await withOrg(user.orgId, (client) =>
      client.query(
        `SELECT c.id, c.name, c.grade_level,
                c.is_active,
                COUNT(DISTINCT s.id)::int AS section_count,
                COUNT(DISTINCT e.student_user_id)::int AS student_count
           FROM academic.classes c
           LEFT JOIN academic.sections s
             ON s.class_id = c.id AND s.org_id = c.org_id
            AND (NOT $2::boolean OR $7::boolean OR s.is_active = true)
           LEFT JOIN academic.enrollments e
             ON e.section_id = s.id AND e.org_id = c.org_id AND e.status = 'active'
          WHERE c.org_id = $1
             AND (NOT $2::boolean OR $7::boolean OR c.is_active = true)
            AND (
              $2::boolean
              OR ($3::boolean AND EXISTS (
                SELECT 1 FROM academic.section_teachers st
                 WHERE st.org_id = c.org_id AND st.section_id = s.id
                   AND st.teacher_user_id = $4
              ))
              OR ($3::boolean AND EXISTS (
                SELECT 1 FROM academic.teacher_assignments ta
                 WHERE ta.org_id = c.org_id AND ta.section_id = s.id
                   AND ta.teacher_user_id = $4
              ))
              OR ($5::boolean AND EXISTS (
                SELECT 1 FROM academic.enrollments mine
                 WHERE mine.org_id = c.org_id AND mine.section_id = s.id
                   AND mine.student_user_id = $4 AND mine.status = 'active'
              ))
              OR ($6::boolean AND EXISTS (
                SELECT 1 FROM identity.guardian_links gl
                JOIN academic.enrollments child
                  ON child.student_user_id = gl.student_user_id
                 AND child.org_id = gl.org_id AND child.section_id = s.id
                 WHERE gl.org_id = c.org_id AND gl.guardian_user_id = $4
                   AND child.status = 'active'
              ))
            )
          GROUP BY c.id
          ORDER BY c.grade_level, c.name`,
        [user.orgId, flags.isAdmin, flags.isTeacher, user.id, flags.isStudent, flags.isParent, includeArchived],
      ),
    );

    res.json({
      items: result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        gradeLevel: row.grade_level,
        sectionCount: row.section_count,
        studentCount: row.student_count,
        isActive: row.is_active,
      })),
      total: result.rowCount ?? result.rows.length,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/classes", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can create classes."));
  }
  const body = CreateClassBody.safeParse(req.body);
  if (!body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a class name, grade, and first section."));
  }
  const name = body.data.name.trim();
  const firstSectionName = body.data.firstSectionName.trim();
  if (!name || !firstSectionName) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Class and section names cannot be blank."));
  }

  try {
    const created = await withOrg(user.orgId, async (client) => {
      const classResult = await client.query<{ id: string }>(
        `INSERT INTO academic.classes (org_id, name, grade_level)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [user.orgId, name, body.data.gradeLevel],
      );
      const classId = classResult.rows[0]?.id;
      if (!classId) throw new Error("Class was not created.");
      await client.query(
        `INSERT INTO academic.sections (org_id, class_id, name)
         VALUES ($1, $2, $3)`,
        [user.orgId, classId, firstSectionName],
      );
      const firstSection = await client.query<{ id: string }>(
        "SELECT id FROM academic.sections WHERE org_id = $1 AND class_id = $2 AND name = $3",
        [user.orgId, classId, firstSectionName],
      );
      const firstSectionId = firstSection.rows[0]?.id;
      if (!firstSectionId) throw new Error("The class section was not created.");
      await addDefaultSectionSubjects(client, user.orgId, firstSectionId);
      return {
        id: classId,
        name,
        gradeLevel: body.data.gradeLevel,
        sectionCount: 1,
        studentCount: 0,
        isActive: true,
      };
    });
    res.status(201).json(created);
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      return void res.status(409).json(errorBody(
        "CONFLICT",
        "A class with that name already exists. Add a section to the existing class or choose a different name.",
      ));
    }
    next(error);
  }
});

router.patch("/academic/classes/:classId/status", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can manage classes."));
  }
  const params = SetClassActivityParams.safeParse(req.params);
  const body = SetClassActivityBody.safeParse(req.body);
  if (!params.success || !body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid class ID and activity state."));
  }

  try {
    const summary = await withOrg(user.orgId, async (client) => {
      const updated = await client.query(
        `UPDATE academic.classes
            SET is_active = $3
          WHERE org_id = $1 AND id = $2
          RETURNING id`,
        [user.orgId, params.data.classId, body.data.isActive],
      );
      if (!updated.rowCount) return null;
      const result = await client.query(
        `SELECT c.id, c.name, c.grade_level, c.is_active,
                COUNT(DISTINCT s.id)::int AS section_count,
                COUNT(DISTINCT e.student_user_id)::int AS student_count
           FROM academic.classes c
           LEFT JOIN academic.sections s ON s.org_id = c.org_id AND s.class_id = c.id
           LEFT JOIN academic.enrollments e
             ON e.org_id = c.org_id AND e.section_id = s.id AND e.status = 'active'
          WHERE c.org_id = $1 AND c.id = $2
          GROUP BY c.id`,
        [user.orgId, params.data.classId],
      );
      const row = result.rows[0];
      return {
        id: row.id,
        name: row.name,
        gradeLevel: row.grade_level,
        sectionCount: row.section_count,
        studentCount: row.student_count,
        isActive: row.is_active,
      };
    });
    if (!summary) return void res.status(404).json(errorBody("NOT_FOUND", "Class not found."));
    res.json(summary);
  } catch (error) {
    next(error);
  }
});

router.delete("/academic/classes/:classId", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can remove classes."));
  }
  const params = RemoveClassParams.safeParse(req.params);
  if (!params.success) return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid class ID."));

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const classResult = await client.query(
        "SELECT * FROM academic.classes WHERE org_id = $1 AND id = $2 FOR UPDATE",
        [user.orgId, params.data.classId],
      );
      const schoolClass = classResult.rows[0];
      if (!schoolClass) return null;

      const sectionResult = await client.query(
        "SELECT * FROM academic.sections WHERE org_id = $1 AND class_id = $2 ORDER BY id FOR UPDATE",
        [user.orgId, params.data.classId],
      );
      let hasRecords = false;
      for (const section of sectionResult.rows) {
        if (await hasForeignKeyReferences(client, "academic", "sections", section, ["academic.section_subjects"])) {
          hasRecords = true;
          break;
        }
      }
      if (!hasRecords) {
        hasRecords = await hasForeignKeyReferences(
          client,
          "academic",
          "classes",
          schoolClass,
          ["academic.sections"],
        );
      }

      if (hasRecords) {
        await client.query(
          "UPDATE academic.classes SET is_active = false WHERE org_id = $1 AND id = $2",
          [user.orgId, params.data.classId],
        );
        return { id: schoolClass.id, outcome: "archived" as const, isActive: false };
      }

      await client.query(
        "DELETE FROM academic.classes WHERE org_id = $1 AND id = $2",
        [user.orgId, params.data.classId],
      );
      return { id: schoolClass.id, outcome: "deleted" as const, isActive: false };
    });
    if (!result) return void res.status(404).json(errorBody("NOT_FOUND", "Class not found."));
    res.json(result);
  } catch (error: any) {
    if (error?.code === "23503") {
      return void res.status(409).json(errorBody("CONFLICT", "Related records changed during removal. Nothing was deleted; try again to archive it."));
    }
    next(error);
  }
});

router.get("/academic/sections", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  const query = req.query as Record<string, unknown>;
  const classId = typeof query.classId === "string" ? query.classId : null;
  const includeArchived = query.includeArchived === true || query.includeArchived === "true";
  if (classId && !/^[0-9a-f-]{36}$/i.test(classId)) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "classId must be a UUID."));
  }
  const flags = roleFlags(user.roles);
  if (includeArchived && !flags.isAdmin) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can view archived sections."));
  }

  try {
    const result = await withOrg(user.orgId, (client) =>
      client.query(
        `SELECT s.id, s.class_id, c.name AS class_name, c.is_active AS class_is_active,
                s.name, s.capacity, s.is_active,
                COUNT(DISTINCT e.student_user_id)::int AS student_count
           FROM academic.sections s
           JOIN academic.classes c
             ON c.id = s.class_id AND c.org_id = s.org_id
           LEFT JOIN academic.enrollments e
             ON e.section_id = s.id AND e.org_id = s.org_id AND e.status = 'active'
          WHERE s.org_id = $1
            AND ($2::uuid IS NULL OR s.class_id = $2)
             AND (NOT $3::boolean OR $8::boolean OR (s.is_active = true AND c.is_active = true))
            AND (
              $3::boolean
              OR ($4::boolean AND EXISTS (
                SELECT 1 FROM academic.section_teachers st
                 WHERE st.org_id = s.org_id AND st.section_id = s.id
                   AND st.teacher_user_id = $5
              ))
              OR ($4::boolean AND EXISTS (
                SELECT 1 FROM academic.teacher_assignments ta
                 WHERE ta.org_id = s.org_id AND ta.section_id = s.id
                   AND ta.teacher_user_id = $5
              ))
              OR ($6::boolean AND EXISTS (
                SELECT 1 FROM academic.enrollments mine
                 WHERE mine.org_id = s.org_id AND mine.section_id = s.id
                   AND mine.student_user_id = $5 AND mine.status = 'active'
              ))
              OR ($7::boolean AND EXISTS (
                SELECT 1 FROM identity.guardian_links gl
                JOIN academic.enrollments child
                  ON child.student_user_id = gl.student_user_id
                 AND child.org_id = gl.org_id AND child.section_id = s.id
                 WHERE gl.org_id = s.org_id AND gl.guardian_user_id = $5
                   AND child.status = 'active'
              ))
            )
          GROUP BY s.id, c.name, c.is_active
          ORDER BY c.name, s.name`,
        [user.orgId, classId, flags.isAdmin, flags.isTeacher, user.id, flags.isStudent, flags.isParent, includeArchived],
      ),
    );

    res.json({
      items: result.rows.map((row) => ({
        id: row.id,
        classId: row.class_id,
        className: row.class_name,
        classIsActive: row.class_is_active,
        name: row.name,
        studentCount: row.student_count,
        capacity: row.capacity,
        isActive: row.is_active,
      })),
      total: result.rowCount ?? result.rows.length,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/sections", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can create sections."));
  }
  const body = CreateSectionBody.safeParse(req.body);
  if (!body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid class and section name."));
  }
  const name = body.data.name.trim();
  if (!name) return void res.status(400).json(errorBody("INVALID_REQUEST", "Section name cannot be blank."));

  try {
    const section = await withOrg(user.orgId, async (client) => {
      const classResult = await client.query<{ name: string }>(
        "SELECT name FROM academic.classes WHERE org_id = $1 AND id = $2 AND is_active = true",
        [user.orgId, body.data.classId],
      );
      const className = classResult.rows[0]?.name;
      if (!className) return null;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO academic.sections (org_id, class_id, name)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [user.orgId, body.data.classId, name],
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new Error("Section was not created.");
      await addDefaultSectionSubjects(client, user.orgId, id);
      return {
        id,
        classId: body.data.classId,
        className,
        name,
        studentCount: 0,
        capacity: null,
        isActive: true,
        classIsActive: true,
      };
    });
    if (!section) return void res.status(404).json(errorBody("NOT_FOUND", "Class not found."));
    res.status(201).json(section);
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      return void res.status(409).json(errorBody(
        "CONFLICT",
        "That section name is already in use for this class. Choose a different section name.",
      ));
    }
    next(error);
  }
});

router.patch("/academic/sections/:sectionId/status", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can manage sections."));
  }
  const params = SetSectionActivityParams.safeParse(req.params);
  const body = SetSectionActivityBody.safeParse(req.body);
  if (!params.success || !body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid section ID and activity state."));
  }

  try {
    const section = await withOrg(user.orgId, async (client) => {
      const updated = await client.query(
        `UPDATE academic.sections AS section
            SET is_active = $3
          WHERE section.org_id = $1 AND section.id = $2
            AND ($3::boolean = false OR EXISTS (
              SELECT 1 FROM academic.classes c
               WHERE c.org_id = section.org_id
                 AND c.id = section.class_id
                 AND c.is_active = true
            ))
          RETURNING section.id`,
        [user.orgId, params.data.sectionId, body.data.isActive],
      );
      if (!updated.rowCount) return null;
      const result = await client.query(
        `SELECT s.id, s.class_id, c.name AS class_name, c.is_active AS class_is_active,
                s.name, s.capacity, s.is_active,
                COUNT(DISTINCT e.student_user_id)::int AS student_count
           FROM academic.sections s
           JOIN academic.classes c ON c.id = s.class_id AND c.org_id = s.org_id
           LEFT JOIN academic.enrollments e
             ON e.org_id = s.org_id AND e.section_id = s.id AND e.status = 'active'
          WHERE s.org_id = $1 AND s.id = $2
          GROUP BY s.id, c.name, c.is_active`,
        [user.orgId, params.data.sectionId],
      );
      const row = result.rows[0];
      return {
        id: row.id,
        classId: row.class_id,
        className: row.class_name,
        classIsActive: row.class_is_active,
        name: row.name,
        capacity: row.capacity,
        studentCount: row.student_count,
        isActive: row.is_active,
      };
    });
    if (!section) return void res.status(404).json(errorBody("NOT_FOUND", "Section or active class not found."));
    res.json(section);
  } catch (error) {
    next(error);
  }
});

router.delete("/academic/sections/:sectionId", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can remove sections."));
  }
  const params = RemoveSectionParams.safeParse(req.params);
  if (!params.success) return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid section ID."));

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const sectionResult = await client.query(
        "SELECT * FROM academic.sections WHERE org_id = $1 AND id = $2 FOR UPDATE",
        [user.orgId, params.data.sectionId],
      );
      const section = sectionResult.rows[0];
      if (!section) return null;
      const hasRecords = await hasForeignKeyReferences(
        client,
        "academic",
        "sections",
        section,
        ["academic.section_subjects"],
      );
      if (hasRecords) {
        await client.query(
          "UPDATE academic.sections SET is_active = false WHERE org_id = $1 AND id = $2",
          [user.orgId, params.data.sectionId],
        );
        return { id: section.id, outcome: "archived" as const, isActive: false };
      }
      await client.query(
        "DELETE FROM academic.sections WHERE org_id = $1 AND id = $2",
        [user.orgId, params.data.sectionId],
      );
      return { id: section.id, outcome: "deleted" as const, isActive: false };
    });
    if (!result) return void res.status(404).json(errorBody("NOT_FOUND", "Section not found."));
    res.json(result);
  } catch (error: any) {
    if (error?.code === "23503") {
      return void res.status(409).json(errorBody("CONFLICT", "Related records changed during removal. Nothing was deleted; try again to archive it."));
    }
    next(error);
  }
});

router.patch("/academic/sections/:sectionId", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can manage section capacity."));
  }
  const params = UpdateSectionParams.safeParse(req.params);
  const body = UpdateSectionBody.safeParse(req.body);
  if (!params.success || !body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid section ID and capacity."));
  }

  try {
    const section = await withOrg(user.orgId, async (client) => {
      const updated = await client.query(
        `UPDATE academic.sections AS section
            SET capacity = $3
          WHERE section.org_id = $1 AND section.id = $2
            AND section.is_active = true
            AND EXISTS (
              SELECT 1 FROM academic.classes c
               WHERE c.org_id = section.org_id
                 AND c.id = section.class_id
                 AND c.is_active = true
            )
          RETURNING section.id`,
        [user.orgId, params.data.sectionId, body.data.capacity],
      );
      if (!updated.rowCount) return null;
      const result = await client.query(
        `SELECT s.id, s.class_id, c.name AS class_name, c.is_active AS class_is_active,
                s.name, s.capacity, s.is_active,
                COUNT(DISTINCT e.student_user_id)::int AS student_count
           FROM academic.sections s
           JOIN academic.classes c ON c.id = s.class_id AND c.org_id = s.org_id
           LEFT JOIN academic.enrollments e
             ON e.org_id = s.org_id AND e.section_id = s.id AND e.status = 'active'
          WHERE s.org_id = $1 AND s.id = $2
          GROUP BY s.id, c.name, c.is_active`,
        [user.orgId, params.data.sectionId],
      );
      const row = result.rows[0];
      return {
        id: row.id,
        classId: row.class_id,
        className: row.class_name,
        classIsActive: row.class_is_active,
        name: row.name,
        capacity: row.capacity,
        studentCount: row.student_count,
        isActive: row.is_active,
      };
    });
    if (!section) return void res.status(404).json(errorBody("NOT_FOUND", "Section not found."));
    res.json(section);
  } catch (error) {
    next(error);
  }
});

router.get("/academic/students/available", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can enroll students."));
  }
  const parsed = GetAvailableStudentsQueryParams.safeParse(req.query);
  if (!parsed.success || parsed.data.academicYear.trim().length < 4) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid academic year and pagination."));
  }
  const { academicYear, q, limit = 50, offset = 0 } = parsed.data;
  const search = q?.trim() || null;

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const count = await client.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
           FROM identity.users u
           JOIN identity.user_roles ur
             ON ur.org_id = u.org_id AND ur.user_id = u.id AND ur.role = 'student'
          WHERE u.org_id = $1 AND u.status = 'active'
            AND NOT EXISTS (
              SELECT 1 FROM academic.enrollments e
               WHERE e.org_id = u.org_id AND e.student_user_id = u.id AND e.academic_year = $2
            )
            AND ($3::text IS NULL OR u.name ILIKE '%' || $3 || '%' OR u.email ILIKE '%' || $3 || '%')`,
        [user.orgId, academicYear.trim(), search],
      );
      const rows = await client.query<{ id: string; name: string; email: string }>(
        `SELECT u.id, u.name, u.email
           FROM identity.users u
           JOIN identity.user_roles ur
             ON ur.org_id = u.org_id AND ur.user_id = u.id AND ur.role = 'student'
          WHERE u.org_id = $1 AND u.status = 'active'
            AND NOT EXISTS (
              SELECT 1 FROM academic.enrollments e
               WHERE e.org_id = u.org_id AND e.student_user_id = u.id AND e.academic_year = $2
            )
            AND ($3::text IS NULL OR u.name ILIKE '%' || $3 || '%' OR u.email ILIKE '%' || $3 || '%')
          ORDER BY u.name, u.email
          LIMIT $4 OFFSET $5`,
        [user.orgId, academicYear.trim(), search, limit, offset],
      );
      return {
        items: rows.rows,
        total: Number(count.rows[0]?.total ?? 0),
        limit,
        offset,
      };
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.post("/academic/enrollments", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can enroll students."));
  }
  const parsed = CreateEnrollmentBody.safeParse(req.body);
  const admissionNo = parsed.success ? parsed.data.admissionNo.trim() : "";
  const academicYear = parsed.success ? parsed.data.academicYear.trim() : "";
  if (!parsed.success || !admissionNo || admissionNo.length > 40 || academicYear.length < 4 || academicYear.length > 24) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a student, section, admission number, and valid academic year."));
  }

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const sectionResult = await client.query<{ id: string; name: string; capacity: number | null }>(
        `SELECT id, name, capacity
           FROM academic.sections
          WHERE org_id = $1 AND id = $2
          FOR UPDATE`,
        [user.orgId, parsed.data.sectionId],
      );
      const section = sectionResult.rows[0];
      if (!section) return { kind: "section_not_found" as const };

      const studentResult = await client.query<{ id: string; name: string }>(
        `SELECT u.id, u.name
           FROM identity.users u
           JOIN identity.user_roles ur
             ON ur.org_id = u.org_id AND ur.user_id = u.id AND ur.role = 'student'
          WHERE u.org_id = $1 AND u.id = $2 AND u.status = 'active'`,
        [user.orgId, parsed.data.studentId],
      );
      const student = studentResult.rows[0];
      if (!student) return { kind: "student_not_found" as const };

      const existing = await client.query(
        `SELECT 1 FROM academic.enrollments
          WHERE org_id = $1 AND student_user_id = $2 AND academic_year = $3
          LIMIT 1`,
        [user.orgId, student.id, academicYear],
      );
      if (existing.rowCount) return { kind: "already_enrolled" as const };

      const occupancy = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
           FROM academic.enrollments
          WHERE org_id = $1 AND section_id = $2 AND status = 'active'`,
        [user.orgId, section.id],
      );
      const activeEnrollmentCount = occupancy.rows[0]?.count ?? 0;
      if (!sectionHasCapacity(section.capacity, activeEnrollmentCount)) {
        return { kind: "section_full" as const, capacity: section.capacity };
      }

      const created = await client.query<{ id: string; status: string; academic_year: string }>(
        `INSERT INTO academic.enrollments
           (org_id, student_user_id, section_id, admission_no, academic_year)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, status, academic_year`,
        [user.orgId, student.id, section.id, admissionNo, academicYear],
      );
      return {
        kind: "created" as const,
        enrollmentId: created.rows[0]!.id,
        status: created.rows[0]!.status,
        academicYear: created.rows[0]!.academic_year,
        sectionId: section.id,
        sectionName: section.name,
        studentId: student.id,
        studentName: student.name,
      };
    });

    if (result.kind === "section_not_found") {
      return void res.status(404).json(errorBody("NOT_FOUND", "Section not found."));
    }
    if (result.kind === "student_not_found") {
      return void res.status(404).json(errorBody("NOT_FOUND", "Active student account not found."));
    }
    if (result.kind === "already_enrolled") {
      return void res.status(409).json(errorBody("CONFLICT", "The student already has an enrollment for this academic year."));
    }
    if (result.kind === "section_full") {
      return void res.status(409).json(errorBody("CONFLICT", `This section has reached its capacity of ${result.capacity}.`));
    }
    res.status(201).json({
      id: result.studentId,
      enrollmentId: result.enrollmentId,
      name: result.studentName,
      admissionNo,
      sectionId: result.sectionId,
      sectionName: result.sectionName,
      status: result.status,
      academicYear: result.academicYear,
    });
  } catch (error: any) {
    if (error?.code === "23505") {
      return void res.status(409).json(errorBody("CONFLICT", "Admission number or student enrollment already exists for this academic year."));
    }
    next(error);
  }
});

router.post("/academic/enrollments/transfer", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can transfer students."));
  }
  const body = TransferStudentEnrollmentBody.safeParse(req.body);
  if (!body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide an active enrollment and target section."));
  }

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const sourceSnapshot = await client.query<{
        id: string;
        student_user_id: string;
        section_id: string;
        admission_no: string;
        academic_year: string;
      }>(
        `SELECT id, student_user_id, section_id, admission_no, academic_year
           FROM academic.enrollments
          WHERE org_id = $1 AND id = $2 AND status = 'active'`,
        [user.orgId, body.data.enrollmentId],
      );
      const sourceRecord = sourceSnapshot.rows[0];
      if (!sourceRecord) return { kind: "enrollment_not_found" as const };
      if (sourceRecord.section_id === body.data.targetSectionId) return { kind: "same_section" as const };

      const sectionResult = await client.query<{
        id: string;
        class_id: string;
        name: string;
        capacity: number | null;
      }>(
        `SELECT id, class_id, name, capacity
           FROM academic.sections
          WHERE org_id = $1 AND id = ANY($2::uuid[])
          ORDER BY id
          FOR UPDATE`,
        [user.orgId, [sourceRecord.section_id, body.data.targetSectionId]],
      );
      const targetSection = sectionResult.rows.find((section) => section.id === body.data.targetSectionId);
      if (!targetSection || sectionResult.rowCount !== 2) return { kind: "section_not_found" as const };

      const sourceResult = await client.query<{
        id: string;
        student_user_id: string;
        section_id: string;
        admission_no: string;
        academic_year: string;
      }>(
        `SELECT id, student_user_id, section_id, admission_no, academic_year
           FROM academic.enrollments
          WHERE org_id = $1 AND id = $2 AND status = 'active'
          FOR UPDATE`,
        [user.orgId, body.data.enrollmentId],
      );
      const source = sourceResult.rows[0];
      if (!source || source.section_id !== sourceRecord.section_id) return { kind: "enrollment_not_found" as const };

      const occupancy = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
           FROM academic.enrollments
          WHERE org_id = $1 AND section_id = $2 AND status = 'active'`,
        [user.orgId, targetSection.id],
      );
      const activeEnrollmentCount = occupancy.rows[0]?.count ?? 0;
      if (!sectionHasCapacity(targetSection.capacity, activeEnrollmentCount)) {
        return { kind: "section_full" as const, capacity: targetSection.capacity };
      }

      const ended = await client.query(
        `UPDATE academic.enrollments
            SET status = 'disabled', ended_at = now(), ended_reason = 'transferred'
          WHERE org_id = $1 AND id = $2 AND status = 'active'`,
        [user.orgId, source.id],
      );
      if (ended.rowCount !== 1) return { kind: "enrollment_not_found" as const };

      const created = await client.query<{ id: string }>(
        `INSERT INTO academic.enrollments
           (org_id, student_user_id, section_id, admission_no, academic_year)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [user.orgId, source.student_user_id, targetSection.id, source.admission_no, source.academic_year],
      );
      const summary = await client.query(
        `SELECT u.id, e.id AS "enrollmentId", u.name,
                e.admission_no AS "admissionNo", s.id AS "sectionId",
                s.name AS "sectionName", e.status, e.academic_year AS "academicYear"
           FROM academic.enrollments e
           JOIN identity.users u ON u.org_id = e.org_id AND u.id = e.student_user_id
           JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
          WHERE e.org_id = $1 AND e.id = $2`,
        [user.orgId, created.rows[0]!.id],
      );
      return { kind: "transferred" as const, student: summary.rows[0] };
    });

    if (result.kind === "enrollment_not_found") {
      return void res.status(404).json(errorBody("NOT_FOUND", "Active enrollment not found."));
    }
    if (result.kind === "section_not_found") {
      return void res.status(404).json(errorBody("NOT_FOUND", "Target section not found."));
    }
    if (result.kind === "same_section") {
      return void res.status(409).json(errorBody("CONFLICT", "The student is already enrolled in that section."));
    }
    if (result.kind === "section_full") {
      return void res.status(409).json(errorBody("CONFLICT", `The target section has reached its capacity of ${result.capacity}.`));
    }
    res.json(result.student);
  } catch (error: any) {
    if (error?.code === "23505") {
      return void res.status(409).json(errorBody("CONFLICT", "This student already has an active enrollment for the academic year."));
    }
    next(error);
  }
});

router.post("/academic/enrollments/graduate", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can graduate students."));
  }
  const body = GraduateStudentEnrollmentBody.safeParse(req.body);
  if (!body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide an active enrollment to graduate."));
  }

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const enrollmentResult = await client.query<{
        id: string;
        student_user_id: string;
        academic_year: string;
        class_name: string;
        grade_level: number;
      }>(
        `SELECT e.id, e.student_user_id, e.academic_year,
                c.name AS class_name, c.grade_level
           FROM academic.enrollments e
           JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
           JOIN academic.classes c ON c.org_id = s.org_id AND c.id = s.class_id
          WHERE e.org_id = $1 AND e.id = $2 AND e.status = 'active'
          FOR UPDATE OF e`,
        [user.orgId, body.data.enrollmentId],
      );
      const enrollment = enrollmentResult.rows[0];
      if (!enrollment) return { kind: "enrollment_not_found" as const };
      if (enrollment.grade_level !== 12) {
        return { kind: "not_final_grade" as const, gradeLevel: enrollment.grade_level };
      }

      const ended = await client.query<{ ended_at: Date }>(
        `UPDATE academic.enrollments
            SET status = 'disabled', ended_at = now(), ended_reason = 'graduated'
          WHERE org_id = $1 AND id = $2 AND status = 'active'
          RETURNING ended_at`,
        [user.orgId, enrollment.id],
      );
      if (ended.rowCount !== 1) return { kind: "enrollment_not_found" as const };

      return {
        kind: "graduated" as const,
        studentId: enrollment.student_user_id,
        enrollmentId: enrollment.id,
        academicYear: enrollment.academic_year,
        className: enrollment.class_name,
        gradeLevel: enrollment.grade_level,
        endedAt: ended.rows[0]!.ended_at,
      };
    });

    if (result.kind === "enrollment_not_found") {
      return void res.status(404).json(errorBody("NOT_FOUND", "Active enrollment not found."));
    }
    if (result.kind === "not_final_grade") {
      return void res.status(409).json(errorBody("CONFLICT", "Students can only graduate from Grade 12."));
    }
    res.json({
      studentId: result.studentId,
      enrollmentId: result.enrollmentId,
      academicYear: result.academicYear,
      className: result.className,
      gradeLevel: result.gradeLevel,
      endedAt: result.endedAt,
      endedReason: "graduated",
    });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/enrollments/withdraw", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can withdraw students."));
  }
  const body = WithdrawStudentEnrollmentBody.safeParse(req.body);
  if (!body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid student ID."));
  }

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const student = await client.query(
        `SELECT u.id
           FROM identity.users u
          WHERE u.org_id = $1 AND u.id = $2
            AND EXISTS (
              SELECT 1 FROM identity.user_roles role
               WHERE role.org_id = u.org_id AND role.user_id = u.id AND role.role = 'student'
            )`,
        [user.orgId, body.data.studentId],
      );
      if (!student.rowCount) return { kind: "student_not_found" as const };

      const active = await client.query<{ id: string }>(
        `SELECT id
           FROM academic.enrollments
          WHERE org_id = $1 AND student_user_id = $2 AND status = 'active'
          ORDER BY academic_year DESC, created_at DESC, id DESC
          FOR UPDATE`,
        [user.orgId, body.data.studentId],
      );
      if (!active.rowCount) return { kind: "no_active_enrollment" as const };

      const ended = await client.query<{ id: string }>(
        `UPDATE academic.enrollments
            SET status = 'disabled', ended_at = now(), ended_reason = 'withdrawn'
          WHERE org_id = $1 AND student_user_id = $2 AND status = 'active'
          RETURNING id`,
        [user.orgId, body.data.studentId],
      );
      if (!ended.rowCount) return { kind: "no_active_enrollment" as const };
      return { kind: "withdrawn" as const, endedEnrollments: ended.rowCount };
    });

    if (result.kind === "student_not_found") {
      return void res.status(404).json(errorBody("NOT_FOUND", "Student account not found."));
    }
    if (result.kind === "no_active_enrollment") {
      return void res.status(409).json(errorBody("CONFLICT", "This student has no active enrollment to withdraw."));
    }
    res.json({
      studentId: body.data.studentId,
      endedEnrollments: result.endedEnrollments,
      endedReason: "withdrawn",
    });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/enrollments/restore", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can restore students."));
  }
  const body = RestoreStudentEnrollmentBody.safeParse(req.body);
  if (!body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid student ID."));
  }

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const student = await client.query(
        `SELECT u.id
           FROM identity.users u
          WHERE u.org_id = $1 AND u.id = $2
            AND EXISTS (
              SELECT 1 FROM identity.user_roles role
               WHERE role.org_id = u.org_id AND role.user_id = u.id AND role.role = 'student'
            )`,
        [user.orgId, body.data.studentId],
      );
      if (!student.rowCount) return { kind: "student_not_found" as const };

      const active = await client.query(
        `SELECT 1 FROM academic.enrollments
          WHERE org_id = $1 AND student_user_id = $2 AND status = 'active'
          LIMIT 1`,
        [user.orgId, body.data.studentId],
      );
      if (active.rowCount) return { kind: "already_active" as const };

      const withdrawn = await client.query<{
        id: string;
        section_id: string;
        admission_no: string;
        academic_year: string;
        class_name: string;
        section_name: string;
      }>(
        `SELECT e.id, e.section_id, e.admission_no, e.academic_year,
                c.name AS class_name, s.name AS section_name
           FROM academic.enrollments e
           JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
           JOIN academic.classes c ON c.org_id = s.org_id AND c.id = s.class_id
          WHERE e.org_id = $1 AND e.student_user_id = $2
            AND e.status = 'disabled' AND e.ended_reason = 'withdrawn'
          ORDER BY e.academic_year DESC, e.created_at DESC, e.id DESC
          LIMIT 1
          FOR UPDATE OF e`,
        [user.orgId, body.data.studentId],
      );
      const enrollment = withdrawn.rows[0];
      if (!enrollment) return { kind: "not_withdrawn" as const };

      const sectionResult = await client.query<{
        capacity: number | null;
        section_active: boolean;
        class_active: boolean;
      }>(
        `SELECT s.capacity, s.is_active AS section_active, c.is_active AS class_active
           FROM academic.sections s
           JOIN academic.classes c ON c.org_id = s.org_id AND c.id = s.class_id
          WHERE s.org_id = $1 AND s.id = $2
          FOR UPDATE OF s, c`,
        [user.orgId, enrollment.section_id],
      );
      const section = sectionResult.rows[0];
      if (!section?.section_active || !section.class_active) {
        return { kind: "section_unavailable" as const };
      }

      const occupancy = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
           FROM academic.enrollments
          WHERE org_id = $1 AND section_id = $2 AND status = 'active'`,
        [user.orgId, enrollment.section_id],
      );
      const activeCount = occupancy.rows[0]?.count ?? 0;
      if (!sectionHasCapacity(section.capacity, activeCount)) {
        return { kind: "section_full" as const, capacity: section.capacity };
      }

      const restored = await client.query(
        `UPDATE academic.enrollments
            SET status = 'active', ended_at = NULL, ended_reason = NULL
          WHERE org_id = $1 AND id = $2
            AND status = 'disabled' AND ended_reason = 'withdrawn'`,
        [user.orgId, enrollment.id],
      );
      if (restored.rowCount !== 1) return { kind: "not_withdrawn" as const };
      return {
        kind: "restored" as const,
        enrollmentId: enrollment.id,
        className: enrollment.class_name,
        sectionName: enrollment.section_name,
        academicYear: enrollment.academic_year,
      };
    });

    if (result.kind === "student_not_found") {
      return void res.status(404).json(errorBody("NOT_FOUND", "Student account not found."));
    }
    if (result.kind === "already_active") {
      return void res.status(409).json(errorBody("CONFLICT", "This student already has an active enrollment."));
    }
    if (result.kind === "not_withdrawn") {
      return void res.status(409).json(errorBody("CONFLICT", "There is no withdrawn enrollment to restore."));
    }
    if (result.kind === "section_unavailable") {
      return void res.status(409).json(errorBody("CONFLICT", "The student's previous class or section is archived."));
    }
    if (result.kind === "section_full") {
      return void res.status(409).json(errorBody("CONFLICT", `The previous section is full at its capacity of ${result.capacity}.`));
    }
    res.json({
      studentId: body.data.studentId,
      enrollmentId: result.enrollmentId,
      className: result.className,
      sectionName: result.sectionName,
      academicYear: result.academicYear,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/enrollments/promote", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can promote students."));
  }
  const body = PromoteStudentsBody.safeParse(req.body);
  if (!body.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide valid classes, academic years, and section mappings."));
  }
  const input = body.data;
  const fromAcademicYear = input.fromAcademicYear.trim();
  const toAcademicYear = input.toAcademicYear.trim();
  if (input.fromClassId === input.toClassId || fromAcademicYear.length < 4 || toAcademicYear.length < 4
    || fromAcademicYear === toAcademicYear) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Choose different classes and academic years."));
  }

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const classResult = await client.query<{ id: string }>(
        `SELECT id
           FROM academic.classes
          WHERE org_id = $1 AND id = ANY($2::uuid[])
          ORDER BY id
          FOR UPDATE`,
        [user.orgId, [input.fromClassId, input.toClassId]],
      );
      if (classResult.rowCount !== 2) return { kind: "class_not_found" as const };

      const sectionResult = await client.query<{
        id: string;
        class_id: string;
        name: string;
        capacity: number | null;
      }>(
        `SELECT id, class_id, name, capacity
           FROM academic.sections
          WHERE org_id = $1 AND class_id = ANY($2::uuid[])
          ORDER BY id
          FOR UPDATE`,
        [user.orgId, [input.fromClassId, input.toClassId]],
      );
      const sourceSections = sectionResult.rows.filter((section) => section.class_id === input.fromClassId);
      const targetSections = sectionResult.rows.filter((section) => section.class_id === input.toClassId);
      if (!sourceSections.length || !targetSections.length) return { kind: "sections_missing" as const };

      const sourceSectionIds = new Set(sourceSections.map((section) => section.id));
      const targetSectionsById = new Map(targetSections.map((section) => [section.id, section]));
      const sectionMap = input.sectionMap;
      if (sourceSections.some((section) => !targetSectionsById.has(sectionMap[section.id]))
        || Object.keys(sectionMap).some((sectionId) => !sourceSectionIds.has(sectionId))) {
        return { kind: "invalid_mapping" as const };
      }

      const enrollments = await client.query<{
        id: string;
        student_user_id: string;
        section_id: string;
        admission_no: string;
      }>(
        `SELECT e.id, e.student_user_id, e.section_id, e.admission_no
           FROM academic.enrollments e
           JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
          WHERE e.org_id = $1 AND s.class_id = $2
            AND e.academic_year = $3 AND e.status = 'active'
          ORDER BY e.id
          FOR UPDATE OF e`,
        [user.orgId, input.fromClassId, fromAcademicYear],
      );
      if (!enrollments.rowCount) return { kind: "no_students" as const };

      const existingTargetYear = await client.query(
        `SELECT 1
           FROM academic.enrollments e
          WHERE e.org_id = $1 AND e.academic_year = $2
            AND e.student_user_id = ANY($3::uuid[])
          LIMIT 1`,
        [user.orgId, toAcademicYear, enrollments.rows.map((enrollment) => enrollment.student_user_id)],
      );
      if (existingTargetYear.rowCount) return { kind: "already_promoted" as const };

      const incomingBySection = new Map<string, number>();
      for (const enrollment of enrollments.rows) {
        const targetSectionId = sectionMap[enrollment.section_id]!;
        incomingBySection.set(targetSectionId, (incomingBySection.get(targetSectionId) ?? 0) + 1);
      }
      for (const [sectionId, incomingCount] of incomingBySection) {
        const target = targetSectionsById.get(sectionId)!;
        const occupancy = await client.query<{ count: number }>(
          `SELECT COUNT(*)::int AS count
             FROM academic.enrollments
            WHERE org_id = $1 AND section_id = $2 AND status = 'active'`,
          [user.orgId, sectionId],
        );
        const activeCount = occupancy.rows[0]?.count ?? 0;
        if (target.capacity !== null && activeCount + incomingCount > target.capacity) {
          return { kind: "section_full" as const, sectionName: target.name, capacity: target.capacity };
        }
      }

      const sourceIds = enrollments.rows.map((enrollment) => enrollment.id);
      const ended = await client.query(
        `UPDATE academic.enrollments
            SET status = 'disabled', ended_at = now(), ended_reason = 'promoted'
          WHERE org_id = $1 AND id = ANY($2::uuid[]) AND status = 'active'`,
        [user.orgId, sourceIds],
      );
      if (ended.rowCount !== enrollments.rowCount) return { kind: "enrollment_conflict" as const };

      const newEnrollmentIds: string[] = [];
      for (const enrollment of enrollments.rows) {
        const created = await client.query<{ id: string }>(
          `INSERT INTO academic.enrollments
             (org_id, student_user_id, section_id, admission_no, academic_year)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [
            user.orgId,
            enrollment.student_user_id,
            sectionMap[enrollment.section_id],
            enrollment.admission_no,
            toAcademicYear,
          ],
        );
        newEnrollmentIds.push(created.rows[0]!.id);
      }

      const items = await client.query(
        `SELECT u.id, e.id AS "enrollmentId", u.name,
                e.admission_no AS "admissionNo", s.id AS "sectionId",
                s.name AS "sectionName", e.status, e.academic_year AS "academicYear"
           FROM academic.enrollments e
           JOIN identity.users u ON u.org_id = e.org_id AND u.id = e.student_user_id
           JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
          WHERE e.org_id = $1 AND e.id = ANY($2::uuid[])
          ORDER BY u.name, e.admission_no`,
        [user.orgId, newEnrollmentIds],
      );
      return { kind: "promoted" as const, promotedCount: items.rows.length, items: items.rows };
    });

    if (result.kind === "class_not_found") {
      return void res.status(404).json(errorBody("NOT_FOUND", "Source or target class not found."));
    }
    if (result.kind === "sections_missing") {
      return void res.status(400).json(errorBody("INVALID_REQUEST", "Both classes need at least one section."));
    }
    if (result.kind === "invalid_mapping") {
      return void res.status(400).json(errorBody("INVALID_REQUEST", "Map every source section to a section in the target class."));
    }
    if (result.kind === "no_students") {
      return void res.status(409).json(errorBody("CONFLICT", "No active students were found for that class and academic year."));
    }
    if (result.kind === "already_promoted") {
      return void res.status(409).json(errorBody("CONFLICT", "At least one student already has an enrollment in the target academic year."));
    }
    if (result.kind === "enrollment_conflict") {
      return void res.status(409).json(errorBody("CONFLICT", "The source enrollments changed before promotion could complete."));
    }
    if (result.kind === "section_full") {
      return void res.status(409).json(errorBody("CONFLICT", `Section ${result.sectionName} has reached its capacity of ${result.capacity}.`));
    }
    res.json({ promotedCount: result.promotedCount, items: result.items });
  } catch (error: any) {
    if (error?.code === "23505") {
      return void res.status(409).json(errorBody("CONFLICT", "A student enrollment already exists for the target year."));
    }
    next(error);
  }
});

router.post("/academic/enrollments/transfer/preview", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can transfer students."));
  }
  const parsed = PreviewEnrollmentTransferBody.safeParse(req.body);
  if (!parsed.success || parsed.data.sourceAcademicYear.trim().length < 4 || parsed.data.targetAcademicYear.trim().length < 4) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a student, source year, destination section, and destination year."));
  }
  const input: EnrollmentMoveInput = {
    kind: "transfer",
    ...parsed.data,
    sourceAcademicYear: parsed.data.sourceAcademicYear.trim(),
    targetAcademicYear: parsed.data.targetAcademicYear.trim(),
  };
  try {
    const result = await withOrg(user.orgId, (client) => inspectEnrollmentMove(client, user.orgId, input));
    if (result.kind === "student_not_found") return void res.status(404).json(errorBody("NOT_FOUND", "Active source enrollment not found."));
    if (result.kind !== "ok") return void res.status(404).json(errorBody("NOT_FOUND", "Student or destination section not found."));
    res.json(movePreview(result.items));
  } catch (error) {
    next(error);
  }
});

router.post("/academic/enrollments/transfer/commit", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can transfer students."));
  }
  const parsed = CommitEnrollmentTransferBody.safeParse(req.body);
  if (!parsed.success || parsed.data.sourceAcademicYear.trim().length < 4 || parsed.data.targetAcademicYear.trim().length < 4) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a student, source year, destination section, and destination year."));
  }
  const input: EnrollmentMoveInput = {
    kind: "transfer",
    ...parsed.data,
    sourceAcademicYear: parsed.data.sourceAcademicYear.trim(),
    targetAcademicYear: parsed.data.targetAcademicYear.trim(),
  };
  try {
    const result = await withOrg(user.orgId, (client) => executeEnrollmentMove(client, user.orgId, input));
    if (result.kind === "student_not_found") return void res.status(404).json(errorBody("NOT_FOUND", "Active source enrollment not found."));
    if (result.kind !== "ok") return void res.status(404).json(errorBody("NOT_FOUND", "Student or destination section not found."));
    res.json({ succeeded: result.succeeded, failed: result.failed, items: result.items });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/enrollments/promote/preview", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can promote a class cohort."));
  }
  const parsed = PreviewEnrollmentPromotionBody.safeParse(req.body);
  if (!parsed.success || parsed.data.sourceAcademicYear.trim().length < 4 || parsed.data.targetAcademicYear.trim().length < 4 || parsed.data.sectionMap.some((entry, index, entries) =>
    entries.findIndex((candidate) => candidate.sourceSectionId === entry.sourceSectionId) !== index)) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a source class, academic years, and one destination mapping per section."));
  }
  const input: EnrollmentMoveInput = {
    kind: "promotion",
    ...parsed.data,
    sourceAcademicYear: parsed.data.sourceAcademicYear.trim(),
    targetAcademicYear: parsed.data.targetAcademicYear.trim(),
  };
  try {
    const result = await withOrg(user.orgId, (client) => inspectEnrollmentMove(client, user.orgId, input));
    if (result.kind === "source_not_found") return void res.status(404).json(errorBody("NOT_FOUND", "Source class not found."));
    if (result.kind === "invalid_year") return void res.status(400).json(errorBody("INVALID_REQUEST", "Promotion must use a different academic year."));
    if (result.kind !== "ok") return void res.status(404).json(errorBody("NOT_FOUND", "Source class or mapped section not found."));
    res.json(movePreview(result.items));
  } catch (error) {
    next(error);
  }
});

router.post("/academic/enrollments/promote/commit", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can promote a class cohort."));
  }
  const parsed = CommitEnrollmentPromotionBody.safeParse(req.body);
  if (!parsed.success || parsed.data.sourceAcademicYear.trim().length < 4 || parsed.data.targetAcademicYear.trim().length < 4 || parsed.data.sectionMap.some((entry, index, entries) =>
    entries.findIndex((candidate) => candidate.sourceSectionId === entry.sourceSectionId) !== index)) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a source class, academic years, and one destination mapping per section."));
  }
  const input: EnrollmentMoveInput = {
    kind: "promotion",
    ...parsed.data,
    sourceAcademicYear: parsed.data.sourceAcademicYear.trim(),
    targetAcademicYear: parsed.data.targetAcademicYear.trim(),
  };
  try {
    const result = await withOrg(user.orgId, (client) => executeEnrollmentMove(client, user.orgId, input));
    if (result.kind === "source_not_found") return void res.status(404).json(errorBody("NOT_FOUND", "Source class not found."));
    if (result.kind === "invalid_year") return void res.status(400).json(errorBody("INVALID_REQUEST", "Promotion must use a different academic year."));
    if (result.kind !== "ok") return void res.status(404).json(errorBody("NOT_FOUND", "Source class or mapped section not found."));
    res.json({ succeeded: result.succeeded, failed: result.failed, items: result.items });
  } catch (error) {
    next(error);
  }
});

router.get("/academic/students", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  const parsed = GetStudentsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide valid registry filters and pagination."));
  }
  const { sectionId, classId, q, limit = 50, offset = 0 } = parsed.data;
  const rawIncludeArchived = (req.query as { includeArchived?: unknown }).includeArchived;
  if (rawIncludeArchived !== undefined
    && rawIncludeArchived !== true
    && rawIncludeArchived !== false
    && rawIncludeArchived !== "true"
    && rawIncludeArchived !== "false") {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "includeArchived must be true or false."));
  }
  const includeArchived = rawIncludeArchived === true || rawIncludeArchived === "true";
  const flags = roleFlags(user.roles);
  const maySeeRoster = flags.isAdmin || flags.isTeacher || flags.isStudent || flags.isParent;

  if (!maySeeRoster) return void res.status(403).json(errorBody("FORBIDDEN", "You cannot view this roster."));
  if (includeArchived && !flags.isAdmin) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can view withdrawn and inactive students."));
  }
  if (!flags.isAdmin && !sectionId) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "A sectionId is required for this roster."));
  }
  if (!flags.isAdmin && classId) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can search across classes."));
  }

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const currentEnrollments = `WITH current_enrollments AS (
        SELECT DISTINCT ON (e.org_id, e.student_user_id) e.*
          FROM academic.enrollments e
         WHERE e.org_id = $1
           AND (e.status = 'active' OR ($10::boolean AND e.status = 'disabled'))
         ORDER BY e.org_id, e.student_user_id,
                  CASE WHEN e.status = 'active' THEN 0 ELSE 1 END,
                  e.academic_year DESC, e.created_at DESC, e.id DESC
      )`;
      const where = `e.org_id = $1
        AND ($2::uuid IS NULL OR e.section_id = $2)
        AND ($3::uuid IS NULL OR c.id = $3)
        AND (
          $4::boolean
          OR ($5::boolean AND (
            EXISTS (
              SELECT 1 FROM academic.section_teachers st
               WHERE st.org_id = e.org_id AND st.section_id = e.section_id
                 AND st.teacher_user_id = $7
            )
            OR EXISTS (
              SELECT 1 FROM academic.teacher_assignments ta
               WHERE ta.org_id = e.org_id AND ta.section_id = e.section_id
                 AND ta.teacher_user_id = $7
            )
          ))
          OR ($6::boolean AND u.id = $7)
          OR ($8::boolean AND EXISTS (
            SELECT 1 FROM identity.guardian_links gl
             WHERE gl.org_id = e.org_id AND gl.student_user_id = u.id
               AND gl.guardian_user_id = $7
          ))
        )
        AND (
          $9::text IS NULL
          OR u.name ILIKE '%' || $9 || '%'
          OR e.admission_no ILIKE '%' || $9 || '%'
          OR ($4::boolean AND (
            u.email ILIKE '%' || $9 || '%'
            OR EXISTS (
              SELECT 1 FROM identity.profiles profile
               WHERE profile.org_id = e.org_id AND profile.user_id = u.id
                 AND (
                    profile.phone ILIKE '%' || $9 || '%'
                    OR profile.guardian_name ILIKE '%' || $9 || '%'
                    OR profile.guardian_email ILIKE '%' || $9 || '%'
                    OR profile.guardian_phone ILIKE '%' || $9 || '%'
                 )
            )
          ))
        )`;
      const queryParams = [
        user.orgId,
        sectionId ?? null,
        classId ?? null,
        flags.isAdmin,
        flags.isTeacher,
        flags.isStudent,
        user.id,
        flags.isParent,
        q ?? null,
        includeArchived,
      ];
      const count = await client.query<{ total: string }>(
        `${currentEnrollments}
         SELECT COUNT(*)::text AS total
           FROM current_enrollments e
           JOIN academic.sections s ON s.id = e.section_id AND s.org_id = e.org_id
           JOIN academic.classes c ON c.id = s.class_id AND c.org_id = s.org_id
           JOIN identity.users u ON u.id = e.student_user_id AND u.org_id = e.org_id
          WHERE ${where}`,
        queryParams,
      );
      const rows = await client.query(
        `${currentEnrollments}
         SELECT u.id, e.id AS enrollment_id, u.name, e.admission_no, s.id AS section_id,
                s.name AS section_name, c.id AS class_id, c.name AS class_name,
                 e.status, e.academic_year, e.ended_reason
           FROM current_enrollments e
           JOIN academic.sections s ON s.id = e.section_id AND s.org_id = e.org_id
           JOIN academic.classes c ON c.id = s.class_id AND c.org_id = s.org_id
           JOIN identity.users u ON u.id = e.student_user_id AND u.org_id = e.org_id
          WHERE ${where}
           ORDER BY u.name, u.id
           LIMIT $11 OFFSET $12`,
        [...queryParams, limit, offset],
      );
      return { rows: rows.rows, total: Number(count.rows[0]?.total ?? 0) };
    });

    res.json({
      items: result.rows.map((row) => ({
        id: row.id,
        enrollmentId: row.enrollment_id,
        name: row.name,
        admissionNo: row.admission_no,
        sectionId: row.section_id,
        sectionName: row.section_name,
        classId: row.class_id,
        className: row.class_name,
        status: row.status,
        academicYear: row.academic_year,
        ...(row.ended_reason ? { endedReason: row.ended_reason } : {}),
      })),
      total: result.total,
      limit,
      offset,
    });
  } catch (error) {
    next(error);
  }
});

async function readStudentProfile(client: PoolClient, orgId: string, studentId: string) {
  const result = await client.query<{
    id: string;
    name: string;
    email: string;
    status: "active" | "disabled";
    admission_no: string | null;
    academic_year: string | null;
    class_name: string | null;
    grade_level: number | null;
    section_name: string | null;
    enrollment_id: string | null;
    section_id: string | null;
    date_of_birth: string | null;
    gender: string | null;
    phone: string | null;
    address: string | null;
    blood_group: string | null;
    guardian_name: string | null;
    guardian_email: string | null;
    guardian_phone: string | null;
    guardian_relationship: string | null;
    nationality: string | null;
    mother_tongue: string | null;
    category: string | null;
    religion: string | null;
    previous_school: string | null;
    previous_tc_no: string | null;
    photo_object_name: string | null;
  }>(
    `SELECT u.id, u.name, u.email, u.status,
            enrollment.id AS enrollment_id, enrollment.section_id,
            enrollment.admission_no, enrollment.academic_year,
            enrollment.class_name, enrollment.grade_level, enrollment.section_name,
            p.date_of_birth::text AS date_of_birth, p.gender, p.phone, p.address, p.blood_group,
            p.guardian_name, p.guardian_email, p.guardian_phone, p.guardian_relationship,
            p.nationality, p.mother_tongue, p.category, p.religion,
            p.previous_school, p.previous_tc_no,
            p.photo_object_name
       FROM identity.users u
       LEFT JOIN identity.profiles p ON p.org_id = u.org_id AND p.user_id = u.id
       LEFT JOIN LATERAL (
          SELECT e.id, e.section_id, e.admission_no, e.academic_year,
                  c.name AS class_name, c.grade_level, s.name AS section_name
           FROM academic.enrollments e
           JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
           JOIN academic.classes c ON c.org_id = s.org_id AND c.id = s.class_id
          WHERE e.org_id = u.org_id AND e.student_user_id = u.id AND e.status = 'active'
          ORDER BY e.academic_year DESC, e.created_at DESC
          LIMIT 1
       ) enrollment ON true
      WHERE u.org_id = $1 AND u.id = $2
        AND EXISTS (
          SELECT 1 FROM identity.user_roles role
           WHERE role.org_id = u.org_id AND role.user_id = u.id AND role.role = 'student'
        )`,
    [orgId, studentId],
  );
  const row = result.rows[0];
  if (!row) return null;
  const historyResult = await client.query<{
    enrollment_id: string;
    admission_no: string;
    academic_year: string;
    class_name: string;
    section_name: string;
    status: "active" | "disabled";
  }>(
    `SELECT e.id AS enrollment_id, e.admission_no, e.academic_year,
            c.name AS class_name, s.name AS section_name, e.status
       FROM academic.enrollments e
       JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
       JOIN academic.classes c ON c.org_id = s.org_id AND c.id = s.class_id
      WHERE e.org_id = $1 AND e.student_user_id = $2
      ORDER BY e.academic_year DESC, e.created_at DESC, e.id`,
    [orgId, studentId],
  );
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    status: row.status,
    currentEnrollment: row.admission_no === null ? null : {
      enrollmentId: row.enrollment_id!,
      sectionId: row.section_id!,
      admissionNo: row.admission_no,
      academicYear: row.academic_year!,
      className: row.class_name!,
      gradeLevel: row.grade_level!,
      sectionName: row.section_name!,
    },
    enrollmentHistory: historyResult.rows.map((enrollment) => ({
      enrollmentId: enrollment.enrollment_id,
      admissionNo: enrollment.admission_no,
      academicYear: enrollment.academic_year,
      className: enrollment.class_name,
      sectionName: enrollment.section_name,
      status: enrollment.status,
    })),
    profile: {
      dateOfBirth: row.date_of_birth,
      gender: row.gender,
      phone: row.phone,
      address: row.address,
      bloodGroup: row.blood_group,
      guardianName: row.guardian_name,
      guardianEmail: row.guardian_email,
      guardianPhone: row.guardian_phone,
      guardianRelationship: row.guardian_relationship,
      nationality: row.nationality,
      motherTongue: row.mother_tongue,
      category: row.category,
      religion: row.religion,
      previousSchool: row.previous_school,
      previousTcNo: row.previous_tc_no,
    },
    photoUrl: row.photo_object_name ? `/api/academic/students/${row.id}/photo` : null,
  };
}

// Reads a student's stored photo pointer. Admins may read any student in
// their school; a student may read only their own.
async function readStudentPhotoPointer(
  client: PoolClient,
  viewerId: string,
  viewerIsAdmin: boolean,
  orgId: string,
  studentId: string,
) {
  const result = await client.query<{ object_name: string; content_type: string }>(
    `SELECT p.photo_object_name AS object_name, p.photo_content_type AS content_type
       FROM identity.profiles p
      WHERE p.org_id = $1 AND p.user_id = $2 AND p.photo_object_name IS NOT NULL
        AND ($3::boolean OR p.user_id = $4)
        AND EXISTS (
          SELECT 1 FROM identity.user_roles role
           WHERE role.org_id = p.org_id AND role.user_id = p.user_id AND role.role = 'student'
        )`,
    [orgId, studentId, viewerIsAdmin, viewerId],
  );
  return result.rows[0] ?? null;
}

async function sendStudentPhoto(
  res: FastifyReply,
  viewerId: string,
  viewerIsAdmin: boolean,
  orgId: string,
  studentId: string,
) {
  const media = await withOrg(orgId, (client) =>
    readStudentPhotoPointer(client, viewerId, viewerIsAdmin, orgId, studentId),
  );
  if (!media) {
    return void res.status(404).json(errorBody("NOT_FOUND", "Photo not found or not available to this account."));
  }
  const stored = await readFile({ orgId, objectName: media.object_name });
  const photoBytes = stored ? normalizeStoredHighlightPhoto(stored.bytes) : null;
  if (!stored || !photoBytes) {
    return void res.status(503).json(errorBody("STORAGE_UNAVAILABLE", "This photo is temporarily unavailable."));
  }
  res
    .type(stored.contentType)
    .header("Cache-Control", "private, no-store")
    .header("Vary", "Authorization")
    .send(photoBytes);
}

function isStorageConfiguredError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /bucket|storage|replit|credential|permission/i.test(message);
}

// Sets (or, with null, removes) a student's photo and returns the updated
// profile. The caller must already have checked the administrator role.
async function setStudentPhoto(
  orgId: string,
  studentId: string,
  photo: { bytes: Buffer; contentType: "image/jpeg" | "image/png" | "image/webp" } | null,
) {
  const existing = await withOrg(orgId, async (client) => {
    const result = await client.query<{ photo_object_name: string | null }>(
      `SELECT p.photo_object_name
         FROM identity.users u
         LEFT JOIN identity.profiles p ON p.org_id = u.org_id AND p.user_id = u.id
        WHERE u.org_id = $1 AND u.id = $2
          AND EXISTS (
            SELECT 1 FROM identity.user_roles role
             WHERE role.org_id = u.org_id AND role.user_id = u.id AND role.role = 'student'
          )`,
      [orgId, studentId],
    );
    return result.rowCount ? result.rows[0].photo_object_name : undefined;
  });
  if (existing === undefined) return { kind: "not_found" as const };

  const objectName = photo
    ? `student-photos/${orgId}/${randomUUID()}.${photo.contentType === "image/jpeg" ? "jpg" : photo.contentType.slice("image/".length)}`
    : null;
  if (photo && objectName) {
    try {
      await storeFile({ orgId, objectName, contentType: photo.contentType, bytes: photo.bytes });
    } catch {
      return { kind: "storage_unavailable" as const };
    }
  }

  let profile;
  try {
    profile = await withOrg(orgId, async (client) => {
      await client.query(
        `INSERT INTO identity.profiles (org_id, user_id, photo_object_name, photo_content_type, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (org_id, user_id) DO UPDATE
           SET photo_object_name = EXCLUDED.photo_object_name,
               photo_content_type = EXCLUDED.photo_content_type,
               updated_at = now()`,
        [orgId, studentId, objectName, photo?.contentType ?? null],
      );
      return readStudentProfile(client, orgId, studentId);
    });
  } catch (error) {
    if (objectName) await deleteFile({ orgId, objectName }).catch(() => undefined);
    throw error;
  }
  if (!profile) {
    if (objectName) await deleteFile({ orgId, objectName }).catch(() => undefined);
    return { kind: "not_found" as const };
  }
  if (existing) await deleteFile({ orgId, objectName: existing }).catch(() => undefined);
  return { kind: "updated" as const, profile };
}

router.get("/academic/students/me/photo", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!user.roles.includes("student")) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only student accounts have a student photo."));
  }
  try {
    await sendStudentPhoto(res, user.id, false, user.orgId, user.id);
  } catch (error) {
    if (isStorageConfiguredError(error)) {
      return void res.status(503).json(errorBody("STORAGE_UNAVAILABLE", "Photo storage is not ready."));
    }
    next(error);
  }
});

router.get("/academic/students/:studentId/photo", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  const params = GetStudentPhotoParams.safeParse(req.params);
  if (!params.success) return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid student ID."));
  try {
    await sendStudentPhoto(
      res,
      user.id,
      canManageAcademicSetup(user.roles),
      user.orgId,
      params.data.studentId,
    );
  } catch (error) {
    if (isStorageConfiguredError(error)) {
      return void res.status(503).json(errorBody("STORAGE_UNAVAILABLE", "Photo storage is not ready."));
    }
    next(error);
  }
});

router.put("/academic/students/:studentId/photo", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can change student photos."));
  }
  const params = UpdateStudentPhotoParams.safeParse(req.params);
  const parsed = UpdateStudentPhotoBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid student photo."));
  }
  const photo = parseHighlightPhotoDataUrl(parsed.data.photoDataUrl);
  if (!photo) {
    return void res.status(400).json(errorBody("INVALID_PHOTO", "Choose a JPEG, PNG, or WebP image under 550 KB."));
  }
  if (!parsed.data.photoConsentConfirmed) {
    return void res.status(400).json(errorBody("CONSENT_REQUIRED", "Confirm that photo consent is on file for this student."));
  }

  try {
    const result = await setStudentPhoto(user.orgId, params.data.studentId, photo);
    if (result.kind === "not_found") return void res.status(404).json(errorBody("NOT_FOUND", "Student not found."));
    if (result.kind === "storage_unavailable") {
      return void res.status(503).json(errorBody("STORAGE_UNAVAILABLE", "Photo storage is not ready. Try again."));
    }
    res.json(result.profile);
  } catch (error) {
    next(error);
  }
});

router.delete("/academic/students/:studentId/photo", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can change student photos."));
  }
  const params = DeleteStudentPhotoParams.safeParse(req.params);
  if (!params.success) return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid student ID."));

  try {
    const result = await setStudentPhoto(user.orgId, params.data.studentId, null);
    if (result.kind === "not_found") return void res.status(404).json(errorBody("NOT_FOUND", "Student not found."));
    res.json(result.profile);
  } catch (error) {
    next(error);
  }
});

router.get("/academic/students/:studentId/profile", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can view student profiles."));
  }
  const params = GetStudentProfileParams.safeParse(req.params);
  if (!params.success) return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid student ID."));

  try {
    const profile = await withOrg(user.orgId, (client) =>
      readStudentProfile(client, user.orgId, params.data.studentId),
    );
    if (!profile) return void res.status(404).json(errorBody("NOT_FOUND", "Student not found."));
    res.json(profile);
  } catch (error) {
    next(error);
  }
});

router.get("/academic/students/:studentId/enrollments", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can view enrollment history."));
  }
  const params = GetStudentEnrollmentHistoryParams.safeParse(req.params);
  if (!params.success) return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid student ID."));

  try {
    const history = await withOrg(user.orgId, async (client) => {
      const student = await client.query(
        `SELECT u.id
           FROM identity.users u
          WHERE u.org_id = $1 AND u.id = $2
            AND EXISTS (
              SELECT 1 FROM identity.user_roles role
               WHERE role.org_id = u.org_id AND role.user_id = u.id AND role.role = 'student'
            )`,
        [user.orgId, params.data.studentId],
      );
      if (!student.rowCount) return null;
      const items = await client.query(
        `SELECT e.id, e.admission_no AS "admissionNo", e.academic_year AS "academicYear",
                c.name AS "className", s.name AS "sectionName", e.status,
                e.created_at AS "createdAt", e.ended_at AS "endedAt",
                e.ended_reason AS "endedReason"
           FROM academic.enrollments e
           JOIN academic.sections s ON s.org_id = e.org_id AND s.id = e.section_id
           JOIN academic.classes c ON c.org_id = s.org_id AND c.id = s.class_id
          WHERE e.org_id = $1 AND e.student_user_id = $2
          ORDER BY e.academic_year DESC, e.created_at DESC`,
        [user.orgId, params.data.studentId],
      );
      return { items: items.rows, total: items.rows.length };
    });
    if (!history) return void res.status(404).json(errorBody("NOT_FOUND", "Student not found."));
    res.json(history);
  } catch (error) {
    next(error);
  }
});

router.put("/academic/students/:studentId/profile", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can update student profiles."));
  }
  const params = UpdateStudentProfileParams.safeParse(req.params);
  const parsed = UpdateStudentProfileBody.safeParse(req.body);
  if (!params.success || !parsed.success) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide valid student profile fields."));
  }

  const name = parsed.data.name.trim();
  const email = parsed.data.email.trim().toLowerCase();
  const admissionNo = parsed.data.admissionNo?.trim() || null;
  if (!name || !email || (parsed.data.admissionNo !== undefined && !admissionNo)) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Name, email, and admission number cannot be blank."));
  }

  const clean = (value: string | null) => value?.trim() || null;
  const fields = parsed.data.profile;
  const profile = {
    dateOfBirth: clean(fields.dateOfBirth),
    gender: clean(fields.gender),
    phone: clean(fields.phone),
    address: clean(fields.address),
    bloodGroup: clean(fields.bloodGroup),
    guardianName: clean(fields.guardianName),
    guardianEmail: clean(fields.guardianEmail)?.toLowerCase() ?? null,
    guardianPhone: clean(fields.guardianPhone),
    guardianRelationship: clean(fields.guardianRelationship),
    nationality: fields.nationality?.trim() || null,
    motherTongue: fields.motherTongue?.trim() || null,
    category: fields.category?.trim() || null,
    religion: fields.religion?.trim() || null,
    previousSchool: fields.previousSchool?.trim() || null,
    previousTcNo: fields.previousTcNo?.trim() || null,
  };
  if (profile.dateOfBirth) {
    const parsedDate = new Date(`${profile.dateOfBirth}T00:00:00.000Z`);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== profile.dateOfBirth) {
      return void res.status(400).json(errorBody("INVALID_REQUEST", "Date of birth must be a real date in YYYY-MM-DD format."));
    }
  }
  const hasGuardianContact = !!(
    profile.guardianName || profile.guardianEmail || profile.guardianPhone || profile.guardianRelationship
  );
  if (hasGuardianContact && !profile.guardianName) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Guardian name is required when contact details are provided."));
  }
  if (hasGuardianContact && !profile.guardianEmail && !profile.guardianPhone) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a guardian email or phone number."));
  }

  try {
    const updated = await withOrg(user.orgId, async (client) => {
      const student = await client.query(
        `SELECT u.id
           FROM identity.users u
          WHERE u.org_id = $1 AND u.id = $2
            AND EXISTS (
              SELECT 1 FROM identity.user_roles role
               WHERE role.org_id = u.org_id AND role.user_id = u.id AND role.role = 'student'
            )
          FOR UPDATE OF u`,
        [user.orgId, params.data.studentId],
      );
      if (!student.rowCount) return { kind: "not_found" as const };

      const emailConflict = await client.query(
        `SELECT 1 FROM identity.users
          WHERE org_id = $1 AND lower(email) = $2 AND id <> $3
          LIMIT 1`,
        [user.orgId, email, params.data.studentId],
      );
      if (emailConflict.rowCount) return { kind: "email_conflict" as const };

      const currentEnrollment = await client.query<{ id: string; academic_year: string }>(
        `SELECT id, academic_year
           FROM academic.enrollments
          WHERE org_id = $1 AND student_user_id = $2 AND status = 'active'
          ORDER BY academic_year DESC, created_at DESC, id DESC
          LIMIT 1
          FOR UPDATE`,
        [user.orgId, params.data.studentId],
      );
      const enrollment = currentEnrollment.rows[0];
      if (admissionNo && !enrollment) return { kind: "no_active_enrollment" as const };

      if (admissionNo && enrollment) {
        const admissionConflict = await client.query(
          `SELECT 1 FROM academic.enrollments
            WHERE org_id = $1 AND academic_year = $2 AND status = 'active'
              AND id <> $3 AND upper(admission_no) = upper($4)
            LIMIT 1`,
          [user.orgId, enrollment.academic_year, enrollment.id, admissionNo],
        );
        if (admissionConflict.rowCount) return { kind: "admission_conflict" as const };
      }

      await client.query(
        `UPDATE identity.users
            SET name = $3, email = $4, updated_at = now()
          WHERE org_id = $1 AND id = $2`,
        [user.orgId, params.data.studentId, name, email],
      );
      if (admissionNo && enrollment) {
        await client.query(
          `UPDATE academic.enrollments
              SET admission_no = $3
            WHERE org_id = $1 AND id = $2 AND status = 'active'`,
          [user.orgId, enrollment.id, admissionNo],
        );
      }

      await client.query(
        `INSERT INTO identity.profiles
           (org_id, user_id, date_of_birth, gender, phone, address, blood_group,
            guardian_name, guardian_email, guardian_phone, guardian_relationship,
            nationality, mother_tongue, category, religion, previous_school, previous_tc_no, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, now())
         ON CONFLICT (org_id, user_id) DO UPDATE
           SET date_of_birth = EXCLUDED.date_of_birth,
               gender = EXCLUDED.gender,
               phone = EXCLUDED.phone,
               address = EXCLUDED.address,
               blood_group = EXCLUDED.blood_group,
               guardian_name = EXCLUDED.guardian_name,
               guardian_email = EXCLUDED.guardian_email,
               guardian_phone = EXCLUDED.guardian_phone,
               guardian_relationship = EXCLUDED.guardian_relationship,
               nationality = EXCLUDED.nationality,
               mother_tongue = EXCLUDED.mother_tongue,
               category = EXCLUDED.category,
               religion = EXCLUDED.religion,
               previous_school = EXCLUDED.previous_school,
               previous_tc_no = EXCLUDED.previous_tc_no,
               updated_at = now()`,
        [
          user.orgId, params.data.studentId, profile.dateOfBirth, profile.gender, profile.phone,
          profile.address, profile.bloodGroup, profile.guardianName, profile.guardianEmail,
          profile.guardianPhone, profile.guardianRelationship, profile.nationality ?? null,
          profile.motherTongue ?? null, profile.category ?? null, profile.religion ?? null,
          profile.previousSchool ?? null, profile.previousTcNo ?? null,
        ],
      );
      const result = await readStudentProfile(client, user.orgId, params.data.studentId);
      return result ? { kind: "updated" as const, profile: result } : { kind: "not_found" as const };
    });
    if (updated.kind === "not_found") return void res.status(404).json(errorBody("NOT_FOUND", "Student not found."));
    if (updated.kind === "email_conflict") {
      return void res.status(409).json(errorBody("CONFLICT", "That login email is already used by another account in this school."));
    }
    if (updated.kind === "admission_conflict") {
      return void res.status(409).json(errorBody("CONFLICT", "That admission number is already used for this academic year."));
    }
    if (updated.kind === "no_active_enrollment") {
      return void res.status(409).json(errorBody("CONFLICT", "Admission number can only be changed for a student with an active enrollment."));
    }
    res.json(updated.profile);
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      return void res.status(409).json(errorBody("CONFLICT", "That login email or admission number is already in use."));
    }
    next(error);
  }
});

router.post("/academic/admissions/preview", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can admit students."));
  }
  const parsed = PreviewStudentAdmissionsBody.safeParse(req.body);
  const academicYear = parsed.success ? parsed.data.academicYear.trim() : "";
  if (!parsed.success || academicYear.length < 4 || academicYear.length > 24) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid section, academic year, and student list."));
  }

  try {
    const inspection = await withOrg(user.orgId, (client) =>
      inspectAdmissions(client, user.orgId, parsed.data.sectionId, academicYear, parsed.data.rows, false),
    );
    if (!inspection) return void res.status(404).json(errorBody("NOT_FOUND", "Section not found."));
    res.json({
      sectionId: inspection.section.id,
      sectionName: inspection.section.name,
      academicYear,
      capacity: inspection.section.capacity,
      activeEnrollmentCount: inspection.activeEnrollmentCount,
      seatsAvailable: inspection.seatsAvailable,
      valid: inspection.valid,
      items: inspection.items,
      errors: inspection.errors,
      nameMatches: inspection.nameMatches,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/admissions", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can admit students."));
  }
  const parsed = CreateStudentAdmissionsBody.safeParse(req.body);
  const academicYear = parsed.success ? parsed.data.academicYear.trim() : "";
  if (!parsed.success || academicYear.length < 4 || academicYear.length > 24) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid section, academic year, and student list."));
  }

  const createdSupabaseUserIds: string[] = [];
  try {
    const preliminary = await withOrg(user.orgId, (client) =>
      inspectAdmissions(client, user.orgId, parsed.data.sectionId, academicYear, parsed.data.rows, false),
    );
    if (!preliminary) return void res.status(404).json(errorBody("NOT_FOUND", "Section not found."));
    if (!preliminary.valid) {
      return void res.status(409).json({
        error: { code: "CONFLICT", message: "Resolve the admission preview errors and try again.", details: preliminary.errors },
      });
    }
    if (preliminary.nameMatches.length && !parsed.data.confirmNameMatches) {
      return void res.status(409).json(errorBody(
        "NAME_MATCH_CONFIRMATION_REQUIRED",
        "Review the same-name student matches and confirm they are different students before creating accounts.",
      ));
    }

    const preparedRows = preliminary.items.map(({
      name, email, admissionNo, dateOfBirth, gender, phone, address, bloodGroup,
      guardianName, guardianEmail, guardianPhone, guardianRelationship,
    }) => ({
      name, email, admissionNo, dateOfBirth: dateOfBirth ?? undefined,
      gender: gender ?? undefined, phone: phone ?? undefined, address: address ?? undefined,
      bloodGroup: bloodGroup ?? undefined, guardianName: guardianName ?? undefined,
      guardianEmail: guardianEmail ?? undefined, guardianPhone: guardianPhone ?? undefined,
      guardianRelationship: guardianRelationship ?? undefined,
    }));
    const credentialRows = await generateAdmissionPasswords(preparedRows);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const result = await withOrg(user.orgId, async (client) => {
      const current = await inspectAdmissions(
        client,
        user.orgId,
        parsed.data.sectionId,
        academicYear,
        preparedRows,
        true,
      );
      if (!current) return { kind: "section_not_found" as const };
      if (!current.valid) return { kind: "invalid" as const, errors: current.errors };
      if (current.nameMatches.length && !parsed.data.confirmNameMatches) {
        return { kind: "name_match_confirmation_required" as const, nameMatches: current.nameMatches };
      }

      const created = [];
      for (const [index, item] of current.items.entries()) {
        const credential = credentialRows[index]!;
        let supabaseUserId: string;
        try {
          supabaseUserId = (await adminCreateUser({
            email: item.email,
            password: credential.temporaryPassword,
            emailConfirm: true,
          })).id;
        } catch (error) {
          if (error instanceof SupabaseUserExistsError) {
            return {
              kind: "supabase_conflict" as const,
              email: item.email,
            };
          }
          throw error;
        }
        createdSupabaseUserIds.push(supabaseUserId);
        const account = await client.query<{ id: string }>(
          `INSERT INTO identity.users
             (org_id, email, name, password_hash, supabase_user_id, must_change_password, temporary_password_expires_at)
           VALUES ($1, $2, $3, NULL, $4, true, $5)
           RETURNING id`,
          [user.orgId, item.email, item.name, supabaseUserId, expiresAt],
        );
        const studentId = account.rows[0]!.id;
        await client.query(
          `INSERT INTO identity.user_roles (org_id, user_id, role)
           VALUES ($1, $2, 'student')`,
          [user.orgId, studentId],
        );
        await client.query(
          `INSERT INTO identity.profiles
             (org_id, user_id, date_of_birth, gender, phone, address, blood_group,
              guardian_name, guardian_email, guardian_phone, guardian_relationship)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            user.orgId, studentId, item.dateOfBirth, item.gender, item.phone, item.address,
            item.bloodGroup, item.guardianName, item.guardianEmail, item.guardianPhone,
            item.guardianRelationship,
          ],
        );
        const enrollment = await client.query(
          `INSERT INTO academic.enrollments
             (org_id, student_user_id, section_id, admission_no, academic_year)
           VALUES ($1, $2, $3, $4, $5)`,
          [user.orgId, studentId, current.section.id, item.admissionNo, academicYear],
        );
        if (!enrollment.rowCount) throw new Error("Admission enrollment was not created.");
        created.push({
          id: studentId,
          name: item.name,
          email: item.email,
          admissionNo: item.admissionNo,
          sectionId: current.section.id,
          sectionName: current.section.name,
          academicYear,
          temporaryPassword: credential.temporaryPassword,
          temporaryPasswordExpiresAt: expiresAt.toISOString(),
        });
      }
      return { kind: "created" as const, items: created };
    });

    if (result.kind === "section_not_found") {
      await compensateSupabaseUsers(createdSupabaseUserIds);
      return void res.status(404).json(errorBody("NOT_FOUND", "Section not found."));
    }
    if (result.kind === "supabase_conflict") {
      await compensateSupabaseUsers(createdSupabaseUserIds);
      return void res.status(409).json(errorBody("CONFLICT", `A Supabase account already exists for ${result.email}. Use a different email address.`));
    }
    if (result.kind === "invalid") {
      await compensateSupabaseUsers(createdSupabaseUserIds);
      return void res.status(409).json({
        error: { code: "CONFLICT", message: "The section or student data changed after preview. Review the errors and try again.", details: result.errors },
      });
    }
    if (result.kind === "name_match_confirmation_required") {
      return void res.status(409).json({
        error: {
          code: "NAME_MATCH_CONFIRMATION_REQUIRED",
          message: "A student with this name appeared after the preview. Preview admissions again and review the match.",
          details: result.nameMatches,
        },
      });
    }
    res.status(201).json({ items: result.items, total: result.items.length });
  } catch (error: any) {
    await compensateSupabaseUsers(createdSupabaseUserIds);
    if (error?.code === "23505") {
      return void res.status(409).json(errorBody("CONFLICT", "An email or admission number was claimed by another request. Preview the batch again."));
    }
    next(error);
  }
});

router.patch("/academic/enrollments/:enrollmentId", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!canManageAcademicSetup(user.roles)) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only administrators can change enrollment years."));
  }
  const params = UpdateEnrollmentYearParams.safeParse(req.params);
  const body = UpdateEnrollmentYearBody.safeParse(req.body);
  const academicYear = body.success ? body.data.academicYear.trim() : "";
  if (!params.success || !body.success || academicYear.length < 4) {
    return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid enrollment ID and academic year."));
  }

  try {
    const updated = await withOrg(user.orgId, async (client) => {
      const result = await client.query(
        `UPDATE academic.enrollments
            SET academic_year = $3
          WHERE org_id = $1 AND id = $2
          RETURNING id, student_user_id, admission_no, section_id, status, academic_year`,
        [user.orgId, params.data.enrollmentId, academicYear],
      );
      if (!result.rowCount) return null;
      const enrollment = result.rows[0];
      const student = await client.query(
        `SELECT u.name, s.name AS section_name
           FROM identity.users u
           JOIN academic.sections s ON s.org_id = u.org_id
          WHERE u.org_id = $1 AND u.id = $2 AND s.id = $3`,
        [user.orgId, enrollment.student_user_id, enrollment.section_id],
      );
      if (!student.rowCount) return null;
      return {
        id: enrollment.student_user_id,
        enrollmentId: enrollment.id,
        name: student.rows[0].name,
        admissionNo: enrollment.admission_no,
        sectionId: enrollment.section_id,
        sectionName: student.rows[0].section_name,
        status: enrollment.status,
        academicYear: enrollment.academic_year,
      };
    });
    if (!updated) return void res.status(404).json(errorBody("NOT_FOUND", "Enrollment not found."));
    res.json(updated);
  } catch (error: any) {
    if (error?.code === "23505") {
      return void res.status(409).json(errorBody("CONFLICT", "That student already has an enrollment for this academic year."));
    }
    next(error);
  }
});

router.get("/academic/consents/review-status", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!user.roles.includes("parent")) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only a guardian can review consent choices."));
  }

  try {
    const result = await withOrg(user.orgId, (client) =>
      client.query<{ required: boolean; reviewed_at: Date | null }>(
        `SELECT EXISTS (
           SELECT 1 FROM identity.guardian_links
            WHERE org_id = $1 AND guardian_user_id = $2
         ) AS required,
         (SELECT reviewed_at FROM academic.guardian_consent_reviews
           WHERE org_id = $1 AND guardian_user_id = $2) AS reviewed_at`,
        [user.orgId, user.id],
      ),
    );
    const row = result.rows[0];
    res.json({ required: row?.required ?? false, reviewedAt: row?.reviewed_at?.toISOString() ?? null });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/consents/review", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!user.roles.includes("parent")) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only a guardian can review consent choices."));
  }

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const saved = await client.query<{ reviewed_at: Date }>(
        `INSERT INTO academic.guardian_consent_reviews (org_id, guardian_user_id)
         VALUES ($1, $2)
         ON CONFLICT (org_id, guardian_user_id)
         DO UPDATE SET reviewed_at = now()
         RETURNING reviewed_at`,
        [user.orgId, user.id],
      );
      const linked = await client.query(
        `SELECT 1 FROM identity.guardian_links
          WHERE org_id = $1 AND guardian_user_id = $2
          LIMIT 1`,
        [user.orgId, user.id],
      );
      return { required: Boolean(linked.rowCount), reviewedAt: saved.rows[0]?.reviewed_at ?? null };
    });
    res.json({ required: result.required, reviewedAt: result.reviewedAt?.toISOString() ?? null });
  } catch (error) {
    next(error);
  }
});

router.get("/academic/consents", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!user.roles.includes("parent")) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only a linked guardian can view consent choices."));
  }

  try {
    const result = await withOrg(user.orgId, (client) =>
      client.query<{
        student_id: string;
        student_name: string;
        purpose: ConsentPurpose;
        granted: boolean;
        granted_at: Date | null;
        revoked_at: Date | null;
      }>(
        `SELECT gl.student_user_id AS student_id, student.name AS student_name,
                purposes.purpose,
                (latest.id IS NOT NULL AND latest.revoked_at IS NULL) AS granted,
                latest.granted_at, latest.revoked_at
           FROM identity.guardian_links gl
           JOIN identity.users student
             ON student.id = gl.student_user_id AND student.org_id = gl.org_id
           CROSS JOIN (VALUES
             ('live_view'::text), ('recording'::text), ('photo'::text), ('data_processing'::text)
           ) AS purposes(purpose)
           LEFT JOIN LATERAL (
             SELECT c.id, c.granted_at, c.revoked_at
               FROM academic.consents c
              WHERE c.org_id = gl.org_id AND c.parent_id = gl.guardian_user_id
                AND c.student_id = gl.student_user_id AND c.purpose = purposes.purpose
              ORDER BY c.granted_at DESC
              LIMIT 1
           ) latest ON true
          WHERE gl.org_id = $1 AND gl.guardian_user_id = $2
          ORDER BY student.name, purposes.purpose`,
        [user.orgId, user.id],
      ),
    );
    res.json({
      items: result.rows.map((row) => ({
        studentId: row.student_id,
        studentName: row.student_name,
        purpose: row.purpose,
        granted: row.granted,
        grantedAt: row.granted_at?.toISOString() ?? null,
        revokedAt: row.revoked_at?.toISOString() ?? null,
      })),
      total: result.rowCount ?? result.rows.length,
    });
  } catch (error) {
    next(error);
  }
});

router.post("/academic/consents", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!user.roles.includes("parent")) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only a linked guardian can grant consent."));
  }
  const parsed = GrantConsentBody.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid student and consent purpose."));
  if (unavailableConsentPurposes.has(parsed.data.purpose)) {
    return void res.status(409).json(errorBody("FEATURE_UNAVAILABLE", "Recording and photo features are not enabled."));
  }

  try {
    const record = await withOrg(user.orgId, async (client) => {
      const link = await client.query(
        `SELECT 1 FROM identity.guardian_links
          WHERE org_id = $1 AND guardian_user_id = $2 AND student_user_id = $3`,
        [user.orgId, user.id, parsed.data.studentId],
      );
      if (!link.rowCount) return null;

      let consent = await client.query<{ granted_at: Date; revoked_at: Date | null }>(
        `INSERT INTO academic.consents (org_id, parent_id, student_id, purpose, granted_by)
         VALUES ($1, $2, $3, $4, $2)
         ON CONFLICT (org_id, parent_id, student_id, purpose) WHERE revoked_at IS NULL
         DO NOTHING
         RETURNING granted_at, revoked_at`,
        [user.orgId, user.id, parsed.data.studentId, parsed.data.purpose],
      );
      if (!consent.rowCount) {
        consent = await client.query<{ granted_at: Date; revoked_at: Date | null }>(
          `SELECT granted_at, revoked_at FROM academic.consents
            WHERE org_id = $1 AND parent_id = $2 AND student_id = $3
              AND purpose = $4 AND revoked_at IS NULL
            ORDER BY granted_at DESC LIMIT 1`,
          [user.orgId, user.id, parsed.data.studentId, parsed.data.purpose],
        );
      }
      const student = await client.query<{ name: string }>(
        "SELECT name FROM identity.users WHERE org_id = $1 AND id = $2",
        [user.orgId, parsed.data.studentId],
      );
      const row = consent.rows[0];
      if (!row || !student.rows[0]) return null;
      return {
        studentId: parsed.data.studentId,
        studentName: student.rows[0].name,
        purpose: parsed.data.purpose,
        granted: row.revoked_at === null,
        grantedAt: row.granted_at.toISOString(),
        revokedAt: row.revoked_at?.toISOString() ?? null,
      };
    });
    if (!record) return void res.status(403).json(errorBody("FORBIDDEN", "This student is not linked to your guardian account."));
    res.status(201).json(record);
  } catch (error) {
    next(error);
  }
});

router.delete("/academic/consents/:studentId/:purpose", requireAuth, async (req, res, next) => {
  const user = req.campusUser;
  if (!user) return void res.status(401).json(errorBody("UNAUTHENTICATED", "Sign in to continue."));
  if (!user.roles.includes("parent")) {
    return void res.status(403).json(errorBody("FORBIDDEN", "Only a linked guardian can revoke consent."));
  }
  const params = RevokeConsentParams.safeParse(req.params);
  if (!params.success) return void res.status(400).json(errorBody("INVALID_REQUEST", "Provide a valid student and consent purpose."));

  try {
    const result = await withOrg(user.orgId, async (client) => {
      const link = await client.query(
        `SELECT 1 FROM identity.guardian_links
          WHERE org_id = $1 AND guardian_user_id = $2 AND student_user_id = $3`,
        [user.orgId, user.id, params.data.studentId],
      );
      if (!link.rowCount) return null;
      const revoked = await client.query(
        `UPDATE academic.consents SET revoked_at = now()
          WHERE org_id = $1 AND parent_id = $2 AND student_id = $3
            AND purpose = $4 AND revoked_at IS NULL
          RETURNING id`,
        [user.orgId, user.id, params.data.studentId, params.data.purpose],
      );
      return Boolean(revoked.rowCount);
    });
    if (result === null) return void res.status(403).json(errorBody("FORBIDDEN", "This student is not linked to your guardian account."));
    res.json({ revoked: result });
  } catch (error) {
    next(error);
  }
});
};

export default routes;
