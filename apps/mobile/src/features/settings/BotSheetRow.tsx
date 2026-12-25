import { useEffect, useEffectEvent, useState, type ComponentProps, type ReactNode } from "react";
import { Keyboard } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";

/** A settings row whose page opens in a sheet. The page mounts when it opens and unmounts on close. */
export function BotSheetRow({
  children,
  title,
  ...row
}: Omit<ComponentProps<typeof ListRow>, "onPress"> & {
  readonly title?: string;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ListRow {...row} onPress={() => setOpen(true)} />
      {open && (
        <Sheet tall title={title ?? row.label} onClose={() => setOpen(false)}>
          <ScreenScrollView
            contentInsetAdjustmentBehavior="automatic"
            // A sheet reports each touch twice. With "handled" here or on the page behind, the second
            // report takes the tap from its button while the keyboard is up.
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets
            contentContainerClassName="gap-5 px-5 pb-8 pt-4"
          >
            {children}
          </ScreenScrollView>
        </Sheet>
      )}
    </>
  );
}

/** Reads a panel's settings from the bot computer once it opens and the phone may read them. */
export function useLoadOnOpen(ready: boolean, load: () => void) {
  const open = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads from the bot computer when the panel opens
  useEffect(() => {
    if (ready) open();
  }, [ready]);
}

/** A settings row that picks one value from a short menu. */
export function BotMenuRow({
  icon,
  leading,
  label,
  description,
  detail,
  options,
  value,
  disabled = false,
  onChange,
}: Pick<ComponentProps<typeof ListRow>, "icon" | "leading" | "label" | "description" | "detail"> & {
  readonly options: readonly { readonly id: string; readonly name: string }[];
  readonly value: string | null;
  readonly disabled?: boolean;
  readonly onChange: (value: string) => void;
}) {
  const locked = disabled || options.length === 0;
  return (
    <Menu
      title={label}
      accessibilityLabel={label}
      actions={options.map((option) => ({
        id: option.id,
        title: option.name,
        state: option.id === value ? "on" : "off",
        attributes: { disabled: locked },
      }))}
      onPressAction={({ nativeEvent }) => {
        Keyboard.dismiss();
        if (!locked && nativeEvent.event !== value) onChange(nativeEvent.event);
      }}
    >
      <ListRowLayout
        icon={icon}
        leading={leading}
        label={label}
        description={description}
        detail={detail ?? options.find((option) => option.id === value)?.name}
        disabled={locked}
        accessory={
          <SymbolView
            name="chevron.up.chevron.down"
            size={14}
            tintColorClassName="accent-chevron"
            type="monochrome"
            weight="semibold"
          />
        }
      />
    </Menu>
  );
}
