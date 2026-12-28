import {
  contactAddress,
  SAVED_LOGIN_COUNTRIES,
  SAVED_LOGIN_FIELDS,
  SAVED_LOGIN_KINDS,
  savedLoginDraft,
  savedLoginSave,
  type SavedLogin,
  type SavedLoginField,
  type SavedLoginKind,
  type SavedLoginSecret,
} from "@t3tools/client-runtime/saved-logins";
import { parseSavedKeyName, SAVED_KEY_NAME_HINT } from "@t3tools/client-runtime/machine-sync";
import { T, useGT, useMessages } from "gt-react";
import { EyeIcon, EyeOffIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { Failure } from "./AppsPanel";
import type { SavedLoginsAccess } from "./useSavedLogins";

/** Adds or changes one login, key, card or contact. */
export function SavedLoginDialog({
  kind,
  login,
  access,
  onClose,
}: {
  readonly kind: SavedLoginKind;
  readonly login: SavedLogin | null;
  readonly access: SavedLoginsAccess;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const saved = login?.item ?? null;
  const [draft, setDraft] = useState(() => savedLoginDraft(login));
  const [fillSites, setFillSites] = useState(saved?.kind === "card" ? saved.fillSites : []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyName = parseSavedKeyName(draft.name ?? "");
  const input = kind === "apiKey" ? null : savedLoginSave(kind, saved, draft, fillSites);
  const ready =
    kind === "apiKey" ? keyName !== undefined && (draft.key ?? "").trim() !== "" : input !== null;
  const set = (name: string, value: string) => setDraft((last) => ({ ...last, [name]: value }));

  const save = async () => {
    if (saving || !ready) return;
    setSaving(true);
    setError(null);
    try {
      if (input !== null) await access.saveItem(input);
      else if (keyName !== undefined) await access.saveKey(keyName, draft.key ?? "");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : null);
      setSaving(false);
    }
  };

  const fields = SAVED_LOGIN_FIELDS[kind].filter(
    ({ name }) => !(kind === "apiKey" && login !== null && name === "name"),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-md" showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>{login?.title ?? m(SAVED_LOGIN_KINDS[kind].add)}</DialogTitle>
          <DialogDescription>
            {kind === "apiKey" ? (
              <T>Agents ask for it by name. It stays out of the chat.</T>
            ) : kind === "contact" ? (
              <T>Agents fill in forms with it.</T>
            ) : (
              <T>It’s typed into the page for the agent, which never sees it.</T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id={id}
            className="grid grid-cols-2 gap-4"
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            {fields.map((field, index) => (
              <div
                key={field.name}
                className={cn("grid content-start gap-2", field.half ? "" : "col-span-2")}
              >
                <Label htmlFor={`${id}-${field.name}`}>{m(field.label)}</Label>
                <LoginField
                  id={`${id}-${field.name}`}
                  field={field}
                  value={draft[field.name] ?? ""}
                  autoFocus={login === null && index === 0}
                  disabled={saving}
                  onChange={(value) => set(field.name, value)}
                  onReveal={
                    saved === null
                      ? undefined
                      : async () => {
                          try {
                            const value = await access.reveal(
                              saved.id,
                              field.name as SavedLoginSecret,
                            );
                            set(field.name, value);
                            return true;
                          } catch (cause) {
                            setError(cause instanceof Error ? cause.message : null);
                            return false;
                          }
                        }
                  }
                  stored={
                    login !== null &&
                    (saved?.kind === "login" ? saved.hasPassword : saved?.kind !== "contact")
                  }
                />
                {field.name === "name" && (draft.name ?? "").trim() !== "" ? (
                  keyName === undefined ? (
                    <p className="text-sm text-destructive">{m(SAVED_KEY_NAME_HINT)}</p>
                  ) : access.rows.some(({ savedKey }) => savedKey === keyName) ? (
                    <p className="text-sm text-muted-foreground">
                      <T>This replaces the key saved under that name.</T>
                    </p>
                  ) : null
                ) : null}
              </div>
            ))}
            {kind === "card" && access.contacts.length > 0 ? (
              <div className="col-span-2 grid gap-2">
                <Label htmlFor={`${id}-billing`}>
                  <T>Billing address</T>
                </Label>
                <Select
                  value={draft.billingContactId ?? ""}
                  onValueChange={(next) => set("billingContactId", next ?? "")}
                >
                  <SelectTrigger id={`${id}-billing`}>
                    <SelectValue>
                      {(value: string) => {
                        const contact = access.contacts.find((item) => item.id === value);
                        return contact === undefined
                          ? gt`None`
                          : contact.label || contact.fullName || contactAddress(contact);
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="">
                      <T>None</T>
                    </SelectItem>
                    {access.contacts.map((contact) => (
                      <SelectItem key={contact.id} value={contact.id}>
                        {contact.label || contact.fullName || contactAddress(contact)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
            {fillSites.length > 0 ? (
              <div className="col-span-2 grid gap-1">
                <h3 className="text-sm font-medium">
                  <T>Sites that may use this card without asking</T>
                </h3>
                <ul>
                  {fillSites.map((site) => (
                    <li key={site} className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate">{site}</span>
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt`Remove ${{ site }}`}
                        onClick={() => setFillSites(fillSites.filter((kept) => kept !== site))}
                      >
                        <XIcon />
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </form>
          {error ? <Failure message={error} /> : null}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form={id} size="sm" disabled={saving || !ready}>
            <T>Save</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function LoginField({
  id,
  field,
  value,
  autoFocus,
  disabled,
  stored,
  onChange,
  onReveal,
}: {
  readonly id: string;
  readonly field: SavedLoginField;
  readonly value: string;
  readonly autoFocus: boolean;
  readonly disabled: boolean;
  /** Whether a secret is saved already, so leaving the field empty keeps it. */
  readonly stored: boolean;
  readonly onChange: (value: string) => void;
  /** Reads the saved secret into the field. Absent when it cannot be read back. */
  readonly onReveal: (() => Promise<boolean>) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const [shown, setShown] = useState(false);
  const { input, maxLength, placeholder } = field;
  const shared = { id, value, maxLength, disabled, autoFocus, autoComplete: "off" };
  if (input === "notes") {
    return (
      <Textarea {...shared} rows={2} onChange={(event) => onChange(event.currentTarget.value)} />
    );
  }
  if (input === "country") {
    const names = new Intl.DisplayNames(undefined, { type: "region" });
    const countries = SAVED_LOGIN_COUNTRIES.map((code) => ({
      code: code as string,
      name: names.of(code) ?? code,
    })).toSorted((left, right) => left.name.localeCompare(right.name));
    return (
      <Select value={value} onValueChange={(next) => onChange(next ?? "")}>
        <SelectTrigger id={id}>
          <SelectValue>
            {(code: string) =>
              countries.find((country) => country.code === code)?.name ?? (code || gt`Choose`)
            }
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {countries.map(({ code, name }) => (
            <SelectItem key={code} value={code}>
              {name}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    );
  }
  if (input === "secret") {
    const canShow = value !== "" || (stored && onReveal !== undefined);
    return (
      <InputGroup>
        {/* Masked with CSS, so browsers do not offer to save it as a password of this page. */}
        <InputGroupInput
          {...shared}
          type="text"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
          className={shown || value === "" ? undefined : "[-webkit-text-security:disc]"}
          placeholder={
            stored
              ? gt`Saved. Type to replace it.`
              : placeholder === undefined
                ? ""
                : m(placeholder)
          }
          onChange={(event) => onChange(event.currentTarget.value)}
        />
        {canShow ? (
          <InputGroupAddon align="inline-end">
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={shown ? gt`Hide` : gt`Show`}
              disabled={disabled}
              onClick={() => {
                if (shown || value !== "") setShown(!shown);
                else void onReveal?.().then((read) => setShown(read));
              }}
            >
              {shown ? <EyeOffIcon /> : <EyeIcon />}
            </Button>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
    );
  }
  return (
    <Input
      {...shared}
      type={input === "email" ? "email" : input === "phone" ? "tel" : "text"}
      inputMode={input === "digits" ? "numeric" : undefined}
      spellCheck={false}
      placeholder={placeholder === undefined ? "" : m(placeholder)}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  );
}
