-- Tabel utama untuk menyimpan menfess
CREATE TABLE IF NOT EXISTS menfess (
  id SERIAL PRIMARY KEY,
  channel_msg_id BIGINT UNIQUE,
  sender_enc TEXT NOT NULL,
  status VARCHAR(15) NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tabel tiket untuk jalur balasan privat anonim
CREATE TABLE IF NOT EXISTS tickets (
  ticket_id VARCHAR(20) PRIMARY KEY,
  menfess_id INT NOT NULL REFERENCES menfess(id) ON DELETE CASCADE,
  sender_enc TEXT NOT NULL,
  replier_enc TEXT NOT NULL,
  alias_name VARCHAR(35) NOT NULL,
  is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tickets_menfess_replier UNIQUE (menfess_id, replier_enc)
);

-- Index untuk mempercepat pencarian tiket berdasarkan menfess dan penanya
CREATE INDEX IF NOT EXISTS idx_tickets_menfess_replier
  ON tickets (menfess_id, replier_enc);

-- RPC Atomik: Ambil tiket eksisting atau buat baru dalam 1 round-trip
-- Aman terhadap double-click, tidak menimpa alias lama, dan aman search_path
CREATE OR REPLACE FUNCTION get_or_create_ticket(
  p_ticket_id VARCHAR(20),
  p_menfess_id INT,
  p_sender_enc TEXT,
  p_replier_enc TEXT,
  p_alias_name VARCHAR(35)
)
RETURNS TABLE (
  ticket_id VARCHAR(20),
  menfess_id INT,
  sender_enc TEXT,
  replier_enc TEXT,
  alias_name VARCHAR(35),
  is_blocked BOOLEAN,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO tickets (
    ticket_id,
    menfess_id,
    sender_enc,
    replier_enc,
    alias_name,
    is_blocked
  )
  VALUES (
    p_ticket_id,
    p_menfess_id,
    p_sender_enc,
    p_replier_enc,
    p_alias_name,
    FALSE
  )
  ON CONFLICT (menfess_id, replier_enc) DO NOTHING;

  RETURN QUERY
  SELECT
    t.ticket_id,
    t.menfess_id,
    t.sender_enc,
    t.replier_enc,
    t.alias_name,
    t.is_blocked,
    t.created_at
  FROM tickets t
  WHERE t.menfess_id = p_menfess_id
    AND t.replier_enc = p_replier_enc
  LIMIT 1;
END;
$$;
