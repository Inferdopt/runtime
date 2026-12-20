create schema if not exists auth;

create table if not exists auth.secret (
    only_row boolean primary key default true check (only_row),
    org text not null,
    secret text not null
);

-- The spec applied last (spec/apply.py `spec`): what it said then tells what a new one says anew.
-- Like the secret, only the owner reads it.
create table if not exists auth.spec (
    only_row boolean primary key default true check (only_row),
    document jsonb not null,
    applied_at timestamptz not null default now()
);

create or replace function auth.runtime_role() returns name
language sql stable set search_path = pg_catalog, pg_temp
as $$ select rolname from pg_roles where oid = '{runtime}'::regrole $$;

-- The pass is '<body>.<signature>': body = base64url(json claims), signature = base64url(hmac_sha256(secret, body)).
-- The signature is checked before the body is decoded, so nothing unsigned is ever parsed.
create or replace function auth.claims() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
declare
    token text := current_setting('app.pass', true);
    body text := split_part(token, '.', 1);
    known auth.secret;
    expected text;
    claims jsonb;
    holder platform.person;
begin
    if token is null or token !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' then
        return null;
    end if;
    select * into known from auth.secret;
    if not found then
        return null;
    end if;
    expected := translate(encode(public.hmac(body, known.secret, 'sha256'), 'base64'), E'+/=\n', '-_');
    -- comparing digests keeps the comparison's duration independent of where the signatures differ
    if public.digest(split_part(token, '.', 2), 'sha256') <> public.digest(expected, 'sha256') then
        return null;
    end if;
    claims := convert_from(
        decode(translate(body, '-_', '+/') || repeat('=', (4 - length(body) % 4) % 4), 'base64'), 'utf8'
    )::jsonb;
    if claims->>'org' is distinct from known.org
        or coalesce((claims->>'exp')::numeric, 0) <= extract(epoch from statement_timestamp()) then
        return null;
    end if;
    -- The organization has the last word on its people: the pass of someone it has switched off or removed
    -- counts for nothing from the next statement on, and who is an admin is what its admins last decided
    -- (16_rights_admin.sql), whatever the pass says.
    select * into holder from platform.person where id = (claims->>'person')::uuid;
    if claims->>'person' is not null and (not found or not holder.active) then
        return null;
    end if;
    if found then
        claims := claims || jsonb_build_object('admin', holder.admin);
    end if;
    -- An admin's preview of a change (rights/admin.py `preview`) looks through the person's eyes inside
    -- the admin's own transaction, which is rolled back: the same as a view_as pass core would sign.
    if claims->>'view_as' is null and nullif(current_setting('app.view_as', true), '') is not null then
        claims := claims || jsonb_build_object('view_as', current_setting('app.view_as', true));
    end if;
    -- Looking through someone's eyes is an admin's, for as long as they are one, and shows what that
    -- person sees now: nothing once they are switched off or removed.
    if claims->>'view_as' is not null and (
        not coalesce((claims->>'admin')::boolean, false)
        or not exists (
            select 1 from platform.person where id = (claims->>'view_as')::uuid and active
        )
    ) then
        return null;
    end if;
    return claims;
end $$;

-- A view_as pass acts as the viewed person: it sees what that person sees and writes nothing.
create or replace function auth.person() returns uuid
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$ select coalesce(c->>'view_as', c->>'person')::uuid from auth.claims() c $$;

create or replace function auth.is_admin() returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$ select coalesce((c->>'admin')::boolean and c->>'view_as' is null, false) from auth.claims() c $$;

create or replace function auth.is_system() returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$ select coalesce((c->>'sys')::boolean and c->>'view_as' is null, false) from auth.claims() c $$;

