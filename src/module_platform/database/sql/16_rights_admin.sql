-- What the admin pages need on top of the rights tables. Everything here only adds.

-- Who decided a position's rule last: a module's proposal that no admin has looked at yet, or an admin.
-- Schema sync inserts proposals without naming the column, so they start as 'proposal'.
alter table platform.position_rule
    add column if not exists source text not null default 'proposal' check (source in ('proposal', 'admin'));

-- Whom the organization's admins made an admin. auth.claims() reads it: such a person is an admin whatever
-- their pass says.
alter table platform.person add column if not exists admin boolean not null default false;

-- Changes to rights sit in the change log with details.kind = 'rights' and are for admins; whoever manages an
-- app reads the ones they made and the ones about the records of its modules. Everything else in the log (what
-- went live) stays readable for everyone signed in.
drop policy if exists can_read on platform.change_log;
create policy can_read on platform.change_log for select using (
    (select auth.signed_in())
    and (
        details->>'kind' is distinct from 'rights'
        or (select auth.is_admin())
        or (select auth.is_system())
        or person_id = (select auth.person())
        or split_part(details->>'entity', '.', 1) = any ((select auth.managed_modules())::text[])
    )
);
create index if not exists change_log_rights_idx on platform.change_log (id) where details->>'kind' = 'rights';
