# T3 Code on Nitro UI

Ship mobile changes in [both clients](../../docs/internals/18_client-parity.md).
Nitro uses [client-runtime](../../packages/client-runtime/README.md) with native UIKit and Android hosts.

Release builds use Sled's bundle id (`com.samoyedlabs.sled`) and update flow
([sled-maintenance.md](../../docs/operations/sled-maintenance.md#releasing-the-nitro-iphone-app)).
`T3Platform/ios/T3ExpoUpgrade.swift` migrates `apps/mobile` preferences and drafts on first launch;
Keychain items already match `expo-secure-store`.

## Installing a cached build

From the repository root, install **before** starting the bundler. Choose one platform.
A [cache miss](../mobile/README.md#development) can start a CI or local build.

```sh
vp run mobile:install ios [simulator-udid] --app nitro
# or
vp run mobile:install android [device-id] --app nitro
```

Run `vp run start` in `apps/mobile-nitro`. Debug loads JS from this server. Reinstall when
the [native fingerprint](scripts/native-fingerprint.ts) changes, including bundled SVG edits.

## Running against a dev server on another machine

Relaunch the app with the **device-reachable** bundler URL (`-NitroUIDevServerURL <url>` on iOS,
`--es NitroUIDevServerURL <url>` on Android). Follow the [device launch and pairing steps](../../.agents/skills/test-t3-mobile/SKILL.md#nitro-appsmobile-nitro).
Paste the backend pairing URL into **Add environment → Address**.

## Building

- After changing a [native module](Modules/) spec, run `vp run prepare:native` in `apps/mobile-nitro`.
  It vendors Markdown sources and generates the preview stream before Nitro bindings.
  Avoid C++ keywords in specs. Invoke Swift callbacks with `callAndForget`.
- Local iOS builds need Xcode 27 on Apple silicon. Use [mobile:install](../../scripts/mobile-native-client.ts)
  for ad hoc simulator signing. `CODE_SIGNING_ALLOWED=NO` drops entitlements and breaks Keychain
  reads with `-34018`.
- Check the JS bundle with `vp run bundle:check` in `apps/mobile-nitro`.

## Screens shared with `apps/mobile`

Sled's own screens (Bots and its settings, App Lock, sharing to a bot) are not ported. Nitro bundles
`apps/mobile`'s source for them and stands in for React Native underneath, so a fix there reaches both
clients. Nitro code imports them as `mobile:<path under apps/mobile/src>`, typed in
`src/shared-screens/mobile.d.ts`.

`bundler/sharedMobileScreens.ts` resolves what those files import:

- A native package (`react-native`, `react-native-reanimated`, an Expo module) must have a stand-in
  in `src/shared-screens/host/<package>`; without one the bundle fails. When a shared screen starts
  using a new package, add its stand-in rather than forking the screen. Other packages resolve to
  this app's copy.
- A relative import uses the file at the mirrored path under `src/shared-screens/app/`, if there is
  one, and `apps/mobile`'s own file otherwise. Keep overlays for what Nitro owns differently
  (navigation, connection state, sheets), not for restyling a screen.

Traps when changing a shared screen: Nitro's layout has no `alignContent`, one-sided borders only draw
as straight lines, and Hermes under Nitro lacks most web globals (`host/globals.ts` adds the ones these
screens need). Logic shared by both clients still belongs in `packages/client-runtime`.

## Runtime traps

- Import [platform globals](src/platform/globals.ts) first in [the entry point](src/index.tsx).
  The unwrapped dev bundle can overwrite `fetch` when `effect/http` loads.
- Call `invalidateLayout()` when a native view changes height outside React, such as after
  an image loads. Otherwise the list can keep the old cell size.
- Let the native keyboard layout guide move the composer and list together. JS keyboard
  events arrive late during interactive dismissal.
- For push notifications, enable the capability on the app ID and use a relay APNs key
  from the same team. The registered bundle ID is the topic.
