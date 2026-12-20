-- What the platform's code made of a module's declared rule (database/rules.py), by the name of what keeps it: the
-- digest of the statements that made it. A platform that writes a rule differently renews it at the next sync, which
-- runs whenever a slot starts on a database a newer platform has not brought up yet (database/bootstrap.py).
create table if not exists platform.generated (
    name text primary key,
    digest text not null
);
