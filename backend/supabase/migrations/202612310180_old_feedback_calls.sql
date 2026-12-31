begin;

-- The four calls behind /v0/feedback: that API went away with server 0.11.0, which answers under /v0/support. They stayed
-- for 0.10.1, which ran on for a while at that deploy. No server calls them any more, and none that one could go back to.
-- Nothing is lost: the conversations are in companion_private.feedback, and the support_* functions read and write them.
drop function public.feedback_list();
drop function public.feedback_send(text, text, text, text);
drop function public.feedback_add(uuid, text, text);
drop function public.feedback_read(uuid);

insert into companion_private.schema_migrations(name) values ('202612310180_old_feedback_calls');
commit;
