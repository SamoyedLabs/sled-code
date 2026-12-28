import {
  contactAddress,
  SAVED_LOGIN_KINDS,
  savedLoginMatches,
  savedLoginSecrets,
  type SavedLogin,
  type SavedLoginKind,
} from "@t3tools/client-runtime/saved-logins";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ChevronDownIcon,
  CopyIcon,
  CreditCardIcon,
  EllipsisIcon,
  GlobeIcon,
  KeyRoundIcon,
  PencilIcon,
  Trash2Icon,
  UploadIcon,
  UserRoundIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { botVault } from "../../state/botVault";
import { useAtomCommand } from "../../state/use-atom-command";
import { PageEmptyState } from "../PageEmptyState";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Failure } from "./AppsPanel";
import { EntryList, EntryRow } from "./EntryRow";
import { PageSearch, PageToolbar } from "./PageToolbar";
import { PasswordManagers } from "./PasswordManagers";
import { SavedLoginDialog } from "./SavedLoginDialog";
import { SavedLoginIcon } from "./SavedLoginIcon";
import { QUIET } from "./useConnectedAppsAction";
import { useSavedLogins, type SavedLoginsAccess } from "./useSavedLogins";

const KINDS = ["login", "apiKey", "card", "contact"] as const;
const KIND_ICONS = {
  login: GlobeIcon,
  apiKey: KeyRoundIcon,
  card: CreditCardIcon,
  contact: UserRoundIcon,
} as const;
/** The machine takes no larger export. */
const CSV_LIMIT = 262_144;

/** Every password and key agents on a machine can use, in one list. */
export function PasswordsPanel({
  environmentId,
  leading,
}: {
  readonly environmentId: EnvironmentId;
  /** Shown before the search field, such as the page's tabs. */
  readonly leading?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const access = useSavedLogins(environmentId);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<SavedLoginKind | "all">("all");
  const [editing, setEditing] = useState<{
    readonly kind: SavedLoginKind;
    readonly login: SavedLogin | null;
  } | null>(null);
  const [removing, setRemoving] = useState<SavedLogin | null>(null);
  const [error, setError] = useState<string | null>(null);

  const attempt = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== "" ? cause.message : null);
    }
  };
  const present = KINDS.filter((candidate) => access.rows.some((row) => row.kind === candidate));
  const filter = kind !== "all" && present.includes(kind) ? kind : "all";
  const rows = access.rows.filter(
    (row) => (filter === "all" || row.kind === filter) && savedLoginMatches(row, query),
  );
  const canAdd = access.canWriteKeys || access.canWriteVault;
  const newMenu = (primary: boolean) => (
    <NewMenu
      access={access}
      primary={primary}
      onNew={(next) => setEditing({ kind: next, login: null })}
      onImport={(file) =>
        void attempt(async () => {
          const csv = await file.text();
          if (csv.length > CSV_LIMIT) throw new Error(gt`This file is too large to import.`);
          await access.importCsv(csv);
        })
      }
    />
  );

  return (
    <>
      <PageToolbar leading={leading}>
        {access.rows.length > 0 ? (
          <>
            <PageSearch label={gt`Search passwords`} value={query} onChange={setQuery} />
            {canAdd ? newMenu(false) : null}
          </>
        ) : undefined}
      </PageToolbar>
      {access.vaultStatus === null || access.vaultStatus === "ready" ? null : (
        <VaultTrouble
          unreadable={access.vaultStatus === "unreadable"}
          onReset={access.canWriteVault ? () => void attempt(access.reset) : undefined}
        />
      )}
      {(error ?? access.error) === null ? null : <Failure message={(error ?? access.error)!} />}
      {access.loading ? (
        <div className="flex justify-center pt-24">
          <Spinner size="md" />
        </div>
      ) : access.rows.length === 0 ? (
        <PageEmptyState
          className="pt-16 pb-8"
          icon={<KeyRoundIcon />}
          title={<T>Save a password or key once</T>}
          description={
            <T>Any agent on this machine can sign in with it, without asking you again.</T>
          }
        >
          {canAdd ? newMenu(true) : null}
        </PageEmptyState>
      ) : (
        <div className="flex flex-col gap-3">
          {present.length > 1 ? (
            <ToggleGroup
              aria-label={gt`What to show`}
              variant="default"
              size="xs"
              value={[filter]}
              onValueChange={([next]) => {
                if (next !== undefined) setKind(next as SavedLoginKind | "all");
              }}
            >
              <Toggle value="all" variant="pill">
                <T>All</T>
              </Toggle>
              {present.map((candidate) => (
                <Toggle key={candidate} value={candidate} variant="pill">
                  {m(SAVED_LOGIN_KINDS[candidate].many)}
                </Toggle>
              ))}
            </ToggleGroup>
          ) : null}
          {rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              <T>
                Nothing matches “<Var>{query.trim()}</Var>”.
              </T>
            </p>
          ) : (
            <EntryList>
              {rows.map((row) => {
                const writable = row.kind === "apiKey" ? access.canWriteKeys : access.canWriteVault;
                return (
                  <EntryRow
                    key={row.id}
                    icon={<SavedLoginIcon login={row} />}
                    title={row.title}
                    detail={row.detail}
                    label={gt`Edit ${{ name: row.title }}`}
                    onClick={
                      writable ? () => setEditing({ kind: row.kind, login: row }) : undefined
                    }
                    action={
                      <RowMenu
                        login={row}
                        writable={writable}
                        onCopy={(read) => void attempt(async () => copy(await read(), gt`Copied`))}
                        access={access}
                        onEdit={() => setEditing({ kind: row.kind, login: row })}
                        onRemove={() => setRemoving(row)}
                      />
                    }
                  />
                );
              })}
            </EntryList>
          )}
        </div>
      )}
      {access.loading || access.hostId !== null ? null : (
        <BotsNotice environmentId={environmentId} access={access} onError={setError} />
      )}
      <PasswordManagers environmentId={environmentId} hostId={access.hostId} />
      {editing === null ? null : (
        <SavedLoginDialog
          key={editing.login?.id ?? editing.kind}
          kind={editing.kind}
          login={editing.login}
          access={access}
          onClose={() => setEditing(null)}
        />
      )}
      <Confirm
        open={removing !== null}
        title={
          <T>
            Delete <Var>{removing?.title}</Var>?
          </T>
        }
        description={
          removing?.kind === "apiKey" ? (
            <T>Agents will ask you for it again. Your other synced machines delete it too.</T>
          ) : (
            <T>Agents can’t use it any more. You can’t undo this.</T>
          )
        }
        action={<T>Delete</T>}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing !== null) void attempt(() => access.remove(removing));
        }}
      />
    </>
  );
}

