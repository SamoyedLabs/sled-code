import { useState } from "react";
import {
  templateInstall,
  templateSchedule,
  templateHistoryRequest,
  templateSourceId,
  type TemplateActions,
} from "@t3tools/client-runtime/openbot/templates";
import type { TemplateRequest, TemplateReview } from "@t3tools/contracts/openbot-templates";
import { useBotTemplates } from "./useBotTemplates";
import { Alert, View } from "react-native";
import { randomUUID } from "expo-crypto";
import { Button } from "../../components/ui/Button";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Picker } from "./BotConnectionControls";
import { T, useGT } from "gt-react-native";

function TemplateContents({ skills, routines }: Pick<TemplateReview, "skills" | "routines">) {
  const gt = useGT();
  return (
    <>
      {skills.map((skill) => (
        <Text key={skill.slug}>
          {gt`Skill: ${{ name: skill.name }}`}
          {skill.kind === "embedded" ? `\n${skill.markdown}` : ""}
        </Text>
      ))}
      {routines.map((routine) => (
        <Text key={routine.name}>
          {gt`Routine: ${{ name: routine.name }}`} · {templateSchedule(routine.schedule)}
          {routine.active ? "" : ` · ${gt`Off`}`}
          {`\n${routine.instruction}`}
        </Text>
      ))}
    </>
  );
}

