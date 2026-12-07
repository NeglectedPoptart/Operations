-- Email signatures (Marketing > Email Signatures): signature designs and the people they are filled in for.
-- An Outlook add-in (deployed once from the Microsoft 365 admin center) asks HOPS for each sender's signature when a
-- message is started - web, new Outlook, classic Outlook, Mac and the phone apps. Safe to re-run.

create table if not exists signature_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- The design (layout, colors, logo, banner, company lines, disclaimer ...) - see src/lib/signature/types.ts.
  config jsonb not null default '{}'::jsonb,
  -- Used for everyone who isn't given a different one. Exactly one is the default.
  is_default boolean not null default false,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists signature_templates_one_default on signature_templates (is_default) where is_default;

create table if not exists signature_people (
  email text primary key,
  name text not null default '',
  title text not null default '',
  department text not null default '',
  phone text not null default '',
  mobile text not null default '',
  -- Null = the default template.
  template_id uuid references signature_templates (id) on delete set null,
  -- Off = no signature is added (someone who left, a shared mailbox).
  active boolean not null default true,
  -- 'microsoft' rows are refreshed from the Microsoft 365 directory; typing in a field makes the row 'manual'.
  source text not null default 'manual' check (source in ('manual', 'microsoft', 'hops')),
  -- When the add-in last asked for this person's signature (shows who is actually getting it).
  last_served_at timestamptz,
  served_count integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table signature_templates enable row level security;
drop policy if exists "authenticated full access" on signature_templates;
create policy "authenticated full access" on signature_templates for all to authenticated using (true) with check (true);

alter table signature_people enable row level security;
drop policy if exists "authenticated full access" on signature_people;
create policy "authenticated full access" on signature_people for all to authenticated using (true) with check (true);

-- A starting design to adjust.
insert into signature_templates (name, is_default, config)
select 'Harvest Best',
       true,
       '{"layout":"classic","accent":"#15803d","textColor":"#1f2937","font":"Arial","logoUrl":"https://operations-roan.vercel.app/logo-hbi-2025.png","logoWidth":130,"company":"Harvest Best Inc.","website":"","address":"","mainPhone":"","tagline":"","bannerUrl":"","bannerLink":"","bannerAlt":"","bannerWidth":420,"linkedin":"","facebook":"","instagram":"","disclaimer":"","replyMode":"compact"}'::jsonb
where not exists (select 1 from signature_templates);
