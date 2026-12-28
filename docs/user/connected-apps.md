# Connected apps

Sign in to apps such as Gmail, Linear and Notion once, and every agent on your machines can use them. T3 Code runs [Executor](https://github.com/UsefulSoftwareCo/executor), an open source tool that keeps the accounts and hands agents the actions. It is a beta.

## Turn them on

1. Pick the machine that should run them, ideally one that is always on. It needs about 500 MB of disk space, and 1 GB of memory while they are on.
2. Open **Apps & logins** from the sidebar, or the **Apps** tab on a phone. Choose the machine if you have several, and turn apps on. The first time takes a few minutes.
3. Choose **Connect** next to an app and sign in to it, in your browser or with a key from its settings. Search to find the ones that aren't listed.

New agent sessions on that machine now have a `connected-apps` MCP server.

Most apps only ask you to sign in. A few, such as Gmail and Slack, sign in only through an OAuth client that you register with them yourself. The page says so before you choose, and offers their other ways to sign in when there are any.

## Use them from your other machines

Connect the machine through your own [Sled Connect relay](../../infra/sled-connect/README.md). The apps then get their own address next to the machine's, and you can manage them from any device. Your [synced machines](./secrets.md#keep-your-machines-in-sync) get the `connected-apps` server too, so their agents use the same accounts.

Only one machine runs them. While it is off, agents can't use your apps anywhere.

## What agents can do

An agent with the `connected-apps` server can use every account you connected. For an action that needs your approval, it gives you a link to approve it in your browser. For settings that aren't on this page, choose **Advanced settings** in the **⋯** menu on the web or desktop. That link works once and signs the browser in to all of your accounts, so don't share it.

To keep one project or machine away from your apps, switch the server off under **Settings → Tools**.

## Turn them off

**Turn off apps** in the **⋯** menu stops them, takes them off the internet and removes the server from every synced machine. Your accounts stay saved on the machine for when you turn them back on. To forget an account, sign out of it or remove its app first.
