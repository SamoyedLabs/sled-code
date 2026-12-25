/**
 * Starts Sled's own Windows executable as the bundled OpenBot engine. It is an argument, not an
 * environment variable, so programs that bots run never inherit it.
 */
export const OPENBOT_ENGINE_ARGUMENT = "--openbot-engine";
