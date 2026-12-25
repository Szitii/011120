CREATE OR REPLACE FUNCTION companion_admin.system()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'databaseBytes', pg_database_size(current_database()),
    'connections', (select count(*) from pg_catalog.pg_stat_activity where datname = current_database()),
    'apiConnections', (select count(*) from pg_catalog.pg_stat_activity where datname = current_database() and usename = 'companion_api_login'),
    'maxConnections', current_setting('max_connections')::integer,
    'startedAt', pg_postmaster_start_time(),
    'version', current_setting('server_version'),
    'tables', coalesce((select jsonb_agg(jsonb_build_object('name', t.name, 'bytes', t.bytes, 'rows', t.rows) order by t.bytes desc)
      from (select n.nspname || '.' || c.relname as name, pg_total_relation_size(c.oid) as bytes,
          case when c.reltuples < 0 then null else c.reltuples::bigint end as rows
        from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p') and n.nspname in ('public', 'companion_private', 'auth', 'storage')
        order by 2 desc limit 12) t), '[]'))
$function$
;
-- called by: companion_admin
