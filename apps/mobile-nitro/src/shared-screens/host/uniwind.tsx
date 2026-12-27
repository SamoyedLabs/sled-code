import type { ComponentType } from "react";

import { useTheme } from "../../ui/theme.ts";
import { useStyleEnvironment } from "./environment.ts";
import { classColor, type FlatStyle, parseClassName } from "./style.ts";

export function useUniwind(): { readonly theme: "light" | "dark" } {
  return { theme: useTheme().appearance };
}

export function useResolveClassNames(className: string): FlatStyle {
  return parseClassName(className, useStyleEnvironment()).base;
}

export function useCSSVariable(name: string): string | undefined;
export function useCSSVariable(names: readonly string[]): Array<string | undefined>;
export function useCSSVariable(name: string | readonly string[]) {
  const { variables } = useStyleEnvironment();
  return typeof name === "string" ? variables[name] : name.map((each) => variables[each]);
}

type ClassMapping = Readonly<
  Record<string, { readonly fromClassName: string; readonly styleProperty?: string }>
>;

/** Resolves the class-name props of `mapping` into the style value each one names. */
export function withUniwind<Props extends object>(
  Component: ComponentType<Props>,
  mapping: ClassMapping = {},
) {
  return function ThemedComponent(props: Props & Readonly<Record<string, unknown>>) {
    const environment = useStyleEnvironment();
    const resolved: Record<string, unknown> = { ...props };
    for (const [name, { fromClassName }] of Object.entries(mapping)) {
      const className = props[fromClassName];
      delete resolved[fromClassName];
      if (typeof className !== "string") continue;
      resolved[name] = classColor(className.replace(/^accent-/, ""), environment);
    }
    return <Component {...(resolved as Props)} />;
  };
}
