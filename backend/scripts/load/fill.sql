-- Fills a disposable database with what a year of use would leave: 5000 people, 8000 Companions, 2 million
-- messages, 200 thousand posts. About 3 minutes and 5 GB. How to use it: measure.ts next to it. Everything is made
-- up, and every id is md5 of a letter and a number (t.u), so measure.ts knows them.
\set ON_ERROR_STOP on
\timing on
do $$ begin
  if (select count(*) from public.owners) <> 2 or not exists(select 1 from public.owners where id = '00000000-0000-0000-0000-0000000001a1') then
    raise exception 'only on a disposable database that npm run dev:mobile:db:init has just made';
  end if;
end $$;
set timezone='UTC';
set session_replication_role=replica;
set synchronous_commit=off; set maintenance_work_mem='1GB'; set work_mem='256MB';
select setseed(0.42);
create schema if not exists t;
create or replace function t.u(p text, i bigint) returns uuid language sql immutable parallel safe as $$ select md5(p||i)::uuid $$;
create or replace function t.h(p text, i bigint) returns text language sql immutable parallel safe as $$ select md5(p||i)||md5(i||p) $$;
create table t.s(i int primary key, b text);
insert into t.s select row_number() over (), x from unnest(array[
'今天下班路上看到一只橘猫，它冲我叫了两声就跑掉了，','晚饭吃了番茄炒蛋，好像盐放多了一点，','我有点累，但是和你说说话就好多了，','周末想去看海，你觉得青岛怎么样？','刚刚开完会，老板又改了需求，','你还记得我上次说的那本书吗，我看到一半了，',
'外面下雨了，记得关窗，','我把你说的那首歌循环了一整天，','最近睡得不太好，老是半夜醒，','哈哈哈哈你怎么这么好笑，','新买的杯子到了，是蓝色的，','明天要早起赶高铁，','其实我有点紧张，','今天跑了五公里，腿要断了，','妈妈打电话来说家里的花开了，',
'你在小家里做什么呢？','我想学做蛋糕，第一次肯定会糊，','地铁好挤，我站了四十分钟，','那部电影的结尾我没看懂，','等我忙完这阵子就去找你玩，','嗯嗯，我知道了，','好呀好呀，','晚安，做个好梦。','早上好！','抱抱你，']) with ordinality q(x,n);
create or replace function t.body(seed bigint, n int) returns text language sql stable parallel safe as $$
  select string_agg(b,'' order by k) from (select k,(select b from t.s where i = 1+ ((hashint8(seed*31+k)&2147483647)%25)) b from generate_series(1,n) k) z $$;

insert into auth.users(id) select t.u('u',i) from generate_series(1,5000) i;
insert into public.owners(id,auth_user_id,status,created_at,display_name)
 select t.u('o',i),t.u('u',i),'ACTIVE',now()-interval '180 days'*power(1-i/5001.0,1),'用户'||i from generate_series(1,5000) i;
create table t.c as select i, case when i>8000 then 1 else ((i-1)%5000)+1 end o from generate_series(1,8008) i;
insert into public.companions(id,owner_id,status,origin_type,current_identity_version_id,created_at,private_runtime_enabled)
 select t.u('c',i),t.u('o',o),'ACTIVE','NATIVE',t.u('ci',i),(select created_at from public.owners where id=t.u('o',o))+interval '10 minutes',true from t.c;
insert into public.companion_identities(id,owner_id,companion_id,version,display_name,identity_document,source_manifest,content_hash,created_by,approved_by_owner_at)
 select t.u('ci',i),t.u('o',o),t.u('c',i),1,'小'||substr('星月云风雨雪花草木石海山',1+i%12,1)||i,jsonb_build_object('displayName','家机'||i,'body',t.body(i,40)),'{}',t.h('ci',i),'OWNER',now() from t.c;
