begin;

create table public.reservation_mail_threads (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid references public.reservations(id),
  guest_email text not null,
  subject text not null,
  reference text not null unique default encode(substr(uuid_send(gen_random_uuid()), 1, 8), 'hex'),
  created_at timestamptz not null default now()
);
create index reservation_mail_stay_idx on public.reservation_mail_threads(reservation_id);

create table public.reservation_mail_messages (
  seq bigint generated always as identity primary key,
  id uuid not null unique default gen_random_uuid(),
  thread_id uuid not null references public.reservation_mail_threads(id),
  kind text not null check (kind in ('guest','admin')),
  author text not null,
  admin_id uuid references public.users(id),
  body text not null,
  state text not null check (state in ('received','pending','sent','failed')),
  internet_id text,
  source_key text unique,
  payload jsonb,
  created_at timestamptz not null default now(),
  check ((kind = 'admin' and admin_id is not null and payload is not null and state <> 'received')
      or (kind = 'guest' and admin_id is null and payload is null and state = 'received'))
);
create index reservation_mail_message_thread_idx on public.reservation_mail_messages(thread_id, seq desc);
create index reservation_mail_internet_idx on public.reservation_mail_messages(internet_id) where internet_id is not null;

alter table public.reservation_mail_threads enable row level security;
alter table public.reservation_mail_messages enable row level security;
revoke all on public.reservation_mail_threads, public.reservation_mail_messages from public, anon, authenticated;
revoke all on sequence public.reservation_mail_messages_seq_seq from public, anon, authenticated;
do $$ begin
  if exists(select from pg_roles where rolname = 'chalet_web') then
    grant select, insert on public.reservation_mail_threads, public.reservation_mail_messages to chalet_web;
    grant update(reservation_id) on public.reservation_mail_threads to chalet_web;
    grant update(state) on public.reservation_mail_messages to chalet_web;
    grant usage on sequence public.reservation_mail_messages_seq_seq to chalet_web;
    create policy chalet_server on public.reservation_mail_threads for all to chalet_web using (true) with check (true);
    create policy chalet_server on public.reservation_mail_messages for all to chalet_web using (true) with check (true);
  end if;
end $$;
commit;
