import * as Schema from "effect/Schema";
import * as Result from "effect/Result";
import { OpenbotBrowserDisplay, OpenbotBrowserTab } from "@t3tools/contracts/openbotBrowser";
const displayDecoder = Schema.decodeUnknownResult(
  Schema.Struct({
    ...OpenbotBrowserDisplay.fields,
    tabs: Schema.Array(
      Schema.Union([
        OpenbotBrowserTab,
        Schema.Struct({
          ...OpenbotBrowserTab.fields,
          ownerAgentId: Schema.optional(Schema.NullOr(Schema.String)),
          ownerBotId: Schema.NullOr(Schema.String),
        }),
      ]),
    ),
  }),
);
export function browserDisplay(value: unknown): typeof OpenbotBrowserDisplay.Type | null {
  const result = displayDecoder(value);
  if (Result.isFailure(result)) return null;
  return {
    ...result.success,
    tabs: result.success.tabs.map((tab) => {
      if (!("ownerBotId" in tab)) return tab;
      const { ownerBotId, ...current } = tab;
      return {
        ...current,
        ownerAgentId: current.ownerAgentId === undefined ? ownerBotId : current.ownerAgentId,
      };
    }),
  };
}
const profilesDecoder = Schema.decodeUnknownResult(
  Schema.Struct({
    profiles: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        hue: Schema.Number,
        tabCount: Schema.Number,
        agentIds: Schema.Array(Schema.String),
      }),
    ),
  }),
);
export function browserProfiles(value: unknown) {
  const result = profilesDecoder(value);
  return Result.isSuccess(result) ? result.success.profiles : null;
}
