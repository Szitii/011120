CREATE OR REPLACE FUNCTION public.account_close()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); uid uuid := (select auth.uid());
  -- No mail ever reaches '.invalid'; the id keeps two closed accounts of one address apart.
  mark text := '.closed-' || replace(uid::text, '-', '') || '.invalid';
begin
  -- The update is the lock (the kind every other writer takes on an Owner: audit rows written for
  -- this Owner meanwhile are not held up). Of two requests at once, the second finds it closed.
  update public.owners set status = 'DELETED', closed_at = now(), updated_at = now() where id = o and status = 'ACTIVE';
  if not found then raise exception using errcode='42501', message='authentication required'; end if;
  delete from companion_private.companion_connections x using public.companions c
    where c.id = x.companion_id and c.owner_id = o;
  delete from companion_private.agent_keys where owner_id = o;
  -- A date far away rather than 'infinity', which the sign-in service may not read. The address
  -- column holds 255 characters: one too long to take the mark loses its end rather than the close.
  update auth.users set banned_until = now() + interval '100 years',
    email = left(email, 255 - char_length(mark)) || mark where id = uid;
  -- Closed here but still able to sign in would be the worst of both: undo everything instead.
  if not found then raise exception using errcode='XX000', message='the sign-in could not be banned'; end if;
  update auth.identities set identity_data = jsonb_set(identity_data, '{email}',
      to_jsonb(left(identity_data->>'email', 255 - char_length(mark)) || mark))
    where user_id = uid and identity_data->>'email' is not null;
  delete from auth.sessions where user_id = uid;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (o, 'OWNER', o, 'ACCOUNT_CLOSE', 'OWNER', o);
  return jsonb_build_object('closed', true);
end $function$
;
-- called by: companion_api
