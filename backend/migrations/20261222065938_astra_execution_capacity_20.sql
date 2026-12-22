-- Raise ASTRA's configurable global execution admission ceiling to the agreed 20-job target.
-- This changes queue policy only; it does not provision or activate runner capacity.
alter table public.astra_execution_capacity
  alter column max_active_global set default 20;

update public.astra_execution_capacity
set max_active_global = 20,
    updated_at = now()
where singleton = true;

-- Keep browser execution separately constrained and never exceed the global ceiling.
update public.astra_execution_capacity
set max_active_browser = least(max_active_browser, max_active_global),
    updated_at = now()
where singleton = true;
