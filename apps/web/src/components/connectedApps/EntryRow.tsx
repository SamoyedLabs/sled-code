import type { ReactNode } from "react";

/** A row that opens something. `action` stays usable on top of it. */
export function EntryRow({
  icon,
  title,
  detail,
  warn = false,
  label,
  disabled = false,
  onClick,
  repeats = false,
  action,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail: ReactNode;
  readonly warn?: boolean;
  /** What a click does, when the title does not say it. */
  readonly label?: string;
  readonly disabled?: boolean;
  readonly onClick?: (() => void) | undefined;
  /** `action` does the same as a click, so only it is announced and focused. */
  readonly repeats?: boolean;
  readonly action?: ReactNode;
}) {
  return (
    <li className="group relative flex min-h-14 min-w-0 items-center gap-3 rounded-lg px-2 py-2 transition-colors has-[>button:hover]:bg-accent/50">
      {onClick === undefined ? null : (
        <button
          type="button"
          aria-label={label ?? title}
          {...(repeats ? { "aria-hidden": true, tabIndex: -1 } : {})}
          disabled={disabled}
          onClick={onClick}
          className="absolute inset-0 cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default"
        />
      )}
      {icon}
      <div className="pointer-events-none min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-foreground">{title}</div>
        <div
          className={
            warn
              ? "truncate text-xs text-warning-foreground"
              : "truncate text-xs text-muted-foreground"
          }
        >
          {detail}
        </div>
      </div>
      {action === undefined ? null : (
        <div className="relative flex shrink-0 items-center gap-1">{action}</div>
      )}
    </li>
  );
}

/** Rows in two columns where there is room. */
export function EntryList({
  title,
  children,
}: {
  readonly title?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1">
      {title === undefined ? null : (
        <h2 className="px-2 text-sm font-medium text-muted-foreground">{title}</h2>
      )}
      <ul className="grid gap-x-6 gap-y-0.5 md:grid-cols-2">{children}</ul>
    </section>
  );
}
