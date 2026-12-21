-- Migration 235: the oo-ee-aa cat (Supreme Tab > Scare) rides on the same table as the jump scare.
-- kind: 'scare' (the original) or 'cat'. For the cat, duration_ms is how long it stays on screen and effects is the list of
-- effects chosen (fade in, fade out, zoom, spin, shake, bounce, rainbow, flash). Safe to re-run.

alter table scares add column if not exists kind text not null default 'scare';
alter table scares add column if not exists duration_ms integer;
alter table scares add column if not exists effects text[] not null default '{}';
