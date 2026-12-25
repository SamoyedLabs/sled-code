internal import ObjectiveC
internal import UIKit
internal import UIKit.UIGestureRecognizerSubclass

private nonisolated(unsafe) var viewExtrasKey: UInt8 = 0

/// What ViewTools adds to a view it does not own. It lives and dies with the view.
final class ViewExtras {
  var frameObservers: [UUID: FrameObserver] = [:]
  var takesOwnTouches = true
  var panGate: PanGate?
  var simultaneity: SimultaneousInstaller?
  var accessibilityDefaults: (isElement: Bool, traits: UIAccessibilityTraits)?

  static func existing(_ view: UIView) -> ViewExtras? {
    objc_getAssociatedObject(view, &viewExtrasKey) as? ViewExtras
  }

  static func of(_ view: UIView) -> ViewExtras {
    if let extras = existing(view) { return extras }
    let extras = ViewExtras()
    objc_setAssociatedObject(view, &viewExtrasKey, extras, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    return extras
  }
}

/// Reports a view's frame in its superview, at most once per turn of the run loop.
final class FrameObserver {
  private weak var view: UIView?
  private let listener: (CGRect) -> Void
  private var observations: [NSKeyValueObservation] = []
  private var last: CGRect?
  private var isScheduled = false

  init(_ view: UIView, listener: @escaping (CGRect) -> Void) {
    self.view = view
    self.listener = listener
    // Every way to move a view ends in its layer, while the view's own properties miss some.
    observations = [
      view.layer.observe(\.bounds) { [weak self] _, _ in self?.schedule() },
      view.layer.observe(\.position) { [weak self] _, _ in self?.schedule() },
    ]
    schedule()
  }

  private func schedule() {
    guard !isScheduled else { return }
    isScheduled = true
    let runLoop = CFRunLoopGetMain()
    CFRunLoopPerformBlock(runLoop, CFRunLoopMode.commonModes.rawValue) { [weak self] in
      self?.report()
    }
    CFRunLoopWakeUp(runLoop)
  }

  private func report() {
    isScheduled = false
    guard let layer = view?.layer else { return }
    // The layout's frame: `frame` would include a transform, such as a press scale.
    let size = layer.bounds.size
    let next = CGRect(
      x: layer.position.x - size.width * layer.anchorPoint.x,
      y: layer.position.y - size.height * layer.anchorPoint.y, width: size.width,
      height: size.height)
    if last == nil, size.width <= 0, size.height <= 0 { return }
    guard next != last else { return }
    last = next
    listener(next)
  }
}

/// React Native's two hit testing rules that UIKit lacks: a view can let touches fall through while
/// its children keep theirs, and a child is touchable where it sticks out of its parent. Nitro UI
/// creates the views, so none can be a subclass; UIView's own `hitTest` answers for them.
enum HitTesting {
  private static let install: Void = {
    let selector = #selector(UIView.hitTest(_:with:))
    guard let method = class_getInstanceMethod(UIView.self, selector) else { return }
    typealias HitTest = @convention(c) (UIView, Selector, CGPoint, UIEvent?) -> UIView?
    let original = unsafeBitCast(method_getImplementation(method), to: HitTest.self)
    let replacement: @convention(block) (UIView, CGPoint, UIEvent?) -> UIView? = {
      view, point, event in
      guard let hit = original(view, selector, point, event) else {
        return outside(view, point, event)
      }
      guard hit === view, ViewExtras.existing(view)?.takesOwnTouches == false else { return hit }
      return nil
    }
    method_setImplementation(method, imp_implementationWithBlock(replacement))
  }()

  /// The few views placed partly outside their parent, usually through several wrappers of its size.
  private nonisolated(unsafe) static let reaching = NSHashTable<UIView>.weakObjects()

  private static func outside(_ view: UIView, _ point: CGPoint, _ event: UIEvent?) -> UIView? {
    guard reaching.count > 0, !view.bounds.contains(point) else { return nil }
    for candidate in reaching.allObjects where shows(candidate, in: view) {
      if let hit = candidate.hitTest(candidate.convert(point, from: view), with: event) {
        return hit
      }
    }
    return nil
  }

  private static func shows(_ candidate: UIView, in view: UIView) -> Bool {
    var parent = candidate.superview
    while let current = parent {
      guard !current.clipsToBounds, current.isUserInteractionEnabled, !current.isHidden,
        current.alpha > 0.01
      else { return false }
      if current === view { return true }
      parent = current.superview
    }
    return false
  }

  static func setBoxNone(_ view: UIView, enabled: Bool) {
    if !enabled, ViewExtras.existing(view) == nil { return }
    _ = install
    ViewExtras.of(view).takesOwnTouches = !enabled
  }

  static func setReachesOutsideParent(_ view: UIView, enabled: Bool) {
    _ = install
    if enabled { reaching.add(view) } else { reaching.remove(view) }
  }
}

/// Watches touches without taking part in recognition: nothing waits for it, and it stops nothing.
class PassiveRecognizer: UIGestureRecognizer {
  init() {
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
  }

  override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
  override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }
}

final class PressRecognizer: PassiveRecognizer {
  private static let delay: TimeInterval = 0.05
  private static let slop: CGFloat = 10
  /// How far outside the view a resting finger may drift.
  private static let retention: CGFloat = 20

  private let listener: (Bool) -> Void
  private var tracked: UITouch?
  private var origin = CGPoint.zero
  private var isPressed = false
  private var pending: DispatchWorkItem?

