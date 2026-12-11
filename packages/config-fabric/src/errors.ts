export type FabricValidationIssue = {
  file: string;
  kind?: string;
  id?: string;
  path: string;
  reason: string;
};

export class FabricValidationError extends Error {
  readonly issues: FabricValidationIssue[];

  constructor(issues: FabricValidationIssue[]) {
    super(formatFabricIssues(issues));
    this.name = "FabricValidationError";
    this.issues = issues;
  }
}

export function formatFabricIssues(issues: FabricValidationIssue[]): string {
  return issues
    .map((i) => {
      const head = [i.file, i.kind && i.id ? `${i.kind}/${i.id}` : i.kind].filter(Boolean).join("\n");
      return `${head}\n${i.path}\n${i.reason}`;
    })
    .join("\n\n");
}
