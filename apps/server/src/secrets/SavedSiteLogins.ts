// The website logins this machine keeps itself. The bots' app holds them and starts after what signs
// agents in, so it announces itself here instead of being a dependency.
import type { StoredLogin } from "@t3tools/secret-provider-core/server/driver";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

type Find = (site: string) => Effect.Effect<ReadonlyArray<StoredLogin>>;

export class SavedSiteLogins extends Context.Service<
  SavedSiteLogins,
  {
    readonly find: Find;
    readonly readFrom: (find: Find) => Effect.Effect<void>;
  }
>()("t3/secrets/SavedSiteLogins") {}

export const layer = Layer.effect(
  SavedSiteLogins,
  Effect.gen(function* () {
    const source = yield* Ref.make<Find>(() => Effect.succeed([]));
    return SavedSiteLogins.of({
      find: Effect.fn("SavedSiteLogins.find")(function* (site) {
        const find = yield* Ref.get(source);
        return yield* find(site);
      }),
      readFrom: Effect.fn("SavedSiteLogins.readFrom")((find) => Ref.set(source, find)),
    });
  }),
);
