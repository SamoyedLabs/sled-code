# Your agents' vault

Deploy a password vault for your agents into your own Cloudflare account. It holds the
logins, two-step codes and passkeys that Sled Code uses when an agent signs in to a site.
The vault is [NodeWarden](https://github.com/shuaiplus/nodewarden), an independent server
that works with the Bitwarden apps. It is not made or audited by Bitwarden.

Keep your own passwords somewhere else. An agent that can run commands on your machine can
read everything in this vault.

## Set up

Run this on the machine your agents work on.

1. Install the repository dependencies with `vp i` and the Bitwarden CLI with
   `npm install -g @bitwarden/cli`.
2. Authenticate Wrangler with `npx wrangler login`, and switch on R2 in the Cloudflare
   dashboard. Cloudflare asks for a payment method.
3. Run `vp run --filter @samoyedlabs/sled-vault setup`. Supply your account ID and an
   address on your domain that nothing uses yet, such as `vault.example.com`, or leave it
   blank to use `workers.dev`.
4. In Sled Code, open **Settings → Secrets → Add provider**, choose **Bitwarden** and enter
   the folder that setup printed.

Setup makes the vault's only account, with a random password that it saves in that folder.
Copy the password into your own password manager. Nobody can recover the vault without it.

To add logins, sign in with that email and password at the vault's address, or in a
Bitwarden app with **self-hosted** chosen as the server.

To use the vault on another machine, log in there by hand as described in
[Connect Bitwarden](../../docs/user/secrets.md#connect-bitwarden).

## Update

Run setup again on the machine that made the vault. It keeps the vault's contents, address
and password. Keep `.generated` safe: without it, setup cannot find the vault it made.

## Back up and restore

The vault saves a copy of itself every day to the `agent-vault-backups` R2 bucket and keeps
30 days. The copy is encrypted with the vault's password. Losing the Cloudflare account
loses both, so download one now and then:

```sh
npx wrangler r2 object get "agent-vault-backups/daily/$(date -u +%F).zip" --remote --file vault.zip
```

To restore, make a new vault from a backup. Log in to it with the old email and password:

```sh
SLED_VAULT_NAME=agent-vault-two vp run --filter @samoyedlabs/sled-vault setup --restore "$PWD/vault.zip"
```
