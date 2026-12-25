# Connected apps

Sign in to apps such as Gmail, Linear and Notion once, and every agent on your machines can use them. T3 Code runs [Executor](https://github.com/UsefulSoftwareCo/executor), an open source tool that keeps the accounts and hands agents the actions. It is a beta.

## Turn them on

1. Pick the machine that should run them, ideally one that is always on. It needs about 500 MB of disk space, and 1 GB of memory while they are on.
2. On that machine, open **Settings → Secrets → Connected apps** and switch on **Use connected apps**. The first time takes a few minutes. On a phone, it's on the environment's page.
3. Choose **Manage apps**, add an app and sign in to its account.

New agent sessions on that machine now have a `connected-apps` MCP server. The link behind **Manage apps** works once and signs that browser in to your accounts, so don't share it.

## Use them from your other machines

Connect the machine through your own [Sled Connect relay](../../infra/sled-connect/README.md). The apps then get their own address next to the machine's, and you can manage them from any device. Your [synced machines](./secrets.md#keep-your-machines-in-sync) get the `connected-apps` server too, so their agents use the same accounts.

Only one machine runs them. While it is off, agents can't use your apps anywhere.

## What agents can do

An agent with the `connected-apps` server can use every account you connected. For an action that needs your approval, it gives you a link to approve it in your browser. To keep one project or machine away from your apps, switch the server off under **Settings → Tools**.

## Turn them off

Switching **Use connected apps** off stops them, takes them off the internet and removes the server from every synced machine. Your accounts stay saved on the machine for when you switch it back on. To forget an account, remove it in **Manage apps** first.
