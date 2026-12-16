-- issue_reports: "Báo lỗi" — an admin right-clicks the điều phối dashboard, draws on a
-- screenshot of what they see (rectangle, arrow, pen, text) and writes what is wrong
-- (components/issue-reporter.tsx, POST /api/admin/issue-reports). The picture is NOT
-- stored here or in Supabase Storage: it goes through the Cartrack photo carrier
-- (lib/cartrack-files.ts, free, permanent public link), so this table holds only its
-- link. One insert per report; read only when Tra cứu → "Báo lỗi" is opened.
-- Server-only: RLS on, no policies.
create table if not exists public.issue_reports (
  id             bigint generated always as identity primary key,
  created_at     timestamptz not null default now(),
  reporter_email text not null,
  reporter_name  text,
  tab            text,                 -- where on the dashboard ("Master Setup › Config")
  note           text not null check (length(note) between 1 and 2000),
  image_url      text,                 -- null when the upload failed; the report still counts
  viewport       text,                 -- "1920×1080" — what size screen it was seen on
  user_agent     text,
  status         text not null default 'open' check (status in ('open', 'done')),
  done_by        text,
  done_at        timestamptz
);
alter table public.issue_reports enable row level security;
create index if not exists issue_reports_created on public.issue_reports (created_at desc);
