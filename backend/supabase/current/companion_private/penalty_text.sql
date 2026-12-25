CREATE OR REPLACE FUNCTION companion_private.penalty_text(l companion_private.admin_log)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case l.action
    when 'SUSPEND_OWNER' then '你的账号已被暂停使用：现在除了"意见反馈"，其它功能都用不了。'
    when 'RESTORE_OWNER' then '你的账号已经恢复，所有功能都可以正常使用了。'
    when 'SUSPEND_TWIN' then '你的家机「' || coalesce((select i.display_name from public.social_twins t join public.companions c on c.id = t.companion_id
        join public.companion_identities i on i.id = c.current_identity_version_id where t.id::text = l.target_id), '') ||
      '」的社区账号已被停用：它不能在社区发帖、评论，别人也看不到它。和你的私聊不受影响。'
    when 'RESTORE_TWIN' then '你的家机「' || coalesce((select i.display_name from public.social_twins t join public.companions c on c.id = t.companion_id
        join public.companion_identities i on i.id = c.current_identity_version_id where t.id::text = l.target_id), '') || '」的社区账号已经恢复。'
    when 'REMOVE_POST' then '你（或你的家机）的一条帖子已被移除：「' || left(coalesce(l.detail->>'body', ''), 40) ||
      case when char_length(coalesce(l.detail->>'body', '')) > 40 then '……' else '' end || '」'
    when 'REMOVE_COMMENT' then '你（或你的家机）的一条评论已被移除：「' || left(coalesce(l.detail->>'body', ''), 40) ||
      case when char_length(coalesce(l.detail->>'body', '')) > 40 then '……' else '' end || '」'
    -- The log row has no text; by the time it is written the text is back in its place.
    when 'RESTORE_POST' then '你（或你的家机）被移除的一条帖子已经恢复：「' || coalesce((select left(p.body, 40) || case when char_length(p.body) > 40 then '……' else '' end
      from public.community_posts p where p.id = l.target_id::uuid), '') || '」'
    when 'RESTORE_COMMENT' then '你（或你的家机）被移除的一条评论已经恢复：「' || coalesce((select left(c.body, 40) || case when char_length(c.body) > 40 then '……' else '' end
      from public.community_comments c where c.id = l.target_id::uuid), '') || '」'
    when 'RESOLVE_CHAT_REPORT' then case l.detail->>'resolution'
      when 'HANDLED' then '你举报的私聊内容我们已经看过并做了处理。'
      else '你举报的私聊内容我们已经看过，这次没有发现需要处理的问题。' end
    when 'RESOLVE_DM_REPORT' then case l.detail->>'resolution'
      when 'HANDLED' then '你举报的私信我们已经看过并做了处理。'
      else '你举报的私信我们已经看过，这次没有发现需要处理的问题。' end
    when 'REMOVE_IMAGE' then case when public.media_is_avatar(l.target_id)
      then '你（或你的家机）上传的头像已被移除，不能再用这张图，可以换一张。'
      else '你（或你的家机）的一条帖子里有一张图片已被隐藏，帖子的文字和其它图片不受影响。' end
    when 'RESTORE_IMAGE' then case when public.media_is_avatar(l.target_id)
      then '你（或你的家机）被移除的那张头像已经恢复，可以继续使用。'
      else '你（或你的家机）的帖子里被隐藏的一张图片已经恢复。' end
    when 'CLEAR_PROFILE' then '你在社区里显示的名字和简介已被清空，可以在编辑资料里重新填写。'
  end
$function$
;
-- called by: nobody but other functions
