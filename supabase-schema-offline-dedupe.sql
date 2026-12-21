-- 圏外の二重よけ（2026-12-21 社長の依頼「圏外の二重よけを直して」）。何度実行しても壊れない形にしてある。
--
-- 電波が弱いと、記録は台帳に届いたのに「届いた」という知らせだけがスマホに戻らないことがある。
-- アプリは送れなかったと思って端末に貯め、つながったときにもう一度送るので、同じ人工・廃材・経費が2回入っていた。
-- アプリは記録1行ごとに「受付番号」（client_key）を付けて送る。同じ番号の2回目はここで断り、アプリは
-- 「もう届いていた」とみなす（lib/insertOnce.ts）。
--
-- ・今までの記録の受付番号は空のまま（空どうしは重なりとみなさない）。記録は書き換えない
-- ・LINE から入る記録やアプリのほかの画面の記録も、受付番号は空のまま
-- ・この SQL を流す前でも、アプリは受付番号を外して今まで通り送る（二重よけが効かないだけ）
alter table labor_entries add column if not exists client_key text;
alter table waste_entries add column if not exists client_key text;
alter table other_entries add column if not exists client_key text;

create unique index if not exists labor_entries_client_key_key on labor_entries (client_key);
create unique index if not exists waste_entries_client_key_key on waste_entries (client_key);
create unique index if not exists other_entries_client_key_key on other_entries (client_key);

-- アプリ（PostgREST）に新しい欄をすぐ知らせる
notify pgrst, 'reload schema';