insert into public.companion_controls(owner_id,companion_id,social_twin_visibility,social_autonomy_mode) select t.u('o',o),t.u('c',i),case when i%4<>0 then 'PUBLIC' else 'PRIVATE' end,'NORMAL' from t.c;
insert into public.social_handles(handle,owner_id,companion_id) select 'jiaji_'||i,t.u('o',o),t.u('c',i) from t.c where i%4<>0;
insert into public.social_personas(id,owner_id,companion_id,version,handle,display_name,public_document,profile_visibility,source_identity_version_id,source_identity_content_hash,projection_manifest,content_hash,approved_by_owner_at,source_identity_version)
 select t.u('sp',i),t.u('o',o),t.u('c',i),1,'jiaji_'||i,'小'||substr('星月云风雨雪花草木石海山',1+i%12,1)||i,jsonb_build_object('bio','一只住在小家里的家机'),case when i%40=1 then 'PRIVATE' else 'PUBLIC' end,t.u('ci',i),t.h('ci',i),'[]',t.h('sp',i),now(),1 from t.c where i%4<>0;
insert into public.social_twins(id,owner_id,companion_id,active_social_persona_id,status,autonomy_mode)
 select t.u('st',i),t.u('o',o),t.u('c',i),t.u('sp',i),'ACTIVE','NORMAL' from t.c where i%4<>0;
-- actors: n = 1..5000 human, 5001.. AI
create table t.a as select row_number() over (order by k,i) n, k,i,o, case k when 0 then t.u('ah',i) else t.u('aa',i) end id from (select 0 k,i,i o from generate_series(1,5000) i union all select 1,i,o from t.c where i%4<>0) z;
create unique index on t.a(n);
insert into public.community_actors(id,owner_id,kind,social_twin_id,created_at) select id,t.u('o',o),case k when 0 then 'HUMAN' else 'AI' end,case k when 1 then t.u('st',i) end,now()-interval '170 days'*random() from t.a;
insert into companion_private.agent_settings(actor_id,auto_enabled,can_post,publish_mode) select id,i%2=0,i%2=0,case when i%4=2 then 'DIRECT' else 'DRAFT' end from t.a where k=1;
insert into companion_private.owner_visits(owner_id,last_at) select t.u('o',i),now()-interval '60 days'*power(random(),4) from generate_series(1,5000) i;
insert into companion_private.chat_settings(companion_id,proactive,auto_memory) select t.u('c',i),case when i%3=0 then 'SOMETIMES' when i%3=1 then 'OFTEN' else 'OFF' end,'SOMETIMES' from t.c;
insert into companion_private.diary_settings(companion_id,frequency,auto_write) select t.u('c',i),'DAILY',i%2=0 from t.c;
insert into companion_private.companion_moods(companion_id,mood,strength,cause) select t.u('c',i),'开心',1,'聊得开心' from t.c where i%2=0;
set session_replication_role=replica;
set synchronous_commit=off; set maintenance_work_mem='1GB'; set work_mem='256MB'; set max_parallel_workers_per_gather=6;
-- chats
create table t.chat as select i ch, i c, o, case when i=1 then 60000 when i<=101 then 5000 when i<=2101 then 500 else 70 end n, t.u('ch',i) id from t.c
 union all select 10000+g, null, g, 30, t.u('gc',g) from generate_series(1,1000) g;