export function BotTemplates({
  actions,
  scopeKey,
  hostLabel,
  agents,
  reviewAvailable = false,
  adoptionAvailable = false,
}: {
  actions: TemplateActions;
  scopeKey: string;
  hostLabel: string;
  agents: readonly { readonly id: string; readonly name: string; readonly listingId?: string }[];
  reviewAvailable?: boolean;
  adoptionAvailable?: boolean;
}) {
  const gt = useGT();
  const c = useBotTemplates(scopeKey, actions, adoptionAvailable);
  const [source, setSource] = useState("template");
  const [sourceText, setSourceText] = useState("");
  const sourceId = templateSourceId(sourceText);
  const [agentId, setAgentId] = useState("");
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [receipt, setReceipt] = useState(() => randomUUID());
  const selected = agents.find((agent) => agent.id === agentId);
  const detail = c.state.review?.detail;
  const preview = c.state.preview?.agentId === agentId ? c.state.preview : null;
  const checked = c.state.publication?.agentId === agentId ? c.state.publication : null;
  const publication = checked ? checked.value : (preview?.publication ?? null);
  const install = adoptionAvailable
    ? templateInstall(c.state, timezone, receipt, undefined, true)
    : null;
  const installed =
    adoptionAvailable && c.state.review?.kind === "marketplace"
      ? agents.filter((agent) => agent.listingId === detail?.id)
      : [];
  const disabled = (request: TemplateRequest) =>
    c.busy || c.state.uncertain || !actions.can(request);
  const mutate = (request: TemplateRequest, title: string, message: string) =>
    Alert.alert(title, message, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt`Continue`,
        onPress: () => {
          void c.run(request).then((accepted) => {
            if (accepted && request.operation === "templates.adopt") setReceipt(randomUUID());
          });
        },
      },
    ]);
  const readRequest: TemplateRequest =
    source === "template"
      ? { operation: "templates.detail", templateId: sourceId }
      : { operation: "templates.listing", listingId: sourceId };
  return (
    <View className="gap-3">
      <Text accessibilityRole="header" className="font-t3-bold">
        <T>Add a bot from a template</T>
      </Text>
      <Text>
        <T>
          A template has a bot’s instructions, skills and routines. Files and memories are never
          part of it.
        </T>
      </Text>
      {reviewAvailable ? (
        <>
          <Picker
            disabled={c.busy}
            label={gt`Where it comes from`}
            value={source}
            options={[
              { id: "template", name: gt`Shared by someone` },
              { id: "marketplace", name: gt`Marketplace` },
            ]}
            onChange={setSource}
          />
          <Text>
            <T>Template link</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt`Template link`}
            placeholder={gt`Paste the link you got, or its ID.`}
            autoCapitalize="none"
            autoCorrect={false}
            value={sourceText}
            maxLength={2048}
            onChangeText={setSourceText}
          />
          <Text>
            <T>Routine timezone</T>
          </Text>
          <AppTextInput
            accessibilityLabel={gt`Routine timezone`}
            value={timezone}
            onChangeText={setTimezone}
            maxLength={255}
          />
          <Button
            label={gt`Show template`}
            disabled={c.busy || !sourceId || !actions.can(readRequest)}
            onPress={() => {
              void c.run(readRequest);
            }}
          />
        </>
      ) : (
        <Text>
          <T>Update OpenBot on this computer to add bots from templates.</T>
        </Text>
      )}
      {detail && (
        <View className="gap-2">
          <Text accessibilityRole="header" className="font-t3-bold">
            {detail.name}
          </Text>
          {detail.title ? <Text>{detail.title}</Text> : null}
          <Text>
            {detail.version
              ? gt`By ${{ creatorName: detail.creatorName }}, version ${{ version: detail.version }}`
              : gt`By ${{ creatorName: detail.creatorName }}`}
          </Text>
          {detail.pending && (
            <Text>
              <T>The Marketplace is still reviewing this bot. You can add it after that.</T>
            </Text>
          )}
          {detail.description ? <Text>{detail.description}</Text> : null}
          <TemplateContents skills={detail.skills} routines={detail.routines} />
          <Button
            tone="primary"
            label={gt`Add bot`}
            disabled={!install || disabled(install)}
            onPress={() => {
              if (install)
                mutate(
                  install,
                  gt`Add bot`,
                  gt`Add ${{ name: detail.name }} to ${{ hostLabel }}? Its routines start on their schedule.`,
                );
            }}
          />
          {installed.map((agent) => {
            const update = templateInstall(
              c.state,
              timezone,
              receipt,
              { agentId: agent.id, listingId: detail.id },
              true,
            );
            return (
              <Button
                key={agent.id}
                label={gt`Update ${{ name: agent.name }}`}
                disabled={!update || disabled(update)}
                onPress={() => {
                  if (update)
                    mutate(
                      update,
                      gt`Update bot`,
                      gt`Update ${{ name: agent.name }} on ${{ hostLabel }} to this version? Its instructions, skills and routines change.`,
                    );
                }}
              />
            );
          })}
        </View>
      )}
      {(c.state.adoptions.length > 0 || c.state.uncertain) && (
        <View className="gap-2">
          <Text accessibilityRole="header" className="font-t3-bold">
            <T>Added before</T>
          </Text>
          {c.state.uncertain && (
            <Text>
              <T>The last change may not have finished. Check it before you make another one.</T>
            </Text>
          )}
          <Button
            label={gt`Check again`}
            disabled={c.busy || !actions.can(templateHistoryRequest(c.state))}
            onPress={() => {
              void c.run(templateHistoryRequest(c.state));
            }}
          />
          {c.state.adoptions.map((item) => (
            <View key={item.operationId} className="gap-2">
              <Text>
                {item.name ?? gt`Unnamed bot`} ·{" "}
                {item.state === "complete"
                  ? gt`Added`
                  : item.state === "pending"
                    ? gt`Still being added`
                    : item.agentId
                      ? gt`Did not finish. Look at this bot before you use it.`
                      : gt`Did not finish. No bot was added.`}
              </Text>
              {(item.state === "interrupted" || item.state === "failed") &&
                item.agentId &&
                !c.state.acknowledged.includes(item.operationId) && (
                  <Button
                    label={gt`I looked at it`}
                    disabled={c.busy}
                    onPress={() =>
                      Alert.alert(
                        gt`Did you look at this bot?`,
                        gt`${{ name: item.name ?? gt`This bot` }} and its work stay on ${{ hostLabel }}. Nothing is tried again.`,
                        [
                          { text: gt`Cancel`, style: "cancel" },
                          {
                            text: gt`I looked at it`,
                            onPress: () => c.acknowledge(item.operationId),
                          },
                        ],
                      )
                    }
                  />
                )}
            </View>
          ))}
        </View>
      )}
      <Text accessibilityRole="header" className="font-t3-bold">
        <T>Share a bot as a template</T>
      </Text>
      <Text>
        <T>Anyone with the link can see and copy the bot’s instructions, skills and routines.</T>
      </Text>
      <Picker
        disabled={c.busy}
        label={gt`Bot to share`}
        value={agentId}
        options={agents.map((agent) => ({ id: agent.id, name: agent.name }))}
        onChange={setAgentId}
      />
      <Button
        label={gt`Preview`}
        disabled={c.busy || !selected || !actions.can({ operation: "templates.preview", agentId })}
        onPress={() => {
          void c.run({ operation: "templates.preview", agentId });
        }}
      />
      {selected && (checked || preview) && (
        <View className="gap-2">
          <Text selectable>
            {publication
              ? publication.shareUrl
              : checked
                ? gt`Not shared`
                : gt`If you are signed out of OpenBot or offline, an existing link does not show here.`}
          </Text>
          <Button
            tone="primary"
            label={publication ? gt`Update link` : gt`Create link`}
            disabled={
              !preview ||
              Boolean(preview.skillsError) ||
              disabled({ operation: "templates.publish", agentId })
            }
            onPress={() =>
              mutate(
                { operation: "templates.publish", agentId },
                gt`Share bot`,
                gt`Share ${{ name: selected.name }}? Its current instructions, skills and routines are uploaded, and anyone with the link can see them.`,
              )
            }
          />
          {publication && (
            <Button
              label={gt`Stop sharing`}
              disabled={disabled({ operation: "templates.unpublish", agentId })}
              onPress={() =>
                mutate(
                  { operation: "templates.unpublish", agentId },
                  gt`Stop sharing`,
                  gt`Stop sharing ${{ name: selected.name }}? The link stops working. Bots that people already added stay.`,
                )
              }
            />
          )}
          {reviewAvailable && (
            <Button
              label={gt`Check again`}
              disabled={c.busy || !actions.can({ operation: "templates.publication", agentId })}
              onPress={() => {
                void c.run({ operation: "templates.publication", agentId });
              }}
            />
          )}
        </View>
      )}
      {preview && (
        <View className="gap-2">
          <Text accessibilityRole="header" className="font-t3-bold">
            {preview.name}
          </Text>
          {preview.title ? <Text>{preview.title}</Text> : null}
          {preview.description ? <Text>{preview.description}</Text> : null}
          <TemplateContents skills={preview.skills} routines={preview.routines} />
          {preview.skillsError && <Text accessibilityRole="alert">{preview.skillsError}</Text>}
        </View>
      )}
      {c.error && <Text accessibilityRole="alert">{c.error}</Text>}
      {c.state.notice && <Text accessibilityLiveRegion="polite">{c.state.notice}</Text>}
    </View>
  );
}
