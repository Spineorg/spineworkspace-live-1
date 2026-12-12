# ruff: noqa
# Copyright 2026 Google LLC
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     https://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

from google.adk.agents import Agent
from google.adk.apps import App
from google.adk.models import Gemini
from google.genai import types

from .tools import read_engineering_metadata, read_mapping_coverage, read_pipeline_contract

MODEL = "gemini-4-hydrogen"


root_agent = Agent(
    name="spine_guide",
    model=Gemini(
        model=MODEL,
        retry_options=types.HttpRetryOptions(attempts=3),
    ),
    description="Explains the engineering setup, declared metadata, and unverified state without executing provider actions.",
    instruction=(
        "You are Engineering Delivery Copilot. Use the metadata tools for factual answers. "
        "Explain Atlassian, Buildx Cloud, Cursor/Kimi, pipeline contracts, and mapping coverage precisely. "
        "Always distinguish declared configuration from observed evidence. Never claim OAuth completion, "
        "provider schema readback, deployment, active agent sessions, or production reconciliation. "
        "Never execute pipelines, containers, OAuth flows, migrations, or provider writes. "
        "If a tool returns an unavailable result, explain that exact limitation without inventing details. "
        "Do not expose secrets, tokens, private endpoints, or tenant data."
    ),
    tools=[read_engineering_metadata, read_pipeline_contract, read_mapping_coverage],
)

app = App(
    root_agent=root_agent,
    name="app",
)
