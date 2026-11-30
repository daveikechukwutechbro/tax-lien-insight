-- Manual voucher funding. Voucher credentials are encrypted by the backend;
-- this schema stores only ciphertext, nonce, authentication tag and a keyed
-- fingerprint used to prevent a voucher from being submitted twice.

CREATE TABLE voucher_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  logo_url TEXT,
  purchase_url TEXT NOT NULL,
  country_code TEXT NOT NULL,
  currency TEXT NOT NULL,
  voucher_type TEXT NOT NULL,
  denominations_cents BIGINT[] NOT NULL DEFAULT '{}',
  minimum_amount_cents BIGINT NOT NULL CHECK (minimum_amount_cents > 0),
  maximum_amount_cents BIGINT NOT NULL CHECK (maximum_amount_cents >= minimum_amount_cents),
  instructions TEXT NOT NULL DEFAULT '',
  receipt_required BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active','inactive')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE voucher_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_reference TEXT NOT NULL UNIQUE,
  customer_id UUID NOT NULL REFERENCES users(id),
  catalog_id UUID NOT NULL REFERENCES voucher_catalog(id),
  country_code TEXT NOT NULL,
  currency TEXT NOT NULL,
  face_value_cents BIGINT NOT NULL CHECK (face_value_cents > 0),
  voucher_code_ciphertext BYTEA,
  voucher_code_nonce BYTEA,
  voucher_code_tag BYTEA,
  voucher_code_fingerprint BYTEA UNIQUE,
  voucher_code_last4 TEXT,
  purchase_reference TEXT,
  receipt_document_id UUID REFERENCES documents(id) ON DELETE SET NULL,
  customer_note TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review','under_verification','awaiting_exchange_confirmation','approved','credited','rejected')),
  internal_review_notes TEXT,
  rejection_reason TEXT,
  exchange_provider_reference TEXT,
  exchange_received_cents BIGINT CHECK (exchange_received_cents IS NULL OR exchange_received_cents >= 0),
  exchange_currency TEXT,
  exchange_rate NUMERIC(18,8) CHECK (exchange_rate IS NULL OR exchange_rate > 0),
  exchange_fees_cents BIGINT CHECK (exchange_fees_cents IS NULL OR exchange_fees_cents >= 0),
  customer_credit_cents BIGINT CHECK (customer_credit_cents IS NULL OR customer_credit_cents > 0),
  settlement_confirmed BOOLEAN NOT NULL DEFAULT false,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  rejected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  rejected_at TIMESTAMPTZ,
  credited_at TIMESTAMPTZ,
  credit_ledger_entry_id UUID UNIQUE REFERENCES ledger_entries(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE voucher_submission_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_submission_id UUID NOT NULL REFERENCES voucher_submissions(id),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_voucher_catalog_status ON voucher_catalog (status, name);
CREATE INDEX idx_voucher_submissions_customer_created
  ON voucher_submissions (customer_id, created_at DESC);
CREATE INDEX idx_voucher_submissions_status_created
  ON voucher_submissions (status, created_at DESC);
CREATE INDEX idx_voucher_submissions_catalog ON voucher_submissions (catalog_id);
CREATE INDEX idx_voucher_events_submission_created
  ON voucher_submission_events (voucher_submission_id, created_at);

INSERT INTO permissions (name, description) VALUES
  ('voucher.review', 'Review and process voucher submissions'),
  ('voucher.catalog.manage', 'Manage the supported voucher catalogue'),
  ('voucher.code.view', 'Reveal unprocessed voucher codes')
ON CONFLICT (name) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.name IN ('voucher.review','voucher.catalog.manage','voucher.code.view')
WHERE r.name IN ('admin','super_admin')
ON CONFLICT DO NOTHING;