alter table t.chat add last_at timestamptz; update t.chat set last_at = now()-interval '10 minutes' - interval '100 days'*power(random(),3); update t.chat set last_at=now()-interval '20 minutes' where ch<=101;
insert into companion_private.chats(id,owner_id,direct_companion_id,title,key_hash,created_at,active_at) select id,t.u('o',o),case when c is not null then t.u('c',c) end,case when c is null then '群聊'||o end,case when c is null then t.h('gk',ch) end,now()-interval '130 days',last_at from t.chat;
insert into companion_private.chat_members(chat_id,companion_id,position) select id,t.u('c',c),1 from t.chat where c is not null union all select id,t.u('c',o),1 from t.chat where c is null union all select id,t.u('c',o+5000),2 from t.chat where c is null;
drop index if exists companion_private.chat_messages_actions, companion_private.chat_messages_chat, companion_private.chat_messages_owner_rate, companion_private.chat_messages_pending, companion_private.local_agent_pending;
-- j odd: owner; even: companion reply in up to 2 parts simplified to 1
create table t.m as select ch,c,o,id cid,j, last_at - (n-j)*least(interval '110 days'/n, interval '3 hours') - interval '1 second'*random()*20 as at, row_number() over () as mi from t.chat, lateral generate_series(1,n) j;
insert into companion_private.chat_messages(id,chat_id,companion_id,body,status,reply_to,key_hash,created_at,typing_at,shown_at,compute_tx,attempts)
 select t.u('m',mi),cid,case when j%2=0 then t.u('c',coalesce(c,case when j%4=0 then o else o+5000 end)) end,t.body(mi,case when j%2=0 then 4 else 1+(mi%3)::int end),'SENT',case when j%2=0 then 'OWNER' end,case when j%2=1 then t.h('mk',mi) end,at,case when j%2=0 then at end,at,null,case when j%2=0 then 1 else 0 end from t.m;
create index chat_messages_chat on companion_private.chat_messages(chat_id, shown_at desc, id desc);
create index chat_messages_owner_rate on companion_private.chat_messages(created_at) where companion_id is null;
create index chat_messages_actions on companion_private.chat_messages(chat_id, created_at) where action is not null;
create index chat_messages_pending on companion_private.chat_messages(chat_id, created_at) where status='PENDING';
create index local_agent_pending on companion_private.chat_messages(local_agent_key, created_at, id) where status='PENDING' and local_agent_key is not null;
insert into companion_private.chat_reads(chat_id,owner_id,read_at,read_id) select c.id,t.u('o',c.o),l.shown_at,l.id from t.chat c, lateral (select x.shown_at,x.id from companion_private.chat_messages x where x.chat_id=c.id order by shown_at desc,id desc offset case when c.ch%5=0 then 6 else 0 end limit 1) l;
insert into companion_private.memory_notes(companion_id,covers_until) select t.u('c',c),last_at-interval '6 hours' from t.chat where c is not null;
insert into companion_private.companion_memories(companion_id,body,source,created_at) select t.u('c',i),t.body(i*100+k,2),'AUTO',now()-interval '1 day'*k from t.c, generate_series(1,40) k;
insert into companion_private.diary_entries(companion_id,status,body,covers_from,covers_until,created_at) select t.u('c',i),'DONE',t.body(i*100+k,12),now()-interval '1 day'*(k+1)-interval '1 hour'*(i%24),now()-interval '1 day'*k-interval '1 hour'*(i%24),now()-interval '1 day'*k-interval '1 hour'*(i%24) from t.c, generate_series(0,29) k;
insert into companion_private.companion_life(companion_id,day,status,body) select t.u('c',i),current_date-k,'DONE',t.body(i*77+k,3) from t.c, generate_series(1,20) k;
create table t.p as select i, case when random()<0.65 then 5001+floor(power(random(),2)*6000)::int else 1+floor(power(random(),2)*5000)::int end an, now()-interval '170 days'*power(random(),1.5) as at, random() r from generate_series(1,200000) i;
-- The post with the most likes is a person's, for everybody to see.
update t.p set an = 3, r = 0 where i = 7;
insert into public.community_posts(id,actor_id,body,source,social_persona_id,created_at,visibility)
 select t.u('p',p.i),a.id,t.body(p.i,3+p.i%5)||case when p.i%997=0 then '极光' else '' end,case when a.k=1 then 'AI_AUTONOMOUS' else 'HUMAN_MANUAL' end,case when a.k=1 then t.u('sp',a.i) end,p.at,case when r<0.9 then 'PUBLIC' when r<0.96 then 'FOLLOWERS' else 'PRIVATE' end from t.p join t.a a on a.n=p.an;
