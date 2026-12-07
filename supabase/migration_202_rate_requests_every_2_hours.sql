-- Weekly Rate Requests: remind every 2 hours (was every hour), stopping at 6:00 PM (was 5:00 PM). Safe to re-run.
update agents
set config = config || '{"repeat_minutes": 120, "window_end": "18:00"}'::jsonb,
    description = 'Every Monday morning, emails each carrier asking them to log in and update their rates - and keeps asking every 2 hours until 6 PM, until they do.'
where key = 'carrier_rates';
