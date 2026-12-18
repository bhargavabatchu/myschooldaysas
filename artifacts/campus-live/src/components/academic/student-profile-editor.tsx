"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetStudentsQueryKey,
  getGetStudentProfileQueryKey,
  useDeleteStudentPhoto,
  useGetStudentProfile,
  useResetPassword,
  useUpdateStudentPhoto,
  useUpdateStudentProfile,
} from "@workspace/api-client-react";
import type { StudentProfileFields, StudentProfileResponse, TemporaryPasswordResult } from "@workspace/api-client-react";
import { Camera, KeyRound, Save, Trash2, X } from "lucide-react";
import { StudentEnrollmentManager } from "./student-enrollment-manager";
import { usePhotoObjectUrl } from "./use-photo-object-url";
import { getAccessToken } from "../../auth-token";
import { imageToCompressedDataUrl } from "../../lib/photo";

const emptyProfile: StudentProfileFields = {
  dateOfBirth: null,
  gender: null,
  phone: null,
  address: null,
  bloodGroup: null,
  guardianName: null,
  guardianEmail: null,
  guardianPhone: null,
  guardianRelationship: null,
};

const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Could not save the profile.";

// Administrators reset a student's password here. The new temporary password
// is shown once and expires in seven days; the student must set their own at
// the next sign-in.
function ResetPasswordControl({ studentId }: { studentId: string }) {
  const [result, setResult] = useState<TemporaryPasswordResult | null>(null);
  const reset = useResetPassword({
    mutation: {
      onSuccess: (issued) => {
        setResult(issued);
        window.setTimeout(() => setResult(null), 10 * 60 * 1000);
      },
    },
  });
  return (
    <div className="mt-4 rounded-xl border border-[hsl(var(--border))] p-3 md:p-4" data-testid="student-reset-password">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 text-xs font-bold">Password</h3>
          <p className="mb-0 mt-1 text-xs text-[hsl(var(--muted-foreground))]">Issue a fresh temporary password if the student forgot theirs or the old one expired.</p>
        </div>
        <button
          type="button"
          className="btn btn-muted min-h-9 px-3 text-xs"
          disabled={reset.isPending}
          onClick={() => { setResult(null); if (window.confirm("Issue a new temporary password for this student? Their current one stops working.")) reset.mutate({ userId: studentId }); }}
        >
          <KeyRound size={14}/>{reset.isPending ? "Issuing…" : "Reset password"}
        </button>
      </div>
      {result && (
        <div className="mt-3 rounded-lg border border-[hsl(var(--brand-accent))] bg-[hsl(var(--accent)/.14)] p-3">
          <p className="m-0 text-xs font-bold">New temporary password — shown once. Copy it now.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="rounded bg-[hsl(var(--card))] px-2.5 py-1.5 text-sm font-extrabold tracking-wide">{result.temporaryPassword}</code>
            <button type="button" className="btn btn-muted min-h-8 px-2 text-[11px]" onClick={() => void navigator.clipboard.writeText(result.temporaryPassword)}>Copy</button>
            <span className="text-[11px] text-[hsl(var(--muted-foreground))]">Expires {new Date(result.expiresAt).toLocaleString("en-IN")}</span>
          </div>
          <p className="mb-0 mt-2 text-[11px] text-[hsl(var(--muted-foreground))]">The student signs in with their email and this password, then sets their own.</p>
        </div>
      )}
      {reset.isError && <p role="alert" className="mb-0 mt-2 text-xs text-[hsl(var(--destructive))]">{errorMessage(reset.error)}</p>}
    </div>
  );
}