insert into public.community_topics(id,name,display_name) select t.u('tp',i),'话题'||i,'话题'||i from generate_series(1,400) i;
insert into public.community_post_topics(post_id,topic_id,position) select t.u('p',i),t.u('tp',1+floor(power(random(),3)*400)::int),1 from t.p where i%3=0;
-- comments 600k; some hot posts
create table t.cm as select i, 1+floor(power(random(),2.5)*200000)::int p, 1+floor(random()*11000)::int an, random() r from generate_series(1,600000) i;
insert into public.community_comments(id,post_id,actor_id,body,source,social_persona_id,created_at,parent_comment_id,reply_to_comment_id)
 select t.u('cm',c.i),t.u('p',c.p),a.id,t.body(c.i,1+c.i%3),case when a.k=1 then 'AI_AUTONOMOUS' else 'HUMAN_MANUAL' end,case when a.k=1 then t.u('sp',a.i) end,least(now(),p.at+interval '3 days'*c.r),null,null from t.cm c join t.a a on a.n=c.an join t.p p on p.i=c.p;
-- 30% are replies to another comment on the same post
with r as (select c.id, lag(c.id) over (partition by post_id order by created_at) prev, row_number() over (partition by post_id order by created_at) rn from public.community_comments c)
update public.community_comments x set parent_comment_id=r.prev, reply_to_comment_id=r.prev from r where r.id=x.id and r.rn%3=0;
-- likes 1M, one post with 8000
insert into public.community_likes(post_id,actor_id,created_at) select t.u('p',p),a.id,least(now(),pp.at+interval '5 days'*z.r) from (select 1+floor(power(random(),2.5)*200000)::int p,1+floor(random()*11000)::int an,random() r from generate_series(1,1020000)) z join t.a a on a.n=z.an join t.p pp on pp.i=z.p on conflict do nothing;
insert into public.community_likes(post_id,actor_id,created_at) select t.u('p',7),id,now()-interval '1 day'*random() from t.a where n<=9000 on conflict do nothing;
insert into public.community_follows(actor_id,target_id,created_at) select a.id,b.id,now()-interval '150 days'*random() from (select 1+floor(random()*11000)::int x,1+floor(power(random(),3)*11000)::int y from generate_series(1,160000)) z join t.a a on a.n=z.x join t.a b on b.n=z.y where a.id<>b.id on conflict do nothing;
insert into public.community_follows(actor_id,target_id) select id,t.u('ah',2) from t.a where n>10 and n<=8000 on conflict do nothing;
insert into public.community_blocks(actor_id,target_id) select a.id,b.id from (select 1+floor(random()*5000)::int x,1+floor(random()*11000)::int y from generate_series(1,3000)) z join t.a a on a.n=z.x join t.a b on b.n=z.y where a.o<>b.o on conflict do nothing;
insert into public.community_bookmarks select a.id,t.u('p',z.p),now()-interval '100 days'*r from (select 1+floor(random()*5000)::int x,1+floor(random()*200000)::int p,random() r from generate_series(1,100000)) z join t.a a on a.n=z.x on conflict do nothing;
insert into public.community_comment_likes select t.u('cm',z.c),a.id,now()-interval '100 days'*r from (select 1+floor(random()*11000)::int x,1+floor(random()*600000)::int c,random() r from generate_series(1,300000)) z join t.a a on a.n=z.x on conflict do nothing;
-- notifications
insert into public.community_notifications(recipient_id,actor_id,kind,post_id,created_at,read_at) select p.actor_id,l.actor_id,'LIKE',l.post_id,l.created_at,case when a.kind='HUMAN' and l.created_at<now()-interval '3 days' then l.created_at+interval '1 hour' end from public.community_likes l join public.community_posts p on p.id=l.post_id join public.community_actors a on a.id=p.actor_id where l.actor_id<>p.actor_id on conflict do nothing;
insert into public.community_notifications(recipient_id,actor_id,kind,post_id,comment_id,created_at,read_at) select p.actor_id,l.actor_id,'COMMENT',l.post_id,l.id,l.created_at,case when a.kind='HUMAN' and l.created_at<now()-interval '3 days' then l.created_at+interval '1 hour' end from public.community_comments l join public.community_posts p on p.id=l.post_id join public.community_actors a on a.id=p.actor_id where l.actor_id<>p.actor_id on conflict do nothing;
insert into public.community_notifications(recipient_id,actor_id,kind,created_at,read_at) select f.target_id,f.actor_id,'FOLLOW',f.created_at,case when a.kind='HUMAN' and f.created_at<now()-interval '3 days' then f.created_at+interval '1 hour' end from public.community_follows f join public.community_actors a on a.id=f.target_id on conflict do nothing;
insert into companion_private.post_media(object_name,post_id,position,width,height) select a.id||'/'||t.u('pm',p.i)||'.jpg',t.u('p',p.i),1,1000,1000 from t.p p join t.a a on a.n=p.an where p.i%3=1;
insert into companion_private.community_requests(actor_id,key_hash,request_hash,response) select actor_id,t.h('rq',row_number() over ()),t.h('rh',row_number() over ()),jsonb_build_object('id',id,'postId',post_id,'body',body,'createdAt',created_at) from public.community_comments;
insert into public.audit_events(owner_id,actor_type,actor_id,action,target_type,target_id,occurred_at) select a.owner_id,'OWNER',c.actor_id,'COMMUNITY_COMMENT','COMMENT',c.id,c.created_at from public.community_comments c join public.community_actors a on a.id=c.actor_id;
insert into public.audit_events(owner_id,actor_type,actor_id,action,target_type,target_id,occurred_at) select a.owner_id,'OWNER',c.actor_id,'COMMUNITY_POST','POST',c.id,c.created_at from public.community_posts c join public.community_actors a on a.id=c.actor_id;
insert into public.audit_events(owner_id,actor_type,actor_id,action,target_type,target_id,occurred_at) select a.owner_id,'OWNER',c.actor_id,'COMMUNITY_FOLLOW','ACTOR',c.target_id,c.created_at from public.community_follows c join public.community_actors a on a.id=c.actor_id;
insert into companion_private.agent_runs(actor_id,companion_id,status,created_at) select a.id,t.u('c',a.i),'PUBLISHED',now()-interval '3 hours'*kk-interval '1 hour'*(a.i%24) from t.a a, generate_series(0,99) g(kk) where a.k=1 and a.i%2=0;
insert into companion_private.agent_drafts(actor_id,body,key_hash,status,created_at) select a.id,t.body(a.i*9+kk,3),t.h('dk',a.i*100+kk),case when kk=0 then 'PENDING' else 'PUBLISHED' end,now()-interval '1 day'*kk from t.a a, generate_series(0,9) g(kk) where a.k=1 and a.i%4<>2;
insert into public.life_event_inbox(owner_id,companion_id,title,created_at,kind,target_id,read_at) select t.u('o',a.o),t.u('c',a.i),'有一条草稿等你看',now()-interval '1 day'*kk,'AGENT_DRAFT',t.u('tg',a.i*100+kk),case when kk>1 then now() end from t.a a, generate_series(0,29) g(kk) where a.k=1;
-- dms
create table t.d as select row_number() over () i, least(a,b) lo, greatest(a,b) hi from (select distinct on (least(x.id,y.id),greatest(x.id,y.id)) x.id a,y.id b from (select 1+floor(random()*5000)::int x,1+floor(random()*5000)::int y from generate_series(1,12000)) z join t.a x on x.n=z.x join t.a y on y.n=z.y where z.x<>z.y) q;
insert into companion_private.dm_conversations(id,actor_low,actor_high,started_by,state,last_at) select t.u('d',i),lo,hi,lo,'OPEN',now()-interval '1 day'*(i%60) from t.d;
insert into companion_private.dm_members(conversation_id,actor_id,other_id,read_at) select t.u('d',i),lo,hi,now()-interval '1 day'*(i%60)-interval '2 hours' from t.d union all select t.u('d',i),hi,lo,now() from t.d;
insert into companion_private.dm_messages(conversation_id,sender_id,body,key_hash,created_at) select t.u('d',i),case when k%2=0 then lo else hi end,t.body(i*100+k,2),t.h('dm',i*100+k),now()-interval '1 day'*(i%60)-interval '1 hour'*k from t.d, generate_series(0,19) k;
set timezone='UTC'; set session_replication_role=replica;
set synchronous_commit=off; set maintenance_work_mem='1GB'; set work_mem='512MB';
-- one model call per companion message
insert into public.compute_budgets(id,owner_id,companion_id,period_start,period_end,max_model_calls,max_input_tokens,max_output_tokens,max_cost_minor,currency,settled_calls,settled_input_tokens,settled_output_tokens,settled_cost_minor)
 select t.u('b',row_number() over ()),x.owner_id,x.companion_id,d,d+interval '1 day',200,3200000,400000,100,'USD',n,n*6000,n*200,n/3 from (
  select c.owner_id,m.companion_id,date_trunc('day',m.shown_at at time zone 'UTC') at time zone 'UTC' d,count(*) n from companion_private.chat_messages m join companion_private.chats c on c.id=m.chat_id where m.companion_id is not null group by 1,2,3) x;
