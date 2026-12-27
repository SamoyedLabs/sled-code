import UIKit
import LiveKitWebRTC

private struct Exchange: Decodable {
    struct Answer: Decodable {
        let sessionId, clientNonce, hostFingerprint, answer: String
    }
    let action: String
    let audio: Bool?
    let trackpad: Bool?
    let photos: Bool?
    let receive: Bool?
    let hint: String?
    /// Names the computer whose last picture to show and replace.
    let computer: String?
    let shown: Bool?
    /// The computer's own names for its keys, and its own shortcuts.
    let windows: Bool?
    let pin: String?
    /// How many milliseconds the computer took to answer just now.
    let trip: Double?
    let connectivity: T3IceConfiguration?
    let answer: Answer?
}

private func certificatePin(_ sdp: String) -> String? {
    let lines = sdp.components(separatedBy: .newlines)
        .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
        .filter { $0.hasPrefix("a=fingerprint:") }
    let prefix = "a=fingerprint:sha-256 "
    guard let line = lines.first, line.hasPrefix(prefix), lines.allSatisfy({ $0 == line }) else { return nil }
    let parts = line.dropFirst(prefix.count).split(separator: ":", omittingEmptySubsequences: false)
    let bytes = parts.compactMap { $0.count == 2 ? UInt8($0, radix: 16) : nil }
    guard parts.count == 32, bytes.count == 32 else { return nil }
    return Data(bytes).base64EncodedString().replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}

