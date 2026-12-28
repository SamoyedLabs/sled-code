# Outside code tracking

Sled includes code from T3 Code, OpenBot and SimSlim. The `sled-release-detector`
Cloudflare Worker checks their public release feeds once a day at 11:59pm PST
(07:59 UTC). It is the only automatic trigger for `sled-upstream.yml`, which has no
schedule of its own. To start a T3 update by hand, dispatch that workflow with the
`prepare` action.

The Worker sends everything new in one message to a private T3 scheduled-task
webhook, so all reports arrive in the same thread. For T3 Code, the task dispatches
`sled-upstream.yml` unless that release was already attempted. For OpenBot and
SimSlim it only reports what an upgrade would involve.

The Worker stores the last version it sent for each project in KV. A failed
delivery is retried at the next daily check. Detection does not need a Mac to be
awake, but handling the message requires the linked T3 environment to be available.
Merge conflicts and sensitive changes still hold T3 updates.

## Deployment

Use the existing Cloudflare account with Wrangler. The namespace ID is in
`config/sled-release-detector.jsonc`; a different account needs its own namespace.

```sh
wrangler deploy --config config/sled-release-detector.jsonc
wrangler secret put WEBHOOK_URL --config config/sled-release-detector.jsonc
```

Enter the task's private webhook URL at the secret prompt.
Never commit it. The Worker needs no GitHub token and exposes no HTTP dispatch
endpoint. `GET /health` returns the last successful notifications; Cloudflare
Workers Logs record each cron invocation, including unchanged feeds and failures.

```sh
node --test .github/scripts/sled-release-detector.test.mjs
wrangler tail --config config/sled-release-detector.jsonc
```

To pause detection, remove its cron trigger and redeploy. To disable handling,
pause the T3 scheduled task named **Outside code tracker**.