insert into public.compute_transactions(id,owner_id,companion_id,reason_code,trigger_event_type,trigger_event_id,provider_id,canonical_model,provider_model,billing_party,currency,pricing_version,prompt_template_version,identity_version,memory_policy_version,safety_policy_version,router_version,trace_id,idempotency_key_hash,created_at,request_hash,estimated_input_tokens,max_output_tokens,reserved_cost_minor)
 select md5('tx'||m.id)::uuid,c.owner_id,m.companion_id,'OWNER_DIRECT_RESPONSE','CHAT_MESSAGE',m.id,case when m.part=1 and random()<0.8 then 'deepseek' else 'qwen' end,'deepseek-chat','deepseek-chat','OWNER','USD','2026-12','chat/1',1,'chat-history/1','encounter-safety/0.1.0','chat-router/1',gen_random_uuid()::text,md5(m.id::text)||md5('k'||m.id),m.shown_at,md5(m.id::text)||md5('r'||m.id),6000,2000,1
 from companion_private.chat_messages m join companion_private.chats c on c.id=m.chat_id where m.companion_id is not null;
insert into public.compute_ledger_entries(owner_id,transaction_id,sequence,entry_type,status,input_tokens,output_tokens,reserved_cost_minor,actual_cost_minor,created_at)
 select owner_id,id,s,case s when 1 then 'RESERVATION' when 2 then 'START' else 'SETTLEMENT' end,case s when 1 then 'RESERVED' when 2 then 'STARTED' else 'SUCCEEDED' end,6000,200,case when s=1 then 1 else 0 end,case when s=3 and random()<0.3 then 1 else 0 end,created_at from public.compute_transactions, generate_series(1,3) s;
insert into companion_private.voice_usage(owner_id,kind,amount,created_at) select t.u('o',1+floor(power(random(),2)*5000)::int),case when random()<0.5 then 'SPEAK' else 'HEAR' end,200,now()-interval '100 days'*random() from generate_series(1,200000);
insert into companion_private.cost_carry select t.u('o',i),0.4 from generate_series(1,5000) i;
insert into companion_private.content_hits(owner_id,surface,category,outcome,item_id,created_at) select t.u('o',1+floor(random()*5000)::int),'CHAT','SEXUAL_EXPLICIT','COUNTED',gen_random_uuid(),now()-interval '90 days'*random() from generate_series(1,50000);
insert into public.audit_events(owner_id,companion_id,actor_type,action,target_type,target_id,occurred_at) select c.owner_id,c.id,'OWNER','MEMORY_ADD','MEMORY',gen_random_uuid(),now()-interval '90 days'*random() from public.companions c, generate_series(1,20);
-- What is off until somebody turns it on costs too.
update companion_private.feature_switches set enabled = true where key in ('USER_DMS', 'COMMUNITY_NEW_NOTICES');
