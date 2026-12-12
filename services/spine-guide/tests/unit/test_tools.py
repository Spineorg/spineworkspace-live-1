from __future__ import annotations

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
    assert "Build and test workspace" in result["validationSteps"]
    assert "Security and release evidence" in result["validationSteps"]
    assert result["buildxCloud"]["trigger"] == "manual"
    assert result["mirrorGithub"]["trigger"] == "manual"
    assert result["execution"] == "not_executed"
    assert result["providerReadback"] == "not_observed"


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
