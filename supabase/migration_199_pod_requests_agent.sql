-- POD Requests agent: a daily 9 AM email (not Sundays) asking each carrier for the PODs on loads marked delivered.
insert into agents (key, name, description, enabled, mode, interval_hours, active_start_hour, active_end_hour, config) values
  ('pod_requests', 'POD Requests',
   'Every day at 9 AM (not Sundays) emails each carrier one list of the loads marked delivered that are still missing a POD.',
   false, 'auto', 24, 0, 24,
   '{"read_replies": false, "window_start": "09:00"}'::jsonb)
on conflict (key) do nothing;
