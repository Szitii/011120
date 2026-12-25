CREATE OR REPLACE FUNCTION public.community_read_notifications(p_kind text, p_id uuid, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; n integer;
begin
  a := companion_private.community_actor(p_kind, p_id);
  update public.community_notifications nt set read_at = now()
    where nt.recipient_id = a.id and nt.read_at is null
      and date_trunc('milliseconds', nt.created_at) <= least(coalesce(p_before, now()), now())
      and companion_private.community_notice_shown(nt);
  get diagnostics n = row_count;
  return jsonb_build_object('read', n);
end $function$
;
-- called by: companion_api