async function copy(value: string, title: string) {
  if (await writeTextToClipboard(value)) toastManager.add({ type: "success", title });
}

function NewMenu({
  access,
  primary,
  onNew,
  onImport,
}: {
  readonly access: SavedLoginsAccess;
  readonly primary: boolean;
  readonly onNew: (kind: SavedLoginKind) => void;
  readonly onImport: (file: File) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <Menu>
        <MenuTrigger render={<Button size={primary ? "default" : "sm"} />}>
          <T context="adds a password, key or card">New</T>
          <ChevronDownIcon aria-hidden />
        </MenuTrigger>
        <MenuPopup align={primary ? "center" : "end"}>
          {KINDS.map((kind) => {
            const Icon = KIND_ICONS[kind];
            return (
              <MenuItem
                key={kind}
                disabled={!(kind === "apiKey" ? access.canWriteKeys : access.canWriteVault)}
                onClick={() => onNew(kind)}
              >
                <Icon />
                {m(SAVED_LOGIN_KINDS[kind].one)}
              </MenuItem>
            );
          })}
          <MenuSeparator />
          <MenuItem disabled={!access.canWriteVault} onClick={() => picker.current?.click()}>
            <UploadIcon />
            <T>Import from a browser or password manager…</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
      <input
        ref={picker}
        type="file"
        accept=".csv,text/csv"
        hidden
        aria-label={gt`Exported passwords (CSV)`}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) onImport(file);
        }}
      />
    </>
  );
}

