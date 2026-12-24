begin;

-- The operators' switches the release work needs, in one place. Each is used by a later migration or by
-- the API server; on its own this file changes only one thing for the people who use the app: making a
-- Companion from a chat with a real person (CHAT_LOG_TWIN) had no switch and is off from here on.
--
--   CONTENT_SEXUAL_BLOCK  explicit sexual text between adults. Off: found and counted, not stopped.
--                         On: stopped. (What involves minors, and what is against the law, is always
--                         stopped, whatever this says.)
--   CHAT_LOG_TWIN         a Companion that talks like a person of a chat export (分身).
--   LEGAL_REQUIRED        nothing but the account, the papers and the team is open to an Owner who has
--                         not agreed to the user agreement and privacy policy in force. Starts off: the
--                         app has to be able to show them first.
--   CLOSED_ACCOUNT_PURGE  the content of a closed account is deleted after the days it is kept. Starts
--                         off: deleting cannot be taken back, so the operators turn it on themselves.
--   COMPANION_GREETING    a Companion just made says the first word.

alter table companion_private.feature_switches drop constraint feature_switches_key_check;
alter table companion_private.feature_switches add constraint feature_switches_key_check
  check (key in ('GROUP_CHAT_CREATE', 'GROUP_CHAT_SEND', 'COMMUNITY_NEW_NOTICES', 'COMPANION_ACTIONS', 'VOICE_INPUT', 'COMPANION_REACH',
    'COMPANION_WEB', 'COMPANION_TOOLS', 'PUSH', 'COMPANION_MOOD', 'COVENANT_REQUIRED', 'COMPANION_WEATHER', 'COMPANION_SHARE', 'USER_DMS',
    'COMPANION_FOLLOW_UP', 'COMPANION_LIFE', 'ADULTS_ONLY', 'VOICE_CLONE',
    'CONTENT_SEXUAL_BLOCK', 'CHAT_LOG_TWIN', 'LEGAL_REQUIRED', 'CLOSED_ACCOUNT_PURGE', 'COMPANION_GREETING'));
insert into companion_private.feature_switches(key, enabled) values
  ('CONTENT_SEXUAL_BLOCK', false), ('CHAT_LOG_TWIN', false), ('LEGAL_REQUIRED', false),
  ('CLOSED_ACCOUNT_PURGE', false), ('COMPANION_GREETING', true);

-- As in 0133, plus chatLogTwin and legalRequired.
create or replace function public.platform_features()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('groupChatCreate', companion_private.feature_on('GROUP_CHAT_CREATE'),
    'groupChatSend', companion_private.feature_on('GROUP_CHAT_SEND'),
    'voiceInput', companion_private.feature_on('VOICE_INPUT'),
    'companionReach', companion_private.feature_on('COMPANION_REACH'),
    'companionTools', companion_private.feature_on('COMPANION_TOOLS'),
    'push', companion_private.feature_on('PUSH'),
    'companionMood', companion_private.feature_on('COMPANION_MOOD'),
    'covenantRequired', companion_private.feature_on('COVENANT_REQUIRED'),
    'companionWeather', companion_private.feature_on('COMPANION_WEATHER'),
    'userDms', companion_private.feature_on('USER_DMS'),
    'voiceClone', companion_private.feature_on('VOICE_CLONE'),
    'chatLogTwin', companion_private.feature_on('CHAT_LOG_TWIN'),
    'legalRequired', companion_private.feature_on('LEGAL_REQUIRED'))
$$;

insert into companion_private.schema_migrations(name) values ('202612230135_release_switches');
commit;
