/**
 * Schema AI Drift Detector
 *
 * Compares schema snapshots to detect structural drift.
 */

import type { DriftReport, FieldDrift, SchemaSnapshot } from "./types.js";

export function detectDrift(previous: SchemaSnapshot, current: SchemaSnapshot): DriftReport {
  const prevMap = new Map(previous.entityTypes.map((e) => [e.sourceName.toLowerCase(), e]));
  const currMap = new Map(current.entityTypes.map((e) => [e.sourceName.toLowerCase(), e]));

  const addedEntities = [...currMap.keys()].filter((k) => !prevMap.has(k));
  const removedEntities = [...prevMap.keys()].filter((k) => !currMap.has(k));
  const addedFields: FieldDrift[] = [];
  const removedFields: FieldDrift[] = [];
  const modifiedFields: FieldDrift[] = [];

  for (const [entityName, prevEntity] of prevMap) {
    const currEntity = currMap.get(entityName);
    if (!currEntity) continue;

    const prevFieldMap = new Map(prevEntity.fields.map((f) => [f.canonical, f]));
    const currFieldMap = new Map(currEntity.fields.map((f) => [f.canonical, f]));

    for (const [fieldName, field] of currFieldMap) {
      if (!prevFieldMap.has(fieldName))
        addedFields.push({
          entityType: currEntity.sourceName,
          fieldName,
          change: "added",
          current: field,
        });
    }
    for (const [fieldName, field] of prevFieldMap) {
      if (!currFieldMap.has(fieldName))
        removedFields.push({
          entityType: prevEntity.sourceName,
          fieldName,
          change: "removed",
          previous: field,
        });
    }
    for (const [fieldName, prevField] of prevFieldMap) {
      const currField = currFieldMap.get(fieldName);
      if (!currField) continue;
      if (prevField.spineType !== currField.spineType)
        modifiedFields.push({
          entityType: currEntity.sourceName,
          fieldName,
          change: "type-changed",
          previous: prevField.spineType,
          current: currField.spineType,
        });
      if (prevField.role !== currField.role)
        modifiedFields.push({
          entityType: currEntity.sourceName,
          fieldName,
          change: "role-changed",
          previous: prevField.role,
          current: currField.role,
        });
    }
  }

  return {
    connectorId: current.connectorId,
    detectedAt: new Date().toISOString(),
    addedFields,
    removedFields,
    modifiedFields,
    addedEntities,
    removedEntities,
  };
}

export function isDriftSignificant(report: DriftReport): boolean {
  return (
    report.removedEntities.length > 0 ||
    report.removedFields.length > 0 ||
    report.modifiedFields.length > 5 ||
    report.addedFields.length > 10
  );
}
