-- tcamph@ and ops@ are now copied automatically on every email HOPS sends to a carrier, so they come off each carrier's
-- contact emails (the broker contact and the accounting contact). Safe to re-run; carriers without them are untouched.

update brokers
set followup_email = nullif(
  array_to_string(
    array(
      select e from unnest(regexp_split_to_array(followup_email, '[;,\s]+')) as e
      where e <> '' and lower(e) not in ('tcamph@harvestbestinc.com', 'ops@harvestbestinc.com')
    ),
    ', '
  ),
  ''
)
where followup_email ~* '(tcamph|ops)@harvestbestinc\.com';

update brokers
set accounting_contact_email = nullif(
  array_to_string(
    array(
      select e from unnest(regexp_split_to_array(accounting_contact_email, '[;,\s]+')) as e
      where e <> '' and lower(e) not in ('tcamph@harvestbestinc.com', 'ops@harvestbestinc.com')
    ),
    ', '
  ),
  ''
)
where accounting_contact_email ~* '(tcamph|ops)@harvestbestinc\.com';
