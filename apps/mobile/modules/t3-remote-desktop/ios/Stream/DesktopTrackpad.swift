import UIKit

/// Turns finger strokes into a laptop trackpad's actions. It follows the touches itself because a pan
/// recognizer holds back the first 10 points of every stroke, which a pointer makes visible.
final class DesktopTrackpad: UIView {
    enum Action {
        case touch
        case move(CGPoint)
        case click(secondary: Bool)
        case drag(Bool)
        case scroll(CGPoint)
        /// The fingers left a scroll at this many points a second.
        case scrollEnd(CGPoint)
        case zoom(CGFloat)
        case swipe(String)
    }
    private enum Stroke { case none, waiting, moving, dragging, scrolling, zooming, spent }

    var act: ((Action) -> Void)?
    private var fingers: [UITouch] = []
    private var stroke = Stroke.none
    private var most = 0
    private var tappable = false
    private var landed = 0.0
    private var hold: Timer?
    private var anchor = CGPoint.zero
    private var anchorSpan: CGFloat = 0
    private var last = CGPoint.zero
    private var lastSpan: CGFloat = 0
    private var lastTime = 0.0
    private var velocity = CGPoint.zero

    override init(frame: CGRect) {
        super.init(frame: frame)
        isMultipleTouchEnabled = true
    }
    required init?(coder: NSCoder) { nil }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { cancel() }
    }

    private var centroid: CGPoint {
        let points = fingers.map { $0.location(in: self) }
        let count = CGFloat(max(1, points.count))
        return CGPoint(x: points.reduce(0) { $0 + $1.x } / count, y: points.reduce(0) { $0 + $1.y } / count)
    }
    private func span(_ center: CGPoint) -> CGFloat {
        fingers.reduce(0) { $0 + hypot($1.location(in: self).x - center.x, $1.location(in: self).y - center.y) }
    }

    // A finger that joins or leaves moves the center, which is not a stroke.
    private func settle(_ time: Double) {
        anchor = centroid
        anchorSpan = span(anchor)
        (last, lastSpan, lastTime, velocity) = (anchor, anchorSpan, time, .zero)
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        let new = touches.filter { $0.type == .direct }
        if new.count < touches.count { super.touchesBegan(touches.subtracting(new), with: event) }
        guard let time = new.first?.timestamp else { return }
        if fingers.isEmpty {
            (stroke, most, tappable, landed) = (.waiting, 0, true, time)
            act?(.touch)
            hold = Timer.scheduledTimer(withTimeInterval: 0.35, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated { self?.held() }
            }
        }
        fingers += new
        most = max(most, fingers.count)
        if fingers.count > 1 {
            hold?.invalidate()
            if stroke == .scrolling { act?(.scrollEnd(.zero)) }
            if stroke != .dragging { stroke = .waiting }
        }
        settle(time)
    }

    private func held() {
        guard fingers.count == 1, stroke == .waiting || stroke == .moving,
              hypot(last.x - anchor.x, last.y - anchor.y) < 8 else { return }
        (stroke, tappable) = (.dragging, false)
        act?(.drag(true))
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard touches.contains(where: fingers.contains), let time = touches.first?.timestamp else { return }
        let center = centroid, spread = span(center)
        let away = CGPoint(x: center.x - anchor.x, y: center.y - anchor.y)
        let distance = hypot(away.x, away.y), opened = abs(spread - anchorSpan)
        if stroke == .waiting {
            switch fingers.count {
            case 1 where distance > 3: stroke = .moving
            case 2 where opened > 12 && opened > distance: stroke = .zooming
            case 2 where distance > 6: stroke = .scrolling
            case 3... where distance > 36:
                stroke = .spent
                act?(.swipe(abs(away.x) > abs(away.y) ? (away.x < 0 ? "swipeLeft" : "swipeRight")
                                                      : (away.y < 0 ? "swipeUp" : "swipeDown")))
            default: return
            }
        }
        // A quick tap may slip a little.
        if stroke != .waiting, stroke != .moving || distance > 8 { tappable = false }
        let delta = CGPoint(x: center.x - last.x, y: center.y - last.y)
        let elapsed = max(0.001, time - lastTime)
        velocity = CGPoint(x: velocity.x * 0.4 + delta.x / elapsed * 0.6, y: velocity.y * 0.4 + delta.y / elapsed * 0.6)
        switch stroke {
        case .moving, .dragging:
            let gain = Self.gain(hypot(velocity.x, velocity.y))
            act?(.move(CGPoint(x: delta.x * gain, y: delta.y * gain)))
        case .scrolling: act?(.scroll(delta))
        case .zooming: if lastSpan > 0 { act?(.zoom(spread / lastSpan)) }
        case .none, .waiting, .spent: break
        }
        (last, lastSpan, lastTime) = (center, spread, time)
    }

    /// Slow fingers are exact and quick ones cross the screen, as on a laptop.
    private static func gain(_ speed: CGFloat) -> CGFloat { min(2.8, 0.7 + speed / 650) }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard touches.contains(where: fingers.contains), let time = touches.first?.timestamp else { return }
        fingers.removeAll(where: touches.contains)
        if stroke == .scrolling {
            // Fingers rarely lift together, so the first one ends the scroll.
            act?(.scrollEnd(time - lastTime < 0.06 ? velocity : .zero))
            stroke = .spent
        }
        guard fingers.isEmpty else { settle(time); return }
        hold?.invalidate()
        if stroke == .dragging { act?(.drag(false)) }
        if tappable, time - landed < 0.3, most < 3 { act?(.click(secondary: most == 2)) }
        stroke = .none
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        if touches.contains(where: fingers.contains) { cancel() }
    }

    func cancel() {
        hold?.invalidate()
        if stroke == .dragging { act?(.drag(false)) }
        if stroke == .scrolling { act?(.scrollEnd(.zero)) }
        fingers = []
        stroke = .none
    }
}