// Administrators add, replace, or remove a student's photo here. The photo
// is private, so it is fetched with the bearer token rather than an <img src>.
function StudentPhotoControl({ studentId, photoUrl, studentName }: { studentId: string; photoUrl: string | null; studentName: string }) {
  const queryClient = useQueryClient();
  const [version, setVersion] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<string | null>(null);
  const src = usePhotoObjectUrl(photoUrl, version);

  const applyResult = (result: StudentProfileResponse) => {
    queryClient.setQueryData(getGetStudentProfileQueryKey(studentId), result);
    setFile(null);
    setConsent(false);
    setVersion(current => current + 1);
  };
  const upload = useUpdateStudentPhoto({ mutation: { onSuccess: applyResult } });
  const remove = useDeleteStudentPhoto({ mutation: { onSuccess: applyResult } });

  async function savePhoto() {
    if (!file) return;
    setPreparing(true);
    setPrepareError(null);
    try {
      const photoDataUrl = await imageToCompressedDataUrl(file);
      upload.mutate({ studentId, data: { photoDataUrl, photoConsentConfirmed: consent } });
    } catch (error) {
      setPrepareError(error instanceof Error ? error.message : "This photo could not be prepared.");
    } finally {
      setPreparing(false);
    }
  }

  const busy = preparing || upload.isPending || remove.isPending;
  return (
    <div className="mt-4 rounded-xl border border-[hsl(var(--border))] p-3 md:p-4" data-testid="student-photo-control">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-full border border-[hsl(var(--border))] bg-[hsl(var(--brand-mint))] text-lg font-extrabold text-[hsl(var(--brand-mint-ink))]">
          {src ? <img src={src} alt={`${studentName}'s photo`} className="h-full w-full object-cover" /> : (studentName.trim()[0] ?? "S").toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="m-0 text-xs font-bold">Student photo</h3>
          <p className="mb-0 mt-1 text-xs text-[hsl(var(--muted-foreground))]">Shown on the student's home screen. JPEG, PNG, or WebP; it is resized automatically.</p>
          <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-1.5 text-xs font-semibold hover:border-[hsl(var(--primary)/.35)]">
            <Camera size={14}/>
            {file ? file.name : "Choose photo"}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setConsent(false); setPrepareError(null); }} />
          </label>
        </div>
      </div>
      {file && (
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[hsl(var(--border))] pt-3">
          <label className="flex items-center gap-2 text-xs font-medium">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            Photo consent is on file for this student
          </label>
          <button type="button" className="btn btn-primary min-h-9 px-3 text-xs" disabled={busy || !consent} onClick={savePhoto}>
            <Save size={14}/>{busy ? "Saving…" : "Save photo"}
          </button>
          <button type="button" className="btn btn-muted min-h-9 px-3 text-xs" disabled={busy} onClick={() => { setFile(null); setConsent(false); }}>Cancel</button>
        </div>
      )}
      {!file && photoUrl && (
        <div className="mt-3 border-t border-[hsl(var(--border))] pt-3">
          <button type="button" className="btn btn-muted min-h-9 px-3 text-xs" disabled={busy} onClick={() => remove.mutate({ studentId })}>
            <Trash2 size={14}/>{remove.isPending ? "Removing…" : "Remove photo"}
          </button>
        </div>
      )}
      {prepareError && <p role="alert" className="mb-0 mt-2 text-xs text-[hsl(var(--destructive))]">{prepareError}</p>}
      {(upload.isError || remove.isError) && <p role="alert" className="mb-0 mt-2 text-xs text-[hsl(var(--destructive))]">{errorMessage(upload.error ?? remove.error)}</p>}
    </div>
  );
}

