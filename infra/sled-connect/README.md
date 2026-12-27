# Personal Sled Connect relay

Deploy one relay into your Cloudflare account. Sign in with Sled, then use your own
Cloudflare tunnels and D1 database. No Clerk secret key, PlanetScale subscription,
or T3 Chat account is required. With an Apple push key it also sends iPhone
notifications; remote Live Activity updates are not supported.

## Deploy

Use a domain whose DNS is managed by your Cloudflare account. Use the domain
itself, such as `example.com`, as the tunnel domain: machine addresses are
`sled-<id>.example.com`, covered by Cloudflare's normal wildcard certificate.
A nested tunnel domain requires a certificate covering its machine hostnames.

1. Install the repository dependencies with `vp i` and authenticate Wrangler with
   `npx wrangler login`.
2. Sign into Sled. Copy **Your Sled user ID** from the Sled Connect account page.
3. Create a Cloudflare token with **Account → Cloudflare Tunnel → Edit** for your
   account and **Zone → DNS → Edit** for your domain. Keep it private.
4. Run `vp run --filter @samoyedlabs/sled-connect setup`. Supply your account and
   zone IDs, domain, and Sled user ID. Leave the relay address blank to use
   `workers.dev`, or supply a custom domain in your Cloudflare account. Shared Sled
   authentication is already configured. The token prompt stores the token as a
   Worker secret; it is never sent to Sled.
5. Save the relay address in Sled Connect settings on each client. On a host, run
   `t3 connect relay --url https://your-relay.example.com`, then `t3 connect`.

The setup creates a D1 database and local `.generated/wrangler.json`. Keep the
generated signing keys safe; replacing them requires re-enrolling the hosts.
For updates, run these in this directory, in this order. The Worker expects the
newest tables:

```sh
npx wrangler d1 migrations apply sled-connect --remote --config .generated/wrangler.json
npx wrangler deploy --config .generated/wrangler.json
```

Use your Worker's name if you changed it. Rerunning setup also does both, and reuses
the existing database and signing keys.

## iPhone notifications

Apple delivers notifications only for an app signed by the team that owns the push
key, so both sides have to match.

1. In the Apple Developer portal, open **Certificates, Identifiers & Profiles**.
   Under **App Groups**, register `group.com.samoyedlabs.sled`. Edit your app's
   identifier and turn on **Push Notifications**, **Time Sensitive Notifications**,
   **Communication Notifications**, and **App Groups** with that group. Then
   regenerate its App Store provisioning profile, because existing profiles become
   invalid.
2. Register a second identifier, `com.samoyedlabs.sled.notifications`, with
   **App Groups** and the same group. Create an App Store provisioning profile for
   it. This is the part of the app that adds the project's icon to a notification.
3. Under **Keys**, create a key with **Apple Push Notifications service (APNs)**.
   Apple lets you download the `.p8` file once. Keep it private.
4. Rerun setup and give it the `.p8` path, the key ID, and your team ID. They are
   stored as the Worker secrets `APNS_KEY`, `APNS_KEY_ID`, and `APNS_TEAM_ID`.
   `/.well-known/sled-connect` then reports `"notifications": true`.
5. Build the app with `SLED_IOS_PUSH_ENABLED=1` and the new profiles. For the hosted
   releases, first update the `SLED_IOS_PROVISIONING_PROFILE` secret and add the
   second profile as `SLED_IOS_NOTIFICATIONS_PROVISIONING_PROFILE`, both as base64.
   Then set the `SLED_IOS_PUSH_ENABLED` repository variable to `1`. This changes the
   native app, so it ships as a new build and not as an over-the-air update.

A notification carries the thread title and what the agent said: its question, the
command it wants to run, its last reply, or the error. That text passes through this
relay and Apple. The relay keeps the phone's push token and a hash of each alert, not
the text. Project icons stay on the phone, and the relay never sees them.

## Behavior

Only `OWNER_USER_ID` can enroll or connect machines. A valid Sled login belonging
to another user grants no access. The relay verifies Clerk JWTs using public
keys; opaque OAuth tokens are unsupported. Sled's CLI OAuth application must issue
JWT access tokens. The relay and the host retain separate signing keys and
DPoP-bound connection credentials.

Normal terminal, agent, and device traffic goes through the machine's tunnel.
The relay coordinates credentials, DNS, tunnel provisioning, and recovery. It
forwards automation webhooks and can hold them while a host is offline if the
host enables that preference. The personal inbox retains at most 20 requests per
environment, 10 MiB total, for 24 hours. A five-minute job retries held requests.
An offline host can also request delivery immediately when it returns.

Machines can share saved keys, MCP servers and skills through the relay's D1
database (**Settings → Secrets → Synced machines**). Each machine encrypts them
first, with a key the relay only ever holds sealed to one machine at a time. If
every synced machine is lost, what the relay holds cannot be read.

A machine that runs connected apps gets a second address, `apps-<id>` next to its
`sled-<id>`, on the same tunnel. The relay adds and removes that DNS record and
tunnel route when connected apps are switched on or off. Executor, not the relay,
checks who may use it.

Free-tier usage limits apply to the owner's Cloudflare account, shared with that
account's other applications. Domains and native app distribution are separate.

## Remote Desktop

Remote Desktop sends its picture directly between the two devices, not through the
tunnel. Networks that block UDP prevent that. To connect from those too:

1. Create a [Cloudflare TURN key](https://developers.cloudflare.com/realtime/turn/generate-credentials/).
2. Rerun setup and supply the key's ID and API token. They are stored as the Worker
   secrets `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`.

Linked computers then get TURN logins from the relay whenever someone connects. The
logins last an hour, and the key stays in the Worker. The picture passes through
Cloudflare encrypted, and only when there is no direct connection. Cloudflare charges
for [traffic beyond the free allowance](https://developers.cloudflare.com/realtime/turn/faq/).
