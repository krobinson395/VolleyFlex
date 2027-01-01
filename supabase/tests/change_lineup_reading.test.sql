-- How publish_lineup reads each part of what was sent. Numbers of a few bytes can be very long once
-- they are text, also inside a list where a text should be. How long the whole list can be is in
-- change_lineup.test.sql.
begin;
set local role postgres;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select is(public.sent_text(entry::jsonb, 'part'), expected, format('QUAL-3: the text in %s', entry))
from (values
  ('{"part": "setter"}', 'setter'), ('{"part": ""}', ''), ('{"part": null}', null), ('{}', null), ('"part"', null), ('["part"]', null), ('null', null),
  ('{"part": 5}', ''), ('{"part": true}', ''), ('{"part": ["setter"]}', ''), ('{"part": {"part": "setter"}}', '')
) entries (entry, expected);
select is(public.sent_number(entry::jsonb, 'part'), expected, format('QUAL-3: the number in %s', entry))
from (values
  ('{"part": 0}', 0), ('{"part": 7}', 7), ('{"part": 1000000}', 1000000), ('{"part": 1000001}', null), ('{"part": -1}', null), ('{"part": 1.5}', null),
  ('{"part": 1e131071}', null), ('{"part": -1e131071}', null), ('{"part": 1e-16383}', null), ('{"part": "7"}', null), ('{"part": [7]}', null),
  ('{"part": true}', null), ('{"part": null}', null), ('{}', null), ('7', null)
) entries (entry, expected);
-- As text, this would be larger than anything that the database can hold.
select is(public.sent_text(jsonb_build_object('part', jsonb_agg(1e131071::numeric)), 'part'), '', 'QUAL-3: a list of huge numbers is never read as text')
from generate_series(1, 20000);

select * from finish();
rollback;
