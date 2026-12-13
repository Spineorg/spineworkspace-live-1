-- Additive governed receipt ownership. No legacy receipt or onboarding row is changed.
-- MySQL DDL implicitly commits. The migration runner serializes this replayable step.
-- A conflicting named parent index makes the ALTER fail closed rather than reusing it.
SET @spine_governed_index_matches = (
  SELECT COUNT(*) = 3
    AND MIN(NON_UNIQUE) = 0 AND MAX(NON_UNIQUE) = 0
    AND SUM(SUB_PART IS NOT NULL) = 0
    AND GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX SEPARATOR ',') = 'tenant_id,workspace_id,plan_hash'
  FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'governed_action_plans'
    AND INDEX_NAME = 'governed_plan_scope_hash_unique'
);
SET @spine_governed_index_ddl = IF(
  COALESCE(@spine_governed_index_matches, 0),
  'SELECT 1',
  'ALTER TABLE governed_action_plans ADD UNIQUE INDEX governed_plan_scope_hash_unique (tenant_id, workspace_id, plan_hash)'
);
PREPARE spine_governed_index_statement FROM @spine_governed_index_ddl;
EXECUTE spine_governed_index_statement;
DEALLOCATE PREPARE spine_governed_index_statement;

-- Inherit the same database charset/collation as the reviewed governed-plan table.
CREATE TABLE IF NOT EXISTS governed_execution_receipts (
  id VARCHAR(96) PRIMARY KEY,
  tenant_id VARCHAR(64) NOT NULL,
  workspace_id VARCHAR(64) NOT NULL,
  plan_hash VARCHAR(96) NOT NULL,
  provider VARCHAR(80) NOT NULL,
  idempotency_key VARCHAR(120) NOT NULL,
  stage VARCHAR(32) NOT NULL DEFAULT 'executing',
  evidence VARCHAR(32) NOT NULL DEFAULT 'development_sample',
  provider_receipt JSON,
  independent_readback JSON,
  canonical_version VARCHAR(96),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY governed_receipt_scope_plan_unique (tenant_id, workspace_id, plan_hash),
  UNIQUE KEY governed_receipt_scope_idempotency_unique (tenant_id, workspace_id, idempotency_key),
  CONSTRAINT governed_receipt_plan_fk FOREIGN KEY (tenant_id, workspace_id, plan_hash)
    REFERENCES governed_action_plans (tenant_id, workspace_id, plan_hash)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;
