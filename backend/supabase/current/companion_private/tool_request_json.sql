CREATE OR REPLACE FUNCTION companion_private.tool_request_json(t companion_private.tool_requests)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', t.id, 'server', s.title, 'tool', t.tool, 'arguments', t.arguments,
    'status', case when t.status = 'PENDING' and t.created_at < now() - interval '15 minutes' then 'EXPIRED'
      when t.status = 'RUNNING' and t.decided_at < now() - interval '2 minutes' then 'FAILED' else t.status end,
    'result', case when t.status = 'RUNNING' and t.decided_at < now() - interval '2 minutes'
      then '结果不确定：执行到一半中断了，可能已经办了，也可能没有。请先到对方那里（App 或订单列表）确认，不要直接再办一次。' else t.result end,
    'createdAt', t.created_at, 'decidedAt', t.decided_at)
  from companion_private.tool_servers s where s.id = t.server_id
$function$
;
-- called by: nobody but other functions
