-- New work wakes the job process at once (runtime/worker.py listens on this channel): a delivery, a mail, a task of
-- the knowledge graph, a long job, and a changed setting (the checks moving the calendar make schedules due). Work
-- that only becomes due with time (schedules, retries) it finds by looking every events.poll_seconds. A notice is sent
-- when the transaction that made the work commits, once per statement.
create or replace function platform.wake_worker() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp
as $$
begin
    perform pg_notify('platform_work', '');
    return null;
end $$;

do $$
declare
    woken record;
begin
    for woken in select * from (values
        ('platform.delivery', 'insert'), ('platform.mail', 'insert'), ('graph.task', 'insert'),
        ('platform.job', 'insert'), ('platform.setting', 'insert or update')
    ) as t (queue, events) loop
        execute format('drop trigger if exists wake_worker on %s', woken.queue);
        execute format(
            'create trigger wake_worker after %s on %s for each statement execute function platform.wake_worker()',
            woken.events, woken.queue
        );
    end loop;
end $$;
