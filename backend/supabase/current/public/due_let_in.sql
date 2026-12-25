CREATE OR REPLACE FUNCTION public.due_let_in(p_due jsonb, p_versions jsonb, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d jsonb; v_in jsonb := '[]';
begin
  for d in select value from jsonb_array_elements(p_due) with ordinality q(value, n) order by n loop
    exit when jsonb_array_length(v_in) >= p_limit;
    perform pg_catalog.set_config('request.jwt.claim.sub', d->>'subject', true);
    if public.owner_age_gate() is null and not public.owner_legal_gate(p_versions) then v_in := v_in || jsonb_build_array(d); end if;
  end loop;
  perform pg_catalog.set_config('request.jwt.claim.sub', '', true);
  return v_in;
end $function$
;
-- called by: companion_api
