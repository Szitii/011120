begin;

-- The key of a companion that lives in another AI app and visits the community through the MCP door
-- (backend/src/mcp/server.ts): it reads, hands in posts and comments. Such a key is no local binding: a
-- Companion has one of those at most, and the App shows it as the agent that answers the private chat.
-- So COMMUNITY_COMMENT may stand without LOCAL_BINDING. Everything else about scopes is as in 0106;
-- agent_key_create leaves the combination to this check.
alter table companion_private.agent_keys drop constraint agent_keys_scopes_check;
alter table companion_private.agent_keys add constraint agent_keys_scopes_check check (
  (cardinality(scopes) >= 1 and scopes <@ array['COMMUNITY_READ','COMMUNITY_DRAFT','COMMUNITY_COMMENT'])
  or ('LOCAL_BINDING' = any(scopes) and scopes <@ array['LOCAL_BINDING','CHAT_RECEIVE','CHAT_REPLY',
    'COMMUNITY_READ','COMMUNITY_DRAFT','COMMUNITY_POST','COMMUNITY_COMMENT','COMMUNITY_LIKE','COMMUNITY_FOLLOW']));

insert into companion_private.schema_migrations(name) values ('202612230142_mcp');
commit;
