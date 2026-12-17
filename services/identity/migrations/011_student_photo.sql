-- Admin-managed student photo. The image bytes live in school.stored_files;
-- these columns only point at the stored object (both NULL or both set).
-- The content type needs an explicit IS NOT NULL: a CHECK that evaluates to
-- unknown passes, so `NULL IN (...)` alone would let a half-set photo through.
-- campus_app already holds table-level DML grants on identity.profiles (identity:004).
ALTER TABLE identity.profiles
  ADD COLUMN photo_object_name text,
  ADD COLUMN photo_content_type text;

ALTER TABLE identity.profiles
  ADD CONSTRAINT profiles_student_photo_complete CHECK (
    (photo_object_name IS NULL AND photo_content_type IS NULL)
    OR (
      photo_object_name IS NOT NULL
      AND photo_content_type IS NOT NULL
      AND photo_content_type IN ('image/jpeg', 'image/png', 'image/webp')
    )
  );

INSERT INTO public.schema_migrations (version) VALUES ('identity:011');
