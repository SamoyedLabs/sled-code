import * as NodeModule from "node:module";
import type { WindowsEngineCommand, WindowsEngineEvent } from "./remote-desktop/WindowsEngine.ts";

/** Exported by `native/sled-stream/windows/engine`. Its events arrive on this process's thread. */
type Engine = {
  start: (emit: (event: WindowsEngineEvent) => void) => void;
  command: (command: WindowsEngineCommand) => void;
};

const library = process.argv.at(-1) ?? "";
const engine = NodeModule.createRequire(library)(library) as Engine;
// oxlint-disable-next-line unicorn/require-post-message-target-origin -- This port leads to the parent process, not a window.
engine.start((event) => process.parentPort.postMessage(event));
process.parentPort.on("message", ({ data }: { data: WindowsEngineCommand }) =>
  engine.command(data),
);
