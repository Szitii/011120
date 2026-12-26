CREATE OR REPLACE FUNCTION companion_private.wallet_price_version(p_credits_per_cent integer)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$ select 'credits/' || p_credits_per_cent || '-per-cent' $function$
;
-- called by: nobody but other functions
