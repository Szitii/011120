CREATE OR REPLACE FUNCTION companion_private.share_input(p_share jsonb, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_kind text; v_post uuid; v_comment uuid;
begin
  if p_share is null or jsonb_typeof(p_share) = 'null' then return null; end if;
  if jsonb_typeof(p_share) <> 'object' or exists(select 1 from jsonb_object_keys(p_share) k where k not in ('kind', 'postId', 'commentId'))
    or jsonb_typeof(p_share->'kind') is distinct from 'string' or p_share->>'kind' not in ('POST', 'COMMENT')
    or jsonb_typeof(p_share->'postId') is distinct from 'string'
    or coalesce(jsonb_typeof(p_share->'commentId'), 'null') not in ('null', 'string')
    or ((p_share->>'kind') = 'COMMENT') <> (p_share->>'commentId' is not null) then
    raise exception using errcode='22023', message='invalid share';
  end if;
  begin
    v_kind := p_share->>'kind'; v_post := (p_share->>'postId')::uuid; v_comment := (p_share->>'commentId')::uuid;
  exception when invalid_text_representation then
    raise exception using errcode='22023', message='invalid share';
  end;
  if not companion_private.share_available(v_kind, v_post, v_comment, p_viewer) then
    raise exception using errcode='P0001', message='shared item not found';
  end if;
  return jsonb_build_object('kind', v_kind, 'postId', v_post, 'commentId', v_comment);
end $function$
;
-- called by: nobody but other functions