// Used by the Expo view and Nitro UI. Only signaling and lifecycle events cross into JS.
public final class SledDesktopSurface: UIView, LKRTCDataChannelDelegate, UIKeyInput,
    UIPencilInteractionDelegate {
    public var onState: ((String) -> Void)?
    private static let factory: LKRTCPeerConnectionFactory = {
        _ = LKRTCInitializeSSL()
        let factory = LKRTCPeerConnectionFactory(audioDeviceModuleType: .audioEngine, bypassVoiceProcessing: true,
            encoderFactory: LKRTCDefaultVideoEncoderFactory(), decoderFactory: LKRTCDefaultVideoDecoderFactory(),
            audioProcessingModule: nil)
        _ = factory.audioDeviceModule.setEngineAvailability(
            LKRTCAudioEngineAvailability(isInputAvailable: false, isOutputAvailable: true))
        return factory
    }()
    private var peer: NativePeer?
    private var pin: String?
    private var nonce = ""
    private var session: String?
    private var input: LKRTCDataChannel?
    private var renderer: DesktopVideoView?
    private var track: LKRTCVideoTrack?
    private var pending: ((String?) -> Void)?
    private let details = DesktopDetailView()
    private var files: DesktopFileChannel?
    private var delay: DesktopDelayReport?
    private let picker = DesktopFilePicker()
    private var zoom: CGFloat = 1
    private var offset = CGPoint.zero
    private var pinchAnchor = CGPoint.zero
    private var trackpad = false
    private var windows = false
    private let stage = UIView()
    private let poster = DesktopPoster()
    private var computer: String?
    private let pad = DesktopTrackpad()
    private let hint = UILabel()
    private let keys = DesktopKeys()
    private let arrow = DesktopArrow()
    private var zoomKey: UIButton?
    private var keyboardKey: UIButton?
    /// How much of the picture the keyboard and its keys cover.
    private var covered: CGFloat = 0
    private var pointer = CGPoint(x: 0.5, y: 0.5)
    private var picture = CGSize.zero
    private var dragging = false
    private var connected = false
    private var interrupted = false
    private var keyboardShown = false
    private var transfer: (id: String, receive: Bool, count: Int, done: ((Bool) -> Void)?)?
    private let hiddenKeyboard = UIView(frame: .zero)
    /// Waiting for the next key or click.
    private var held: Set<Modifier> = []
    /// Down on the computer.
    private var pressed: Set<Modifier> = []
    /// Under a finger, so they stay down for as many keys as follow.
    private var fingered: Set<Modifier> = []
    private var latchedBefore: Set<Modifier> = []
    private var modifierKeys: [Modifier: UIButton] = [:]
    private var repeating: (usage: Int, timer: Timer)?
    private var coast: CADisplayLink?
    private var speed = CGPoint.zero
    private var scrolling = false
    private var touchDown = CGPoint.zero

    // Raw values are HID usages.
    private enum Modifier: Int, CaseIterable {
        case control = 224, shift, option, command
        var flag: Int {
            switch self {
            case .shift: return 1 << 17
            case .control: return 1 << 18
            case .option: return 1 << 19
            case .command: return 1 << 20
            }
        }
        func title(windows: Bool) -> String {
            switch self {
            case .control: return "ctrl"
            case .shift: return "shift"
            case .option: return windows ? "alt" : "opt"
            case .command: return windows ? "win" : "⌘"
            }
        }
    }

    // US keys in HID order, from usage 4.
    private static let plain = Array("abcdefghijklmnopqrstuvwxyz1234567890\n\u{1b}\u{8}\t -=[]\\\0;'`,./".unicodeScalars)
    private static let shifted = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ!@#$%^&*()\0\0\0\0\0_+{}|\0:\"~<>?".unicodeScalars)

    static func startsStream(_ json: String) -> Bool {
        json.utf8.count < 128 * 1024 &&
            (try? JSONDecoder().decode(Exchange.self, from: Data(json.utf8)))?.action == "offer"
    }

    public override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        stage.clipsToBounds = true
        stage.isMultipleTouchEnabled = true
        arrow.isHidden = true
        stage.addSubview(poster)
        stage.layer.addSublayer(arrow)
        hint.font = .systemFont(ofSize: 14)
        hint.textColor = UIColor(white: 1, alpha: 0.45)
        hint.textAlignment = .center
        hint.numberOfLines = 0
        pad.addSubview(hint)
        pad.layer.cornerCurve = .continuous
        pad.act = { [weak self] in self?.act($0) }
        makeKeys()
        for view in [stage, pad, keys] { addSubview(view) }

        let direct = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
        let mouse = [NSNumber(value: UITouch.TouchType.indirectPointer.rawValue)]
        let absolute = mouse + [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
        func add(_ gesture: UIGestureRecognizer, to view: UIView, _ types: [NSNumber]) {
            gesture.allowedTouchTypes = types
            view.addGestureRecognizer(gesture)
        }
        // Fingers land on the picture or the trackpad. A mouse or Pencil works on the picture through both.
        let secondary = UITapGestureRecognizer(target: self, action: #selector(click(_:)))
        secondary.numberOfTouchesRequired = 2
        let tap = UITapGestureRecognizer(target: self, action: #selector(click(_:)))
        tap.require(toFail: secondary)
        let drag = UIPanGestureRecognizer(target: self, action: #selector(dragPointer(_:)))
        drag.maximumNumberOfTouches = 1
        let pan = UIPanGestureRecognizer(target: self, action: #selector(scroll(_:)))
        pan.minimumNumberOfTouches = 2
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinch(_:)))
        for gesture in [secondary, tap, drag, pan, pinch] { add(gesture, to: stage, direct) }
        let mouseSecondary = UITapGestureRecognizer(target: self, action: #selector(click(_:)))
        mouseSecondary.buttonMaskRequired = .secondary
        add(UITapGestureRecognizer(target: self, action: #selector(click(_:))), to: self, absolute)
        add(mouseSecondary, to: self, mouse)
        add(UIPanGestureRecognizer(target: self, action: #selector(dragPointer(_:))), to: self, absolute)
        for kind in [UIScrollTypeMask.continuous, .discrete] {
            let wheel = UIPanGestureRecognizer(target: self, action: #selector(scroll(_:)))
            wheel.allowedScrollTypesMask = kind
            add(wheel, to: self, [])
        }
        addGestureRecognizer(UIHoverGestureRecognizer(target: self, action: #selector(hoverPointer(_:))))
        let pencilTap = UIPencilInteraction()
        pencilTap.delegate = self
        addInteraction(pencilTap)
        clipsToBounds = true
        isMultipleTouchEnabled = true
        keyboardLayoutGuide.usesBottomSafeArea = false
        // Lays this view out again whenever the keyboard moves.
        let edge = UIView()
        edge.isHidden = true
        edge.translatesAutoresizingMaskIntoConstraints = false
        addSubview(edge)
        edge.topAnchor.constraint(equalTo: keyboardLayoutGuide.topAnchor).isActive = true
        NotificationCenter.default.addObserver(self, selector: #selector(releaseInput),
                                                name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(background),
                                                name: UIApplication.didEnterBackgroundNotification, object: nil)
    }
    required init?(coder: NSCoder) { nil }

    @objc private func background() { leave("paused") }

    private func leave(_ state: String) {
        guard peer != nil else { return }
        close()
        onState?(state)
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { leave("stopRequested") }
    }

    public func request(_ json: String, completion: @escaping (String?) -> Void) {
        guard json.utf8.count < 128 * 1024,
              let command = try? JSONDecoder().decode(Exchange.self, from: Data(json.utf8)) else {
            completion(nil)
            return
        }
        if command.action == "close" { close(); completion("{}"); return }
        if command.action == "keyboard" {
            guard connected, !interrupted else { completion(nil); return }
            if command.shown != keyboardShown { toggleKeyboard() }
            completion("{}")
            return
        }
        switch command.action {
        case "fit":
            guard connected, !interrupted else { completion(nil); return }
            func points(_ size: CGFloat) -> Int { min(7680, max(200, Int(size))) }
            let size = phone ? Self.phoneDesktop : bounds.size
            send(["resize": ["width": points(size.width), "height": points(size.height)]])
            completion("{}")
            return
        case "computer":
            showComputer(command.computer)
            completion("{}")
            return
        case "path":
            if connected, !interrupted { reportPath() }
            completion("{}")
            return
        case "trackpad":
            setTrackpad(command.trackpad == true)
            completion("{}")
            return
        case "clipboard":
            clipboard(receive: command.receive == true) { completion(#"{"result":"\#($0 ? "done" : "failed")"}"#) }
            return
        case "sendFile": sendFile(photos: command.photos == true, completion: completion); return
        case "receiveFile": receiveFile(completion); return
        default: break
        }
        guard pending == nil else { completion(nil); return }
        pending = completion
        switch command.action {
        case "offer":
            guard peer == nil, let host = command.pin else { fail(); return }
            do {
                let connection = NativePeer(factory: Self.factory, queue: .main,
                    servers: try command.connectivity?.validatedServers() ?? [],
                    relayOnly: command.connectivity?.relayOnly ?? false)
                let urls = command.connectivity?.iceServers.flatMap(\.urls) ?? []
                connection.neededCandidate = urls.contains { $0.hasPrefix("turn") } ? "relay" : urls.isEmpty ? "host" : "srflx"
                connection.patience = 1 + 2 * (command.trip ?? 0) / 1000
                peer = connection
                pin = host
                nonce = UUID().uuidString.lowercased()
                connection.onFailure = { [weak self] _ in self?.fail() }
                connection.onConnectionLost = { [weak self] in
                    guard let self else { return }
                    self.interrupted = true
                    self.details.clear()
                    self.finishClipboard(false)
                    self.settle()
                    self.onState?("needsRestart")
                }
                connection.onConnectionRestored = { [weak self] in
                    guard let self else { return }
                    self.interrupted = false
                    guard self.connected else { self.checkReady(); return }
                    self.onState?("recovered")
                    self.reportPath()
                }
                let config = LKRTCDataChannelConfiguration()
                config.isNegotiated = true
                config.channelId = 0
                config.isOrdered = true
                let receive = LKRTCRtpTransceiverInit()
                receive.direction = .recvOnly
                guard let pc = connection.connection,
                      let video = pc.addTransceiver(of: .video, init: receive),
                      command.audio != true || pc.addTransceiver(of: .audio, init: receive) != nil,
                      let channel = pc.dataChannel(forLabel: "sled-input-v1", configuration: config)
                else { fail(); return }
                // DesktopVideoView only draws decoder pixel buffers, which software codecs don't produce.
                let codecs = Self.factory.rtpReceiverCapabilities(forKind: kLKRTCMediaStreamTrackKindVideo).codecs
                do { try video.setCodecPreferences(codecs.filter { ["H264", "rtx", "flexfec-03"].contains($0.name) }, error: ()) }
                catch { fail(); return }
                details.bind(pc)
                files = DesktopFileChannel(pc)
                delay = DesktopDelayReport(pc)
                setTrackpad(command.trackpad == true)
                windows = command.windows == true
                for (modifier, key) in modifierKeys { key.setTitle(modifier.title(windows: windows), for: .normal) }
                hint.text = command.hint
                pointer = CGPoint(x: 0.5, y: 0.5)
                input = channel
                channel.delegate = self
                connection.offer(stereo: true) { [weak self] offer in
                    guard let self, let local = certificatePin(offer.sdp) else { self?.fail(); return }
                    let screen = self.window?.screen ?? UIScreen.main
                    let area = self.bounds.inset(by: self.sides)
                    // A phone gets the same wide desktop whichever way it is held, twice as sharp as it
                    // looks there, so that zooming in shows more.
                    let screenSize = self.phone ? Self.phoneDesktop : area.isEmpty ? screen.bounds.size : area.size
                    let scale = self.phone ? 2 : screen.nativeScale
                    func pixels(_ points: CGFloat) -> Int { min(7680, max(320, Int(points * scale) & ~1)) }
                    self.finish(["transport": "rtp-v1", "details": true, "files": self.files != nil, "offer": offer.sdp, "clientNonce": self.nonce,
                        "clientFingerprint": local, "hostFingerprint": host,
                        "display": ["width": pixels(screenSize.width), "height": pixels(screenSize.height),
                                    "refreshHz": min(120, max(24, screen.maximumFramesPerSecond))]])
                }
            } catch { fail() }
        case "restart":
            guard let peer, let session, let config = command.connectivity,
                  let servers = try? config.validatedServers() else { fail(); return }
            peer.patience = 1 + 2 * (command.trip ?? 0) / 1000
            peer.restart(servers: servers, relayOnly: config.relayOnly, stereo: true) { [weak self] offer in
                self?.finish(["sessionId": session, "offer": offer.sdp])
            }
        case "answer":
            guard let peer, let answer = command.answer, let pin,
                  answer.hostFingerprint == pin, certificatePin(answer.answer) == pin,
                  answer.clientNonce == nonce, session == nil || session == answer.sessionId
            else { fail(); return }
            session = answer.sessionId
            peer.accept(LKRTCSessionDescription(type: .answer, sdp: answer.answer)) { [weak self, weak peer] in
                guard let self, let peer, self.peer === peer,
                      let remote = peer.connection.remoteDescription, certificatePin(remote.sdp) == pin,
                      let video = peer.connection.receivers.compactMap({ $0.track as? LKRTCVideoTrack }).first
                else { self?.fail(); return }
                if self.track == nil {
                    let view = DesktopVideoView(bt709: answer.answer.contains("a=x-sled-matrix:bt709")) { [weak self, weak peer] size in
                        guard let self, let peer, self.peer === peer, size.width > 0, size.height > 0 else { return }
                        self.picture = size
                        self.setNeedsLayout()
                        self.checkReady()
                    }
                    view.sink.delay = self.delay
                    view.isUserInteractionEnabled = false
                    view.translatesAutoresizingMaskIntoConstraints = false
                    self.stage.insertSubview(view, at: 0)
                    self.stage.insertSubview(self.details, at: 1)
                    NSLayoutConstraint.activate([
                        view.leadingAnchor.constraint(equalTo: self.stage.leadingAnchor),
                        view.trailingAnchor.constraint(equalTo: self.stage.trailingAnchor),
                        view.topAnchor.constraint(equalTo: self.stage.topAnchor),
                        view.bottomAnchor.constraint(equalTo: self.stage.bottomAnchor)
                    ])
                    self.renderer = view
                    self.track = video
                    video.add(view.sink)
                }
                self.finish([:])
            }
        default: fail()
        }
    }

    private func showComputer(_ name: String?) {
        computer = name
        poster.image = nil
        guard let name else { return }
        Task { @MainActor [weak self] in
            guard let data = await DesktopPreview.load(name), let self, self.computer == name, self.poster.image == nil
            else { return }
            self.poster.image = UIImage(data: data)
        }
    }

    private func setTrackpad(_ on: Bool) {
        if on != trackpad { pad.cancel() }
        trackpad = on
        setNeedsLayout()
    }

    private func sendFile(photos: Bool, completion: @escaping (String?) -> Void) {
        guard connected, !interrupted, let files else { completion(nil); return }
        picker.pick(photos: photos, from: self) { url in
            guard let url else { completion(#"{"result":"cancelled"}"#); return }
            files.send(url) { result, _ in
                try? FileManager.default.removeItem(at: url)
                DispatchQueue.main.async { completion(#"{"result":"\#(result)"}"#) }
            }
        }
    }

    private func receiveFile(_ completion: @escaping (String?) -> Void) {
        guard connected, !interrupted, let files else { completion(nil); return }
        files.receive { [weak self] result, url in
            DispatchQueue.main.async {
                if let url {
                    if let self, self.window != nil { self.picker.share(url, from: self) }
                    else { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
                }
                completion(#"{"result":"\#(result)"}"#)
            }
        }
    }

    private func finish(_ value: [String: Any]) {
        let done = pending
        pending = nil
        done?((try? JSONSerialization.data(withJSONObject: value)).flatMap { String(data: $0, encoding: .utf8) })
    }

    private func reportPath() {
        peer?.selectedPath { [weak self] stats in
            guard let stats else { return }
            let path = stats["localCandidateType"] == "relay" || stats["remoteCandidateType"] == "relay" ? "relayed" : "direct"
            self?.onState?([path, stats["trip"]].compactMap { $0 }.joined(separator: ":"))
        }
    }

    nonisolated public func dataChannelDidChangeState(_ dataChannel: LKRTCDataChannel) {
        let id = ObjectIdentifier(dataChannel)
        DispatchQueue.main.async { [weak self] in
            guard let self, let channel = self.input, ObjectIdentifier(channel) == id else { return }
            if channel.readyState == .closed { self.fail() }
            else { self.checkReady() }
        }
    }

    private func clipboard(receive: Bool, done: ((Bool) -> Void)? = nil) {
        guard transfer == nil, connected, !interrupted, let input, input.readyState == .open else { done?(false); return }
        let id = UUID().uuidString.prefix(8).lowercased()
        let board = UIPasteboard.general
        transfer = (id, receive, board.changeCount, done)
        var body = "get"
        if !receive {
            guard let text = board.string, (1...8192).contains(text.utf8.count), !text.utf8.contains(0) else {
                finishClipboard(false)
                return
            }
            body = "put:" + text
        }
        let bytes = Data("clip:\(id):\(body)".utf8)
        guard input.bufferedAmount < 65536, input.sendData(LKRTCDataBuffer(data: bytes, isBinary: false)) else {
            finishClipboard(false)
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            if self?.transfer?.id == id { self?.finishClipboard(false) }
        }
    }

    private func finishClipboard(_ success: Bool) {
        guard let finished = transfer else { return }
        transfer = nil
        finished.done?(success)
    }

    nonisolated public func dataChannel(_ dataChannel: LKRTCDataChannel, didReceiveMessageWith buffer: LKRTCDataBuffer) {
        guard !buffer.isBinary, buffer.data.count <= 8211 else { return }
        let id = ObjectIdentifier(dataChannel)
        let bytes = buffer.data
        DispatchQueue.main.async { [weak self] in
            guard let self, let input, ObjectIdentifier(input) == id, let transfer, connected,
                  !interrupted, bytes.starts(with: "clip:\(transfer.id):".utf8) else { return }
            let body = bytes.dropFirst(14)
            if !transfer.receive { finishClipboard(body == Data("ok".utf8)); return }
            guard UIApplication.shared.applicationState == .active, window != nil,
                  body.starts(with: "data:".utf8), body.count > 5, !body.contains(0),
                  let text = String(data: body.dropFirst(5), encoding: .utf8),
                  UIPasteboard.general.changeCount == transfer.count else { finishClipboard(false); return }
            UIPasteboard.general.setItems([["public.utf8-plain-text": text]], options: [.localOnly: true])
            finishClipboard(true)
        }
    }

    private func checkReady() {
        guard !connected, !interrupted, picture.width > 0, input?.readyState == .open else { return }
        connected = true
        UIView.animate(withDuration: 0.35, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
            self.poster.alpha = 0
            self.setNeedsLayout()
            self.layoutIfNeeded()
        }
        UIApplication.shared.isIdleTimerDisabled = true
        onState?("connected")
        reportPath()
        becomeFirstResponder()
    }

    private func fail() {
        close()
        onState?("closed")
    }

    public func close() {
        let done = pending
        pending = nil
        if let renderer {
            track?.remove(renderer.sink)
            if connected, let computer, let last = renderer.sink.last {
                DesktopPreview.save(last, of: computer) { [weak self] image in
                    if let self, self.computer == computer { self.poster.image = image }
                }
            }
            renderer.removeFromSuperview()
        }
        settle()
        details.close()
        files?.close()
        files = nil
        delay = nil
        zoom = 1
        offset = .zero
        if connected { UIApplication.shared.isIdleTimerDisabled = false }
        connected = false
        interrupted = false
        keyboardShown = false
        transfer?.done?(false)
        transfer = nil
        arrow.isHidden = true
        poster.alpha = 1
        pad.cancel()
        setNeedsLayout()
        resignFirstResponder()
        input?.delegate = nil
        peer?.close()
        peer = nil
        input = nil
        renderer = nil
        track = nil
        session = nil
        pin = nil
        picture = .zero
        done?(nil)
    }

    private func send(_ message: [String: Any]?) {
        guard connected, !interrupted, let input, input.readyState == .open else { return }
        let data = message.flatMap { try? JSONSerialization.data(withJSONObject: $0) } ?? Data("release".utf8)
        if input.bufferedAmount > 65536 || !input.sendData(LKRTCDataBuffer(data: data, isBinary: false)) { fail() }
    }

    /// The desktop a phone asks for, in points.
    private static let phoneDesktop = CGSize(width: 1280, height: 720)
    private var phone: Bool {
        let size = window?.bounds.size ?? UIScreen.main.bounds.size
        return min(size.width, size.height) < 600
    }
    private var sides: UIEdgeInsets {
        UIEdgeInsets(top: 0, left: safeAreaInsets.left, bottom: 0, right: safeAreaInsets.right)
    }

    // A phone held upright is a small laptop: picture, keys, trackpad. The picture and keys never move;
    // the keyboard takes room from the trackpad. Any other shape is all picture.
    public override func layoutSubviews() {
        super.layoutSubviews()
        let split = phone && bounds.height > bounds.width
        let typing = keyboardShown && isFirstResponder
        let floor = min(bounds.maxY, keyboardLayoutGuide.layoutFrame.minY)
        let margin: CGFloat = 8
        for view in [keys, pad] {
            view.isUserInteractionEnabled = connected
            view.alpha = connected ? 1 : 0.4
        }
        keys.rows = split ? 2 : 1
        keys.isHidden = !split && !typing
        pad.isHidden = !split && !trackpad
        pad.layer.borderWidth = split ? 1 : 0
        pad.layer.borderColor = UIColor(white: 1, alpha: 0.08).cgColor
        pad.backgroundColor = !split ? .clear : UIColor(white: dragging ? 0.2 : 0.1, alpha: 1)
        hint.isHidden = !split || hint.text == nil
        if split {
            let shape = picture.width > 0 ? picture.height / picture.width : 9 / 16
            stage.frame = CGRect(x: 0, y: 0, width: bounds.width, height: (bounds.width * min(0.75, shape)).rounded())
            keys.frame = CGRect(x: margin, y: stage.frame.maxY + margin,
                                width: bounds.width - 2 * margin, height: DesktopKeys.height(rows: 2))
            let top = keys.frame.maxY + margin
            pad.frame = CGRect(x: margin, y: top, width: keys.frame.width, height: max(0, floor - margin - top))
            // Follows the screen's own corners until the keyboard covers them.
            if #available(iOS 26, *) {
                let low: UICornerRadius = typing ? .fixed(14) : .containerConcentric(minimum: 14)
                pad.cornerConfiguration = .corners(topLeftRadius: .fixed(14), topRightRadius: .fixed(14),
                                                   bottomLeftRadius: low, bottomRightRadius: low)
            } else { pad.layer.cornerRadius = 14 }
            hint.frame = pad.bounds.insetBy(dx: 24, dy: 12)
            covered = 0
        } else {
            stage.frame = bounds.inset(by: sides)
            let width = min(900, stage.frame.width - 2 * margin)
            let height = DesktopKeys.height(rows: 1)
            keys.frame = CGRect(x: stage.frame.midX - width / 2, y: floor - margin - height, width: width, height: height)
            covered = typing ? stage.frame.maxY - keys.frame.minY + margin : 0
            pad.frame = CGRect(x: stage.frame.minX, y: stage.frame.minY, width: stage.frame.width,
                               height: max(0, stage.frame.height - covered))
        }
        poster.frame = stage.bounds
        stage.layoutIfNeeded()
        followPointer()
    }

    // The zoomed renderer's frame feeds frameRect, so pointers and lossless tiles follow it.
    private func applyZoom() {
        guard let renderer else { return }
        let view = renderer.bounds.size
        // The picture's black bars don't count, so it stays centered until it is larger than the screen.
        let fit = picture.width > 0 ? min(view.width / picture.width, view.height / picture.height) * zoom : 0
        let limit = CGPoint(x: max(0, picture.width * fit - view.width) / 2,
                            y: max(0, picture.height * fit - view.height) / 2)
        // Whatever the keyboard covers can be moved out from under it.
        let up = min(0, (view.height - picture.height * fit) / 2 - covered)
        offset = CGPoint(x: min(limit.x, max(-limit.x, offset.x)), y: min(limit.y, max(up, offset.y)))
        renderer.transform = CGAffineTransform(translationX: offset.x, y: offset.y).scaledBy(x: zoom, y: zoom)
        details.frame = frameRect
        placeArrow()
        if let zoomKey {
            DesktopKeys.show(zoomKey, on: zoom > 1)
            DesktopKeys.show(zoomKey, symbol: zoom > 1 ? "minus.magnifyingglass" : "plus.magnifyingglass")
        }
    }

    private func setZoom(_ value: CGFloat, around point: CGPoint) {
        guard let renderer else { return }
        let next = min(6, max(1, value)), center = renderer.center
        offset = CGPoint(x: point.x - center.x - (point.x - center.x - offset.x) / zoom * next,
                         y: point.y - center.y - (point.y - center.y - offset.y) / zoom * next)
        zoom = next
        applyZoom()
    }

    private var spot: CGPoint {
        let rect = frameRect
        return CGPoint(x: rect.minX + pointer.x * rect.width, y: rect.minY + pointer.y * rect.height)
    }

    // The computer's own pointer is a few points tall on a phone and arrives with the picture.
    private func placeArrow() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        arrow.position = spot
        CATransaction.commit()
    }

    @objc private func pinch(_ gesture: UIPinchGestureRecognizer) {
        guard connected, renderer != nil else { return }
        let finger = gesture.location(in: stage)
        switch gesture.state {
        case .began: pinchAnchor = finger
        case .changed where gesture.numberOfTouches > 1:
            offset.x += finger.x - pinchAnchor.x
            offset.y += finger.y - pinchAnchor.y
            pinchAnchor = finger
            setZoom(zoom * gesture.scale, around: finger)
            gesture.scale = 1
        case .ended, .cancelled:
            if zoom < 1.05 { zoom = 1 }
            applyZoom()
        default: break
        }
    }

    // The pointer can leave the zoomed or uncovered part of the picture. Keep it in view.
    private func followPointer() {
        guard let renderer else { return }
        let size = CGSize(width: renderer.bounds.width, height: max(1, renderer.bounds.height - covered))
        let area = CGRect(origin: .zero, size: size).insetBy(dx: size.width / 6, dy: size.height / 6)
        let spot = spot
        offset.x += max(0, area.minX - spot.x) - max(0, spot.x - area.maxX)
        offset.y += max(0, area.minY - spot.y) - max(0, spot.y - area.maxY)
        applyZoom()
    }

    public func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        guard connected, UIPencilInteraction.preferredTapAction != .ignore else { return }
        for action in ["rightDown", "rightUp"] { send(["pointer":["_0":action, "x":pointer.x, "y":pointer.y]]) }
    }

    @objc private func hoverPointer(_ gesture: UIHoverGestureRecognizer) {
        guard let p = normalized(gesture.location(in: stage)) else { return }
        pointer = p
        send(["pointer":["_0":"move", "x":p.x, "y":p.y]])
    }

    private var frameRect: CGRect {
        guard picture.width > 0, let bounds = renderer?.frame else { return .zero }
        let scale = min(bounds.width / picture.width, bounds.height / picture.height)
        let width = picture.width * scale, height = picture.height * scale
        return CGRect(x: bounds.midX - width/2, y: bounds.midY - height/2, width: width, height: height)
    }

    private func normalized(_ point: CGPoint) -> CGPoint? {
        let rect = frameRect
        guard !rect.isEmpty, dragging || rect.contains(point) else { return nil }
        return CGPoint(x: min(1, max(0, (point.x-rect.minX)/rect.width)),
                       y: min(1, max(0, (point.y-rect.minY)/rect.height)))
    }

    @objc private func scroll(_ gesture: UIPanGestureRecognizer) {
        let wheel = gesture.allowedScrollTypesMask == .discrete
        switch gesture.state {
        case .began:
            // Set once, so a long scroll stays in the pane it started in.
            if let p = normalized(gesture.numberOfTouches > 0 ? touchDown : gesture.location(in: stage)) { pointer = p }
            arrow.isHidden = true
            if wheel { stopCoasting() } else { beginScroll() }
        case .changed, .ended:
            scroll(by: gesture.translation(in: stage))
            gesture.setTranslation(.zero, in: stage)
            if gesture.state == .ended, !wheel { endScroll(gesture.velocity(in: stage)) }
        case .cancelled: endScroll(.zero)
        default: break
        }
    }

    // Macs stretch and settle a page only when they know where a scroll begins and ends.
    private func scrollPhase(_ phase: String) {
        send(["scrollGesture": ["_0": phase, "x": pointer.x, "y": pointer.y]])
    }

    private func beginScroll() {
        stopCoasting()
        scrolling = true
        scrollPhase("began")
    }

    private func endScroll(_ velocity: CGPoint) {
        guard scrolling else { return }
        scrolling = false
        scrollPhase("ended")
        guard connected, hypot(velocity.x, velocity.y) > 150 else { return }
        speed = velocity
        scrollPhase("momentumBegan")
        let link = CADisplayLink(target: self, selector: #selector(glide(_:)))
        link.add(to: .main, forMode: .common)
        coast = link
    }

    private func scroll(by delta: CGPoint) {
        guard delta != .zero, !frameRect.isEmpty else { return }
        send(["scroll":["x":pointer.x, "y":pointer.y, "dx":min(1,max(-1,delta.x/frameRect.width)),
                        "dy":min(1,max(-1,delta.y/frameRect.height))]])
    }

    // The same slowdown as UIScrollView's normal rate.
    @objc private func glide(_ link: CADisplayLink) {
        let time = link.targetTimestamp - link.timestamp
        scroll(by: CGPoint(x: speed.x * time, y: speed.y * time))
        let slower = pow(0.998, time * 1000)
        speed = CGPoint(x: speed.x * slower, y: speed.y * slower)
        if hypot(speed.x, speed.y) < 15 { stopCoasting() }
    }

    private func stopCoasting() {
        guard let coast else { return }
        coast.invalidate()
        self.coast = nil
        scrollPhase("momentumEnded")
    }

    private func settle() {
        stopCoasting()
        stopRepeating()
        (held, pressed, fingered) = ([], [], [])
        showModifiers()
        dragging = false
        scrolling = false
    }

    @objc private func releaseInput() {
        settle()
        send(nil)
    }

    @objc private func click(_ gesture: UITapGestureRecognizer) {
        guard connected, let p = normalized(gesture.location(in: stage)) else { return }
        pointer = p
        arrow.isHidden = true
        click(secondary: gesture.numberOfTouchesRequired == 2 || gesture.buttonMaskRequired == .secondary)
    }

    private func click(secondary: Bool) {
        becomeFirstResponder()
        withModifiers { _ in
            for action in secondary ? ["rightDown", "rightUp"] : ["leftDown", "leftUp"] { sendPointer(action) }
        }
    }

    private func drag(_ on: Bool) {
        guard on != dragging else { return }
        dragging = on
        setNeedsLayout()
        if on {
            becomeFirstResponder()
            _ = pressModifiers()
            sendPointer("leftDown")
        } else {
            sendPointer("leftUp")
            releaseModifiers()
        }
    }

    private func act(_ action: DesktopTrackpad.Action) {
        guard connected else { return }
        switch action {
        case .touch:
            stopCoasting()
            hint.text = nil
            arrow.isHidden = false
            placeArrow()
        case let .move(delta): movePointer(by: delta)
        case let .click(secondary):
            UIImpactFeedbackGenerator(style: .rigid).impactOccurred(intensity: 0.8)
            click(secondary: secondary)
        case let .drag(on):
            UIImpactFeedbackGenerator(style: .rigid).impactOccurred(intensity: on ? 1 : 0.5)
            drag(on)
        case let .scroll(delta):
            if !scrolling { beginScroll() }
            scroll(by: delta)
        case let .scrollEnd(velocity): endScroll(velocity)
        case let .zoom(change): setZoom(zoom * change, around: spot)
        case let .swipe(direction):
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            swipe(direction)
        }
    }

    // A Mac turns the swipe into whatever shortcut its owner has set. Windows has fixed ones.
    private func swipe(_ direction: String) {
        guard windows else { send(["gesture": direction]); return }
        let shortcuts: [String: (Set<Modifier>, Int)] = ["swipeUp": ([.command], 43), "swipeDown": ([.command], 7),
            "swipeLeft": ([.control, .command], 79), "swipeRight": ([.control, .command], 80)]
        guard let (modifiers, usage) = shortcuts[direction] else { return }
        held = modifiers
        withModifiers { flags in
            for down in [true, false] { sendKey(usage, down, flags) }
        }
    }

    private func sendPointer(_ action: String) {
        stopCoasting()
        send(["pointer":["_0":action, "x":pointer.x, "y":pointer.y]])
    }

    private func movePointer(by delta: CGPoint) {
        guard !frameRect.isEmpty else { return }
        pointer.x = min(1, max(0, pointer.x + delta.x / frameRect.width))
        pointer.y = min(1, max(0, pointer.y + delta.y / frameRect.height))
        sendPointer("move")
        followPointer()
    }

    // A pan begins only after the finger has moved, with no translation for that part.
    public override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        if let touch = touches.first { touchDown = touch.location(in: stage) }
        super.touchesBegan(touches, with: event)
    }

    @objc private func dragPointer(_ gesture: UIPanGestureRecognizer) {
        switch gesture.state {
        case .began:
            guard connected, !gesture.buttonMask.contains(.secondary),
                  let p = normalized(touchDown) else { return }
            pointer = p
            arrow.isHidden = true
            drag(true)
        case .changed, .ended: break
        default:
            if dragging { releaseInput() }
            return
        }
        guard dragging, let p = normalized(gesture.location(in: stage)) else { return }
        pointer = p
        if gesture.state == .ended { drag(false) } else { sendPointer("move") }
    }

    public override var canBecomeFirstResponder: Bool { connected }
    public override var inputView: UIView? { keyboardShown ? nil : hiddenKeyboard }
    // Three fingers belong to the trackpad, not to undo and paste.
    public override var editingInteractionConfiguration: UIEditingInteractionConfiguration { .none }
    public var autocapitalizationType: UITextAutocapitalizationType = .none
    public var autocorrectionType: UITextAutocorrectionType = .no
    public var smartDashesType: UITextSmartDashesType = .no
    public var smartQuotesType: UITextSmartQuotesType = .no
    public var smartInsertDeleteType: UITextSmartInsertDeleteType = .no
    public var hasText: Bool { true }

    private func makeKeys() {
        func key(_ usage: Int, title: String? = nil, symbol: String? = nil) {
            keys.add(title: title, symbol: symbol, down: { [weak self] in self?.pressKey(usage) },
                     up: { [weak self] in self?.stopRepeating() })
        }
        key(41, title: "esc")
        key(43, title: "tab")
        for modifier in [Modifier.control, .option, .command, .shift] {
            modifierKeys[modifier] = keys.add(title: modifier.title(windows: false),
                down: { [weak self] in self?.touch(modifier) }, up: { [weak self] in self?.lift(modifier) })
        }
        key(42, symbol: "delete.left")
        zoomKey = keys.add(symbol: "plus.magnifyingglass", down: { [weak self] in self?.toggleZoom() })
        key(80, symbol: "arrow.left")
        key(82, symbol: "arrow.up")
        key(81, symbol: "arrow.down")
        key(79, symbol: "arrow.right")
        key(40, symbol: "return")
        keyboardKey = keys.add(symbol: "keyboard", down: { [weak self] in self?.toggleKeyboard() })
    }

    private func toggleZoom() {
        UIView.animate(withDuration: 0.25) { [self] in
            setZoom(zoom > 1 ? 1 : 2.5, around: spot)
            followPointer()
        }
    }

    // A tap joins a modifier to the next key or click; a finger left on it holds it, as for ⌘-Tab.
    // Tapping it again presses it alone, as the Windows key needs.
    private func touch(_ modifier: Modifier) {
        if held.contains(modifier) { latchedBefore.insert(modifier) } else { latchedBefore.remove(modifier) }
        fingered.insert(modifier)
        held.insert(modifier)
        showModifiers()
    }

    private func lift(_ modifier: Modifier) {
        guard fingered.remove(modifier) != nil else { return }
        if pressed.contains(modifier) { releaseModifiers() }
        else if latchedBefore.contains(modifier) { withModifiers { _ in } }
    }

    private func showModifiers() {
        for (modifier, key) in modifierKeys { DesktopKeys.show(key, on: held.contains(modifier)) }
    }

    private func flags(_ modifiers: Set<Modifier>) -> Int { modifiers.reduce(0) { $0 | $1.flag } }

    private func pressModifiers() -> Int {
        for key in Modifier.allCases where held.contains(key) && !pressed.contains(key) {
            pressed.insert(key)
            sendKey(key.rawValue, true, flags(pressed))
        }
        return flags(pressed)
    }

    private func releaseModifiers() {
        for key in Modifier.allCases.reversed() where pressed.contains(key) && !fingered.contains(key) {
            pressed.remove(key)
            sendKey(key.rawValue, false, flags(pressed))
        }
        held.formIntersection(fingered)
        showModifiers()
    }

    private func withModifiers(_ body: (Int) -> Void) {
        body(pressModifiers())
        releaseModifiers()
    }

    private func sendKey(_ usage: Int, _ down: Bool, _ modifiers: Int) {
        stopCoasting()
        send(["key":["hidUsage":usage, "down":down, "modifiers":modifiers]])
    }

    private func pressKey(_ usage: Int) {
        let press: (Int) -> Void = { [weak self] flags in
            for down in [true, false] { self?.sendKey(usage, down, flags) }
        }
        withModifiers(press)
        startRepeating(usage) { [weak self] in self.map { press($0.flags($0.pressed)) } }
    }

    private func startRepeating(_ usage: Int, _ press: @escaping () -> Void) {
        stopRepeating()
        let timer = Timer(fire: Date(timeIntervalSinceNow: 0.4), interval: 0.04, repeats: true) { _ in press() }
        RunLoop.main.add(timer, forMode: .common)
        repeating = (usage, timer)
    }

    private func stopRepeating() {
        repeating?.timer.invalidate()
        repeating = nil
    }

    @objc private func toggleKeyboard() {
        keyboardShown = !keyboardShown || !isFirstResponder
        if isFirstResponder { reloadInputViews() }
        else { becomeFirstResponder() }
        if let keyboardKey { DesktopKeys.show(keyboardKey, on: keyboardShown) }
        setNeedsLayout()
    }

    public func deleteBackward() { insertText("\u{8}") }

    public func insertText(_ text: String) {
        guard connected, !interrupted, text.utf16.count <= 4096 else { return }
        if !held.isEmpty, text.unicodeScalars.count == 1, let key = text.unicodeScalars.first {
            let shift = Self.shifted.firstIndex(of: key)
            if let index = shift ?? Self.plain.firstIndex(of: key) {
                if shift != nil { held.insert(.shift) }
                withModifiers { flags in
                    for down in [true, false] { sendKey(index + 4, down, flags) }
                }
                return
            }
        }
        fingered = []
        held = []
        releaseModifiers()
        var chunk = ""
        for scalar in text.replacingOccurrences(of: "\r\n", with: "\n").unicodeScalars {
            let value = scalar.value
            guard (8...10).contains(value) || value == 13 || (value >= 32 && !(127...159).contains(value)) else { continue }
            if chunk.utf16.count + scalar.utf16.count > 16 {
                send(["text":["_0":chunk]])
                chunk = ""
            }
            chunk.unicodeScalars.append(value == 13 ? "\n" : scalar)
        }
        if !chunk.isEmpty { send(["text":["_0":chunk]]) }
    }

    private func keys(_ presses: Set<UIPress>, down: Bool) {
        for key in presses.compactMap(\.key) {
            let usage = key.keyCode.rawValue, modifiers = key.modifierFlags.rawValue & 0x1f0000
            sendKey(usage, down, modifiers)
            // iOS reports a held key once. Caps Lock and the modifiers don't repeat.
            if down, usage != 57, usage < 224 {
                startRepeating(usage) { [weak self] in self?.sendKey(usage, true, modifiers) }
            } else if usage == repeating?.usage || usage >= 224 { stopRepeating() }
        }
    }
    // Keeps Sled's own shortcuts, like Command-K, from taking keys meant for the computer.
    public override func target(forAction action: Selector, withSender sender: Any?) -> Any? {
        connected && sender is UIKeyCommand ? nil : super.target(forAction: action, withSender: sender)
    }
    public override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) { keys(presses, down:true) }
    public override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) { keys(presses, down:false) }
    public override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) { releaseInput() }
}

/// A pointer large enough to see on a phone, whose tip is the layer's position.
private final class DesktopArrow: CAShapeLayer {
    override init() {
        super.init()
        let path = CGMutablePath()
        path.addLines(between: [(0, 0), (0, 17), (3.9, 13.4), (6.4, 19.2), (9, 18.1), (6.5, 12.4), (11.9, 12.4)]
            .map { CGPoint(x: $0.0, y: $0.1) })
        path.closeSubpath()
        self.path = path
        fillColor = UIColor.black.cgColor
        strokeColor = UIColor.white.cgColor
        lineWidth = 1.4
        lineJoin = .round
        shadowOpacity = 0.35
        shadowRadius = 1.5
        shadowOffset = CGSize(width: 0, height: 1)
        shadowPath = path
    }
    override init(layer: Any) { super.init(layer: layer) }
    required init?(coder: NSCoder) { nil }
}
