import type { ComponentProps, ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export function Problem({ children }: { children: string | null | undefined }) {
  return children ? (
    <Text accessibilityRole="alert" className="px-2 text-danger-foreground">
      {children}
    </Text>
  ) : null;
}

export function Muted({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityLiveRegion="polite" className="px-2 text-foreground-muted">
      {children}
    </Text>
  );
}

export function Labelled({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string | undefined;
  children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
        {label}
      </Text>
      {children}
      {hint ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

export function FormField({
  label,
  hint,
  multiline,
  className,
  ...input
}: ComponentProps<typeof AppTextInput> & { label: string; hint?: string }) {
  return (
    <Labelled label={label} hint={hint}>
      <AppTextInput
        accessibilityLabel={label}
        multiline={multiline}
        {...(multiline ? { textAlignVertical: "top" as const } : {})}
        className={cn(
          "min-h-12 rounded-xl bg-grouped-card p-3",
          multiline && "min-h-24",
          input.editable === false && "opacity-45",
          className,
        )}
        {...input}
      />
    </Labelled>
  );
}
