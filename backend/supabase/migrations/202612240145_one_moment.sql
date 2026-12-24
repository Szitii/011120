begin;

-- A page of a chat is what there was at one moment. chat_read (0121) reads the messages first and then
-- whether a reply is still being written, and as a volatile function it looked at the database anew each
-- time: a reply finished between the two was not among the messages, and the page said nobody was writing.
-- The app then showed it only at its next look, ten seconds later. It changes nothing, so it can be stable,
-- and then everything in it sees what the query that calls it sees.
alter function public.chat_read(uuid, timestamptz, uuid) stable;

insert into companion_private.schema_migrations(name) values ('202612240145_one_moment');
commit;
