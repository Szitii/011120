CREATE OR REPLACE FUNCTION public.chat_first_word_due(p_limit integer, p_platform boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_platform is not true or not companion_private.feature_on('COMPANION_GREETING') then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.created_at), '[]')
    from (
      select c.id, o.auth_user_id as subject, c.created_at
      from public.companions c join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      where c.created_at between now() - interval '1 day' and now() - interval '2 minutes'
        and companion_private.first_word_wanted(c)
      order by c.created_at
      limit greatest(0, least(p_limit, 100))) d);
end $function$
;
-- called by: companion_api
