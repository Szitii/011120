begin;

-- Built-in tools (内置工具); the first one computes a 八字 chart.
--
-- A model asked for a 八字 chart makes the four pillars up. So the chart is computed by the API
-- server (backend/src/tools/bazi.ts) and offered to the model as a function to call; the model
-- only explains what comes back.
--
-- A built-in tool is carried by an official skill: skills.tool names it. A Companion has the tool
-- while it has that skill on, and the operators switch the tool off by taking the skill off the
-- shelf. Only a migration sets the column: the console rewrites a skill's words (skill_set, which
-- updates the other columns and leaves this one alone), a skill made there has none, and what an
-- Owner hands in never has one.
--
-- The switch COMPANION_TOOLS is not asked: it is for the tool servers Owners connect. The ledger
-- needs nothing new: chat_reserve (0086) books the model's further answers of a turn by their step
-- ("tool:1", ...) whatever that switch says.

alter table companion_private.skills
  add column tool text check (tool in ('bazi')),
  add constraint skills_tool_official check (tool is null or author_id is null);

-- Server only. As in 0084, plus `tool` on a skill that carries one (left out otherwise).
create or replace function public.skill_texts(p_companion uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('title', q.title, 'body', q.body, 'tool', q.tool))
      order by q.rank, q.place, q.id) from (
    select * from (
      select case when s.author_id is null then 0 else 1 end as rank,
          case when s.author_id is null then s.position::numeric else extract(epoch from k.created_at) end as place, s.id, s.title, s.body, s.tool
        from companion_private.companion_skills k join companion_private.skills s on s.id = k.skill_id
        where k.companion_id = c and companion_private.skill_live(s)
      union all
      select 2, extract(epoch from w.created_at), w.id, w.title, w.body, null from companion_private.own_skills w
        where w.companion_id = c and w.enabled) x
    order by x.rank, x.place, x.id limit 5) q), '[]');
end $$;

-- As in 0084, plus `tool` on each official skill (null: it carries none).
create or replace function companion_admin.kit()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'templates', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'summary', t.summary, 'name', t.name,
        'description', t.description, 'personality', t.personality, 'example', t.example, 'position', t.position,
        'enabled', t.enabled, 'updatedAt', t.updated_at) order by t.position, t.title, t.id)
      from companion_private.persona_templates t), '[]'),
    'skills', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'summary', s.summary, 'body', s.body,
        'position', s.position, 'enabled', s.enabled, 'updatedAt', s.updated_at, 'tool', s.tool,
        'usedBy', (select count(*) from companion_private.companion_skills k where k.skill_id = s.id)) order by s.position, s.title, s.id)
      from companion_private.skills s where s.author_id is null), '[]'),
    'shared', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'summary', s.summary, 'body', s.body,
        'status', s.status, 'note', s.review_note, 'authorId', s.author_id,
        'authorStatus', (select w.status from public.owners w where w.id = s.author_id),
        'author', (select companion_private.community_actor_json(a.id)->>'displayName' from public.community_actors a
          where a.owner_id = s.author_id and a.kind = 'HUMAN'),
        'createdAt', s.created_at, 'reviewedAt', s.reviewed_at,
        'usedBy', (select count(*) from companion_private.companion_skills k where k.skill_id = s.id),
        'reports', coalesce((select jsonb_agg(jsonb_build_object('reason', r.reason, 'details', r.details, 'at', r.created_at) order by r.created_at, r.owner_id)
          from companion_private.skill_reports r where r.skill_id = s.id), '[]')) order by s.place)
      from (select x.*, row_number() over (order by (x.status = 'PENDING') desc,
            exists(select 1 from companion_private.skill_reports r where r.skill_id = x.id) desc,
            case when x.status = 'PENDING' then x.created_at end asc, coalesce(x.reviewed_at, x.created_at) desc, x.id) as place
          from companion_private.skills x where x.author_id is not null) s
      where s.place <= 300), '[]'),
    'ownSkills', (select count(*) from companion_private.own_skills))
$$;

insert into companion_private.skills(title, summary, body, position, tool) values
  ('八字排盘', '告诉家机出生的年月日时和性别，它会排出四柱八字和大运，再用自己的语气讲给你听。仅供娱乐。',
   '主人想看八字、排盘、算命时用。先问清：出生年月日和时间（公历还是农历，农历要问是不是闰月；时间不确定就问大概时段，实在不知道就说明时柱没法排）、性别。然后必须调用排盘工具 bazi_chart 拿到四柱、十神、五行和大运，只根据工具返回的内容来讲；不要自己推算干支，容易算错。这次没有给你这个工具时，照实说现在排不了盘，不要编。讲的时候用你平时的语气，先说日主和五行的大概，再说性格和近几年的大运，一次不要太长，主人想听哪方面再展开。这是传统文化里的一种说法，只当参考和消遣：不断言吉凶、寿命、疾病，不替主人做婚姻、投资、医疗这类决定，也不劝人花钱改运。',
   80, 'bazi');

insert into companion_private.schema_migrations(name) values ('202611280089_bazi_tool');

commit;