export function StudentProfileEditor({
  studentId,
  onClose,
}: {
  studentId: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const profileQuery = useGetStudentProfile(studentId, {
    query: { enabled: !!studentId },
  });
  const [draft, setDraft] = useState<StudentProfileFields>(emptyProfile);
  const [identityDraft, setIdentityDraft] = useState({ name: "", email: "", admissionNo: "" });
  const [saved, setSaved] = useState(false);
  const update = useUpdateStudentProfile({
    mutation: {
      onSuccess: (result) => {
        setDraft(result.profile);
        setIdentityDraft({
          name: result.name,
          email: result.email,
          admissionNo: result.currentEnrollment?.admissionNo ?? "",
        });
        setSaved(true);
        queryClient.setQueryData(getGetStudentProfileQueryKey(studentId), result);
        queryClient.invalidateQueries({ queryKey: getGetStudentsQueryKey() });
      },
    },
  });

  useEffect(() => {
    if (profileQuery.data) {
      setDraft(profileQuery.data.profile);
      setIdentityDraft({
        name: profileQuery.data.name,
        email: profileQuery.data.email,
        admissionNo: profileQuery.data.currentEnrollment?.admissionNo ?? "",
      });
      setSaved(false);
    }
  }, [profileQuery.data]);

  function setField<K extends keyof StudentProfileFields>(field: K, value: StudentProfileFields[K]) {
    setDraft((current) => ({ ...current, [field]: value }));
    setSaved(false);
  }

  // Opens a printable certificate/TC page. The endpoint requires the bearer
  // token, so fetch it as a blob and open the object URL.
  async function openCertificate(kind: "tc" | "bonafide" | "study" | "character") {
    const token = getAccessToken();
    if (!token) return;
    const path = kind === "tc"
      ? `/api/academic/students/${encodeURIComponent(studentId)}/tc`
      : `/api/academic/students/${encodeURIComponent(studentId)}/certificates/${kind}`;
    const response = await fetch(path, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) return;
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    update.mutate({
      studentId,
      data: {
        name: identityDraft.name,
        email: identityDraft.email,
        ...(profileQuery.data?.currentEnrollment ? { admissionNo: identityDraft.admissionNo } : {}),
        profile: draft,
      },
    });
  }

  if (profileQuery.isLoading) {
    return <div data-testid="student-profile-editor" className="surface mt-5 p-5 text-sm text-[hsl(var(--muted-foreground))]" role="status">Loading student profile…</div>;
  }
  if (profileQuery.isError || !profileQuery.data) {
    return <div data-testid="student-profile-editor" className="surface mt-5 p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="m-0 text-sm text-[hsl(var(--destructive))]" role="alert">{errorMessage(profileQuery.error)}</p>
        <button type="button" className="btn btn-muted min-h-9 px-3" onClick={onClose} aria-label="Close student profile"><X size={16}/></button>
      </div>
    </div>;
  }

  const { data } = profileQuery;
  return (
    <section data-testid="student-profile-editor" className="surface mt-5 p-4 md:p-5" aria-labelledby="student-profile-heading">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[hsl(var(--border))] pb-4">
        <div>
          <p className="mb-1 text-[10px] font-bold uppercase tracking-[.14em] text-[hsl(var(--muted-foreground))]">Student profile</p>
          <h2 id="student-profile-heading" className="display m-0 text-lg font-extrabold">{data.name}</h2>
          <p className="mb-0 mt-1 text-xs text-[hsl(var(--muted-foreground))]">{data.email}</p>
          <p className="mb-0 mt-1 text-xs text-[hsl(var(--muted-foreground))]">
            {data.currentEnrollment
              ? `${data.currentEnrollment.className} · ${data.currentEnrollment.sectionName} · ${data.currentEnrollment.admissionNo} · ${data.currentEnrollment.academicYear}`
              : "No active enrollment"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!data.currentEnrollment && data.enrollmentHistory.length > 0 && (
            <button type="button" className="btn btn-primary min-h-9 px-3" onClick={() => openCertificate("tc")}>Transfer certificate</button>
          )}
          {data.currentEnrollment && (
            <div className="flex items-center gap-2">
              <button type="button" className="btn btn-muted min-h-9 px-3 text-xs" onClick={() => openCertificate("bonafide")}>Bonafide</button>
              <button type="button" className="btn btn-muted min-h-9 px-3 text-xs" onClick={() => openCertificate("study")}>Study</button>
              <button type="button" className="btn btn-muted min-h-9 px-3 text-xs" onClick={() => openCertificate("character")}>Character</button>
            </div>
          )}
          <button type="button" className="btn btn-muted min-h-9 px-3" onClick={onClose} aria-label="Close student profile"><X size={16}/><span className="ml-1">Close</span></button>
        </div>
      </div>

      <StudentPhotoControl studentId={studentId} photoUrl={data.photoUrl} studentName={data.name} />

      <ResetPasswordControl studentId={studentId} />

      <div className="mt-4 border-b border-[hsl(var(--border))] pb-4">
        <h3 className="m-0 text-xs font-bold">Enrollment history</h3>
        {data.enrollmentHistory.length ? (
          <ul className="mb-0 mt-2 grid gap-2 sm:grid-cols-2">
            {data.enrollmentHistory.map((enrollment) => (
              <li key={enrollment.enrollmentId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[hsl(var(--background))] px-3 py-2 text-xs">
                <span className="font-semibold">{enrollment.className} · {enrollment.sectionName} · {enrollment.academicYear}</span>
                <span className="text-[hsl(var(--muted-foreground))]">{enrollment.admissionNo} · {enrollment.status}</span>
              </li>
            ))}
          </ul>
        ) : <p className="mb-0 mt-2 text-xs text-[hsl(var(--muted-foreground))]">No enrollment history.</p>}
      </div>

      <form onSubmit={submit} className="mt-4 grid gap-3 md:grid-cols-2">
        <h3 className="m-0 text-xs font-bold md:col-span-2">Student details</h3>
        <label className="text-xs font-semibold">Student name
          <input
            className="field mt-1.5"
            required
            maxLength={120}
            value={identityDraft.name}
            onChange={(event) => { setIdentityDraft((current) => ({ ...current, name: event.target.value })); setSaved(false); }}
          />
        </label>
        <label className="text-xs font-semibold">Login email
          <input
            className="field mt-1.5"
            type="email"
            required
            maxLength={254}
            autoComplete="off"
            value={identityDraft.email}
            onChange={(event) => { setIdentityDraft((current) => ({ ...current, email: event.target.value })); setSaved(false); }}
          />
          <span className="mt-1 block font-normal text-[hsl(var(--muted-foreground))]">Changing this changes the email used at the next sign-in.</span>
        </label>
        <label className="text-xs font-semibold">Current admission number
          <input
            className="field mt-1.5"
            required={!!data.currentEnrollment}
            maxLength={40}
            disabled={!data.currentEnrollment}
            value={identityDraft.admissionNo}
            onChange={(event) => { setIdentityDraft((current) => ({ ...current, admissionNo: event.target.value })); setSaved(false); }}
          />
          <span className="mt-1 block font-normal text-[hsl(var(--muted-foreground))]">
            {data.currentEnrollment ? "Only the current enrollment changes; historical admission numbers stay unchanged." : "A withdrawn student has no current admission number to edit."}
          </span>
        </label>
        <label className="text-xs font-semibold">Date of birth
          <input className="field mt-1.5" type="date" value={draft.dateOfBirth ?? ""} onChange={(event) => setField("dateOfBirth", event.target.value || null)} />
        </label>
        <label className="text-xs font-semibold">Gender
          <input className="field mt-1.5" maxLength={40} value={draft.gender ?? ""} onChange={(event) => setField("gender", event.target.value || null)} />
        </label>
        <label className="text-xs font-semibold">Student phone
          <input className="field mt-1.5" type="tel" maxLength={32} value={draft.phone ?? ""} onChange={(event) => setField("phone", event.target.value || null)} />
        </label>
        <label className="text-xs font-semibold">Blood group
          <input className="field mt-1.5" maxLength={8} value={draft.bloodGroup ?? ""} placeholder="e.g. O+" onChange={(event) => setField("bloodGroup", event.target.value || null)} />
        </label>
        <label className="text-xs font-semibold md:col-span-2">Address
          <textarea className="field mt-1.5 min-h-20" maxLength={500} value={draft.address ?? ""} onChange={(event) => setField("address", event.target.value || null)} />
        </label>

        <div className="mt-1 border-t border-[hsl(var(--border))] pt-3 md:col-span-2">
          <h3 className="m-0 text-xs font-bold">Guardian contact</h3>
          <p className="mb-3 mt-1 text-xs text-[hsl(var(--muted-foreground))]">These are contact details only; they do not create a guardian account or access link.</p>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs font-semibold">Guardian name
              <input className="field mt-1.5" maxLength={120} value={draft.guardianName ?? ""} onChange={(event) => setField("guardianName", event.target.value || null)} />
            </label>
            <label className="text-xs font-semibold">Relationship
              <input className="field mt-1.5" maxLength={40} value={draft.guardianRelationship ?? ""} onChange={(event) => setField("guardianRelationship", event.target.value || null)} />
            </label>
            <label className="text-xs font-semibold">Guardian email
              <input className="field mt-1.5" type="email" maxLength={254} value={draft.guardianEmail ?? ""} onChange={(event) => setField("guardianEmail", event.target.value || null)} />
            </label>
            <label className="text-xs font-semibold">Guardian phone
              <input className="field mt-1.5" type="tel" maxLength={32} value={draft.guardianPhone ?? ""} onChange={(event) => setField("guardianPhone", event.target.value || null)} />
            </label>
          </div>
        </div>

        <div className="mt-1 border-t border-[hsl(var(--border))] pt-3 md:col-span-2">
          <h3 className="m-0 text-xs font-bold">Additional records</h3>
          <p className="mb-3 mt-1 text-xs text-[hsl(var(--muted-foreground))]">School-register details: nationality, background, and the student's previous school (for TC verification).</p>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-xs font-semibold">Nationality
              <input className="field mt-1.5" maxLength={80} value={draft.nationality ?? ""} onChange={(event) => setField("nationality", event.target.value || null)} />
            </label>
            <label className="text-xs font-semibold">Mother tongue
              <input className="field mt-1.5" maxLength={80} value={draft.motherTongue ?? ""} onChange={(event) => setField("motherTongue", event.target.value || null)} />
            </label>
            <label className="text-xs font-semibold">Category
              <input className="field mt-1.5" maxLength={80} value={draft.category ?? ""} onChange={(event) => setField("category", event.target.value || null)} />
            </label>
            <label className="text-xs font-semibold">Religion
              <input className="field mt-1.5" maxLength={80} value={draft.religion ?? ""} onChange={(event) => setField("religion", event.target.value || null)} />
            </label>
            <label className="text-xs font-semibold md:col-span-2">Previous school
              <input className="field mt-1.5" maxLength={200} value={draft.previousSchool ?? ""} onChange={(event) => setField("previousSchool", event.target.value || null)} />
            </label>
            <label className="text-xs font-semibold">Previous school TC number
              <input className="field mt-1.5" maxLength={80} value={draft.previousTcNo ?? ""} onChange={(event) => setField("previousTcNo", event.target.value || null)} />
            </label>
          </div>
        </div>

        {update.isError && <p role="alert" className="m-0 text-xs text-[hsl(var(--destructive))] md:col-span-2">{errorMessage(update.error)}</p>}
        {saved && <p role="status" className="m-0 text-xs text-[hsl(var(--primary))] md:col-span-2">Student details saved.</p>}
        <div className="flex justify-end md:col-span-2">
          <button className="btn btn-primary min-h-9 px-4" disabled={update.isPending}>
            <Save size={15}/>{update.isPending ? "Saving…" : "Save profile"}
          </button>
        </div>
      </form>
      <StudentEnrollmentManager studentId={studentId} currentEnrollment={data.currentEnrollment} />
    </section>
  );
}