function RowMenu({
  login,
  access,
  writable,
  onCopy,
  onEdit,
  onRemove,
}: {
  readonly login: SavedLogin;
  readonly access: SavedLoginsAccess;
  readonly writable: boolean;
  readonly onCopy: (read: () => Promise<string>) => void;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item } = login;
  const plain =
    item?.kind === "login" && item.username !== ""
      ? { value: item.username, label: gt`Copy username` }
      : item?.kind === "contact" && contactAddress(item) !== ""
        ? { value: contactAddress(item), label: gt`Copy address` }
        : login.kind === "apiKey"
          ? { value: login.title, label: gt`Copy name` }
          : null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`More options for ${{ name: login.title }}`}
          />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {plain === null ? null : (
          <MenuItem onClick={() => onCopy(async () => plain.value)}>
            <CopyIcon />
            {plain.label}
          </MenuItem>
        )}
        {item === null
          ? null
          : savedLoginSecrets(login).map(({ field, copy: label }) => (
              <MenuItem key={field} onClick={() => onCopy(() => access.reveal(item.id, field))}>
                <CopyIcon />
                {m(label)}
              </MenuItem>
            ))}
        {writable ? (
          <>
            <MenuItem onClick={onEdit}>
              <PencilIcon />
              <T>Edit</T>
            </MenuItem>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={onRemove}>
              <Trash2Icon />
              <T>Delete</T>
            </MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

/** Logins and cards live with the bots, which type them into pages. */
function BotsNotice({
  environmentId,
  access,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly access: SavedLoginsAccess;
  readonly onError: (message: string) => void;
}) {
  const gt = useGT();
  const start = useAtomCommand(botVault.startBots, QUIET);
  const [starting, setStarting] = useState(false);
  if (access.bots === "unavailable") {
    return (
      <p className="px-2 text-sm text-muted-foreground">
        <T>
          This machine can keep keys only. For logins and cards, add a password manager or use a
          machine with the desktop app.
        </T>
      </p>
    );
  }
  const waiting = starting || access.bots === "starting";
  return (
    <Alert controlAlignment="center">
      <GlobeIcon />
      <AlertTitle>
        <T>Save website logins and cards too</T>
      </AlertTitle>
      <AlertDescription>
        <T>They’re typed into pages by this machine’s bot service, which is off.</T>
      </AlertDescription>
      <AlertAction>
        <Button
          size="sm"
          variant="outline"
          disabled={waiting}
          onClick={() => {
            setStarting(true);
            void start({ environmentId, input: {} }).then((result) => {
              setStarting(false);
              if (result._tag === "Failure") onError(gt`Couldn’t turn it on. Try again.`);
            });
          }}
        >
          {waiting ? <Spinner size="xs" /> : null}
          <T>Turn on</T>
        </Button>
      </AlertAction>
    </Alert>
  );
}

function VaultTrouble({
  unreadable,
  onReset,
}: {
  readonly unreadable: boolean;
  readonly onReset: (() => void) | undefined;
}) {
  const [resetting, setResetting] = useState(false);
  return (
    <>
      <Alert variant="warning" controlAlignment="center">
        <AlertTitle>
          {unreadable ? (
            <T>Logins and cards can’t be opened</T>
          ) : (
            <T>This machine can’t keep logins and cards</T>
          )}
        </AlertTitle>
        <AlertDescription>
          {unreadable ? (
            <T>
              They’re still on this machine, but its keychain changed. Reset to start over without
              them. Your keys stay.
            </T>
          ) : (
            <T>It has no keyring to protect them. Set one up, then open this page again.</T>
          )}
        </AlertDescription>
        {unreadable && onReset !== undefined ? (
          <AlertAction>
            <Button size="sm" variant="outline" onClick={() => setResetting(true)}>
              <T>Reset</T>
            </Button>
          </AlertAction>
        ) : null}
      </Alert>
      <Confirm
        open={resetting}
        title={<T>Delete all logins and cards?</T>}
        description={<T>This machine forgets them. You can’t undo this.</T>}
        action={<T>Delete all</T>}
        onClose={() => setResetting(false)}
        onConfirm={() => onReset?.()}
      />
    </>
  );
}

export function Confirm({
  open,
  title,
  description,
  action,
  onClose,
  onConfirm,
}: {
  readonly open: boolean;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly action: ReactNode;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            variant="destructive"
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            {action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
