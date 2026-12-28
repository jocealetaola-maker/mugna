-- "Hot" add-on for Coffee drinks (Dec 28 2026): 8 oz hot cup and hot lid instead of the 12 oz cup and strawless lid, no ice, no straw.
-- Owners can change it any time in Products > Add-ons. Undo: hot_addon_UNDO.sql
insert into addons (name, price, categories, swaps, adds, multiplier, active, sort_order, cafe_id)
select 'Hot', 0, array['Coffee'],
  '[{"from":"8b960d92-467d-4bb9-ae89-73c21e3133cb","to":"427c5622-e18e-47aa-b2ff-1147068c3b24"},
    {"from":"4cd3d2fb-2c02-4fd0-a707-f9fdab7dc8b5","to":"a025655a-11aa-4112-9e19-a759aab8f926"},
    {"from":"0904c506-3bd2-49a0-99dc-123f6bceaeb0","drop":true},
    {"from":"d0b259e7-ab41-4a73-86b2-014480bd59d7","drop":true}]'::jsonb,
  '[]'::jsonb, null, true, 0, '6d756e61-0000-4000-8000-000000000001'
where not exists (select 1 from addons where name='Hot' and cafe_id='6d756e61-0000-4000-8000-000000000001');
