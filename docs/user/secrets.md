# Secrets

Save a password or key once under **Apps & logins → Passwords**, and every agent on that machine can sign in with it, bots included. You can also connect 1Password or Bitwarden, and agents ask for one-off secrets in a private card instead of the chat.

## Connect 1Password

Install and sign in to the [1Password CLI](https://developer.1password.com/docs/cli/) (`op`) on the **T3 Code server machine**. On headless or remote servers, use a [1Password service account](./secrets-1password-service-account.md) or [1Password Connect](./secrets-1password-connect.md) so `op` doesn't wait for desktop approval.

1. Open **Apps & logins → Passwords → Add a password manager** (one list per machine).
2. Enter a name and the 1Password account shorthand, sign-in address (without `https://`), or ID from `op account list`.

## Connect Bitwarden

Works with bitwarden.com and self-hosted Bitwarden-compatible servers. To run your own on Cloudflare, use the [vault setup](../../infra/sled-vault/README.md), which also makes the agents' account and logs in to it, so you can skip to step 3. Make a **separate account for your agents**, not your own: an agent that can run commands on the server can read everything in it.

1. On the T3 Code server machine, install the [Bitwarden CLI](https://bitwarden.com/help/cli/) (`bw`) and log in to the agents' account in a folder of its own:

   ```sh
   mkdir -m 700 -p ~/.config/agent-vault
   export BITWARDENCLI_APPDATA_DIR=~/.config/agent-vault
   bw config server https://vault.example.com # self-hosted only
   bw login
   ```

2. Save the account's master password in a file named `password` in that folder, readable only by you (`chmod 600`). T3 Code unlocks the vault with it.
3. Open **Apps & logins → Passwords → Add a password manager**, choose **Bitwarden** and enter the folder.

References look like `bw://item/field`, where `field` is `password`, `username`, `private key` for an SSH key, or the name of a custom field.

## Let bots use your password manager

Bots sign in to a password manager on their own, so they need one more step. On the web or desktop, open the manager's **⋯** menu under **Apps & logins → Passwords** and choose **Let bots use it too**.

- For Bitwarden, put the logins bots may use in a folder named `Shared with OpenBot`, then enter the account's API key and master password.
- For 1Password, paste the token of a service account that can read only the vault meant for bots.

## Use secret references

Credential fields in Settings (provider env vars, source control tokens, usage keys, device host tokens) include a source picker: choose **Value** for a literal value or select your provider and paste a reference like `op://vault/item/field`.

- Click the check button to verify a reference immediately.
- T3 Code reads secrets on demand (e.g. when starting a provider). If 1Password is locked, unlock it on the server and click **Refresh** in **Settings → Providers**.
- Removing a password manager clears fields referencing it in T3 Code without touching the password manager.

## Save passwords and keys for your agents

Under **Apps & logins → Passwords**, choose **New** to save a website login, an API or SSH key, a card or contact info. On the web and desktop you can also import a CSV file from a browser or another password manager.

- Any agent on that machine can use what you save. Agents ask for a key by name and get it in a private file that they can read, so save only keys you would trust every agent there with.
- Passwords and cards are typed into the page for the agent, which never sees them. Bots pay with a card only on sites you allowed, and ask you about any other.
- When an agent asks for a key that it can use again, its card offers to save the key under a name. If a key stops working, an agent can ask you for a new one, which replaces it.
- Logins and cards need the desktop app on that machine and stay on it. Keys work on every machine and can sync.
- Two-step codes come only from Bitwarden, not from logins you save here.

## Keep your machines in sync

Machines connected through your own [Sled Connect relay](../../infra/sled-connect/README.md) can share keys, connected apps, MCP servers and personal skills. Under **Apps & logins → Devices**, switch on the machine you're using first, then switch on the others from there.

- A machine you add later gets everything already shared. Changes reach the others within a couple of minutes, or as soon as you open this page there.
- Website logins and cards stay on the machine you saved them on.
- The list shows each site's icon and each card's bank. The bank is looked up from the card number on your machine, and the number is never sent. Icons come from Google's icon service, which gets the site's name but not your account. Addresses on your own network are not looked up.
- Everything is encrypted before it leaves a machine. Your relay stores it but can't read it.
- Removing a key, server or skill on one synced machine removes it from all of them. A machine you switch off keeps what it already has, so change any key it shouldn't have.
- If two machines change the same thing at once, the first change to reach the relay wins. Skills that sync replaces or removes are kept in `replaced-skills` in T3 Code's data folder.
- Each machine chooses which MCP servers are on. Servers that use a browser sign-in need it once per machine. Servers at a `localhost` address stay on their own machine.
- Personal skills are the folders in `~/.agents/skills`, `~/.claude/skills` and `~/.codex/skills`. Skills over 20 MB stay on their own machine.

## When an agent asks for a secret

When an agent calls `request_secret`, T3 Code displays a private card in the thread (web, desktop, and mobile) instead of asking you to paste into chat.

- Enter a value (or pick a reference to your password manager if configured and permitted) and click **Save securely**, or **Decline**.
- Values never appear in conversation history. For T3 tools, the secret is passed directly without exposing it to the agent; for shell commands, the card tells you that the value is written to a private temporary file readable by the agent's commands for ~24 hours.

## When an agent signs in with a passkey

Agents that browse in Ardia can sign in to a site with a passkey saved in Bitwarden. The agent asks, and a card in the thread names the site and account. You can approve from any device, and nobody has to touch the server's screen.

- **Approve sign-in** puts the passkey in the agent's tab for one minute, on that site only. The agent stays signed in after that, until the site signs it out.
- The conversation shows the site and account, never the passkey.
- Passkeys that count their uses are refused, because using them here could lock you out elsewhere. Passkeys made in Bitwarden don't count uses.

## When an agent signs in with a password

Agents that browse in Ardia can fill in usernames and passwords you saved under **Passwords** or in Bitwarden, and two-step codes from Bitwarden. A card in the thread names the site and account, and you approve once for all three.

- **Approve sign-in** lets that thread fill in that login for 10 minutes. The agent stays signed in after that, until the site signs it out.
- A login only works on the website saved with it and that website's subdomains. If an agent says there is no login for a site, add the site's address to the login.
- Values don't appear in the conversation. An agent controls its own tab, though, so it could read back what was filled in. Save only accounts you would trust an agent with.

## When you paste API keys

On web and desktop, paste one key per line, on its own or as `NAME=value`. Recognized keys appear as chips. Other lines stay in the draft, so check them before sending. Detection covers common key formats, including OpenRouter, Anthropic, OpenAI and GitHub. It can miss unfamiliar formats and keys embedded in prose. Public variables such as `VITE_*` are skipped. Older servers paste everything as text.

- Select a chip to check the value, rename it or remove it. If two keys have the same name, rename one or choose **Replace existing** on the duplicate.
- Choose **Secure key** or **Secure all** to save each key in a private file on the server. The agent can read the files for about 24 hours. Review your message before sending. It includes the names and file references. To switch machines, remove those references from the draft and secure the keys again on the new machine.
- **Paste as is** puts the full key in your draft after confirmation. **Ctrl+Shift+V** (**Cmd+Shift+V** on macOS) skips detection entirely.
- If the agent is asking for a secret, pasting a single key fills an empty hidden field on that request. You still choose whether to save it.
- If a question requires a minimum number of selections, pasted keys stay in your thread draft. Review them after you answer the question.
