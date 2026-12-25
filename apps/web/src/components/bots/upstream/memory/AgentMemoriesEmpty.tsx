import { NotebookText, Plus } from "lucide-react";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../../ui/empty";
import { SourceButton } from "../settings/SettingsParts";
import { t } from "../data/source-text";
export function AgentMemoriesEmpty(props: {
  ownerNoun: "agent" | "channel";
  ownerLabel: string;
  addDisabled: boolean;
  onAdd: () => void;
}) {
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <NotebookText aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{t("memory.emptyTitle")}</EmptyTitle>
        <EmptyDescription>
          {t(
            props.ownerNoun === "agent" ? "memory.emptyLearnsAgent" : "memory.emptyLearnsChannel",
            { name: props.ownerLabel },
          )}{" "}
          {t("memory.emptyAddOwn")}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <SourceButton variant="default" disabled={props.addDisabled} onClick={props.onAdd}>
          <Plus aria-hidden />
          {t("memory.add")}
        </SourceButton>
      </EmptyContent>
    </Empty>
  );
}
