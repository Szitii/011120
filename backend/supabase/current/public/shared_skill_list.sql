CREATE OR REPLACE FUNCTION public.shared_skill_list(p_companion uuid DEFAULT NULL::uuid, p_query text DEFAULT NULL::text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); c uuid; v_query text := lower(btrim(coalesce(p_query, '')));
  items jsonb; n integer; last_item jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) or char_length(v_query) > 40 then
    raise exception using errcode='22023', message='invalid request';
  end if;
  if p_companion is not null then c := companion_private.owned_companion(p_companion); end if;
  select coalesce(jsonb_agg(companion_private.shared_skill_json(q.s, o, c) order by (q.s).reviewed_at desc, (q.s).id desc), '[]') into items
  from (select s from companion_private.skills s
    where s.author_id is not null and companion_private.skill_live(s)
      and (v_query = '' or position(v_query in lower(s.title || E'\n' || s.summary)) > 0)
      and (p_before_at is null or (s.reviewed_at, s.id) < (p_before_at, p_before_id))
      and not exists(select 1 from public.community_blocks b
        join public.community_actors ba on ba.id = b.actor_id join public.community_actors bt on bt.id = b.target_id
        where (ba.owner_id = o and bt.owner_id = s.author_id) or (ba.owner_id = s.author_id and bt.owner_id = o))
    order by s.reviewed_at desc, s.id desc limit 21) q;
  n := jsonb_array_length(items);
  if n > 20 then items := items - 20; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object('items', items,
    'nextCursor', case when n > 20 then to_char((last_item->>'sharedAt')::timestamptz at time zone 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || (last_item->>'id') end);
end $function$
;
-- called by: companion_api
