create schema if not exists graph;

-- German full text that ignores accents, so 'Müller', 'Muller' and 'café', 'cafe' find each other.
do $$
begin
    if not exists (
        select 1 from pg_ts_config c join pg_namespace n on n.oid = c.cfgnamespace
        where n.nspname = 'graph' and c.cfgname = 'german'
    ) then
        create text search configuration graph.german (copy = pg_catalog.german);
        alter text search configuration graph.german
            alter mapping for hword, hword_part, word with public.unaccent, pg_catalog.german_stem;
    end if;
end $$;

-- One store for the four layers. `audience` says who reads a node besides its owner, admins and the system:
-- {"everyone": true}, {"positions": [position id], "people": [person id]} or {} (nobody else).
-- A later `embedding` column changes nothing for callers: they search through graph/tools.py.
create table if not exists graph.node (
    id text primary key,
    kind text not null,
    layer text not null check (layer in ('structure', 'knowledge', 'activity')),
    label text not null,
    text text not null default '',
    props jsonb not null default '{}',
    curated jsonb not null default '{}',
    audience jsonb not null default '{"everyone": true}',
    owner uuid references platform.person (id),
    search tsvector not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists node_search_idx on graph.node using gin (search);
create index if not exists node_label_idx on graph.node using gin (label gin_trgm_ops);
create index if not exists node_kind_idx on graph.node (kind);

create table if not exists graph.edge (
    src text not null references graph.node (id) on delete cascade,
    dst text not null references graph.node (id) on delete cascade,
    kind text not null,
    props jsonb not null default '{}',
    primary key (src, kind, dst)
);
create index if not exists edge_dst_idx on graph.edge (dst, kind, src);

-- The records a knowledge node belongs to (a file uploaded on an offer, a note about a customer, the record
-- node itself). Such a node is shown only to people who may see one of these records; row security on the
-- record's own table decides that, asked by graph/access.py in the same query.
create table if not exists graph.bound (
    node text not null references graph.node (id) on delete cascade,
    entity text not null,
    record uuid not null,
    primary key (node, entity, record)
);
create index if not exists bound_record_idx on graph.bound (entity, record);

create table if not exists graph.version (
    publish_id text primary key,
    number bigint generated always as identity,
    created_at timestamptz not null default now(),
    structure jsonb not null,
    diff jsonb not null
);

-- Work for the job process: read an uploaded file, look for a new record's title in what is already known.
create table if not exists graph.task (
    id uuid primary key default uuidv7(),
    kind text not null,
    target text not null,
    created_at timestamptz not null default now(),
    due_at timestamptz not null default now(),
    attempts integer not null default 0,
    parked boolean not null default false,
    last_error text
);
create index if not exists task_due_idx on graph.task (due_at, id) where not parked;

-- Label and the organization's own words weigh most, then the text and the curated meaning. A passage is
-- labelled with its document's name for showing; only the document itself is found by that name. A tsvector
-- holds at most 1 MB, so of a very long text the first 200000 characters are searched.
create or replace function graph.index() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp
as $$
begin
    if tg_op = 'UPDATE' then
        if old.layer = 'structure' and current_user = auth.runtime_role() and (
            new.id, new.kind, new.layer, new.label, new.text, new.props, new.audience, new.owner
        ) is distinct from (
            old.id, old.kind, old.layer, old.label, old.text, old.props, old.audience, old.owner
        ) then
            raise exception 'the structure layer is written at publish; only its meaning (curated) is edited'
                using errcode = 'insufficient_privilege';
        end if;
        new.updated_at := now();
    end if;
    new.search :=
        setweight(to_tsvector('graph.german',
            case when new.kind = 'passage' then '' else new.label end
            || ' ' || coalesce(new.curated -> 'synonyms', '[]')::text), 'A')
        || setweight(to_tsvector('graph.german',
            left(new.text, 200000) || ' ' || coalesce(new.curated ->> 'description', '')
            || ' ' || coalesce(new.curated -> 'rules', '[]')::text), 'B');
    return new;
end $$;

drop trigger if exists index on graph.node;
create trigger index before insert or update on graph.node
    for each row execute function graph.index();

-- Who may read something with an audience, as SQL text for a policy or a view over the named columns.
-- Written once here; files (35_files.sql) use the same rule.
create or replace function graph.audience_check(audience text, owner text) returns text
language sql immutable set search_path = pg_catalog, pg_temp
as $$
    select format($rule$(
        (select auth.is_admin()) or (select auth.is_system())
        or ((select auth.signed_in()) and (
            %1$s @> '{"everyone": true}'
            or %2$s = (select auth.person())
            or %1$s -> 'people' ? (select auth.person()::text)
            or %1$s -> 'positions' ?| (
                select array_agg(position_id::text) from platform.person_position
                where person_id = (select auth.person())
            )
        ))
    )$rule$, audience, owner)
$$;

-- What a person's own pass may write under their own name; a view_as pass writes nothing.
create or replace function graph.writer_check(writer text) returns text
language sql immutable set search_path = pg_catalog, pg_temp
as $$
    select format($rule$(
        (select auth.is_system())
        or %s = (select case when auth.claims() ->> 'view_as' is null then auth.person() end)
    )$rule$, writer)
$$;

revoke all on all functions in schema graph from public;
grant usage on schema graph to {runtime};
grant select, insert, update, delete on graph.node, graph.task to {runtime};
grant select, insert, delete on graph.edge, graph.bound to {runtime};
grant select on graph.version to {runtime};

-- Everyone signed in reads the structure layer (the API narrows it to the modules a person may see) and
-- the knowledge their audience includes; an edge shows when both its ends do. Only the system writes
-- knowledge, through graph/knowledge.py; the structure layer is written by the owner at publish, and its
-- meaning by admins.
do $$
declare
    system constant text := '(select auth.is_system())';
    admin constant text := '((select auth.is_admin()) or (select auth.is_system()))';
    seen constant text := graph.audience_check('audience', 'owner');
    knowledge constant text := system || ' and layer <> ''structure''';
    meaning constant text := '(' || system || ' or ((select auth.is_admin()) and layer = ''structure''))';
    ends constant text := 'exists (select 1 from graph.node n where n.id = src)'
        || ' and exists (select 1 from graph.node n where n.id = dst)';
    -- the knowledge's own edges, and those of what planning needs (graph/planning.py)
    links constant text := system
        || ' and kind in (''part_of'', ''about'', ''mentions'', ''attached_to'', ''derived_from'', ''authored_by'','
        || ' ''holds'', ''relies_on'', ''installed_as'', ''for_app'', ''answers'', ''touches'', ''led_to'')';
    target record;
    command record;
begin
    for target in
        select * from (values
            ('node', seen, knowledge, meaning, knowledge),
            ('edge', ends, links, null, links),
            ('bound', '(select auth.signed_in())', system, null, system),
            ('task', admin, '(select auth.signed_in())', system, system),
            ('version', admin, null, null, null)
        ) as graph_table (name, readable, addable, changeable, removable)
    loop
        execute format('alter table graph.%I enable row level security', target.name);
        for command in
            select * from (values
                ('can_read', 'select using (%s)', target.readable),
                ('can_insert', 'insert with check (%s)', target.addable),
                ('can_update', 'update using (%1$s) with check (%1$s)', target.changeable),
                ('can_delete', 'delete using (%s)', target.removable)
            ) as policy (name, clause, rule)
        loop
            execute format('drop policy if exists %I on graph.%I', command.name, target.name);
            if command.rule is not null then
                execute format(
                    'create policy %I on graph.%I for %s',
                    command.name, target.name, format(command.clause, command.rule)
                );
            end if;
        end loop;
    end loop;
    -- Row security keeps PostgreSQL from using the search indexes (the text operators could leak a row
    -- through an error), so reading goes through this view of the owner with the very same rule.
    execute format('create or replace view graph.visible_node as select * from graph.node where %s', seen);
end $$;
grant select on graph.visible_node to {runtime};
