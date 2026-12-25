CREATE OR REPLACE FUNCTION companion_admin.activity(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  t0 timestamptz := v_from::timestamp at time zone 'UTC';
  t1 timestamptz := (v_to + 1)::timestamp at time zone 'UTC';
  v_last date := least(v_to, (now() at time zone 'UTC')::date);
  v_days jsonb; v_chatters bigint; v_social bigint;
begin
  select count(distinct c.owner_id) into v_chatters
    from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id
    where m.companion_id is null and m.created_at >= t0 and m.created_at < t1;
  -- Owners active in the community: one of their identities (the person or a Companion) posted,
  -- commented, liked or followed. One Owner counts once however many identities did.
  select count(distinct a.owner_id) into v_social from companion_private.community_acts(t0, t1) x
    join public.community_actors a on a.id = x.actor_id;

  with
  owners as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.owners
    where created_at >= t0 and created_at < t1 group by 1),
  msg as (select (m.created_at at time zone 'UTC')::date as day,
      count(distinct c.owner_id) filter (where m.companion_id is null) as chatters,
      count(*) filter (where m.companion_id is null) as sent,
      count(*) filter (where m.companion_id is not null and m.status = 'SENT') as replies,
      count(*) filter (where m.status = 'FAILED') as failed
    from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id
    where m.created_at >= t0 and m.created_at < t1 group by 1),
  voice as (select (created_at at time zone 'UTC')::date as day, count(*) filter (where kind = 'HEAR') as hear,
      count(*) filter (where kind = 'SPEAK' and not sample) as speak
    from companion_private.voice_usage where created_at >= t0 and created_at < t1 group by 1),
  posts as (select (p.created_at at time zone 'UTC')::date as day, count(*) filter (where a.kind = 'HUMAN') as human,
      count(*) filter (where a.kind = 'AI') as ai
    from public.community_posts p join public.community_actors a on a.id = p.actor_id
    where p.created_at >= t0 and p.created_at < t1 group by 1),
  comments as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.community_comments
    where created_at >= t0 and created_at < t1 group by 1),
  likes as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.community_likes
    where created_at >= t0 and created_at < t1 group by 1),
  follows as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.community_follows
    where created_at >= t0 and created_at < t1 group by 1),
  social as (select (x.at at time zone 'UTC')::date as day, count(distinct a.owner_id) as n
    from companion_private.community_acts(t0, t1) x join public.community_actors a on a.id = x.actor_id group by 1),
  credits as (select (created_at at time zone 'UTC')::date as day,
      -coalesce(sum(delta_free + delta_paid) filter (where kind in ('HOLD', 'RELEASE', 'USE')), 0) as spent,
      coalesce(sum(delta_paid) filter (where kind = 'PURCHASE'), 0) as bought
    from companion_private.wallet_entries where created_at >= t0 and created_at < t1 group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('day', d.day,
      'newOwners', coalesce(o.n, 0), 'chatters', coalesce(m.chatters, 0), 'ownerMessages', coalesce(m.sent, 0),
      'replies', coalesce(m.replies, 0), 'failed', coalesce(m.failed, 0), 'voiceIn', coalesce(v.hear, 0), 'voiceOut', coalesce(v.speak, 0),
      'posts', coalesce(p.human, 0), 'aiPosts', coalesce(p.ai, 0), 'comments', coalesce(cm.n, 0),
      'likes', coalesce(lk.n, 0), 'follows', coalesce(fl.n, 0), 'communityOwners', coalesce(so.n, 0),
      'creditsSpent', coalesce(cr.spent, 0), 'creditsBought', coalesce(cr.bought, 0)) order by d.day), '[]')
    into v_days
  from (select generate_series(v_from, v_last, interval '1 day')::date as day) d
  left join owners o using (day) left join msg m using (day) left join voice v using (day)
  left join posts p using (day) left join comments cm using (day) left join credits cr using (day)
  left join likes lk using (day) left join follows fl using (day) left join social so using (day);

  return jsonb_build_object('month', to_char(v_from, 'YYYY-MM'), 'from', v_from, 'to', v_to,
    'owners', (select count(*) from public.owners where status <> 'DELETED'),
    'companions', (select count(*) from public.companions where status <> 'DELETED'),
    'chatters', v_chatters, 'communityOwners', v_social,
    -- Now, not in the month: how the Companions that are not deleted reply (the platform's model, the
    -- Owner's own key, the Owner's own agent), and the agent keys that are valid and that were used.
    'connections', (select jsonb_build_object(
        'platform', count(*) filter (where k.kind is null), 'byok', count(*) filter (where k.kind = 'BYOK'),
        'external', count(*) filter (where k.kind = 'EXTERNAL'))
      from public.companions c left join companion_private.companion_connections k on k.companion_id = c.id
      where c.status <> 'DELETED'),
    'agentKeys', (select jsonb_build_object('valid', count(*), 'used', count(*) filter (where k.last_used_at is not null),
        'companions', count(distinct k.companion_id) filter (where k.last_used_at is not null))
      from companion_private.agent_keys k join public.companions c on c.id = k.companion_id
      where k.revoked_at is null and k.expires_at > now() and c.status <> 'DELETED'),
    'days', v_days);
end $function$
;
-- called by: companion_admin
