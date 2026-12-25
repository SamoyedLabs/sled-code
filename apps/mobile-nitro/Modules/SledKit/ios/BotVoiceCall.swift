internal import AVFoundation
internal import Foundation
internal import LiveKitWebRTC
internal import NitroModules

/// One audio-only WebRTC call for a bot's GPT live voice, as apps/mobile's T3BotVoicePeer makes it.
/// Used on the main queue; WebRTC's own callbacks hop there first.
final class BotVoiceCall: NSObject, LKRTCPeerConnectionDelegate, LKRTCDataChannelDelegate {
  private static let factory: LKRTCPeerConnectionFactory = {
    _ = LKRTCInitializeSSL()
    return LKRTCPeerConnectionFactory()
  }()
  private static let constraints = LKRTCMediaConstraints(
    mandatoryConstraints: nil, optionalConstraints: nil)
  private static let maxDescriptionBytes = 65_536
  private static let maxEventBytes = 262_144

  let id: String
  private let onState: (String) -> Void
  private let previousAudio:
    (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)
  private let previousCallAudio = LKRTCAudioSessionConfiguration.webRTC()
  private var connection: LKRTCPeerConnection?
  private var microphone: LKRTCAudioTrack?
  private var events: LKRTCDataChannel?
  private var offering: ((Result<String, Error>) -> Void)?
  private var answering: ((Result<Void, Error>) -> Void)?
  private var gatheringDeadline: DispatchWorkItem?
  private var closed = false
  private var currentReply: String?
  private var silencedReply: String?
  private var silenceNextReply = false