  init(listener: @escaping (Bool) -> Void) {
    self.listener = listener
    super.init()
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    guard tracked == nil, let touch = touches.first, !belongsToDescendant(touch) else { return }
    tracked = touch
    origin = touch.location(in: view?.window)
    let work = DispatchWorkItem { [weak self] in self?.press() }
    pending = work
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.delay, execute: work)
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let touch = tracked, touches.contains(touch), let view else { return }
    let point = touch.location(in: view.window)
    let isFlick = !isPressed && hypot(point.x - origin.x, point.y - origin.y) > Self.slop
    let hasLeft = !view.bounds.insetBy(dx: -Self.retention, dy: -Self.retention)
      .contains(touch.location(in: view))
    // A scroll or a drag has taken the finger.
    let isDragged = (touch.gestureRecognizers ?? []).contains {
      $0 is UIPanGestureRecognizer && ($0.state == .began || $0.state == .changed)
    }
    if isFlick || hasLeft || isDragged { release() }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { finish(touches) }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { finish(touches) }

  override func reset() {
    super.reset()
    release()
    tracked = nil
  }

  private func finish(_ touches: Set<UITouch>) {
    if let tracked, touches.contains(tracked) { release() }
    // Every finger is up once no touch of this recognizer remains.
    if numberOfTouches <= touches.count { state = .failed }
  }

  private func press() {
    pending = nil
    guard tracked != nil, !isPressed else { return }
    isPressed = true
    listener(true)
  }

  private func release() {
    pending?.cancel()
    pending = nil
    guard isPressed else { return }
    isPressed = false
    listener(false)
  }

  private func belongsToDescendant(_ touch: UITouch) -> Bool {
    var current = touch.view
    while let candidate = current, candidate !== view {
      if candidate.gestureRecognizers?.contains(where: { $0 is PressRecognizer }) == true {
        return true
      }
      current = candidate.superview
    }
    return false
  }
}

/// Decides for a view's pan recognizers: they wait for this one to fail, which it does once a drag
/// passes the slop in an allowed direction. A drag any other way is recognized here instead, and
/// that ends theirs, so the scroll view around them keeps it.
final class PanGate: PassiveRecognizer {
  var directions: Set<String> = []
  var slop: CGFloat = 0
  private var origin: CGPoint?

  override func shouldBeRequiredToFail(by otherGestureRecognizer: UIGestureRecognizer) -> Bool {
    otherGestureRecognizer is UIPanGestureRecognizer && otherGestureRecognizer.view === view
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if origin == nil { origin = touches.first?.location(in: view?.window) }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard state == .possible, let origin, let touch = touches.first else { return }
    let point = touch.location(in: view?.window)
    let x = point.x - origin.x
    let y = point.y - origin.y
    // The first point or two of a drag says little about where it goes.
    guard max(abs(x), abs(y)) >= max(slop, 4) else { return }
    let direction = abs(x) > abs(y) ? (x > 0 ? "right" : "left") : (y > 0 ? "down" : "up")
    state = directions.contains(direction) ? .failed : .recognized
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    if state == .possible { state = .failed }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    if state == .possible { state = .failed }
  }

  override func reset() {
    super.reset()
    origin = nil
  }
}

/// Lets a view's recognizers run together with those of other views. Nitro UI replaces the
/// recognizers on prop changes, so this looks at the current ones when a touch lands, before any of
/// them can recognize it.
final class SimultaneousInstaller: PassiveRecognizer {
  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    install()
    state = .failed
  }

  func install() {
    for recognizer in view?.gestureRecognizers ?? [] where !(recognizer is PassiveRecognizer) {
      SimultaneousDelegate.install(on: recognizer)
    }
  }

  func uninstall() {
    for recognizer in view?.gestureRecognizers ?? [] { SimultaneousDelegate.uninstall(from: recognizer) }
  }
}

private nonisolated(unsafe) var simultaneousDelegateKey: UInt8 = 0

/// Answers for simultaneity and leaves every other question to the recognizer's own delegate.
private final class SimultaneousDelegate: NSObject, UIGestureRecognizerDelegate {
  private weak var original: (any UIGestureRecognizerDelegate)?

  static func install(on recognizer: UIGestureRecognizer) {
    // A scroll view must stay the delegate of its own pan.
    guard !(recognizer.delegate is SimultaneousDelegate), !(recognizer.view is UIScrollView) else {
      return
    }
    let proxy = SimultaneousDelegate()
    proxy.original = recognizer.delegate
    // `delegate` is weak, so the recognizer has to hold the proxy.
    objc_setAssociatedObject(
      recognizer, &simultaneousDelegateKey, proxy, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    recognizer.delegate = proxy
  }

  static func uninstall(from recognizer: UIGestureRecognizer) {
    guard let proxy = recognizer.delegate as? SimultaneousDelegate else { return }
    recognizer.delegate = proxy.original
    objc_setAssociatedObject(
      recognizer, &simultaneousDelegateKey, nil, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    if otherGestureRecognizer.view !== gestureRecognizer.view { return true }
    return original?.gestureRecognizer?(
      gestureRecognizer, shouldRecognizeSimultaneouslyWith: otherGestureRecognizer) ?? false
  }

  override func responds(to selector: Selector!) -> Bool {
    super.responds(to: selector) || original?.responds(to: selector) == true
  }

  override func forwardingTarget(for selector: Selector!) -> Any? {
    original?.responds(to: selector) == true ? original : super.forwardingTarget(for: selector)
  }
}
