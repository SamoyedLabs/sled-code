import { VectorView } from "app-sledkit";
import {
  type ComponentType,
  createContext,
  type ReactNode,
  use,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { registerView, type SharedViewProps, viewPropsSetters } from "nitro-ui-renderer";
import type { ImageLoader } from "nitro-ui-renderer/hybrids";

import { AnimatedStyle, type AnimatedProps } from "./animated.ts";
import { watch } from "./animation.ts";
import { type ImageSource, imageSourceLoader } from "./image.ts";
import { useNativeBindings } from "./react-native/bindings.ts";
import type { ViewProps } from "./react-native/View.tsx";
import { type FlatStyle, flattenStyle, hostStyle, solidStyle } from "./style.ts";

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    VectorView: { view: VectorView; props: SharedViewProps & { overflowVisible?: boolean } };
  }
}

const NativeVectorView = registerView("VectorView", () => new VectorView(), {
  ...viewPropsSetters,
  overflowVisible: (view, value) => {
    view.overflowVisible = value ?? false;
  },
});

type Length = number | string;
export interface ShapeProps {
  readonly children?: ReactNode;
  readonly id?: string;
  readonly fill?: string;
  readonly fillOpacity?: number;
  readonly fillRule?: string;
  readonly stroke?: string;
  readonly strokeOpacity?: number;
  readonly strokeWidth?: Length;
  readonly strokeLinecap?: string;
  readonly strokeLinejoin?: string;
  readonly strokeDasharray?: string | ReadonlyArray<number>;
  readonly strokeDashoffset?: number;
  readonly opacity?: number;
  readonly clipPath?: string;
  readonly transform?: string;
  readonly origin?: string;
  readonly rotation?: number;
  readonly scale?: number;
  readonly scaleX?: number;
  readonly scaleY?: number;
  readonly translateX?: number;
  readonly translateY?: number;
  readonly d?: string;
  readonly x?: Length;
  readonly y?: Length;
  readonly width?: Length;
  readonly height?: Length;
  readonly rx?: Length;
  readonly cx?: Length;
  readonly cy?: Length;
  readonly r?: Length;
  readonly x1?: Length;
  readonly y1?: Length;
  readonly x2?: Length;
  readonly y2?: Length;
  readonly offset?: Length;
  readonly stopColor?: string;
  readonly stopOpacity?: number;
  readonly href?: ImageSource;
  readonly preserveAspectRatio?: string;
  readonly animatedProps?: AnimatedProps;
}

type Kind =
  | "root"
  | "g"
  | "defs"
  | "clipPath"
  | "linearGradient"
  | "stop"
  | "path"
  | "rect"
  | "circle"
  | "line"
  | "image";

/** One element of the drawing. React keeps these current and the root turns them into a scene. */
class SceneNode {
  props: ShapeProps = {};
  children: SceneNode[] = [];
  #pass: object | null = null;

  constructor(
    readonly kind: Kind,
    readonly root: { invalidate: () => void },
  ) {}

  /** Children register in order on every pass, so inserted ones land in their place. */
  add(child: SceneNode, pass: object): void {
    if (this.#pass !== pass) {
      this.#pass = pass;
      this.children = [];
    }
    if (!this.children.includes(child)) this.children.push(child);
  }

  remove(child: SceneNode): void {
    this.children = this.children.filter((each) => each !== child);
  }

  update(props: ShapeProps): void {
    this.props = props;
  }

  current(): ShapeProps {
    const { animatedProps } = this.props;
    return animatedProps instanceof AnimatedStyle
      ? { ...this.props, ...animatedProps.read() }
      : this.props;
  }
}

const Parent = createContext<{ readonly node: SceneNode; readonly pass: object } | null>(null);

type Matrix = readonly [number, number, number, number, number, number];

const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