  init(id: String, onState: @escaping (String) -> Void) throws {
    self.id = id
    self.onState = onState
    let session = AVAudioSession.sharedInstance()
    previousAudio = (session.category, session.mode, session.categoryOptions)
    super.init()

    let configuration = LKRTCConfiguration()
    configuration.sdpSemantics = .unifiedPlan
    let channelConfiguration = LKRTCDataChannelConfiguration()
    channelConfiguration.isOrdered = true
    let track = Self.factory.audioTrack(
      with: Self.factory.audioSource(with: Self.constraints), trackId: "sled-live-voice")
    guard
      let connection = Self.factory.peerConnection(
        with: configuration, constraints: Self.constraints, delegate: self)
    else { throw RuntimeError("Could not create the audio connection.") }
    self.connection = connection
    guard connection.add(track, streamIds: ["sled-live-voice"]) != nil,
      let channel = connection.dataChannel(
        forLabel: "oai-events", configuration: channelConfiguration)
    else {
      close()
      throw RuntimeError("Could not add the microphone to the call.")
    }
    microphone = track
    events = channel
    channel.delegate = self

    do {
      let options: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetoothHFP]
      // WebRTC applies its own configuration when the call starts, and its default turns input off.
      let callAudio = LKRTCAudioSessionConfiguration()
      callAudio.category = AVAudioSession.Category.playAndRecord.rawValue
      callAudio.mode = AVAudioSession.Mode.voiceChat.rawValue
      callAudio.categoryOptions = options
      LKRTCAudioSessionConfiguration.setWebRTC(callAudio)
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
      try session.setActive(true)
    } catch {
      close()
      throw RuntimeError("Could not start a phone audio session.")
    }
  }

  func offer(_ done: @escaping (Result<String, Error>) -> Void) {
    guard let connection, offering == nil else {
      done(.failure(RuntimeError("The audio connection is busy.")))
      return
    }
    offering = done
    connection.offer(for: Self.constraints) { [weak self] description, _ in
      guard let description else {
        DispatchQueue.main.async { self?.fail() }
        return
      }
      connection.setLocalDescription(description) { error in
        DispatchQueue.main.async {
          guard let self, !self.closed else { return }
          guard error == nil else {
            self.fail()
            return
          }
          // A silent network path must not hold the offer until WebRTC's longer STUN timeout.
          let deadline = DispatchWorkItem { [weak self] in self?.publishOffer(atDeadline: true) }
          self.gatheringDeadline = deadline
          DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: deadline)
          self.publishOffer()
        }
      }
    }
  }

  func accept(_ sdp: String, _ done: @escaping (Result<Void, Error>) -> Void) {
    guard let connection, answering == nil, !sdp.isEmpty,
      sdp.utf8.count <= Self.maxDescriptionBytes
    else {
      done(.failure(RuntimeError("The voice answer is invalid.")))
      return
    }
    answering = done
    connection.setRemoteDescription(LKRTCSessionDescription(type: .answer, sdp: sdp)) {
      [weak self] error in
      DispatchQueue.main.async {
        guard let self, !self.closed else { return }
        guard error == nil else {
          self.fail()
          return
        }
        let done = self.answering
        self.answering = nil
        done?(.success(()))
      }
    }
  }

  func setMuted(_ muted: Bool) { microphone?.isEnabled = !muted }

  func interrupt() {
    if let currentReply { silencedReply = currentReply } else { silenceNextReply = true }
    setReplyAudible(false)
  }

  func close() {
    guard !closed else { return }
    closed = true
    gatheringDeadline?.cancel()
    microphone?.isEnabled = false
    microphone = nil
    events?.delegate = nil
    events?.close()
    events = nil
    connection?.delegate = nil
    connection?.close()
    connection = nil
    LKRTCAudioSessionConfiguration.setWebRTC(previousCallAudio)
    let error = RuntimeError("The audio connection closed.")
    offering?(.failure(error))
    answering?(.failure(error))
    offering = nil
    answering = nil
    let session = AVAudioSession.sharedInstance()
    if session.category == .playAndRecord, session.mode == .voiceChat {
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      try? session.setCategory(previousAudio.0, mode: previousAudio.1, options: previousAudio.2)
    }
  }

  private func fail() {
    guard !closed else { return }
    close()
    onState("failed")
  }

  private func publishOffer(atDeadline: Bool = false) {
    guard let connection, let offering, let sdp = connection.localDescription?.sdp,
      connection.iceGatheringState == .complete || atDeadline
    else { return }
    guard sdp.contains("a=candidate:") else {
      if atDeadline { fail() }
      return
    }
    gatheringDeadline?.cancel()
    self.offering = nil
    offering(.success(sdp))
  }

  private func setReplyAudible(_ audible: Bool) {
    for receiver in connection?.receivers ?? [] {
      (receiver.track as? LKRTCAudioTrack)?.isEnabled = audible
    }
  }

  private func turnEvent(role: String, turn: String, done: Bool) {
    guard !closed else { return }
    switch (role, done) {
    case ("user", false):
      silenceNextReply = false
      if silencedReply == nil { setReplyAudible(true) }
      onState("listening")
    case ("user", true):
      onState("thinking")
    case ("assistant", false):
      currentReply = turn
      if silenceNextReply {
        silenceNextReply = false
        silencedReply = turn
        setReplyAudible(false)
      } else {
        onState("speaking")
      }
    case ("assistant", true):
      if currentReply == turn { currentReply = nil }
      if silencedReply == turn {
        silencedReply = nil
        setReplyAudible(true)
      }
      onState("listening")
    default: break
    }
  }

  // MARK: LKRTCDataChannelDelegate

  func dataChannelDidChangeState(_ dataChannel: LKRTCDataChannel) {}

  func dataChannel(
    _ dataChannel: LKRTCDataChannel, didReceiveMessageWith buffer: LKRTCDataBuffer
  ) {
    guard !buffer.isBinary, buffer.data.count <= Self.maxEventBytes,
      let event = try? JSONSerialization.jsonObject(with: buffer.data) as? [String: Any],
      let type = event["type"] as? String, type == "turn.created" || type == "turn.done",
      let turn = event["turn"] as? [String: Any], let id = turn["id"] as? String, id.count <= 512,
      let role = turn["role"] as? String
    else { return }
    DispatchQueue.main.async { [weak self] in
      self?.turnEvent(role: role, turn: id, done: type == "turn.done")
    }
  }

  // MARK: LKRTCPeerConnectionDelegate

  func peerConnection(
    _ peerConnection: LKRTCPeerConnection, didChange newState: LKRTCIceConnectionState
  ) {
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.closed else { return }
      switch newState {
      case .connected, .completed: self.onState("connected")
      case .disconnected: self.onState("reconnecting")
      case .failed: self.fail()
      default: break
      }
    }
  }

  func peerConnection(
    _ peerConnection: LKRTCPeerConnection, didChange newState: LKRTCIceGatheringState
  ) {
    DispatchQueue.main.async { [weak self] in self?.publishOffer() }
  }

  func peerConnection(
    _ peerConnection: LKRTCPeerConnection, didChange stateChanged: LKRTCSignalingState
  ) {}
  func peerConnection(_ peerConnection: LKRTCPeerConnection, didAdd stream: LKRTCMediaStream) {}
  func peerConnection(_ peerConnection: LKRTCPeerConnection, didRemove stream: LKRTCMediaStream) {}
  func peerConnectionShouldNegotiate(_ peerConnection: LKRTCPeerConnection) {}
  func peerConnection(
    _ peerConnection: LKRTCPeerConnection, didGenerate candidate: LKRTCIceCandidate
  ) {}
  func peerConnection(
    _ peerConnection: LKRTCPeerConnection, didRemove candidates: [LKRTCIceCandidate]
  ) {}
  func peerConnection(
    _ peerConnection: LKRTCPeerConnection, didOpen dataChannel: LKRTCDataChannel
  ) { dataChannel.close() }
}
