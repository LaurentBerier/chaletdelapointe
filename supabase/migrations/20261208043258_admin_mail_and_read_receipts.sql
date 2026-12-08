begin;

alter table public.reservation_mail_threads
  add column mailbox text not null default 'reservations'
    check (mailbox in ('reservations', 'admin')),
  add constraint admin_mail_stays_separate check (mailbox = 'reservations' or reservation_id is null);

create table public.reservation_mail_reads (
  user_id uuid not null references public.users(id) on delete cascade,
  thread_id uuid not null references public.reservation_mail_threads(id) on delete cascade,
  last_read_seq bigint not null check (last_read_seq >= 0),
  primary key (user_id, thread_id)
);
alter table public.reservation_mail_reads enable row level security;
revoke all on public.reservation_mail_reads from public, anon, authenticated;
do $$ begin
  if exists(select from pg_roles where rolname = 'chalet_web') then
    grant select, insert, update on public.reservation_mail_reads to chalet_web;
    create policy chalet_server on public.reservation_mail_reads for all to chalet_web
      using (true) with check (true);
  end if;
end $$;

commit;