-- Whether the asking person sees what a connector brings and may use it: the system and admins always,
-- everyone else when the organization's admins listed them. A view_as pass answers for the viewed person.
create or replace function auth.may_use_connector(connector text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
    select auth.is_system() or auth.is_admin() or exists (
        select 1 from platform.connector_person c
        where c.connector = may_use_connector.connector and c.person_id = auth.person()
    )
$$;

create or replace function auth.signed_in() returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
    select coalesce(c->>'view_as', c->>'person') is not null
        or coalesce((c->>'admin')::boolean or (c->>'sys')::boolean, false)
    from auth.claims() c
$$;

-- The modules of the apps the asking person manages (platform.module_app, platform.app_manager). There
-- they may do everything and set the rights of positions and people; managing one app rules nothing else.
create or replace function auth.managed_modules() returns text[]
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
    select coalesce(array_agg(a.module), '{}')
    from platform.module_app a
    join platform.app_manager m using (app)
    where m.person_id = auth.person()
$$;

-- The names of the positions the asking person holds, and the names those stand for (platform.position_alias),
-- in lower case: what a manifest's `positions` are compared with.
create or replace function auth.held_names() returns text[]
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
    select coalesce(array_agg(distinct lower(named.name)), '{}')
    from (
        select o.name from platform.position o
        join platform.person_position h on h.position_id = o.id where h.person_id = auth.person()
        union all
        select a.name from platform.position_alias a
        join platform.person_position h on h.position_id = a.position_id where h.person_id = auth.person()
    ) named
$$;

-- The modules the asking person does not open: those closed to all but some positions (platform.module_closed)
-- when they hold none of them. Admins, the system and whoever manages a module's app open every module.
create or replace function auth.shut_modules() returns text[]
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
    select coalesce(array_agg(c.module), '{}')
    from platform.module_closed c
    where not (auth.is_admin() or auth.is_system())
        and c.module <> all (auth.managed_modules())
        and not exists (
            select 1 from platform.module_opener o
            join platform.person_position h using (position_id)
            where o.module = c.module and h.person_id = auth.person()
        )
$$;

create or replace function auth.is_manager() returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$ select exists (select 1 from platform.app_manager where person_id = auth.person()) $$;

-- The positions that grant something outside `modules`. Whoever holds one sees into other apps, so
-- only an admin gives, takes, renames or removes it.
create or replace function auth.positions_beyond(modules text[]) returns uuid[]
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
    select coalesce(array_agg(distinct position_id), '{}')
    from platform.position_rule
    where (read <> 'none' or write <> 'none') and split_part(entity, '.', 1) <> all (modules)
$$;

create or replace function auth.unreachable_positions() returns uuid[]
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$ select auth.positions_beyond(auth.managed_modules()) $$;

-- The row rules the asking person holds for one entity and one of `read write create delete`: the union over
-- positions and personal rules; a rule without its own `create` or `delete` holds its `write` there.
-- Records an admin picked for the person (platform.person_selection) are theirs to read whatever their
-- rules say; changing them takes a 'selected' write rule. Admin and system hold 'all', and so does
-- whoever manages the app the entity's module belongs to; a view_as pass holds nothing but for 'read'.
create or replace function auth.scopes(entity text, op text) returns text[]
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
declare
    c jsonb := auth.claims();
    viewing boolean := c->>'view_as' is not null;
    me uuid := coalesce(c->>'view_as', c->>'person')::uuid;
begin
    if c is null or op not in ('read', 'write', 'create', 'delete') or (viewing and op <> 'read') then
        return '{}';
    end if;
    if not viewing and coalesce((c->>'admin')::boolean or (c->>'sys')::boolean, false) then
        return '{all}';
    end if;
    if split_part(scopes.entity, '.', 1) = any (auth.managed_modules()) then
        return '{all}';
    end if;
    return coalesce((
        select array_agg(distinct held.rule)
        from (
            select case op when 'read' then r.read when 'write' then r.write
                           when 'create' then coalesce(r."create", r.write)
                           else coalesce(r."delete", r.write) end as rule
            from platform.position_rule r
            join platform.person_position p using (position_id)
            where p.person_id = me and r.entity = scopes.entity
            union all
            select case op when 'read' then r.read when 'write' then r.write
                           when 'create' then coalesce(r."create", r.write)
                           else coalesce(r."delete", r.write) end
            from platform.person_rule r
            where r.person_id = me and r.entity = scopes.entity
            union all
            select 'selected'
            where op = 'read' and exists (
                select 1 from platform.person_selection s where s.person_id = me and s.entity = scopes.entity
            )
        ) held
        where held.rule <> 'none'
    ), '{}');
end $$;

-- The ids `link` holds in the rows of the module table `entity` whose person field `person` names the asking
-- person: the records they are assigned to through an assignment record (`assigned:<entity>.<field>`). Read
-- as the owner, so the assignment's own rules (which may follow the very record asked about) do not ask back.
create or replace function auth.assigned(entity text, link text, person text) returns uuid[]
language plpgsql stable security definer set search_path = pg_catalog, pg_temp
as $$
declare
    found uuid[];
begin
    if split_part(entity, '.', 1) !~ '^m_[a-z][a-z0-9_]*$' then
        return '{}';
    end if;
    execute format(
        'select coalesce(array_agg(distinct %I), ''{}'') from %I.%I where %I = $1',
        link, split_part(entity, '.', 1), split_part(entity, '.', 2), person
    ) into found using auth.person();
    return found;
end $$;

-- Whether the asking person holds any `follows:` rule for one entity and operation: only then does a policy call
-- the entity's follows check (rights/policies.py), which tries the references their rules follow.
create or replace function auth.follows_held(entity text, op text) returns boolean
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$ select exists (select 1 from unnest(auth.scopes(entity, op)) as held (rule) where held.rule like 'follows:%') $$;

create or replace function auth.team_people() returns uuid[]
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
    select array_agg(distinct person_id) filter (where person_id is not null)
    from (
        select auth.person() as person_id
        union all
        select theirs.person_id
        from platform.team_member mine
        join platform.team_member theirs using (team_id)
        where mine.person_id = auth.person()
    ) people
$$;

create or replace function auth.selected(entity text) returns uuid[]
language sql stable security definer set search_path = pg_catalog, pg_temp
as $$
    select coalesce(array_agg(record_id), '{}')
    from platform.person_selection s
    where s.person_id = auth.person() and s.entity = selected.entity
$$;

-- Keeps the system columns of entity tables true: a person cannot write in another's name. The system
-- (event handlers) has no person and passes created_by/updated_by itself; the owner's maintenance has no pass.
create or replace function auth.stamp() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp
as $$
declare
    c jsonb := auth.claims();
    me uuid := coalesce(c->>'view_as', c->>'person')::uuid;
begin
    if c is null then
        return new;
    end if;
    if tg_op = 'INSERT' then
        new.created_at := now();
        new.created_by := coalesce(me, new.created_by);
        new.owner := coalesce(new.owner, new.created_by);
    else
        new.created_at := old.created_at;
        new.created_by := old.created_by;
    end if;
    new.updated_at := now();
    new.updated_by := coalesce(me, new.updated_by);
    return new;
end $$;

revoke all on all functions in schema auth from public;
grant usage on schema auth, platform to {runtime};
grant execute on all functions in schema auth to {runtime};

-- Platform tables: everyone signed in reads people, teams, settings and the change log; a person reads their own
-- positions, rules and selections; admin and system write. Whoever manages an app reads every position and who
-- holds which, and reads and writes the rules on the records of its modules; they give, take, rename and remove
-- only positions that grant nothing outside those modules, and write the rights log under their own name.
do $$
declare
    signed_in constant text := '(select auth.signed_in())';
    admin constant text := '((select auth.is_admin()) or (select auth.is_system()))';
    manager constant text := '(select auth.is_manager())';
    managed constant text := admin
        || ' or split_part(entity, ''.'', 1) = any ((select auth.managed_modules())::text[])';
    within constant text := admin || ' or (' || manager
        || ' and %I <> all ((select auth.unreachable_positions())::uuid[]))';
    mine constant text := admin || ' or person_id = (select auth.person())';
    held constant text := admin || ' or %I in (select position_id from platform.person_position'
        || ' where person_id = (select auth.person()))';
    logged constant text := admin || ' or (' || manager || ' and person_id = (select auth.person()))';
    target record;
begin
    for target in
        select name, readable, coalesce(writable, admin) as writable,
               coalesce(insertable, writable, admin) as insertable
        from (values
            ('person', signed_in, null, null), ('team', signed_in, null, null),
            ('team_member', signed_in, null, null),
            ('connector_person', signed_in, null, null),
            ('module_closed', signed_in, null, null), ('module_opener', signed_in, null, null),
            -- a module's settings are also written by whoever manages the app that brought the module
            ('setting', signed_in, admin || ' or scope = any ((select auth.managed_modules())::text[])', null),
            ('change_log', signed_in, null, logged),
            ('position', format(held, 'id') || ' or ' || manager, format(within, 'id'), null),
            ('position_rule', format(held, 'position_id') || ' or ' || managed, managed, null),
            ('person_position', mine || ' or ' || manager, format(within, 'position_id'), null),
            ('person_rule', mine || ' or ' || managed, managed, null),
            ('person_selection', mine || ' or ' || managed, managed, null),
            ('position_alias', admin, null, null), ('module_app', admin, null, null),
            ('app_manager', mine, null, null)
        ) as platform_table (name, readable, writable, insertable)
    loop
        execute format('alter table platform.%I enable row level security', target.name);
        execute format('drop policy if exists can_read on platform.%I', target.name);
        execute format('drop policy if exists can_insert on platform.%I', target.name);
        execute format('drop policy if exists can_update on platform.%I', target.name);
        execute format('drop policy if exists can_delete on platform.%I', target.name);
        execute format('create policy can_read on platform.%I for select using (%s)', target.name, target.readable);
        execute format(
            'create policy can_insert on platform.%I for insert with check (%s)', target.name, target.insertable
        );
        execute format(
            'create policy can_update on platform.%I for update using (%s) with check (%s)',
            target.name, target.writable, target.writable
        );
        execute format('create policy can_delete on platform.%I for delete using (%s)', target.name, target.writable);
        execute format('grant select, insert, update, delete on platform.%I to {runtime}', target.name);
    end loop;
end $$;
