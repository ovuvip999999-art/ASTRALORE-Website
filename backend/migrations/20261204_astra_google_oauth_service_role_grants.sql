-- Only the Worker service role can operate on the private OAuth vault.
grant select, insert, update, delete
on table public.astra_oauth_transactions, public.astra_oauth_token_vault
to service_role;
