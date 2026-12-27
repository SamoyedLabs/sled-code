import CoreVideo
import Foundation

/// Chooses how blurry each picture is (its H.264 QP: 20 looks perfect, 51 is the worst), so that it suits the link.
/// The numbers come from measuring text, photos and film with Apple's encoder.
struct DesktopBlur {
    static let best = 20, worst = 51

    private struct Tile {
        /// In bytes, at QP 30.
        var cost = 0.0
        /// What it was last sent with. A blurrier picture leaves a tile that did not change as it is.
        var qp = worst
        var changed = true
    }

    /// Up to this blur, pictures keep the full rate. `slow` is where one may take a tenth of a second.
    var full = 28, slow = 36
    private var tiles = [Tile]()
    private var share = 0.0
    /// What the changed tiles cost at QP 30, and the others by the blur they have now.
    private var fresh = 0.0, still = [Double](repeating: 0, count: worst + 1)
    /// What is on screen is new, or moved a little since the last picture, or too far for the encoder to find it there.
    private enum Change { case new, near, far }
    /// How real sizes compare with those costs.
    private var scales: [Change: Double] = [.new: 1, .near: 0.5, .far: 1]
    private var moved: TimeInterval = 0, sharpened: TimeInterval = 0

    /// Whether every part has been sent as sharp as it gets.
    var sharp: Bool { !tiles.isEmpty && tiles.allSatisfy { $0.qp <= Self.best } }

    /// Finds what changed since the last picture. Without one, everything did.
    mutating func look(at new: CVPixelBuffer, since old: CVPixelBuffer?) {
        let width = CVPixelBufferGetWidth(new), height = CVPixelBufferGetHeight(new)
        let columns = (width + 63) / 64, rows = (height + 31) / 32
        if tiles.count != columns * rows { tiles = Array(repeating: Tile(), count: columns * rows) }
        let old = old.flatMap { CVPixelBufferGetWidth($0) == width && CVPixelBufferGetHeight($0) == height ? $0 : nil }
        CVPixelBufferLockBaseAddress(new, .readOnly)
        if let old { CVPixelBufferLockBaseAddress(old, .readOnly) }
        defer {
            if let old { CVPixelBufferUnlockBaseAddress(old, .readOnly) }
            CVPixelBufferUnlockBaseAddress(new, .readOnly)
        }
        fresh = 0
        still = Array(repeating: 0, count: Self.worst + 1)
        share = 1
        guard let a = CVPixelBufferGetBaseAddressOfPlane(new, 0)?.assumingMemoryBound(to: UInt8.self) else { return }
        let b = old.flatMap { CVPixelBufferGetBaseAddressOfPlane($0, 0) }?.assumingMemoryBound(to: UInt8.self)
        let rowA = CVPixelBufferGetBytesPerRowOfPlane(new, 0), rowB = old.map { CVPixelBufferGetBytesPerRowOfPlane($0, 0) } ?? 0
        var changed = 0
        for index in tiles.indices {
            let x = index % columns * 64, y = index / columns * 32, length = min(64, width - x)
            let lines = stride(from: y, to: min(y + 32, height - 1), by: 4)
            if let b, new === old || lines.allSatisfy({ memcmp(a + $0 * rowA + x, b + $0 * rowB + x, length) == 0 }) {
                tiles[index].changed = false
                still[tiles[index].qp] += tiles[index].cost
                continue
            }
            // Steps in brightness are what costs. A strong one costs hardly more than a clear one.
            var steps = 0
            for line in lines {
                let here = a + line * rowA + x, below = here + rowA
                for at in 0..<(length - 1) {
                    let value = Int32(here[at])
                    steps &+= Int(min(32, abs(value &- Int32(here[at &+ 1])) &+ abs(value &- Int32(below[at]))))
                }
            }
            tiles[index].changed = true
            tiles[index].cost = Double(steps) * 0.044
            fresh += tiles[index].cost
            changed += 1
        }
        share = Double(changed) / Double(max(1, tiles.count))
    }

    private static func size(_ qp: Int) -> Double {
        let x = Double(qp - 30)
        return exp2(-0.11 * x - 0.0013 * x * x)
    }

    /// A better QP sharpens the tiles that did not change as well. This is what they then cost.
    private func rest(_ qp: Int) -> Double {
        guard qp < Self.worst else { return 0 }
        return (qp + 1...Self.worst).reduce(0) { $0 + still[$1] * (1 - exp2(Double(qp - $1) / 8)) } * Self.size(qp)
    }

    /// How long a picture may take on its way.
    private func patience(_ qp: Int, fps: Int) -> TimeInterval {
        let frame = 1 / Double(max(1, fps))
        if qp <= full { return frame }
        return qp >= slow ? 0.1 * exp2(Double(qp - slow) / 6) : frame * pow(0.1 / frame, Double(qp - full) / Double(slow - full))
    }

    private func change(_ now: TimeInterval) -> Change {
        share <= 0.1 || now - moved > 0.7 ? .new : now - moved > 0.085 ? .far : .near
    }

    func choose(bytesPerSecond: Double, fps: Int, roundTrip: TimeInterval, now: TimeInterval) -> Int {
        let change = change(now), changes = fresh * scales[change, default: 1] / bytesPerSecond
        // A scrolled page costs two to three times as much once it moved about 100 pixels, and then takes so long
        // that it does so again. If quick pictures can last, one that is blurrier still gets there.
        let quick = 0.07, lasting = fresh * scales[.near, default: 1] * Self.size(48) / bytesPerSecond <= quick
        let most = change != .new && lasting ? quick : .infinity
        // Whoever types or clicks waits for this step to pass, so it is short next to the wait they have anyway.
        let step = max(0.06, roundTrip / 4)
        // While something changes, sharpening the rest gets a third of the link.
        let spare = share == 0 ? step : min(step, (now - sharpened) * 0.3)
        let found = (Self.best...Self.worst).first {
            changes * Self.size($0) <= min(most, patience($0, fps: fps))
                && rest($0) * scales[.new, default: 1] / bytesPerSecond <= spare
        } ?? Self.worst
        guard share == 0, let blurriest = still.lastIndex(where: { $0 > 0 }) else { return found }
        return max(Self.best, min(found, blurriest - 2))
    }

    mutating func encoded(bytes: Int, qp: Int, now: TimeInterval) {
        let change = change(now), scale = scales[change, default: 1]
        let more = rest(qp), expected = fresh * Self.size(qp) * scale + more * scales[.new, default: 1]
        if expected > 2000 {
            let next = Double(bytes) / expected * scale
            scales[change] = min(2.5, max(change == .new ? 0.4 : 0.02, scale + (next - scale) * (next > scale ? 0.7 : 0.3)))
        }
        if change == .new { (scales[.near], scales[.far]) = (0.5, 1) }
        if share > 0.1 { moved = now }
        if more > 500 { sharpened = now }
        for index in tiles.indices { tiles[index].qp = tiles[index].changed ? qp : min(qp, tiles[index].qp) }
    }
}
