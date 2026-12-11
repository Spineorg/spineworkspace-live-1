-- Add tenant-qualified references to the goals schema introduced by 107.
-- Apply only through the reviewed migration lane after 107. Existing invalid
-- rows fail validation and roll back; this migration never rewrites customer data.
-- Polymorphic references (account/entity/work/scope refs) retain separate
-- authority checks; these constraints do not claim to validate those contracts.
BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS organization_objectives_tenant_reference_idx
  ON spine.organization_objectives (tenant_id, objective_id);
CREATE UNIQUE INDEX IF NOT EXISTS organization_goals_tenant_reference_idx
  ON spine.organization_goals (tenant_id, goal_id);
CREATE UNIQUE INDEX IF NOT EXISTS metric_definitions_tenant_reference_idx
  ON spine.metric_definitions (tenant_id, metric_id, definition_version);
CREATE UNIQUE INDEX IF NOT EXISTS goal_metric_targets_tenant_reference_idx
  ON spine.goal_metric_targets (tenant_id, target_id, goal_id);
CREATE UNIQUE INDEX IF NOT EXISTS metric_observations_tenant_reference_idx
  ON spine.metric_observations (tenant_id, observation_id, goal_id);
CREATE UNIQUE INDEX IF NOT EXISTS goal_evaluations_tenant_reference_idx
  ON spine.goal_evaluations (tenant_id, evaluation_id);
CREATE UNIQUE INDEX IF NOT EXISTS metric_observations_tenant_identity_idx
  ON spine.metric_observations (tenant_id, observation_id);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.organization_objectives'::regclass AND conname = 'organization_objectives_profile_tenant_fk') THEN
    ALTER TABLE spine.organization_objectives ADD CONSTRAINT organization_objectives_profile_tenant_fk
      FOREIGN KEY (tenant_id, profile_version) REFERENCES spine.organization_operating_profiles (tenant_id, version);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.organization_objectives'::regclass AND conname = 'organization_objectives_parent_tenant_fk') THEN
    ALTER TABLE spine.organization_objectives ADD CONSTRAINT organization_objectives_parent_tenant_fk
      FOREIGN KEY (tenant_id, parent_objective_id) REFERENCES spine.organization_objectives (tenant_id, objective_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.organization_goals'::regclass AND conname = 'organization_goals_objective_tenant_fk') THEN
    ALTER TABLE spine.organization_goals ADD CONSTRAINT organization_goals_objective_tenant_fk
      FOREIGN KEY (tenant_id, objective_id) REFERENCES spine.organization_objectives (tenant_id, objective_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.organization_goals'::regclass AND conname = 'organization_goals_profile_tenant_fk') THEN
    ALTER TABLE spine.organization_goals ADD CONSTRAINT organization_goals_profile_tenant_fk
      FOREIGN KEY (tenant_id, profile_version) REFERENCES spine.organization_operating_profiles (tenant_id, version);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.metric_source_bindings'::regclass AND conname = 'metric_source_bindings_definition_tenant_fk') THEN
    ALTER TABLE spine.metric_source_bindings ADD CONSTRAINT metric_source_bindings_definition_tenant_fk
      FOREIGN KEY (tenant_id, metric_id, definition_version) REFERENCES spine.metric_definitions (tenant_id, metric_id, definition_version);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.goal_metric_targets'::regclass AND conname = 'goal_metric_targets_goal_tenant_fk') THEN
    ALTER TABLE spine.goal_metric_targets ADD CONSTRAINT goal_metric_targets_goal_tenant_fk
      FOREIGN KEY (tenant_id, goal_id) REFERENCES spine.organization_goals (tenant_id, goal_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.goal_metric_targets'::regclass AND conname = 'goal_metric_targets_definition_tenant_fk') THEN
    ALTER TABLE spine.goal_metric_targets ADD CONSTRAINT goal_metric_targets_definition_tenant_fk
      FOREIGN KEY (tenant_id, metric_id, definition_version) REFERENCES spine.metric_definitions (tenant_id, metric_id, definition_version);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.metric_observations'::regclass AND conname = 'metric_observations_definition_tenant_fk') THEN
    ALTER TABLE spine.metric_observations ADD CONSTRAINT metric_observations_definition_tenant_fk
      FOREIGN KEY (tenant_id, metric_id, definition_version) REFERENCES spine.metric_definitions (tenant_id, metric_id, definition_version);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.metric_observations'::regclass AND conname = 'metric_observations_goal_tenant_fk') THEN
    ALTER TABLE spine.metric_observations ADD CONSTRAINT metric_observations_goal_tenant_fk
      FOREIGN KEY (tenant_id, goal_id) REFERENCES spine.organization_goals (tenant_id, goal_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.goal_evaluations'::regclass AND conname = 'goal_evaluations_goal_tenant_fk') THEN
    ALTER TABLE spine.goal_evaluations ADD CONSTRAINT goal_evaluations_goal_tenant_fk
      FOREIGN KEY (tenant_id, goal_id) REFERENCES spine.organization_goals (tenant_id, goal_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.goal_evaluations'::regclass AND conname = 'goal_evaluations_target_tenant_fk') THEN
    ALTER TABLE spine.goal_evaluations ADD CONSTRAINT goal_evaluations_target_tenant_fk
      FOREIGN KEY (tenant_id, target_id, goal_id) REFERENCES spine.goal_metric_targets (tenant_id, target_id, goal_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.goal_evaluations'::regclass AND conname = 'goal_evaluations_observation_tenant_fk') THEN
    ALTER TABLE spine.goal_evaluations ADD CONSTRAINT goal_evaluations_observation_tenant_fk
      FOREIGN KEY (tenant_id, observation_id, goal_id) REFERENCES spine.metric_observations (tenant_id, observation_id, goal_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.goal_evaluations'::regclass AND conname = 'goal_evaluations_supersedes_tenant_fk') THEN
    ALTER TABLE spine.goal_evaluations ADD CONSTRAINT goal_evaluations_supersedes_tenant_fk
      FOREIGN KEY (tenant_id, supersedes_evaluation_id) REFERENCES spine.goal_evaluations (tenant_id, evaluation_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.goal_contribution_links'::regclass AND conname = 'goal_contribution_links_source_tenant_fk') THEN
    ALTER TABLE spine.goal_contribution_links ADD CONSTRAINT goal_contribution_links_source_tenant_fk
      FOREIGN KEY (tenant_id, from_goal_id) REFERENCES spine.organization_goals (tenant_id, goal_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.outcome_evidence'::regclass AND conname = 'outcome_evidence_goal_tenant_fk') THEN
    ALTER TABLE spine.outcome_evidence ADD CONSTRAINT outcome_evidence_goal_tenant_fk
      FOREIGN KEY (tenant_id, goal_id) REFERENCES spine.organization_goals (tenant_id, goal_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.goal_remeasurement_outbox'::regclass AND conname = 'goal_remeasurement_outbox_goal_tenant_fk') THEN
    ALTER TABLE spine.goal_remeasurement_outbox ADD CONSTRAINT goal_remeasurement_outbox_goal_tenant_fk
      FOREIGN KEY (tenant_id, goal_id) REFERENCES spine.organization_goals (tenant_id, goal_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'spine.metric_observations'::regclass AND conname = 'metric_observations_supersedes_tenant_fk') THEN
    ALTER TABLE spine.metric_observations ADD CONSTRAINT metric_observations_supersedes_tenant_fk
      FOREIGN KEY (tenant_id, supersedes_observation_id) REFERENCES spine.metric_observations (tenant_id, observation_id);
  END IF;
END $$;

COMMIT;