function matrixOf(props: ShapeProps): Matrix | undefined {
  let matrix: Matrix | undefined;
  const apply = (next: Matrix) => {
    matrix = matrix ? multiply(matrix, next) : next;
  };
  const [originX = 0, originY = 0] = (props.origin ?? "").split(/[\s,]+/).map(Number);
  const angle = ((props.rotation ?? 0) * Math.PI) / 180;
  const scaleX = props.scaleX ?? props.scale ?? 1;
  const scaleY = props.scaleY ?? props.scale ?? 1;
  if (props.translateX || props.translateY) {
    apply([1, 0, 0, 1, props.translateX ?? 0, props.translateY ?? 0]);
  }
  if (angle !== 0 || scaleX !== 1 || scaleY !== 1) {
    apply([1, 0, 0, 1, originX, originY]);
    apply([Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0]);
    apply([scaleX, 0, 0, scaleY, 0, 0]);
    apply([1, 0, 0, 1, -originX, -originY]);
  }
  for (const [, name, values = ""] of (props.transform ?? "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [a = 0, b, c = 0, d = 0, e = 0, f = 0] = values
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (name === "matrix") apply([a, b ?? 0, c, d, e, f]);
    else if (name === "translate") apply([1, 0, 0, 1, a, b ?? 0]);
    else if (name === "scale") apply([a, 0, 0, b ?? a, 0, 0]);
    else if (name === "rotate") {
      const turn = (a * Math.PI) / 180;
      apply([1, 0, 0, 1, b ?? 0, c]);
      apply([Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 0, 0]);
      apply([1, 0, 0, 1, -(b ?? 0), -c]);
    }
  }
  return matrix;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

function length(value: Length | undefined, whole: number): number {
  if (value === undefined) return 0;
  const amount = Number.parseFloat(String(value));
  return typeof value === "string" && value.endsWith("%") ? (amount / 100) * whole : amount;
}

function pathOf(kind: Kind, props: ShapeProps, size: Size): string | undefined {
  if (kind === "path") return props.d;
  if (kind === "line") {
    return `M${length(props.x1, size.width)} ${length(props.y1, size.height)}L${length(props.x2, size.width)} ${length(props.y2, size.height)}`;
  }
  if (kind === "circle") {
    const [x, y, r] = [
      length(props.cx, size.width),
      length(props.cy, size.height),
      length(props.r, 0),
    ];
    return `M${x + r} ${y}A${r} ${r} 0 0 1 ${x - r} ${y}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
  }
  if (kind !== "rect") return undefined;
  const [x, y] = [length(props.x, size.width), length(props.y, size.height)];
  const [w, h] = [length(props.width, size.width), length(props.height, size.height)];
  const r = Math.min(length(props.rx, 0), w / 2, h / 2);
  if (r <= 0) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
  const arc = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`;
  return `M${x + r} ${y}H${x + w - r}${arc(r, r)}V${y + h - r}${arc(-r, r)}H${x + r}${arc(-r, -r)}V${y + r}${arc(r, -r)}Z`;
}

const reference = (value: string | undefined) => /^url\(#(.+)\)$/.exec(value ?? "")?.[1];

function withAlpha(color: string, opacity: number | undefined): string {
  if (opacity === undefined || opacity >= 1) return color;
  const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(color)?.[1];
  if (hex !== undefined) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
    return `#${full}${Math.round(Math.max(0, opacity) * 255)
      .toString(16)
      .padStart(2, "0")}`;
  }
  const rgb = /^rgba?\(([^)]+)\)$/i
    .exec(color)?.[1]
    ?.split(/[\s,/]+/)
    .filter(Boolean);
  return rgb && rgb.length >= 3
    ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Number(rgb[3] ?? 1) * opacity})`
    : color;
}

interface SceneContext {
  readonly size: Size;
  readonly definitions: ReadonlyMap<string, SceneNode>;
  readonly images: Map<ImageLoader, string>;
}

function paint(color: string | undefined, opacity: number | undefined, context: SceneContext) {
  if (color === undefined || color === "none") return undefined;
  const id = reference(color);
  if (id === undefined) return withAlpha(color, opacity);
  const gradient = context.definitions.get(id);
  if (gradient === undefined) return undefined;
  const { x1 = 0, y1 = 0, x2 = 1, y2 = 0 } = gradient.current();
  return {
    x1: length(x1, 1),
    y1: length(y1, 1),
    x2: length(x2, 1),
    y2: length(y2, 1),
    stops: gradient.children.map((stop) => {
      const { offset, stopColor = "#000000", stopOpacity } = stop.current();
      return [length(offset, 1), withAlpha(stopColor, stopOpacity)];
    }),
  };
}

function serialize(node: SceneNode, context: SceneContext): object | undefined {
  const props = node.current();
  const matrix = matrixOf(props);
  const shared = {
    ...(matrix ? { m: matrix } : {}),
    ...(props.opacity === undefined ? {} : { o: props.opacity }),
  };
  if (node.kind === "g") {
    const clip = context.definitions.get(reference(props.clipPath) ?? "");
    const clipPath = clip?.children
      .map((shape) => pathOf(shape.kind, shape.current(), context.size))
      .join("");
    return {
      t: "g",
      ...shared,
      ...(clipPath ? { clip: clipPath } : {}),
      c: node.children.map((child) => serialize(child, context)).filter(Boolean),
    };
  }
  if (node.kind === "image") {
    const image = imageSourceLoader(props.href);
    if (image === undefined) return undefined;
    let name = context.images.get(image);
    if (name === undefined) context.images.set(image, (name = `image${context.images.size}`));
    return {
      t: "i",
      ...shared,
      src: name,
      x: length(props.x, context.size.width),
      y: length(props.y, context.size.height),
      w: length(props.width, context.size.width),
      h: length(props.height, context.size.height),
      fit: props.preserveAspectRatio === "none" ? "none" : "meet",
    };
  }
  const d = pathOf(node.kind, props, context.size);
  if (!d) return undefined;
  const fill = paint(props.fill ?? "#000000", props.fillOpacity, context);
  const stroke = paint(props.stroke, props.strokeOpacity, context);
  const dash =
    typeof props.strokeDasharray === "string"
      ? props.strokeDasharray
          .trim()
          .split(/[\s,]+/)
          .map(Number)
      : props.strokeDasharray;
  return {
    t: "p",
    ...shared,
    d,
    ...(fill === undefined ? {} : { fill }),
    ...(props.fillRule === "evenodd" ? { fillRule: "evenodd" } : {}),
    ...(stroke === undefined ? {} : { stroke, width: length(props.strokeWidth ?? 1, 0) }),
    ...(props.strokeLinecap ? { cap: props.strokeLinecap } : {}),
    ...(props.strokeLinejoin ? { join: props.strokeLinejoin } : {}),
    ...(dash?.length ? { dash } : {}),
    ...(props.strokeDashoffset ? { dashOffset: props.strokeDashoffset } : {}),
  };
}

function collectDefinitions(node: SceneNode, into: Map<string, SceneNode>): void {
  const { id } = node.props;
  if (id !== undefined && (node.kind === "clipPath" || node.kind === "linearGradient")) {
    into.set(id, node);
  }
  for (const child of node.children) collectDefinitions(child, into);
}

/** Draws the elements below one Svg into its native view, once per change. */
class Scene {
  readonly root = new SceneNode("root", this);
  #viewBox: string | undefined;
  #size: Size = { width: 0, height: 0 };
  #view: VectorView | null = null;
  #images = new Map<ImageLoader, string>();
  #sent = "";
  #scheduled = false;

  attach(view: VectorView): () => void {
    this.#view = view;
    this.#images = new Map();
    this.#sent = "";
    this.invalidate();
    return () => {
      this.#view = null;
    };
  }

  resize(size: Size): void {
    this.#size = size;
    this.invalidate();
  }

  setViewBox(viewBox: string | undefined): void {
    this.#viewBox = viewBox;
  }

  invalidate(): void {
    if (this.#scheduled) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      this.#draw();
    });
  }

  #draw(): void {
    const view = this.#view;
    if (view === null) return;
    const viewBox =
      this.#viewBox
        ?.trim()
        .split(/[\s,]+/)
        .map(Number) ?? null;
    const size = viewBox?.length === 4 ? { width: viewBox[2]!, height: viewBox[3]! } : this.#size;
    const definitions = new Map<string, SceneNode>();
    collectDefinitions(this.root, definitions);
    const known = this.#images.size;
    const context = { size, definitions, images: this.#images };
    const nodes = this.root.children.map((node) => serialize(node, context)).filter(Boolean);
    const json = JSON.stringify({ viewBox, nodes });
    if (json === this.#sent) return;
    this.#sent = json;
    if (this.#images.size > known) {
      for (const [image, name] of this.#images) view.setImage(name, image);
    }
    view.setScene(json);
  }
}

export interface SvgProps extends Omit<ViewProps, "className"> {
  readonly width?: Length;
  readonly height?: Length;
  readonly viewBox?: string;
}

export function Svg(props: SvgProps) {
  const { width, height, viewBox, children, style, ref: _ref, ...view } = props;
  const [scene] = useState(() => new Scene());
  const flat: FlatStyle = {
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...flattenStyle(style),
  };
  const { layout, style: nativeStyle } = hostStyle(flat);
  const known =
    typeof flat.width === "number" && typeof flat.height === "number"
      ? { width: flat.width, height: flat.height }
      : null;
  // Percentages in the drawing need the laid-out size when no number gives it.
  const attach = useNativeBindings<VectorView>(
    known || viewBox !== undefined
      ? view
      : {
          ...view,
          onLayout: ({ nativeEvent: { layout: frame } }) => {
            scene.resize({ width: frame.width, height: frame.height });
          },
        },
    { onAttach: (native) => scene.attach(native) },
  );
  // A new pass each render has every element register again, in document order.
  const pass = { node: scene.root, pass: { children } };
  useLayoutEffect(() => {
    scene.setViewBox(viewBox);
    if (known) scene.resize(known);
    else scene.invalidate();
  });
  return (
    <>
      <NativeVectorView
        ref={attach}
        layout={layout}
        style={solidStyle(nativeStyle)}
        overflowVisible={flat.overflow === "visible"}
        isUserInteractionEnabled={false}
      />
      <Parent value={pass}>{children}</Parent>
    </>
  );
}

function element(kind: Kind): ComponentType<ShapeProps> {
  function SvgElement(props: ShapeProps) {
    const parent = use(Parent);
    if (parent === null) throw new Error(`<${kind}> must be inside <Svg>`);
    const root = parent.node.root;
    const [node] = useState(() => new SceneNode(kind, root));
    const latest = useRef(parent);
    useLayoutEffect(() => {
      latest.current = parent;
      node.update(props);
      parent.node.add(node, parent.pass);
      root.invalidate();
    });
    useLayoutEffect(
      () => () => {
        latest.current.node.remove(node);
        root.invalidate();
      },
      [node, root],
    );
    const { animatedProps } = props;
    useLayoutEffect(() => {
      if (!(animatedProps instanceof AnimatedStyle)) return;
      return watch(() => {
        animatedProps.read();
        root.invalidate();
      });
    }, [animatedProps, root]);
    if (props.children === undefined) return null;
    return <Parent value={{ node, pass: parent.pass }}>{props.children}</Parent>;
  }
  return Object.assign(SvgElement, { drawsAnimatedProps: true, displayName: `Svg.${kind}` });
}

export const G = element("g");
export const Defs = element("defs");
export const ClipPath = element("clipPath");
export const LinearGradient = element("linearGradient");
export const Stop = element("stop");
export const Path = element("path");
export const Rect = element("rect");
export const Circle = element("circle");
export const Line = element("line");
export const Image = element("image");
export default Svg;
