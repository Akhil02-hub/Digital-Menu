-- ============================================================
-- Omni.sitee · Digital Menu — Neon PostgreSQL schema
-- Safe to run on a fresh database and on databases created by
-- earlier versions of this project (idempotent migrations).
--
--   psql "$DATABASE_URL" -f db/schema.sql
-- ============================================================

-- ------------------------------------------------------------
-- 1. Base tables (full current shape for new databases)
-- ------------------------------------------------------------
create table if not exists restaurants (
  id            serial primary key,
  slug          text unique not null,
  name          text not null,
  tagline       text,
  logo_url      text,
  menu_base_url text,                          -- https://your-app.vercel.app/
  phone         text,                          -- display phone, e.g. +91 75694 00040
  whatsapp      text,                          -- digits only for wa.me links
  address       text,
  locality      text,
  region        text,
  postal_code   text,
  country_code  text,
  latitude      numeric(9,6),
  longitude     numeric(9,6),
  instagram_url text,
  maps_url      text,
  website_url   text,
  created_at    timestamptz not null default now()
);

-- GST is a fixed 5% inclusive component in this product; remove the old column.
alter table restaurants drop column if exists gst_rate;

-- owner + staff credentials. Passwords are bcrypt hashes, never plaintext.
create table if not exists staff_users (
  id            serial primary key,
  restaurant_id int not null references restaurants(id) on delete cascade,
  name          text not null,
  role          text not null check (role in ('owner','staff')),
  password_hash text not null,
  created_at    timestamptz not null default now()
);

create table if not exists dining_tables (
  id            serial primary key,
  restaurant_id int not null references restaurants(id) on delete cascade,
  table_no      text not null,
  seats         int not null default 4,
  qr_token      text unique not null,          -- printed inside the QR payload
  created_at    timestamptz not null default now(),
  unique (restaurant_id, table_no)
);

create table if not exists categories (
  id            serial primary key,
  restaurant_id int not null references restaurants(id) on delete cascade,
  name          text not null,
  sort_order    int not null default 0
);

