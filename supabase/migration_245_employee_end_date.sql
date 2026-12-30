-- Migration 245: the day an employee was terminated or quit.
alter table employees add column if not exists end_date date;
