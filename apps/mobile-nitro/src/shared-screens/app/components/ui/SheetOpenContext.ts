import { createContext } from "react";

/** The sheet unmounts its content as soon as it closes, showing a snapshot while it slides away. */
export const SheetOpenContext = createContext(true);
