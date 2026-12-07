-- A photo on each employee file (Database > Employees). It's also used on their email signature. Safe to re-run.
alter table employees add column if not exists photo_url text;
