/* oxlint-disable shadcn/no-unknown-classes -- Original AgentRoutinesSettings list selectors are supplied by source CSS. */
import { CircleCheck, Clock3, Link, Plus } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { SourceButton } from "./SettingsParts";
import { SourceSwitch } from "./SourceSwitch";
import { SettingsPanelContent, SettingsPanelHeader } from "./SettingsPanel";
import { Button } from "../../../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../../ui/empty";
import "./agent-settings.css";
import { T, useGT } from "gt-react";
export interface AgentRoutineRow {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
  completed: boolean;
  triggerKind: "schedule" | "webhook";
  summary: string;
}
export function AgentRoutinesList({
  routines,
  loading,
  loadError,
  onBack,
  onClose,
  onCreate,
  onOpen,
  onSetActive,
  onRetry,
  editor,
}: {
  routines: readonly AgentRoutineRow[];
  loading: boolean;
  loadError?: string | null;
  onBack?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
  onCreate?: (() => void) | undefined;
  onOpen: (routine: AgentRoutineRow) => void;
  onSetActive?: ((id: string, active: boolean) => Promise<void>) | undefined;
  onRetry?: () => void;
  editor?: ReactNode;
}) {
  const gt = useGT();
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const locks = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  const toggle = async (routine: AgentRoutineRow, active: boolean) => {
    if (!onSetActive || routine.completed || locks.current.has(routine.id)) return;
    locks.current.add(routine.id);
    setPending(new Set(locks.current));
    setError(null);
    const settled = await settlePromise(() => onSetActive(routine.id, active));
    if (settled._tag === "Failure") {
      const cause = squashAtomCommandFailure(settled);
      setError(cause instanceof Error ? cause.message : gt`Could not change the routine.`);
    }
    locks.current.delete(routine.id);
    setPending(new Set(locks.current));
  };
  const listed = [...routines].sort((a, b) =>
    a.createdAt === b.createdAt
      ? a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0
      : a.createdAt > b.createdAt
        ? -1
        : 1,
  );
  if (editor !== undefined) return editor;
  return (
    <div className="agent-routines-settings">
      <SettingsPanelHeader
        title={gt`Routines`}
        onBack={onBack}
        backLabel={gt`Back to settings`}
        onClose={onClose}
        actions={
          listed.length > 0 && (
            <Button size="sm" variant="outline" disabled={!onCreate} onClick={onCreate}>
              <Plus aria-hidden className="size-4" />
              <T>New routine</T>
            </Button>
          )
        }
      />
      <SettingsPanelContent>
        <div className="agent-routines-list-view">
          {loading ? (
            <p className="agent-routines-empty" role="status">
              <T>Loading routines…</T>
            </p>
          ) : loadError ? (
            <p className="agent-routines-empty" role="alert">
              {loadError}
              {onRetry && (
                <SourceButton onClick={onRetry}>
                  <T>Retry</T>
                </SourceButton>
              )}
            </p>
          ) : listed.length === 0 ? (
            <Empty size="compact">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Clock3 aria-hidden />
                </EmptyMedia>
                <EmptyTitle>
                  <T>No routines yet</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>A routine runs on a schedule or when something happens.</T>
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button size="sm" disabled={!onCreate} onClick={onCreate}>
                  <Plus aria-hidden className="size-4" />
                  <T>New routine</T>
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <div className="agent-routines-list">
              {listed.map((routine) => (
                <div key={routine.id} className="ui-item-group agent-routine-card">
                  <div className="agent-routine-list-item">
                    <SourceButton
                      variant="ghost"
                      className="agent-routine-row"
                      onClick={() => onOpen(routine)}
                    >
                      <span
                        className={
                          routine.active
                            ? "agent-routine-status-icon-active"
                            : "agent-routine-status-icon-paused"
                        }
                      >
                        {routine.completed ? (
                          <CircleCheck aria-hidden="true" />
                        ) : routine.triggerKind === "webhook" ? (
                          <Link aria-hidden="true" />
                        ) : (
                          <Clock3 aria-hidden="true" />
                        )}
                      </span>
                      <span>
                        <strong>{routine.name}</strong>
                        <small>
                          {routine.completed
                            ? gt`Completed · ${{ summary: routine.summary }}`
                            : routine.summary}
                        </small>
                      </span>
                    </SourceButton>
                    <SourceSwitch
                      label={routine.name}
                      checked={routine.active}
                      disabled={!onSetActive || routine.completed || pending.has(routine.id)}
                      onChange={(active) => void toggle(routine, active)}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
          {error && (
            <p role="alert" className="agent-settings-save-error">
              {error}
            </p>
          )}
        </div>
      </SettingsPanelContent>
    </div>
  );
}
