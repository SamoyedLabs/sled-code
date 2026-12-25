internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridScrollDriver: HybridScrollDriverSpec {
  private let driver: ScrollDriver

  init(view: any HybridViewSpec) throws {
    guard let scrollView = Self.scrollView(in: view.view) else {
      throw RuntimeError("ScrollDriver needs a scroll view")
    }
    // React Native's default. Without it UIKit leaves a short page under the navigation bar.
    if !(scrollView is UICollectionView) { scrollView.alwaysBounceVertical = true }
    driver = ScrollDriver(scrollView)
    try super.init()
  }

  deinit {
    // Hermes releases native objects on its own thread.
    let driver = driver
    if Thread.isMainThread { driver.detach() } else { DispatchQueue.main.async { driver.detach() } }
  }

  /// A List wraps its collection view, so the nearest one below counts too.
  private static func scrollView(in root: UIView) -> UIScrollView? {
    var level = [root]
    while !level.isEmpty {
      if let found = level.lazy.compactMap({ $0 as? UIScrollView }).first { return found }
      level = level.flatMap(\.subviews)
    }
    return nil
  }

  func getMetrics() throws -> ScrollMetrics { driver.metrics() }

  func scrollTo(x: Double, y: Double, animated: Bool) throws {
    driver.scroll(toX: x, y: y, animated: animated)
  }

  func setScrollEnabled(enabled: Bool) throws { driver.scrollView?.isScrollEnabled = enabled }

  func setBounces(enabled: Bool) throws { driver.scrollView?.bounces = enabled }

  func setPagingEnabled(enabled: Bool) throws { driver.pagingEnabled = enabled }

  func setSnapInterval(interval: Double) throws {
    driver.snapInterval = interval.isFinite ? max(0, CGFloat(interval)) : 0
  }

  func setKeyboardDismissMode(mode: String) throws {
    driver.scrollView?.keyboardDismissMode =
      switch mode {
      case "on-drag": .onDrag
      case "interactive": .interactive
      default: .none
      }
  }

  func setContentInsets(top: Double, right: Double, bottom: Double, left: Double) throws {
    driver.setContentInset(UIEdgeInsets(top: top, left: left, bottom: bottom, right: right))
  }

  func setOnEvent(listener: (any Callback<(String, ScrollMetrics), Void>)?) throws {
    driver.onEvent = listener.map { listener in
      { kind, metrics in
        do {
          // JavaScript runs on this thread, so what follows the scroll moves in the same frame.
          try listener.callSync(kind, metrics)
        } catch {
          UIErrorHandler.report(error)
        }
      }
    }
  }

  func setRefresh(onRefresh: (any Callback<(), Void>)?, refreshing: Bool, tint: String) throws {
    driver.setRefresh(
      onRefresh: onRefresh.map { onRefresh in { onRefresh.callAndForget() } },
      refreshing: refreshing, tint: cssColor(tint))
  }

  func detach() throws { driver.detach() }
}

/// Follows one UIScrollView without taking its delegate, which Nitro UI uses. Main thread only.
private final class ScrollDriver: NSObject {
  private(set) weak var scrollView: UIScrollView?
  var onEvent: ((String, ScrollMetrics) -> Void)?
  var pagingEnabled = false { didSet { updatePaging() } }
  var snapInterval: CGFloat = 0 { didSet { updatePaging() } }

  private var observations: [NSKeyValueObservation] = []
  private var lastOffset: CGPoint
  private var lastSizes: [CGSize] = []
  private var lastMoveAt: CFTimeInterval = 0
  private var velocity = CGPoint.zero
  private var isInMomentum = false
  private var momentumBeganAt: CFTimeInterval = 0
  private var animationTarget: CGPoint?
  private var momentumLink: CADisplayLink?
  private var refreshControl: UIRefreshControl?
  private var onRefresh: (() -> Void)?

