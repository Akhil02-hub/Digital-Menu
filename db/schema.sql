-- ============================================================
-- Omni.sitee · Digital Menu — Neon PostgreSQL schema
-- Run once against your Neon database:
--   psql "$DATABASE_URL" -f db/schema.sql
-- ============================================================

create table if not exists restaurants (
  id            serial primary key,
  slug          text unique not null,
  name          text not null,
  tagline       text,
  logo_url      text,
  menu_base_url text,                          -- https://your-app.vercel.app/
  gst_rate      numeric(5,2) not null default 5.00,
  created_at    timestamptz not null default now()
);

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
  image_url     text,                          -- external image URL pasted by staff
  is_veg        boolean not null default true,
  is_available  boolean not null default true,
  is_water      boolean not null default false,-- the water-bottle upsell item
  tag           text,                          -- 'Signature', 'Chef's pick'
  sort_order    int not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists orders (
  id            serial primary key,
  restaurant_id int not null references restaurants(id) on delete cascade,
  table_id      int not null references dining_tables(id),
  code          text not null,                 -- #1048 shown to the guest
  type          text not null default 'order' check (type in ('order','water','bill')),
  status        text not null default 'new' check (status in ('new','preparing','ready','delivered','cancelled')),
  subtotal      numeric(10,2) not null default 0,
  tax           numeric(10,2) not null default 0,
  total         numeric(10,2) not null default 0,
  note          text,
  idempotency_key text,                        -- retries of the same checkout collapse to one row
  created_at    timestamptz not null default now(),
  delivered_at  timestamptz,
  unique (restaurant_id, code)
);

create table if not exists order_items (
  id             serial primary key,
  order_id       int not null references orders(id) on delete cascade,
  menu_item_id   int references menu_items(id) on delete set null,
  name_snapshot  text not null,                -- keeps history readable if the item is renamed
  price          numeric(10,2) not null,
  qty            int not null check (qty > 0)
);

create index if not exists idx_orders_restaurant_created on orders (restaurant_id, created_at desc);
create unique index if not exists idx_orders_idempotency
  on orders (restaurant_id, idempotency_key) where idempotency_key is not null;
create index if not exists idx_orders_table_status on orders (table_id, status);
create index if not exists idx_menu_items_category on menu_items (restaurant_id, category_id, sort_order);

-- ============================================================
-- Business metrics (simple, no analytics warehouse)
-- ============================================================
create or replace view v_daily_revenue as
select restaurant_id,
       date_trunc('day', created_at)::date as day,
       sum(total)   as revenue,
       count(*)     as order_count
from orders
where type = 'order' and status <> 'cancelled'
group by 1, 2;

create or replace view v_monthly_revenue as
select restaurant_id,
       date_trunc('month', created_at)::date as month,
       sum(total)   as revenue,
       count(*)     as order_count
from orders
where type = 'order' and status <> 'cancelled'
group by 1, 2;

-- ============================================================
-- Seed (edit to taste, then create hashes with:
--   node -e "console.log(require('bcryptjs').hashSync('staff123', 10))" )
-- ============================================================
insert into restaurants (slug, name, tagline, menu_base_url, gst_rate)
values ('omni-bistro', 'Omni Bistro', 'Modern Indian kitchen · Jubilee Hills', 'https://omni-sitee.vercel.app/', 5.00)
on conflict (slug) do nothing;

-- Example: give every table a QR token
-- insert into dining_tables (restaurant_id, table_no, seats, qr_token)
-- select r.id, lpad(g::text, 2, '0'), 4, 'omni-' || lpad(g::text, 2, '0')
-- from restaurants r, generate_series(1, 12) g
-- where r.slug = 'omni-bistro'
-- on conflict do nothing;
