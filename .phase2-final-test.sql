begin;
select set_config('request.jwt.claims',jsonb_build_object('sub','18747274-e04b-48ac-8f7d-f49aa81d701d','role','authenticated')::text,true);
select public.so7ba_ops_save('{"duels":[{"id":"11111111-1111-4111-8111-111111111111","a_id":"18747274-e04b-48ac-8f7d-f49aa81d701d","b_id":"opponent-test","score":7,"work_date":"2026-12-14","created_at":"2026-12-14T00:00:00Z"}],"decisions":[{"id":"22222222-2222-4222-8222-222222222222","text":"phase2 rollback test","decided_by":"18747274-e04b-48ac-8f7d-f49aa81d701d","created_at":"2026-12-14T00:00:00Z"}]}'::jsonb);
select
  (select count(*) from public.so7ba_duels where id='11111111-1111-4111-8111-111111111111') as duel_saved_in_transaction,
  (select count(*) from public.so7ba_decisions where id='22222222-2222-4222-8222-222222222222') as decision_saved_in_transaction;
rollback;