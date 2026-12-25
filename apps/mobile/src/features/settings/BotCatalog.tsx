import { useState } from "react";
import { View } from "react-native";
import type {
  OpenbotRegistryEntry,
  OpenbotCatalogAdminRequest,
} from "@t3tools/contracts/openbot-catalog";
import {
  registryInstall,
  registryConfirmation,
  type CatalogActions,
} from "@t3tools/client-runtime/openbot/catalog";
import { T, Var, useGT } from "gt-react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { BotMenuRow, useLoadOnOpen } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { useBotCatalog } from "./useBotCatalog";

export function BotCatalog({ actions }: { actions: CatalogActions }) {
  const gt = useGT();
  const catalog = useBotCatalog(actions);
  const { entries, installed, status, notice } = catalog.state;
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<OpenbotRegistryEntry | null>(null);
  const [agentId, setAgentId] = useState("");
  const [name, setName] = useState("");
  const [distribution, setDistribution] = useState("");
  const [visible, setVisible] = useState(40);
  const showMore = Math.max(entries?.length ?? 0, installed?.length ?? 0) > visible;
  const install = selected ? registryInstall(selected, agentId, distribution, name) : null;
  const search = async () => {
    setSelected(null);
    setVisible(40);
    await catalog.run({ operation: "registry.search", query });
  };
  const refresh = async () => {
    await catalog.run({ operation: "registry.installed" });
    await catalog.run({ operation: "registry.status" });
  };
  useLoadOnOpen(actions.can({ operation: "registry.status" }), () => {
    void refresh().then(search);
  });
  const mutate = (request: OpenbotCatalogAdminRequest) =>
    Dialog.alert(gt`Change the bot computer?`, registryConfirmation(request), [
      { text: gt`Cancel`, style: "cancel" },
      { text: gt`Continue`, onPress: () => void catalog.run(request).then(refresh) },
    ]);
  const can = (request: OpenbotCatalogAdminRequest) =>
    !catalog.busy && !catalog.uncertain && actions.can(request);
  return (
    <>
      <Text className="text-foreground-muted">
        <T>Agents you add here are downloaded to the bot computer and run there.</T>
      </Text>
      {catalog.error && (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {catalog.error}
        </Text>
      )}
      {notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {(catalog.error || catalog.uncertain) && (
        <Button
          label={gt`Check again`}
          tone="secondary"
          disabled={catalog.busy}
          onPress={() => void refresh()}
        />
      )}
      {selected ? (
        <View className="gap-4">
          <Text accessibilityRole="header" textRole="headline">
            {selected.name}
          </Text>
          <Text className="text-foreground-muted">{selected.description}</Text>
          <Text textRole="footnote" className="text-foreground-muted">
            <T>
              Version <Var>{selected.version}</Var> · License:{" "}
              <Var>{selected.license ?? gt`not given`}</Var>
            </T>
          </Text>
          <View className="gap-2">
            <Text>
              <T>Name</T>
            </Text>
            <AppTextInput
              accessibilityLabel={gt`Name`}
              value={name}
              maxLength={80}
              onChangeText={setName}
            />
          </View>
          <View className="gap-2">
            <Text>
              <T>Short ID</T>
            </Text>
            <AppTextInput
              accessibilityLabel={gt`Short ID`}
              autoCapitalize="none"
              autoCorrect={false}
              value={agentId}
              maxLength={40}
              editable={!selected.customAgentId && !catalog.busy}
              onChangeText={setAgentId}
            />
            <Text textRole="footnote" className="text-foreground-muted">
              <T>Lowercase letters, numbers and hyphens. No two agents can share one.</T>
            </Text>
          </View>
          {selected.distributions.length > 1 && (
            <SettingsSection>
              <BotMenuRow
                label={gt`Install with`}
                value={distribution}
                options={selected.distributions.map((id) => ({ id, name: id }))}
                disabled={catalog.busy}
                onChange={setDistribution}
              />
            </SettingsSection>
          )}
          <Button
            label={selected.installedVersion ? gt`Update` : gt`Install`}
            disabled={!install || !can(install)}
            onPress={() => {
              if (install) mutate(install);
            }}
          />
          <Button label={gt`Back to the list`} tone="secondary" onPress={() => setSelected(null)} />
        </View>
      ) : (
        <>
          {status && status.length > 0 && (
            <SettingsSection title={gt`In progress`}>
              {status.map((item) => (
                <ListActionRow
                  key={item.registryId}
                  label={item.registryId}
                  description={item.message ?? item.state}
                  detail={item.state === "installing" ? gt`Cancel` : undefined}
                  disabled={
                    item.state !== "installing" ||
                    !can({ operation: "registry.cancel", registryId: item.registryId })
                  }
                  onPress={() =>
                    mutate({ operation: "registry.cancel", registryId: item.registryId })
                  }
                />
              ))}
            </SettingsSection>
          )}
          {installed && installed.length > 0 && (
            <SettingsSection title={gt`Installed`}>
              {installed.slice(0, visible).map((item) => (
                <ListActionRow
                  key={item.registryId}
                  label={item.registryId}
                  description={gt`Version ${{ version: item.version }}`}
                  detail={gt`Remove`}
                  disabled={!can({ operation: "registry.remove", registryId: item.registryId })}
                  onPress={() =>
                    mutate({ operation: "registry.remove", registryId: item.registryId })
                  }
                />
              ))}
            </SettingsSection>
          )}
          <AppTextInput
            accessibilityLabel={gt`Search agents`}
            placeholder={gt`Search agents`}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            value={query}
            maxLength={256}
            onChangeText={setQuery}
            onSubmitEditing={() => void search()}
          />
          {catalog.busy && !entries && (
            <Text className="text-foreground-muted">
              <T>Loading…</T>
            </Text>
          )}
          {entries?.length === 0 && (
            <Text className="text-foreground-muted">
              <T>No agents match.</T>
            </Text>
          )}
          {entries && entries.length > 0 && (
            <SettingsSection>
              {entries.slice(0, visible).map((entry) => (
                <ListRow
                  key={entry.id}
                  label={entry.name}
                  description={entry.description}
                  detail={entry.installedVersion ? gt`Installed` : undefined}
                  onPress={() => {
                    setSelected(entry);
                    setAgentId(entry.customAgentId ?? "");
                    setName(entry.name.slice(0, 80));
                    setDistribution(entry.distributions[0] ?? "");
                  }}
                />
              ))}
            </SettingsSection>
          )}
          {showMore && (
            <Button
              label={gt`Show more`}
              tone="secondary"
              onPress={() => setVisible(visible + 40)}
            />
          )}
        </>
      )}
    </>
  );
}
