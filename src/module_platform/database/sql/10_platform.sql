create schema if not exists platform;

-- Row policies make the planner guess every list as expensive, and compiling a query (JIT) costs more than
-- the list takes: no query of this database is compiled.
do $$
begin
    execute format('alter database %I set jit = off', current_database());
end $$;

do $$
begin
    if to_regtype('platform.row_rule') is null then
        create domain platform.row_rule as text;
    end if;
end $$;
-- Replaced whole on every start, so a database made before a rule existed takes it too.
alter domain platform.row_rule drop constraint if exists row_rule_check;
alter domain platform.row_rule add constraint row_rule_check
    check (value ~ '^(none|own|team|selected|all|(follows|named):[a-z][a-z0-9_]*|assigned:[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)$');

create table if not exists platform.person (
    id uuid primary key default uuidv7(),
    name text not null,
    email text not null,
    active boolean not null default true,
    created_at timestamptz not null default now()
);
create unique index if not exists person_email_key on platform.person (lower(email));

create table if not exists platform.team (
    id uuid primary key default uuidv7(),
    name text not null unique,
    created_at timestamptz not null default now()
);

create table if not exists platform.team_member (
    team_id uuid not null references platform.team (id) on delete cascade,
    person_id uuid not null references platform.person (id) on delete cascade,
    primary key (team_id, person_id)
);
create index if not exists team_member_person_idx on platform.team_member (person_id);

create table if not exists platform.position (
    id uuid primary key default uuidv7(),
    name text not null unique,
    description text not null default '',
    created_at timestamptz not null default now()
);

-- entity is '<module>.<entity>'; an entity with a parent has no rule of its own, it follows its parent.
create table if not exists platform.position_rule (
    position_id uuid not null references platform.position (id) on delete cascade,
    entity text not null,
    read platform.row_rule not null default 'none',
    write platform.row_rule not null default 'none',
    hidden_fields text[] not null default '{}',
    primary key (position_id, entity)
);

-- Adding and deleting records apart from changing them: no value (null) means as `write`, so every rule from
-- before stays what it was.
alter table platform.position_rule
    add column if not exists "create" platform.row_rule, add column if not exists "delete" platform.row_rule;

create table if not exists platform.person_position (
    person_id uuid not null references platform.person (id) on delete cascade,
    position_id uuid not null references platform.position (id) on delete cascade,
    primary key (person_id, position_id)
);
create index if not exists person_position_position_idx on platform.person_position (position_id);

-- A name a module proposes rights under that stands for a position of the organization: a catalog
-- module's "Werkstatt" is the organization's "Monteur". Schema sync reads it (rights/vocabulary.py).
create table if not exists platform.position_alias (
    name text primary key,
    position_id uuid not null references platform.position (id) on delete cascade
);

-- The app that brought each module, as core keeps the apps. Whoever manages that app decides the
-- rights on the module's records; a module other apps only use stays with the app that brought it.
create table if not exists platform.module_app (
    module text primary key,
    app text not null
);

create table if not exists platform.app_manager (
    app text not null,
    person_id uuid not null references platform.person (id) on delete cascade,
    primary key (app, person_id)
);
create index if not exists app_manager_person_idx on platform.app_manager (person_id);

-- Who may use a connector the organization holds for everyone and see what it brings
-- (docs/OUTSIDE.md, "Who sees what"): its admins always, besides them the people its admins list here.
create table if not exists platform.connector_person (
    connector text not null,
    person_id uuid not null references platform.person (id) on delete cascade,
    primary key (connector, person_id)
);

-- A module only some positions open (docs/JOIN.md, "Access"): a row in module_closed shuts it to everyone but
-- the positions module_opener lists, its admins and whoever manages its app. A module without a row is open to
-- everyone, as every module was before.
create table if not exists platform.module_closed (
    module text primary key
);

create table if not exists platform.module_opener (
    module text not null references platform.module_closed (module) on delete cascade,
    position_id uuid not null references platform.position (id) on delete cascade,
    primary key (module, position_id)
);
create index if not exists module_opener_position_idx on platform.module_opener (position_id);

create table if not exists platform.person_rule (
    person_id uuid not null references platform.person (id) on delete cascade,
    entity text not null,
    read platform.row_rule not null default 'none',
    write platform.row_rule not null default 'none',
    hidden_fields text[] not null default '{}',
    primary key (person_id, entity)
);

alter table platform.person_rule
    add column if not exists "create" platform.row_rule, add column if not exists "delete" platform.row_rule;

create table if not exists platform.person_selection (
    person_id uuid not null references platform.person (id) on delete cascade,
    entity text not null,
    record_id uuid not null,
    primary key (person_id, entity, record_id)
);

-- scope is a module's name (its declared `settings`), or 'organization' for the organization's own
-- profile: texts under the keys below (manifest/models.py ORGANIZATION_SETTINGS names the same ones).
create table if not exists platform.setting (
    scope text not null,
    key text not null,
    value jsonb not null,
    updated_at timestamptz not null default now(),
    primary key (scope, key)
);
alter table platform.setting drop constraint if exists setting_organization_profile;
alter table platform.setting add constraint setting_organization_profile check (
    scope <> 'organization'
    or (
        jsonb_typeof(value) = 'string'
        and key in (
            'name', 'street', 'zip', 'city', 'country', 'email', 'phone', 'fax', 'website', 'seat',
            'register', 'managing_directors', 'tax_number', 'vat_id', 'bank_name', 'iban', 'bic', 'logo'
        )
    )
);

create table if not exists platform.change_log (
    id uuid primary key default uuidv7(),
    created_at timestamptz not null default now(),
    person_id uuid references platform.person (id),
    title text not null,
    body text not null default '',
    details jsonb not null default '{}'
);
