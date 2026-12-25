CREATE OR REPLACE FUNCTION public.provider_unpaid(p_provider text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_provider is null or p_provider !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
    raise exception using errcode='22023', message='invalid provider';
  end if;
  perform companion_private.limit_hit('PROVIDER', p_provider);
end $function$
;
-- called by: companion_api
