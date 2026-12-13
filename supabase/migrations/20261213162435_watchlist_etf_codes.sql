-- Only extend the accepted code ranges. Keep existing positions, grants and RLS.
alter table public.watchlist
  drop constraint watchlist_code_check,
  add constraint watchlist_code_check
    check (code ~ '^(00|30|60|68|15|51|52|53|55|56|58)[0-9]{4}$');
