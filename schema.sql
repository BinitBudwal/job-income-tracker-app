-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- 1. PROFILES TABLE (Lightweight Identity)
create table if not exists public.profiles (
    id uuid default uuid_generate_v4() primary key,
    alias text not null unique check (length(alias) >= 2),
    province text not null default 'Manitoba',
    created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 2. DYNAMIC PROVINCIAL TAX CONFIGURATION TABLE
create table if not exists public.provincial_tax_rates (
    province text primary key,
    bpa numeric(10, 2) not null,
    brackets jsonb not null, -- Array of { threshold: number, rate: number }
    created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Seed 2026 Canadian Provincial Tax Configurations
insert into public.provincial_tax_rates (province, bpa, brackets) values
('Manitoba', 15780.00, '[{"threshold": 0, "rate": 0.1080}, {"threshold": 47000, "rate": 0.1275}, {"threshold": 100000, "rate": 0.1740}]'::jsonb),
('Ontario', 12300.00, '[{"threshold": 0, "rate": 0.0505}, {"threshold": 53891, "rate": 0.0915}, {"threshold": 107785, "rate": 0.1116}, {"threshold": 150000, "rate": 0.1216}, {"threshold": 220000, "rate": 0.1316}]'::jsonb),
('British Columbia', 13216.00, '[{"threshold": 0, "rate": 0.0560}, {"threshold": 50363, "rate": 0.0770}, {"threshold": 100728, "rate": 0.1050}, {"threshold": 115648, "rate": 0.1229}, {"threshold": 140430, "rate": 0.1470}, {"threshold": 190405, "rate": 0.1680}, {"threshold": 265545, "rate": 0.2050}]'::jsonb),
('Alberta', 22769.00, '[{"threshold": 0, "rate": 0.0800}, {"threshold": 61200, "rate": 0.1000}, {"threshold": 154259, "rate": 0.1200}, {"threshold": 185111, "rate": 0.1300}, {"threshold": 246813, "rate": 0.1400}, {"threshold": 370220, "rate": 0.1500}]'::jsonb),
('Quebec', 18000.00, '[{"threshold": 0, "rate": 0.1400}, {"threshold": 54345, "rate": 0.1900}, {"threshold": 108680, "rate": 0.2400}, {"threshold": 132245, "rate": 0.2575}]'::jsonb)
on conflict (province) do update set
    bpa = excluded.bpa,
    brackets = excluded.brackets;

-- 3. JOB PROFILES TABLE
create table if not exists public.jobs (
    id uuid default uuid_generate_v4() primary key,
    profile_id uuid not null references public.profiles(id) on delete cascade,
    job_name text not null,
    hourly_rate numeric(10, 2) not null check (hourly_rate > 0),
    is_active boolean default true,
    created_at timestamp with time zone default timezone('utc'::text, now()) not null,
    updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Index for fast profile-specific lookups
create index if not exists jobs_profile_id_idx on public.jobs(profile_id);

-- 4. SHIFTS / TIMECARDS TABLE (Supports Overnight Shifts)
create table if not exists public.shifts (
    id uuid default uuid_generate_v4() primary key,
    profile_id uuid not null references public.profiles(id) on delete cascade,
    job_id uuid not null references public.jobs(id) on delete cascade,
    
    -- Start and end timestamps (UTC)
    clock_in timestamp with time zone not null,
    clock_out timestamp with time zone, -- Nullable if currently clocked in
    
    -- Break duration in minutes
    break_duration_minutes integer default 0 not null check (break_duration_minutes >= 0),
    
    -- Flags for manual override and sync status
    is_manual_override boolean default false not null,
    notes text,
    
    -- Cache computed values for fast dashboard rendering
    computed_hours numeric(6, 2) generated always as (
        extract(epoch from (clock_out - clock_in)) / 3600.0 - (break_duration_minutes / 60.0)
    ) stored,
    
    created_at timestamp with time zone default timezone('utc'::text, now()) not null,
    updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
    
    -- Constraint: Clock out must be after clock in
    constraint clock_out_after_clock_in check (clock_out is null or clock_out > clock_in)
);

-- Indexes for performance
create index if not exists shifts_profile_id_idx on public.shifts(profile_id);
create index if not exists shifts_job_id_idx on public.shifts(job_id);
create index if not exists shifts_clock_in_idx on public.shifts(clock_in);

-- 5. ROW LEVEL SECURITY (RLS) POLICIES
alter table public.profiles enable row level security;
alter table public.provincial_tax_rates enable row level security;
alter table public.jobs enable row level security;
alter table public.shifts enable row level security;

-- Policies for simple alias-based verification
create policy "Allow public profiles operations" on public.profiles
    for all using (true) with check (true);

create policy "Allow public provincial_tax_rates read" on public.provincial_tax_rates
    for select using (true);

create policy "Allow public jobs operations" on public.jobs
    for all using (true) with check (true);

create policy "Allow public shifts operations" on public.shifts
    for all using (true) with check (true);