create table if not exists menu_items (
  id            serial primary key,
  restaurant_id int not null references restaurants(id) on delete cascade,
  category_id   int references categories(id) on delete set null,
  name          text not null,
  description   text,
  price         numeric(10,2) not null check (price >= 0),
  image_url     text,                          -- external http(s) image URL pasted by staff
  is_veg        boolean not null default true,
  is_available  boolean not null default true,
  is_water      boolean not null default false,-- the water-bottle upsell item
  tag           text,                          -- 'Signature', 'Chef''s pick'
  sort_order    int not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists orders (
  id              serial primary key,
  restaurant_id   int not null references restaurants(id) on delete cascade,
  table_id        int not null references dining_tables(id),
  code            text not null,               -- #1048 shown to the guest (restarts daily)
  business_date   date not null default ((now() at time zone 'Asia/Kolkata')::date),
  type            text not null default 'order' check (type in ('order','water','bill')),
  status          text not null default 'new' check (status in ('new','preparing','ready','delivered','cancelled')),
  subtotal        numeric(10,2) not null default 0,
  tax             numeric(10,2) not null default 0,
  total           numeric(10,2) not null default 0,
  note            text,
  idempotency_key text,                        -- retries of the same checkout collapse to one row
  request_hash    text,                        -- detects an idempotency key reused with a different payload
  created_at      timestamptz not null default now(),
  delivered_at    timestamptz
);

-- One row per restaurant and business day: the last daily order number issued.
-- A single atomic upsert hands out codes, so concurrent checkouts never collide
-- on the idx_orders_business_day_code unique index (the old max(code)+1 read
-- could hand the same number to two simultaneous requests).
create table if not exists order_counters (
  restaurant_id int not null references restaurants(id) on delete cascade,
  business_date date not null,
  last_code     int not null default 0,
  primary key (restaurant_id, business_date)
);

create table if not exists order_items (
  id             serial primary key,
  order_id       int not null references orders(id) on delete cascade,
  menu_item_id   int references menu_items(id) on delete set null,
  name_snapshot  text not null,                -- keeps history readable if the item is renamed
  price          numeric(10,2) not null,
  qty            int not null check (qty > 0)
);

-- Individual orders are retained for 24 hours only. Older non-cancelled food
-- orders are rolled into one aggregate row per business day before deletion,
-- so owner reports keep daily totals without keeping guest order data.
create table if not exists daily_summaries (
  restaurant_id int not null references restaurants(id) on delete cascade,
  business_date date not null,
  order_count   int not null default 0,
  revenue       numeric(12,2) not null default 0,
  updated_at    timestamptz not null default now(),
  primary key (restaurant_id, business_date)
);

-- ------------------------------------------------------------
-- 2. Idempotent upgrades (BEFORE indexes, views and seeds)
-- ------------------------------------------------------------
alter table restaurants add column if not exists tagline text;
alter table restaurants add column if not exists logo_url text;
alter table restaurants add column if not exists menu_base_url text;
alter table restaurants add column if not exists phone text;
alter table restaurants add column if not exists whatsapp text;
alter table restaurants add column if not exists address text;
alter table restaurants add column if not exists locality text;
alter table restaurants add column if not exists region text;
alter table restaurants add column if not exists postal_code text;
alter table restaurants add column if not exists country_code text;
alter table restaurants add column if not exists latitude numeric(9,6);
alter table restaurants add column if not exists longitude numeric(9,6);
alter table restaurants add column if not exists instagram_url text;
alter table restaurants add column if not exists maps_url text;
alter table restaurants add column if not exists website_url text;
alter table restaurants add column if not exists created_at timestamptz not null default now();

alter table dining_tables add column if not exists seats int not null default 4;
alter table dining_tables add column if not exists qr_token text;
alter table dining_tables add column if not exists created_at timestamptz not null default now();
update dining_tables
   set qr_token = 'midland-' || lpad(regexp_replace(table_no, '\D', '', 'g'), 2, '0')
 where qr_token is null;
alter table dining_tables alter column qr_token set not null;
create unique index if not exists dining_tables_qr_token_key on dining_tables (qr_token);

alter table categories add column if not exists sort_order int not null default 0;

alter table menu_items add column if not exists description text;
alter table menu_items add column if not exists image_url text;
alter table menu_items add column if not exists is_veg boolean not null default true;
alter table menu_items add column if not exists is_available boolean not null default true;
alter table menu_items add column if not exists is_water boolean not null default false;
alter table menu_items add column if not exists tag text;
alter table menu_items add column if not exists sort_order int not null default 0;
alter table menu_items add column if not exists created_at timestamptz not null default now();

alter table orders add column if not exists note text;
alter table orders add column if not exists delivered_at timestamptz;
alter table orders add column if not exists idempotency_key text;
alter table orders add column if not exists request_hash text;
alter table orders add column if not exists business_date date;
update orders
   set business_date = (created_at at time zone 'Asia/Kolkata')::date
 where business_date is null;
alter table orders alter column business_date set default ((now() at time zone 'Asia/Kolkata')::date);
alter table orders alter column business_date set not null;

-- Daily order codes: uniqueness is per restaurant, business day and code.
-- `business_date` is an immutable date column, so this expression is valid
-- in PostgreSQL (date_trunc('day', timestamptz) is NOT immutable).
alter table orders drop constraint if exists orders_restaurant_id_code_key;
drop index if exists idx_orders_day_code;
create unique index if not exists idx_orders_business_day_code
  on orders (restaurant_id, business_date, code);

-- ------------------------------------------------------------
-- 3. Indexes
-- ------------------------------------------------------------
create index if not exists idx_orders_restaurant_created on orders (restaurant_id, created_at desc);
create unique index if not exists idx_orders_idempotency
  on orders (restaurant_id, idempotency_key) where idempotency_key is not null;
create index if not exists idx_orders_table_status on orders (table_id, status);
create index if not exists idx_orders_restaurant_business_date on orders (restaurant_id, business_date);
create index if not exists idx_menu_items_category on menu_items (restaurant_id, category_id, sort_order);

-- ------------------------------------------------------------
-- 4. Business metrics (business-day aware, no analytics warehouse)
--    Live orders (<24h) + rolled-up daily summaries (>24h).
-- ------------------------------------------------------------
create or replace view v_daily_revenue as
select restaurant_id,
       day,
       sum(revenue) as revenue,
       sum(order_count)::bigint as order_count
from (
  select restaurant_id,
         business_date as day,
         total as revenue,
         1::bigint as order_count
  from orders
  where type = 'order' and status <> 'cancelled'
  union all
  select restaurant_id,
         business_date as day,
         revenue,
         order_count::bigint as order_count
  from daily_summaries
) sales
group by restaurant_id, day;

create or replace view v_monthly_revenue as
select restaurant_id,
       date_trunc('month', day)::date as month,
       sum(revenue) as revenue,
       sum(order_count)::bigint as order_count
from v_daily_revenue
group by 1, 2;

-- ------------------------------------------------------------
-- 5. Seed (edit to taste, then create password hashes with:
--      node -e "console.log(require('bcryptjs').hashSync('your-password', 10))"
--    and insert into staff_users with role staff / owner.)
-- ------------------------------------------------------------
insert into restaurants (
  slug, name, tagline, menu_base_url,
  phone, whatsapp, address, locality, region, postal_code, country_code,
  latitude, longitude, instagram_url, maps_url, website_url
)
values (
  'menudemo', 'Mid-Land Restaurant', 'Kodad | Hyderabad-Vijayawada Highway', 'https://menudemo-one.vercel.app/',
  '+91 75694 00040', '917569400040',
  'Dwaraka Nagar, Kodad, Telangana 508233, India', 'Kodad', 'Telangana', '508233', 'IN',
  17.0153175, 79.9277902,
  'https://instagram.com/dineinmidland',
  'https://www.google.com/maps/search/?api=1&query=Mid-Land+Restaurant+Kodad+Telangana',
  'https://midlandrestaurant.in/'
)
on conflict (slug) do nothing;

update restaurants
   set menu_base_url = 'https://menudemo-one.vercel.app/'
 where slug = 'menudemo'
   and menu_base_url = 'https://mid-land-menu.vercel.app/';

-- Verified online listing details for the Kodad restaurant. Existing values
-- set deliberately by an operator are kept.
update restaurants
   set phone = coalesce(nullif(phone, ''), '+91 75694 00040'),
       whatsapp = coalesce(nullif(whatsapp, ''), '917569400040'),
       address = coalesce(nullif(address, ''), 'Dwaraka Nagar, Kodad, Telangana 508233, India'),
       locality = coalesce(nullif(locality, ''), 'Kodad'),
       region = coalesce(nullif(region, ''), 'Telangana'),
       postal_code = coalesce(nullif(postal_code, ''), '508233'),
       country_code = coalesce(nullif(country_code, ''), 'IN'),
       latitude = coalesce(latitude, 17.0153175),
       longitude = coalesce(longitude, 79.9277902),
       instagram_url = coalesce(nullif(instagram_url, ''), 'https://instagram.com/dineinmidland'),
       maps_url = coalesce(nullif(maps_url, ''), 'https://www.google.com/maps/search/?api=1&query=Mid-Land+Restaurant+Kodad+Telangana'),
       website_url = coalesce(nullif(website_url, ''), 'https://midlandrestaurant.in/')
 where slug = 'menudemo';

-- 16 tables with QR tokens (idempotent; safe to re-run)
insert into dining_tables (restaurant_id, table_no, seats, qr_token)
select r.id, lpad(g::text, 2, '0'), case when g <= 10 then 4 else 6 end,
       'midland-' || lpad(g::text, 2, '0')
from restaurants r, generate_series(1, 16) g
where r.slug = 'menudemo'
on conflict (restaurant_id, table_no) do nothing;

-- 6 menu categories (idempotent)
insert into categories (restaurant_id, name, sort_order)
select r.id, c.name, c.sort_order
from restaurants r
cross join (values
  ('Breakfast', 1),
  ('Starters', 2),
  ('Biryani', 3),
  ('Curries & Rice', 4),
  ('Beverages', 5),
  ('Desserts', 6)
) as c(name, sort_order)
where r.slug = 'menudemo'
  and not exists (
    select 1 from categories x where x.restaurant_id = r.id and x.name = c.name
  );

-- 18 menu items matching the frontend seed (idempotent)
insert into menu_items (restaurant_id, category_id, name, description, price, is_veg, is_available, is_water, tag, sort_order)
select r.id, c.id, m.name, m.description, m.price, m.is_veg, true, m.is_water, m.tag, m.sort_order
from restaurants r
cross join (values
  ('Breakfast', 'Idli & Vada Sambar', 'Three steamed idlis, one medu vada, sambar and coconut chutney.', 70, true, false, 'All-day', 1),
  ('Breakfast', 'Masala Dosa', 'Crisp dosa, potato masala, chutney and sambar.', 90, true, false, null, 2),
  ('Starters', 'Chicken 65', 'Crisp fried chicken, curry leaf, green chilli.', 240, false, false, 'Most loved', 3),
  ('Starters', 'Paneer Tikka', 'Charred cottage cheese, bell peppers, mint chutney.', 220, true, false, null, 4),
  ('Starters', 'Chicken Manchurian', 'Indo-Chinese classic, glossy sauce, spring onion.', 230, false, false, null, 5),
  ('Starters', 'Tandoori Chicken (Half)', 'Clay-oven chicken, charred spice crust, lemon and onion.', 320, false, false, null, 6),
  ('Starters', 'Margherita Pizza', 'Nine-inch hand-stretched base, mozzarella, basil.', 180, true, false, null, 7),
  ('Biryani', 'Hyderabadi Chicken Biryani', 'Dum-cooked basmati, saffron, fried onion, boiled egg.', 280, false, false, 'Signature', 8),
  ('Biryani', 'Mutton Dum Biryani', 'Slow-cooked mutton, long-grain rice, raita on the side.', 340, false, false, null, 9),
  ('Biryani', 'Veg Dum Biryani', 'Layered basmati, garden vegetables, warm spice.', 200, true, false, null, 10),
  ('Curries & Rice', 'Paneer Butter Masala', 'Tomato-cashew gravy, paneer, butter naan alongside.', 230, true, false, null, 11),
  ('Curries & Rice', 'Dal Makhani', 'Black lentils simmered overnight, finished with cream.', 210, true, false, null, 12),
  ('Curries & Rice', 'Veg Fried Rice', 'Wok-tossed rice, carrot, beans, spring onion.', 180, true, false, null, 13),
  ('Beverages', 'Cold Coffee', 'Double espresso, cold milk, cocoa dust.', 100, true, false, null, 14),
  ('Beverages', 'Fresh Lime Soda', 'Lime, soda, mint. Sweet or salted.', 60, true, false, null, 15),
  ('Beverages', 'Chilled Water Bottle', '1 litre packaged drinking water, served chilled.', 20, true, true, null, 16),
  ('Desserts', 'Chocolate Brownie', 'Warm brownie, vanilla ice cream, chocolate sauce.', 120, true, false, null, 17),
  ('Desserts', 'Gulab Jamun', 'Two warm jamuns in cardamom syrup, pistachio.', 80, true, false, null, 18)
) as m(cat, name, description, price, is_veg, is_water, tag, sort_order)
join categories c on c.restaurant_id = r.id and c.name = m.cat
where r.slug = 'menudemo'
  and not exists (
    select 1 from menu_items x where x.restaurant_id = r.id and x.name = m.name
  );
