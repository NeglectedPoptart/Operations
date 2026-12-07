-- A photo per person for the email signature (Marketing > Email Signatures > People). The image itself lives in the
-- marketing-assets storage bucket (signature-photos folder); this holds its public link. Safe to re-run.
alter table signature_people add column if not exists photo_url text not null default '';
