import { describe, expect, it } from "vitest";
import {
  SKILLS,
  WORKFLOW_RECIPES,
  getPackSkills,
  getSkill,
  getWorkflowRecipe,
} from "./index";

describe("@spineworkspace/skills canonical catalog and workflow recipes", () => {
  it("exports all 12 canonical skills including the 3 unified runtime substrate skills", () => {
    expect(Object.keys(SKILLS)).toHaveLength(12);
    expect(getSkill("spine-schema").id).toBe("spine-schema");
    expect(getSkill("capability-fabric-lifecycle").id).toBe("capability-fabric-lifecycle");
    expect(getSkill("governed-workflow-automation").id).toBe("governed-workflow-automation");
    expect(getSkill("cognitive-model-routing").id).toBe("cognitive-model-routing");
    expect(getPackSkills("full")).toHaveLength(12);
  });

  it("exports all 9 workflow recipes mapped to canonical skills", () => {
    expect(Object.keys(WORKFLOW_RECIPES)).toEqual([
      "discovery.runtime-inventory",
      "schema.semantic-drift-review",
      "coworker.context-gathering",
      "autotuner.outcome-evaluation",
      "hermes.verified-handoff",
      "domain.goal-impact-analysis",
      "capability.fabric-lifecycle",
      "workflow.governed-automation",
      "model.cognitive-routing",
    ]);

    for (const recipe of Object.values(WORKFLOW_RECIPES)) {
      expect(recipe.skills.length).toBeGreaterThan(0);
      for (const skillId of recipe.skills) {
        expect(SKILLS[skillId]).toBeDefined();
      }
      expect(recipe.expectedEvidence.length).toBeGreaterThan(0);
    }

    const hermesRecipe = getWorkflowRecipe("hermes.verified-handoff");
    expect(hermesRecipe?.agentRole).toBe("hermes_runtime");
    expect(hermesRecipe?.outputArtifactType).toBe("receipt_record");

    const automationRecipe = getWorkflowRecipe("workflow.governed-automation");
    expect(automationRecipe?.skills).toContain("governed-workflow-automation");
  });
});
