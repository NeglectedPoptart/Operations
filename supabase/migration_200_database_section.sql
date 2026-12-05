-- The Database section (Carriers, Produce, and the shared data that follows) is a section a role can be given on
-- Supreme Tab > User Roles. Carriers used to sit under Logistics, so every role that has Logistics keeps access.
-- Safe to re-run.
update roles
set tabs = array_append(tabs, 'database')
where 'logistics' = any (tabs) and not ('database' = any (tabs));
