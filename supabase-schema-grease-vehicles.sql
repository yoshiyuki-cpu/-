-- 朝一の重機グリスと、車両管理（2026-12 社長の依頼）。何度実行しても壊れない形にしてある。
--
-- 1) 朝一の重機グリス
--    ルールブック「朝一の重機グリス：重機の手入れをしっかりして、グリスを入れる」をアプリで確かめる。
--    KY活動・議事録・道具の確認と並ぶ4つ目の朝の確認。済むまでその現場のその日の人工・処分代は入れられない。
--    どの現場で重機を使うかはアプリに記録が無いので、毎朝その現場で「グリスを入れた／今日は重機を使わない」を選ぶ。
--    アプリの画面か、車両管理の LINE グループのボタンから入る（via）。1現場1日1行（押し直しは上書き）。
--    この表が無い環境（SQL 未実行）では、グリスの確認は求めない（lib/morningGate.ts）。
create table if not exists grease_checks (
  id serial primary key,
  project_id integer references projects(id) on delete set null,
  date date not null,
  uses_machine boolean not null,       -- true = 重機を使う日で、グリスを入れた ／ false = 今日は重機を使わない
  checked_by_id integer references workers(id) on delete set null,
  checked_by_name text,
  via text not null default 'app',     -- app ／ line
  created_at timestamptz default now(),
  unique (project_id, date)
);
create index if not exists grease_checks_date_idx on grease_checks (date);

-- 2) 車両・重機の種類。点検の項目をトラックと重機で分けるため。空欄は「どちらの項目も出す」
alter table vehicles add column if not exists kind text;
alter table vehicles drop constraint if exists vehicles_kind_check;
alter table vehicles add constraint vehicles_kind_check check (kind is null or kind in ('truck', 'machine'));
-- 今の車両は名前で分けておく（「PC78」「pc20」などは重機、「2t」「4t」などはトラック）。
-- 空欄のものだけ埋めるので、アプリで直した種類は上書きしない
update vehicles set kind = 'machine' where kind is null and name ~* '^\s*pc';
update vehicles set kind = 'truck' where kind is null and name ~* '^\s*[0-9.]+\s*(t|トン)\s*$';

-- 3) 始業点検の項目。社長がアプリ（車両の点検 → 点検の項目）で足したり外したりできる。
--    target：all ＝ 全部の車両 ／ truck ＝ トラックだけ ／ machine ＝ 重機だけ。
--    使わなくなった項目は消さずに active = false にする（過去の点検の記録に名前が残るように）。
create table if not exists vehicle_check_items (
  id serial primary key,
  label text not null,
  target text not null default 'all' check (target in ('all', 'truck', 'machine')),
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz default now()
);

-- 最初の項目（表が空のときだけ入れる。2回目以降の実行では何もしない）。
-- グリスは朝の確認（grease_checks）で別に確かめるので、ここには入れない
insert into vehicle_check_items (label, target, sort_order)
select v.label, v.target, v.sort_order
from (values
  ('エンジンオイルの量', 'all', 10),
  ('冷却水の量', 'all', 20),
  ('燃料の残り', 'all', 30),
  ('油もれ・水もれが無い', 'all', 40),
  ('ライト・ウインカー・警笛（ブザー）', 'all', 50),
  ('ミラー・窓に割れや汚れが無い', 'all', 60),
  ('タイヤの空気・傷', 'truck', 70),
  ('ブレーキの効き', 'truck', 80),
  ('荷台・あおりの固定', 'truck', 90),
  ('車検証・自賠責を積んでいる', 'truck', 100),
  ('作動油の量', 'machine', 110),
  ('クローラー（キャタピラ）の張り・傷', 'machine', 120),
  ('バケット・ツメ・ピンのがたつき', 'machine', 130),
  ('レバー・旋回・走行の動き', 'machine', 140),
  ('バックブザー・警報', 'machine', 150)
) as v(label, target, sort_order)
where not exists (select 1 from vehicle_check_items);

-- 4) 始業点検の記録。1台1日に何回入ってもよい（朝と昼など）。項目は名前ごと results に残す
--    （あとで項目を直しても、その日の点検の中身は変わらないように）。
create table if not exists vehicle_checks (
  id serial primary key,
  vehicle_id integer references vehicles(id) on delete set null,
  date date not null,
  results jsonb not null,              -- [{ "item_id": 1, "label": "エンジンオイルの量", "ok": true }]
  all_ok boolean not null,
  note text,                           -- 異常があったときの中身
  checked_by_id integer references workers(id) on delete set null,
  checked_by_name text,
  created_at timestamptz default now()
);
create index if not exists vehicle_checks_vehicle_date_idx on vehicle_checks (vehicle_id, date);
create index if not exists vehicle_checks_date_idx on vehicle_checks (date);

-- 5) 車両の写真。車両管理の LINE グループに送られた写真と、アプリから貼った写真。
--    LINE の写真は届いた時点で保存し（vehicle_id は空）、どの車両かをボタンで聞いてから付ける。
--    同じ写真を二重に入れないよう、LINE のメッセージID で重複を止める。
create table if not exists vehicle_photos (
  id serial primary key,
  vehicle_id integer references vehicles(id) on delete set null,
  date date not null,
  photo_url text not null,
  photo_path text,                     -- 写真置き場（project-files）の中の場所。消すときに使う
  note text,
  posted_by_id integer references workers(id) on delete set null,
  posted_by_name text,
  line_group_id text,
  line_user_id text,
  line_message_id text unique,
  image_set_id text,                   -- LINE で何枚かまとめて送られたときの束の印
  created_at timestamptz default now()
);
create index if not exists vehicle_photos_vehicle_idx on vehicle_photos (vehicle_id, date);
create index if not exists vehicle_photos_set_idx on vehicle_photos (image_set_id);
