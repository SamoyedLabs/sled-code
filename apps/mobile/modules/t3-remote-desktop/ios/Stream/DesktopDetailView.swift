import UIKit
import LiveKitWebRTC

// The ordered detail stream carries six big-endian UInt16 fields followed by
// one PNG. A header without an image erases a cell, zero dimensions erase all.
@MainActor
final class DesktopDetailView: UIView, LKRTCDataChannelDelegate {
    private var cells: [Int: CALayer] = [:]
    private var extent = CGSize.zero
    private var pipe: LKRTCDataChannel?

    func bind(_ pc: LKRTCPeerConnection) {
        isUserInteractionEnabled = false
        let cfg = LKRTCDataChannelConfiguration()
        cfg.isNegotiated = true
        cfg.channelId = 2
        cfg.isOrdered = true
        pipe = pc.dataChannel(forLabel: "sled-detail-v1", configuration: cfg)
        pipe?.delegate = self
    }

    func close() {
        pipe?.delegate = nil
        pipe?.close()
        pipe = nil
        clear()
        removeFromSuperview()
    }

    func clear() {
        for cell in cells.values { cell.removeFromSuperlayer() }
        cells.removeAll()
        extent = .zero
    }

    nonisolated func dataChannelDidChangeState(_ dataChannel: LKRTCDataChannel) {
        let id = ObjectIdentifier(dataChannel)
        DispatchQueue.main.async { [weak self] in
            guard let self, let pipe, ObjectIdentifier(pipe) == id else { return }
            if pipe.readyState == .closed { clear() }
        }
    }

    nonisolated func dataChannel(_ dataChannel: LKRTCDataChannel, didReceiveMessageWith buffer: LKRTCDataBuffer) {
        guard buffer.isBinary, (12...49152).contains(buffer.data.count) else { return }
        let bytes = buffer.data
        let id = ObjectIdentifier(dataChannel)
        DispatchQueue.main.async { [weak self] in
            guard let self, let pipe, ObjectIdentifier(pipe) == id else { return }
            apply(bytes)
        }
    }

    private func apply(_ data: Data) {
        func word(_ i: Int) -> Int { Int(data[i]) * 256 + Int(data[i + 1]) }
        let w = word(0), h = word(2), x = word(4), y = word(6), width = word(8), height = word(10)
        if w == 0 && h == 0 { clear(); return }
        guard w <= 4096, h <= 4096, w * h <= 9_000_000, x < w, y < h, x % 128 == 0, y % 128 == 0,
              width == min(128, w-x), height == min(128, h-y) else { return }
        let size = CGSize(width: w, height: h)
        if size != extent { clear(); extent = size }
        let key = y * 4096 + x
        cells.removeValue(forKey: key)?.removeFromSuperlayer()
        guard data.count >= 36, data[12..<20].elementsEqual([137,80,78,71,13,10,26,10]),
              word(28) == 0, word(30) == width, word(32) == 0, word(34) == height,
              let image = UIImage(data: data.dropFirst(12))?.cgImage,
              image.width == width, image.height == height else { return }
        let cell = CALayer()
        cell.contents = image
        cell.frame = rect(x: x, y: y)
        layer.addSublayer(cell)
        cells[key] = cell
    }

    private func rect(x: Int, y: Int) -> CGRect {
        let sx = bounds.width / extent.width, sy = bounds.height / extent.height
        return CGRect(x: CGFloat(x)*sx, y: CGFloat(y)*sy,
                      width: min(128, extent.width-CGFloat(x))*sx, height: min(128, extent.height-CGFloat(y))*sy)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for (key, cell) in cells { cell.frame = rect(x: key % 4096, y: key / 4096) }
        CATransaction.commit()
    }
}
