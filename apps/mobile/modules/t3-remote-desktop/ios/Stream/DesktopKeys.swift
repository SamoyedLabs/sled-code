import UIKit

/// The keys a phone's keyboard lacks: two rows under the picture, or one above the keyboard.
final class DesktopKeys: UIView {
    static let height: CGFloat = 44, gap: CGFloat = 6
    var rows = 2 { didSet { if rows != oldValue { setNeedsLayout() } } }
    private var keys: [UIButton] = []

    static func height(rows: Int) -> CGFloat { CGFloat(rows) * (height + gap) - gap }

    @discardableResult
    func add(title: String? = nil, symbol: String? = nil, down: @escaping () -> Void, up: (() -> Void)? = nil) -> UIButton {
        let key = UIButton(type: .custom)
        key.setTitle(title, for: .normal)
        key.titleLabel?.font = .systemFont(ofSize: 16, weight: .medium)
        key.titleLabel?.adjustsFontSizeToFitWidth = true
        key.setPreferredSymbolConfiguration(.init(pointSize: 16, weight: .medium), forImageIn: .normal)
        key.layer.cornerRadius = 11
        key.layer.cornerCurve = .continuous
        key.addAction(UIAction { _ in
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            down()
        }, for: .touchDown)
        key.addAction(UIAction { [weak key] _ in key?.alpha = 0.55 }, for: .touchDown)
        key.addAction(UIAction { [weak key] _ in
            key?.alpha = 1
            up?()
        }, for: [.touchUpInside, .touchUpOutside, .touchCancel])
        Self.show(key, on: false)
        if let symbol { Self.show(key, symbol: symbol) }
        keys.append(key)
        addSubview(key)
        return key
    }

    static func show(_ key: UIButton, symbol: String) { key.setImage(UIImage(systemName: symbol), for: .normal) }

    static func show(_ key: UIButton, on: Bool) {
        key.backgroundColor = on ? .white : UIColor(white: 0.17, alpha: 1)
        key.tintColor = on ? .black : .white
        key.setTitleColor(on ? .black : .white, for: .normal)
        key.isSelected = on
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let columns = (keys.count + rows - 1) / rows
        let width = (bounds.width + Self.gap) / CGFloat(columns)
        for (index, key) in keys.enumerated() {
            key.frame = CGRect(x: CGFloat(index % columns) * width, y: CGFloat(index / columns) * (Self.height + Self.gap),
                               width: width - Self.gap, height: Self.height)
        }
    }
}
