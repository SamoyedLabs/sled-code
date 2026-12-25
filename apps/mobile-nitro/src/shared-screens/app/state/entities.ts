import { useAtomValue } from "@effect/atom-react";

import { environmentProjects } from "../../../state/threads.ts";

export const useProjects = () => useAtomValue(environmentProjects.projectsAtom);
