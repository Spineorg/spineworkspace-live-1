CREATE TABLE IF NOT EXISTS spine.kpi_signal_links (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES platform.tenants(id) ON DELETE CASCADE,
  kpi_id TEXT NOT NULL,
  kpi_metric_key TEXT NOT NULL,
  signal_id TEXT NOT NULL,
  signal_type TEXT NOT NULL,
  work_id TEXT,
  work_type TEXT,
  chain_state TEXT DEFAULT 'signal_created',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kpi_signal_links_tenant_idx ON spine.kpi_signal_links (tenant_id);
CREATE INDEX IF NOT EXISTS kpi_signal_links_kpi_idx ON spine.kpi_signal_links (kpi_id);
CREATE INDEX IF NOT EXISTS kpi_signal_links_signal_idx ON spine.kpi_signal_links (signal_id);
CREATE INDEX IF NOT EXISTS kpi_signal_links_work_idx ON spine.kpi_signal_links (work_id);

COMMENT ON TABLE spine.kpi_signal_links IS 'Traceable KPI -> Signal -> Work chain.';

SELECT table_name FROM information_schema.tables WHERE table_schema = 'spine' AND table_name = 'kpi_signal_links';
