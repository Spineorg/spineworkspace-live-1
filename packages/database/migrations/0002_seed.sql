INSERT IGNORE INTO tenants (id, slug, name, profile, environment, region, residency) VALUES
  ('tenant-development', 'development', 'Spine Development', 'development', 'dev', 'us', 'default'),
  ('tenant-customer-zero', 'customer-zero', 'Spine Customer Zero', 'customer_zero', 'prod', 'us', 'default'),
  ('tenant-external', 'external', 'External Customer', 'external', 'prod', 'us', 'default');

INSERT IGNORE INTO workspaces (id, tenant_id, slug, name, environment, operating_profile) VALUES
  ('workspace-development', 'tenant-development', 'engineering', 'Engineering', 'dev', 'Platform Engineering'),
  ('workspace-customer-zero', 'tenant-customer-zero', 'revenue', 'Revenue', 'prod', 'Business Operations'),
  ('workspace-external', 'tenant-external', 'revenue', 'Revenue', 'prod', 'Business Operations');

INSERT IGNORE INTO principals (id, tenant_id, subject_type, subject_id, runtime_profile, profile_verified) VALUES
  ('principal-development', 'tenant-development', 'organization', 'tenant-development', 'development', FALSE),
  ('principal-customer-zero', 'tenant-customer-zero', 'organization', 'tenant-customer-zero', 'customer_zero', FALSE),
  ('principal-external', 'tenant-external', 'organization', 'tenant-external', 'external', FALSE);

INSERT IGNORE INTO model_routes (id, profile, task_class, primary_model, fallback_model, state, budget_micros) VALUES
  ('route-development-work', 'development', 'governed_work', 'claude-3-7-sonnet', 'gpt-5-2', 'declared', 250000000),
  ('route-customer_zero-work', 'customer_zero', 'governed_work', 'claude-3-7-sonnet', 'gpt-5-2', 'declared', 250000000),
  ('route-external-work', 'external', 'governed_work', 'claude-3-7-sonnet', 'gpt-5-2', 'declared', 250000000),
  ('route-development-evaluation', 'development', 'evaluation', 'gpt-5-2', 'claude-3-7-sonnet', 'declared', 50000000),
  ('route-customer_zero-evaluation', 'customer_zero', 'evaluation', 'gpt-5-2', 'claude-3-7-sonnet', 'declared', 50000000),
  ('route-external-evaluation', 'external', 'evaluation', 'gpt-5-2', 'claude-3-7-sonnet', 'declared', 50000000);
