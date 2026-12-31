import type { ProjectIconColor } from "@t3tools/contracts/project";
import { projectMonogram, projectMonogramColor } from "@t3tools/shared/projectMonogram";

export interface ProjectIdentity {
  readonly monogram: string;
  readonly color: ProjectIconColor;
}

export function deriveProjectIdentity(projectName: string): ProjectIdentity {
  return {
    monogram: projectMonogram(projectName),
    color: projectMonogramColor(projectName),
  };
}