  init(_ scrollView: UIScrollView) {
    self.scrollView = scrollView
    lastOffset = scrollView.contentOffset
    super.init()
    lastSizes = sizes()
    observations = [
      scrollView.observe(\.contentOffset) { [weak self] _, _ in self?.moved() },
      scrollView.observe(\.contentSize) { [weak self] _, _ in self?.resized() },
      scrollView.observe(\.contentInset) { [weak self] _, _ in self?.resized() },
      // The layer reports a new size however the view got it.
      scrollView.layer.observe(\.bounds) { [weak self] _, _ in self?.resized() },
    ]
    scrollView.panGestureRecognizer.addTarget(self, action: #selector(panned(_:)))
  }

  func detach() {
    observations = []
    scrollView?.panGestureRecognizer.removeTarget(self, action: nil)
    momentumLink?.invalidate()
    momentumLink = nil
    onEvent = nil
    onRefresh = nil
  }

  // MARK: Metrics

  func metrics() -> ScrollMetrics {
    guard let scrollView else {
      return ScrollMetrics(
        x: 0, y: 0, contentWidth: 0, contentHeight: 0, viewportWidth: 0, viewportHeight: 0,
        velocityX: 0, velocityY: 0)
    }
    let inset = scrollView.adjustedContentInset
    let offset = scrollView.contentOffset
    let viewport = scrollView.bounds.inset(by: inset).size
    let moving = CACurrentMediaTime() - lastMoveAt < 0.1
    return ScrollMetrics(
      x: offset.x + inset.left, y: offset.y + inset.top,
      contentWidth: scrollView.contentSize.width, contentHeight: scrollView.contentSize.height,
      viewportWidth: viewport.width, viewportHeight: viewport.height,
      velocityX: moving ? velocity.x : 0, velocityY: moving ? velocity.y : 0)
  }

  private func emit(_ kind: String) {
    guard let onEvent else { return }
    onEvent(kind, metrics())
  }

  private func moved() {
    guard let scrollView else { return }
    let offset = scrollView.contentOffset
    guard offset != lastOffset else { return }
    let now = CACurrentMediaTime()
    let elapsed = now - lastMoveAt
    velocity =
      elapsed > 0 && elapsed < 0.1
      ? CGPoint(x: (offset.x - lastOffset.x) / elapsed, y: (offset.y - lastOffset.y) / elapsed)
      : .zero
    lastOffset = offset
    lastMoveAt = now
    emit("scroll")
  }

  private func sizes() -> [CGSize] {
    guard let scrollView else { return [] }
    return [
      scrollView.contentSize, scrollView.bounds.inset(by: scrollView.adjustedContentInset).size,
    ]
  }

  private func resized() {
    let next = sizes()
    guard next != lastSizes else { return }
    lastSizes = next
    updatePaging()
    emit("contentSize")
  }

  // MARK: Scrolling

  /// The offset inside the legal range; a huge number means the end.
  private func legal(_ x: Double, _ y: Double) -> CGPoint {
    guard let scrollView else { return .zero }
    let inset = scrollView.adjustedContentInset
    func clamp(_ value: Double, start: CGFloat, end: CGFloat, content: CGFloat, view: CGFloat)
      -> CGFloat
    {
      let value = value.isNaN ? 0 : value
      return max(-start, min(CGFloat(value) - start, content - view + end))
    }
    return CGPoint(
      x: clamp(
        x, start: inset.left, end: inset.right, content: scrollView.contentSize.width,
        view: scrollView.bounds.width),
      y: clamp(
        y, start: inset.top, end: inset.bottom, content: scrollView.contentSize.height,
        view: scrollView.bounds.height))
  }

  func scroll(toX x: Double, y: Double, animated: Bool) {
    guard let scrollView else { return }
    var target = legal(x, y)
    if animated {
      animate(to: target)
      return
    }
    scrollView.setContentOffset(target, animated: false)
    // A list measures its rows as they appear, which can move the end further down.
    for _ in 0..<4 {
      scrollView.layoutIfNeeded()
      let next = legal(x, y)
      if next == target { break }
      target = next
      scrollView.setContentOffset(target, animated: false)
    }
  }

  private func animate(to target: CGPoint) {
    guard let scrollView, target != scrollView.contentOffset else { return }
    beginMomentum(target: target)
    scrollView.setContentOffset(target, animated: true)
  }

  func setContentInset(_ inset: UIEdgeInsets) {
    guard let scrollView, scrollView.contentInset != inset else { return }
    let previous = scrollView.adjustedContentInset
    let offset = scrollView.contentOffset
    scrollView.contentInset = inset
    // UIKit keeps the offset, which would leave a list at its start scrolled by the difference.
    guard !scrollView.isTracking, !scrollView.isDecelerating else { return }
    let next = scrollView.adjustedContentInset
    var moved = scrollView.contentOffset
    if offset.x == -previous.left { moved.x = -next.left }
    if offset.y == -previous.top { moved.y = -next.top }
    if moved != scrollView.contentOffset { scrollView.contentOffset = moved }
  }

  // MARK: Snapping

  private var scrollsSideways: Bool {
    guard let scrollView else { return false }
    return scrollView.contentSize.width > scrollView.bounds.width + 1
  }

  /// UIKit pages by the view's own size, which also covers a snap interval of one full page.
  private func updatePaging() {
    guard let scrollView else { return }
    let page = scrollsSideways ? scrollView.bounds.width : scrollView.bounds.height
    let next = pagingEnabled || (snapInterval > 0 && abs(snapInterval - page) < 1)
    if scrollView.isPagingEnabled != next { scrollView.isPagingEnabled = next }
  }

  /// Where a flick at this velocity comes to rest, moved to the nearest multiple of the interval.
  private func snapTarget(velocity: CGPoint) -> CGPoint? {
    guard let scrollView, snapInterval > 0, !scrollView.isPagingEnabled else { return nil }
    let rate = scrollView.decelerationRate.rawValue
    let reach = rate / (1 - rate) / 1000
    let inset = scrollView.adjustedContentInset
    let offset = scrollView.contentOffset
    if scrollsSideways {
      let rest = offset.x + inset.left + velocity.x * reach
      return legal((rest / snapInterval).rounded() * snapInterval, offset.y + inset.top)
    }
    let rest = offset.y + inset.top + velocity.y * reach
    return legal(offset.x + inset.left, (rest / snapInterval).rounded() * snapInterval)
  }

  // MARK: Drags and momentum

  @objc private func panned(_ pan: UIPanGestureRecognizer) {
    switch pan.state {
    case .began:
      endMomentum()
      emit("beginDrag")
    case .ended, .cancelled, .failed:
      let finger = pan.velocity(in: scrollView)
      // The content moves against the finger's axis direction.
      velocity = CGPoint(x: -finger.x, y: -finger.y)
      lastMoveAt = CACurrentMediaTime()
      let released = velocity
      emit("endDrag")
      // UIKit decides on the deceleration while it handles this same event.
      DispatchQueue.main.async { [weak self] in self?.released(velocity: released) }
    default: break
    }
  }

  private func released(velocity: CGPoint) {
    guard let scrollView, !scrollView.isDragging else { return }
    if let target = snapTarget(velocity: velocity) {
      // Stops UIKit's own deceleration first.
      scrollView.setContentOffset(scrollView.contentOffset, animated: false)
      animate(to: target)
    } else if scrollView.isDecelerating {
      beginMomentum(target: nil)
    }
  }

  private func beginMomentum(target: CGPoint?) {
    animationTarget = target
    momentumBeganAt = CACurrentMediaTime()
    if !isInMomentum {
      isInMomentum = true
      emit("momentumBegin")
    }
    guard momentumLink == nil else { return }
    // Only the delegate hears the end, so this looks once per frame while the content moves.
    let link = CADisplayLink(
      target: WeakTarget { [weak self] in self?.checkMomentum() },
      selector: #selector(WeakTarget.tick))
    link.add(to: .main, forMode: .common)
    momentumLink = link
  }

  private func checkMomentum() {
    guard let scrollView else { return endMomentum() }
    if let animationTarget {
      let offset = scrollView.contentOffset
      let arrived =
        abs(offset.x - animationTarget.x) < 0.5 && abs(offset.y - animationTarget.y) < 0.5
      // A new size or another scroll can stop the animation short of its target.
      let stalled = CACurrentMediaTime() - max(lastMoveAt, momentumBeganAt) > 0.2
      if arrived || stalled { endMomentum() }
    } else if !scrollView.isDecelerating {
      endMomentum()
    }
  }

  private func endMomentum() {
    momentumLink?.invalidate()
    momentumLink = nil
    animationTarget = nil
    guard isInMomentum else { return }
    isInMomentum = false
    velocity = .zero
    emit("momentumEnd")
  }

  // MARK: Refresh

  func setRefresh(onRefresh: (() -> Void)?, refreshing: Bool, tint: UIColor?) {
    guard let scrollView else { return }
    self.onRefresh = onRefresh
    guard onRefresh != nil else {
      refreshControl?.endRefreshing()
      if let refreshControl, scrollView.refreshControl === refreshControl {
        scrollView.refreshControl = nil
      }
      refreshControl = nil
      return
    }
    let control = refreshControl ?? UIRefreshControl()
    if refreshControl == nil {
      refreshControl = control
      control.addAction(UIAction { [weak self] _ in self?.onRefresh?() }, for: .valueChanged)
      scrollView.refreshControl = control
    }
    control.tintColor = tint
    if refreshing, !control.isRefreshing { control.beginRefreshing() }
    if !refreshing, control.isRefreshing { control.endRefreshing() }
  }
}

/// CADisplayLink retains its target; this keeps it from retaining the driver.
private final class WeakTarget: NSObject {
  private let onTick: () -> Void
  init(_ onTick: @escaping () -> Void) { self.onTick = onTick }
  @objc func tick() { onTick() }
}
