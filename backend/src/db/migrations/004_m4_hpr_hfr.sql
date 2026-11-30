-- Milestone 4 (HPR & HFR): HP-ID Auth Sessions, HPR Professionals, HFR Facilities,
-- Professional-Facility Associations, and Facility-to-Bridge Linkages.

CREATE TABLE IF NOT EXISTS hpr_auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_id TEXT NOT NULL UNIQUE,
  auth_method TEXT NOT NULL CHECK (auth_method IN ('aadhaar_link', 'password', 'mobile_otp')),
  redirect_url TEXT,
  redirect_expires_at TIMESTAMPTZ,
  aadhaar_authenticated BOOLEAN NOT NULL DEFAULT FALSE,
  hpr_id_number TEXT,
  hpr_id TEXT,
  hpr_token TEXT,
  role_selected TEXT CHECK (role_selected IN ('HPR', 'HFR', 'BOTH')),
  status TEXT NOT NULL DEFAULT 'initiated' CHECK (
    status IN ('initiated', 'aadhaar_verified', 'expired', 'authenticated', 'failed')
  ),
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hpr_professionals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hpr_id_number TEXT NOT NULL UNIQUE,
  hpr_id TEXT,
  full_name TEXT NOT NULL,
  category_code TEXT NOT NULL,
  sub_category_code TEXT,
  system_of_medicine TEXT,
  council_code TEXT,
  registration_number TEXT,
  registration_status TEXT NOT NULL DEFAULT 'pending' CHECK (
    registration_status IN ('pending', 'submitted', 'verified', 'rejected')
  ),
  raw_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hfr_facilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tracking_id TEXT UNIQUE,
  facility_id TEXT UNIQUE,
  facility_name TEXT NOT NULL,
  ownership_code TEXT,
  system_of_medicine TEXT,
  facility_type TEXT,
  state_lgd_code TEXT,
  district_lgd_code TEXT,
  sub_district_lgd_code TEXT,
  address_line1 TEXT,
  pincode TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'additional_saved', 'detailed_saved', 'submitted', 'verified', 'failed')
  ),
  raw_facility JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS professional_facility_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hpr_id_number TEXT NOT NULL REFERENCES hpr_professionals(hpr_id_number) ON DELETE CASCADE,
  facility_id TEXT NOT NULL REFERENCES hfr_facilities(facility_id) ON DELETE CASCADE,
  role_at_facility TEXT NOT NULL DEFAULT 'Practitioner',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_prof_facility UNIQUE (hpr_id_number, facility_id)
);

CREATE TABLE IF NOT EXISTS facility_bridge_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id TEXT NOT NULL REFERENCES hfr_facilities(facility_id) ON DELETE CASCADE,
  bridge_id TEXT NOT NULL,
  hip_name TEXT NOT NULL,
  service_type TEXT NOT NULL CHECK (service_type IN ('HIP', 'HIU')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'linked', 'failed')),
  error_message TEXT,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_facility_bridge_type UNIQUE (facility_id, bridge_id, service_type)
);
