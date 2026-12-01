begin;

drop function public.local_agent_reply(uuid, uuid, uuid, text, text, boolean);

create function public.local_agent_reply(p_key uuid, p_reply uuid, p_claim uuid, p_hash text, p_bodies text[], p_blocked boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; result jsonb;
begin
  k := companion_private.local_agent_key(p_key, 'CHAT_REPLY');
  select * into c from companion_private.chats where owner_id = k.owner_id and direct_companion_id = k.companion_id for update;
  if not found then return jsonb_build_object('accepted', false); end if;
  select * into m from companion_private.chat_messages where id = p_reply and local_agent_key = k.id and chat_id = c.id;
  if not found then return jsonb_build_object('accepted', false); end if;
  if m.local_agent_result is not null then
    return jsonb_build_object('accepted', m.local_agent_result = p_hash);
  end if;
  if m.status <> 'PENDING' or m.claim_id is distinct from p_claim or m.claimed_at <= now() - interval '2 minutes' then
    return jsonb_build_object('accepted', false);
  end if;
  result := public.chat_finish(p_reply, p_claim, case when p_blocked then 'BLOCKED' else 'SENT' end,
    case when p_blocked then null else p_bodies end);
  if (result->>'accepted')::boolean then
    update companion_private.chat_messages set local_agent_result = p_hash where id = p_reply;
  end if;
  return result;
end $$;

revoke all on function public.local_agent_reply(uuid,uuid,uuid,text,text[],boolean) from public, anon, authenticated;
grant execute on function public.local_agent_reply(uuid,uuid,uuid,text,text[],boolean) to companion_api;

insert into companion_private.schema_migrations(name) values ('202611290109_local_agent_multi_bubble');

commit;
