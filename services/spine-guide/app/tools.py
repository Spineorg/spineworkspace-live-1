"""Deterministic repository metadata tools for Engineering Delivery Copilot."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import yaml

REPOSITORY_ROOT = Path(
    os.environ.get("SPINE_REPOSITORY_ROOT")
    or Path(__file__).resolve().parents[3]
)
INTEGRATIONS_PATH = REPOSITORY_ROOT / "infra/atlassian/integrations.json"
PIPELINE_PATH = REPOSITORY_ROOT / "bitbucket-pipelines.yml"
COVERAGE_PATH = Path(__file__).parent / "data" / "mapping-coverage.json"


def read_engineering_metadata() -> dict[str, Any]:
    """Read declared Atlassian integration metadata without contacting providers."""
    try:
        payload = json.loads(INTEGRATIONS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {
            "status": "metadata_unavailable",
            "message": "Atlassian integration metadata is missing or invalid.",
            "providerReadback": "not_observed",
        }

    integrations = []
    for item in payload.get("integrations", []):
        integrations.append(
            {
                "id": item.get("id"),
                "callbackUrl": item.get("callbackUrl"),
                "allowlisted": item.get("allowlisted") is True,
                "state": item.get("state"),
                "connection": item.get("connection", {}),
            }
        )
    return {
        "status": "success",
        "site": payload.get("site"),
        "evidence": "repository_declared_metadata",
        "integrations": integrations,
        "providerReadback": "not_observed",
    }


def _pipeline_steps(entries: Any, trigger: str, image: Any, deployment: Any = None) -> list[dict[str, Any]]:
    if not isinstance(entries, list):
        raise ValueError("Pipeline entries must be a list")
    steps = []
    for item in entries:
        if not isinstance(item, dict):
            raise ValueError("Pipeline entry must be an object")
        if "step" in item:
            detail = item["step"]
            if not isinstance(detail, dict) or not isinstance(detail.get("script", []), list):
                raise ValueError("Pipeline step is invalid")
            steps.append({
                "name": detail.get("name"),
                "trigger": detail.get("trigger", trigger),
                "image": detail.get("image", image),
                "services": detail.get("services", []),
                "deployment": detail.get("deployment", deployment),
                "script": detail.get("script", []),
            })
        elif "parallel" in item:
            parallel = item["parallel"]
            nested = parallel.get("steps") if isinstance(parallel, dict) else parallel
            steps.extend(_pipeline_steps(nested, trigger, image, deployment))
        elif "stage" in item and isinstance(item["stage"], dict):
            stage = item["stage"]
            steps.extend(_pipeline_steps(stage.get("steps"), stage.get("trigger", trigger), image, stage.get("deployment", deployment)))
        elif "variables" not in item or not isinstance(item["variables"], list):
            raise ValueError("Unsupported pipeline entry")
    return steps


def read_pipeline_contract() -> dict[str, Any]:
    """Inspect declared automatic/custom steps; never execute or infer a live run."""
    try:
        document = yaml.safe_load(PIPELINE_PATH.read_text(encoding="utf-8"))
        if not isinstance(document, dict) or not isinstance(document.get("pipelines"), dict):
            raise ValueError("Pipelines must be an object")
        definitions = document["pipelines"]
        contracts = []
        for kind, configured in definitions.items():
            groups = {"default": configured} if kind == "default" else configured
            if kind not in {"default", "custom", "branches", "tags", "pull-requests"} or not isinstance(groups, dict):
                raise ValueError("Unsupported pipeline group")
            for name, entries in groups.items():
                trigger = "manual" if kind == "custom" else "event"
                steps = _pipeline_steps(entries, trigger, document.get("image"))
                variables = [variable.get("name") for entry in entries for variable in entry.get("variables", []) if isinstance(variable, dict) and isinstance(variable.get("name"), str)]
                contracts.append({"name": name, "kind": kind, "trigger": trigger, "variables": variables, "steps": steps})
    except (OSError, yaml.YAMLError, ValueError):
        return {
            "status": "pipeline_unavailable",
            "message": "Bitbucket pipeline configuration is missing, invalid or unsupported.",
            "execution": "not_executed",
        }

    custom = {item["name"]: item for item in contracts if item["kind"] == "custom"}
    buildx = custom.get("buildx-cloud")
    mirror = custom.get("mirror-github")
    return {
        "status": "success",
        "evidence": "repository_pipeline_contract",
        "validationSteps": [step["name"] for contract in contracts for step in contract["steps"] if isinstance(step["name"], str)],
        "pipelines": contracts,
        "automaticPipelines": [item["name"] for item in contracts if item["kind"] != "custom"],
        "buildxCloud": {"declared": buildx is not None, "trigger": buildx["trigger"] if buildx else None},
        "mirrorGithub": {"declared": mirror is not None, "trigger": mirror["trigger"] if mirror else None},
        "execution": "not_executed",
        "providerReadback": "not_observed",
    }


def read_mapping_coverage() -> dict[str, Any]:
    """Read build-time coverage generated by the shared Mapping Studio package."""
    try:
        coverage = json.loads(COVERAGE_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {
            "status": "coverage_unavailable",
            "message": "Mapping coverage has not been generated or is invalid.",
            "providerSchemaReadback": "not_observed",
        }
    if not isinstance(coverage, dict):
        return {
            "status": "coverage_unavailable",
            "message": "Mapping coverage must be an object with canonical and connector counts.",
            "providerSchemaReadback": "not_observed",
        }
    return {
        "status": "success",
        "evidence": "repository_declared_metadata",
        "coverage": coverage,
        "providerSchemaReadback": "not_observed",
    }
