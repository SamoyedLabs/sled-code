import { ViewTools } from "app-sledkit";

let instance: ViewTools | undefined;

export function viewTools(): ViewTools {
  instance ??= new ViewTools();
  return instance;
}
