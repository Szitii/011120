CREATE OR REPLACE FUNCTION companion_private.community_topic_names(p_body text)
 RETURNS TABLE(name text, display text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select x.name, x.display from (
    select lower(t.m[1]) as name, t.m[1] as display, t.n,
      row_number() over (partition by lower(t.m[1]) order by t.n) as r
    from regexp_matches(coalesce(p_body, ''),
      '(?:^|[[:space:] 　,，。！？；：、()（）「」『』\[\]])#([^[:space:] 　#.,，。！？；：、()（）「」『』\[\]]{1,32})(?=$|[[:space:] 　#.,，。！？；：、()（）「」『』\[\]])',
      'g') with ordinality t(m, n)) x
  where x.r = 1 order by x.n limit 5
$function$
;
-- called by: nobody but other functions
