from __future__ import annotations

import pytest

from app import tools


def test_engineering_metadata_preserves_evidence_boundary():
    result = tools.read_engineering_metadata()
    assert result["status"] == "success"
    assert result["site"] == "https://spineworkspace.atlassian.net"
    assert result["providerReadback"] == "not_observed"
    integration = result["integrations"][0]
    assert integration["callbackUrl"] == "https://gateway.docker.com/callback"
    assert integration["connection"]["state"] == "not_connected"
    assert integration["connection"]["oauthCompleted"] is False


def test_pipeline_contract_is_declaration_only():
    result = tools.read_pipeline_contract()
    assert result["status"] == "success"
    assert result["validationSteps"] == ["Frozen dependency and source checks", "Disposable MySQL and Platform Docker smoke"]
    assert result["automaticPipelines"] == []
    assert len(result["pipelines"]) == 1
    pipeline = result["pipelines"][0]
    assert (pipeline["name"], pipeline["kind"], pipeline["trigger"]) == ("verified-private-mirror", "custom", "manual")
    assert pipeline["variables"] == ["SMOKE_EXPECTED_SHA"]
    source, smoke = pipeline["steps"]
    assert source["image"] == "node:22-bookworm"
    assert smoke["image"] == "docker:27.5.1-cli"
    assert smoke["services"] == ["docker"]
    assert "node tests/docker-runtime-smoke.mjs" in smoke["script"]
    assert "pnpm install --frozen-lockfile --ignore-scripts" in source["script"]
    assert all(step["deployment"] is None and step["trigger"] == "manual" for step in pipeline["steps"])
    commands = "\n".join(source["script"] + smoke["script"])
    assert all(value not in commands for value in ["--push", "docker login", "git push", "tools/deploy", "publish-packages"])
    assert result["buildxCloud"] == {"declared": False, "trigger": None}
    assert result["mirrorGithub"] == {"declared": False, "trigger": None}
    assert result["execution"] == "not_executed"
    assert result["providerReadback"] == "not_observed"


def test_pipeline_parser_reports_parallel_stage_and_manual_metadata(tmp_path, monkeypatch):
    path = tmp_path / "pipeline.yml"
    path.write_text("""image: node:22
pipelines:
  default:
    - parallel:
        steps:
          - step:
              name: Automatic contract
              script: [echo fixture]
  custom:
    reviewed-fixture:
      - variables:
          - name: EXPECTED_SHA
      - stage:
          deployment: synthetic-test-only
          steps:
            - step:
                name: Explicit fixture stage
                image: fixture-image
                services: [fixture-service]
                script: [echo no-execution]
""", encoding="utf-8")
    monkeypatch.setattr(tools, "PIPELINE_PATH", path)
    result = tools.read_pipeline_contract()
    assert result["validationSteps"] == ["Automatic contract", "Explicit fixture stage"]
    assert result["automaticPipelines"] == ["default"]
    assert result["pipelines"][0]["steps"][0]["trigger"] == "event"
    fixture = result["pipelines"][1]
    assert fixture["trigger"] == "manual"
    assert fixture["variables"] == ["EXPECTED_SHA"]
    assert fixture["steps"][0]["deployment"] == "synthetic-test-only"
    assert fixture["steps"][0]["services"] == ["fixture-service"]
    assert result["execution"] == "not_executed"
    assert result["providerReadback"] == "not_observed"


@pytest.mark.parametrize("document", ["null", "[]", "pipelines: []", "pipelines: {custom: {broken: [{step: null}]}}"])
def test_pipeline_parser_rejects_invalid_shapes(tmp_path, monkeypatch, document):
    path = tmp_path / "pipeline.yml"
    path.write_text(document, encoding="utf-8")
    monkeypatch.setattr(tools, "PIPELINE_PATH", path)
    assert tools.read_pipeline_contract()["status"] == "pipeline_unavailable"


def test_mapping_coverage_uses_declared_metadata():
    result = tools.read_mapping_coverage()
    assert result["status"] == "success"
    assert result["coverage"]["canonicalObjects"] == 95
    assert result["coverage"]["canonicalFields"] == 1104
    assert result["providerSchemaReadback"] == "not_observed"


def test_missing_metadata_returns_structured_failure(tmp_path, monkeypatch):
    monkeypatch.setattr(tools, "INTEGRATIONS_PATH", tmp_path / "missing.json")
    result = tools.read_engineering_metadata()
    assert result["status"] == "metadata_unavailable"
    assert result["providerReadback"] == "not_observed"


def test_invalid_metadata_returns_structured_failure(tmp_path, monkeypatch):
    path = tmp_path / "invalid.json"
    path.write_text("{not-json", encoding="utf-8")
    monkeypatch.setattr(tools, "INTEGRATIONS_PATH", path)
    result = tools.read_engineering_metadata()
    assert result["status"] == "metadata_unavailable"


def test_missing_pipeline_returns_structured_failure(tmp_path, monkeypatch):
    monkeypatch.setattr(tools, "PIPELINE_PATH", tmp_path / "missing.yml")
    result = tools.read_pipeline_contract()
    assert result["status"] == "pipeline_unavailable"
    assert result["execution"] == "not_executed"


def test_invalid_pipeline_returns_structured_failure(tmp_path, monkeypatch):
    path = tmp_path / "invalid.yml"
    path.write_text("default: [", encoding="utf-8")
    monkeypatch.setattr(tools, "PIPELINE_PATH", path)
    result = tools.read_pipeline_contract()
    assert result["status"] == "pipeline_unavailable"


def test_missing_coverage_returns_structured_failure(tmp_path, monkeypatch):
    monkeypatch.setattr(tools, "COVERAGE_PATH", tmp_path / "missing.json")
    result = tools.read_mapping_coverage()
    assert result["status"] == "coverage_unavailable"
    assert result["providerSchemaReadback"] == "not_observed"


def test_invalid_coverage_returns_structured_failure(tmp_path, monkeypatch):
    path = tmp_path / "invalid.json"
    path.write_text("[]", encoding="utf-8")
    monkeypatch.setattr(tools, "COVERAGE_PATH", path)
    result = tools.read_mapping_coverage()
    assert result["status"] == "coverage_unavailable"
