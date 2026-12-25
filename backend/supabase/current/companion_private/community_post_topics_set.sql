CREATE OR REPLACE FUNCTION companion_private.community_post_topics_set(p_post uuid, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t record; v_topic uuid; v_position smallint := 0;
begin
  delete from public.community_post_topics where post_id = p_post;
  for t in select * from companion_private.community_topic_names(p_body) loop
    insert into public.community_topics(name, display_name) values (t.name, t.display) on conflict (name) do nothing;
    select id into v_topic from public.community_topics where name = t.name;
    v_position := v_position + 1;
    insert into public.community_post_topics(post_id, topic_id, position) values (p_post, v_topic, v_position);
  end loop;
end $function$
;
-- called by: nobody but other functions
