-- Migration 222: HOPS checks the mailbox (and runs the agents, and sends time-release emails) every 5 minutes instead of every 15.
-- The tick endpoint is called by Supabase pg_cron (migration 115). Each agent keeps its own "how often" setting, so a faster tick
-- only means new email is read and scheduled emails go out sooner - it does not make the agents send more.
-- To go back to every 15 minutes, change '*/5' to '*/15' below and run it again.
do $$
declare jid bigint;
begin
  select jobid into jid from cron.job where jobname = 'hops-agents-tick' limit 1;
  if jid is null then
    raise exception 'No pg_cron job named hops-agents-tick was found - open Database > Cron (or run: select jobid, jobname, schedule from cron.job;) and put its real name in this script.';
  end if;
  perform cron.alter_job(jid, schedule := '*/5 * * * *');
end $$;
select jobid, jobname, schedule from cron.job where jobname = 'hops-agents-tick';
