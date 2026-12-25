import {
  hostedSiteLink,
  tableOwner,
  type DataActions,
} from "@t3tools/client-runtime/openbot/presentation";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { Linking } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Menu } from "../../components/ui/Menu";
import { Muted, Problem } from "./BotFormParts";
import { useLoadOnOpen } from "./BotSheetRow";
import { SettingsSection } from "./components/SettingsSection";
import { useBotData } from "./useBotData";
import { T, useGT } from "gt-react-native";

const more = (
  <SymbolView name="ellipsis" size={16} tintColorClassName="accent-chevron" type="monochrome" />
);
const dayText = (value: string) => {
  const day = new Date(value);
  return Number.isNaN(day.getTime())
    ? value
    : day.toLocaleDateString(undefined, { dateStyle: "medium" });
};

/** Tables and websites the bots made on this computer. */
export function BotData({
  actions,
  agents,
}: {
  actions: DataActions;
  agents: readonly { id: string; name: string }[];
}) {
  const gt = useGT();
  const data = useBotData(actions);
  useLoadOnOpen(actions.canReadTables || actions.canReadSites, data.refresh);
  if (!actions.canReadTables && !actions.canReadSites)
    return (
      <Muted>
        <T>This phone can’t read bot data on this computer.</T>
      </Muted>
    );
  return (
    <>
      <Problem>{data.error}</Problem>
      {data.error && (
        <Button label={gt`Try again`} fullWidth loading={data.busy} onPress={data.refresh} />
      )}
      {actions.canReadTables && (
        <SettingsSection
          title={gt`Tables`}
          footer={gt`Every bot on this computer shares these. Ask a bot to make one or change what’s in it.`}
        >
          {data.tables?.map((table) => (
            <Menu
              key={table.name}
              title={table.name}
              accessibilityLabel={table.name}
              actions={[
                {
                  id: "delete",
                  title: gt`Delete table`,
                  attributes: {
                    destructive: true,
                    disabled:
                      data.busy ||
                      !actions.canDelete({ operation: "tables.delete", name: table.name }),
                  },
                },
              ]}
              onPressAction={() =>
                void Dialog.confirm({
                  title: gt`Delete ${{ name: table.name }}?`,
                  message: gt`All its rows are deleted for every bot. You can’t undo this.`,
                  confirmText: gt`Delete`,
                  destructive: true,
                  onConfirm: () => data.remove({ operation: "tables.delete", name: table.name }),
                })
              }
            >
              <ListRowLayout
                icon="square.grid.2x2"
                label={table.name}
                description={tableOwner(table.ownerAgentId, agents)}
                {...(table.rowCount === null
                  ? {}
                  : {
                      detail:
                        table.rowCount === 1
                          ? gt`1 row`
                          : gt`${{ count: table.rowCount.toLocaleString() }} rows`,
                    })}
                accessory={more}
              />
            </Menu>
          ))}
          {!data.tables?.length && (
            <ListRowLayout
              label={data.tables ? gt`No tables yet` : (data.missing.tables ?? gt`Loading…`)}
              disabled
            />
          )}
        </SettingsSection>
      )}
      {actions.canReadSites && (
        <SettingsSection
          title={
            data.sites
              ? gt`Websites · ${{ used: String(data.sites.used) }} of ${{ limit: String(data.sites.limit) }}`
              : gt`Websites`
          }
          {...(data.missing.sites
            ? {}
            : { footer: gt`Ask a bot to publish a site and it shows up here.` })}
        >
          {data.sites?.sites.map((site) => {
            const url = hostedSiteLink(site);
            const facts = [
              url ? null : gt`Offline`,
              formatAttachmentSize(site.size),
              site.expiresAt ? gt`Ends ${{ day: dayText(site.expiresAt) }}` : null,
            ].filter(Boolean);
            return (
              <Menu
                key={site.id}
                title={site.hostname}
                accessibilityLabel={site.title || site.hostname}
                actions={[
                  { id: "open", title: gt`Open website`, attributes: { disabled: url === null } },
                  {
                    id: "delete",
                    title: gt`Delete website`,
                    attributes: {
                      destructive: true,
                      disabled:
                        data.busy ||
                        !actions.canDelete({ operation: "sites.delete", siteId: site.id }),
                    },
                  },
                ]}
                onPressAction={({ nativeEvent }) => {
                  if (nativeEvent.event === "open") {
                    if (url) void Linking.openURL(url).catch(data.openFailed);
                    return;
                  }
                  void Dialog.confirm({
                    title: gt`Delete ${{ name: site.title || site.hostname }}?`,
                    message: gt`The website goes offline for everyone. You can’t undo this.`,
                    confirmText: gt`Delete`,
                    destructive: true,
                    onConfirm: () => data.remove({ operation: "sites.delete", siteId: site.id }),
                  });
                }}
              >
                <ListRowLayout
                  icon="globe"
                  label={site.title || site.hostname}
                  description={`${site.hostname}\n${facts.join(" · ")}`}
                  accessory={more}
                />
              </Menu>
            );
          })}
          {!data.sites?.sites.length && (
            <ListRowLayout
              label={data.sites ? gt`No websites yet` : (data.missing.sites ?? gt`Loading…`)}
              disabled
            />
          )}
        </SettingsSection>
      )}
    </>
  );
}
