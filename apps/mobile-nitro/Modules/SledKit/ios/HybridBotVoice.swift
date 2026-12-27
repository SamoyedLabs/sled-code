internal import Foundation
internal import NitroModules

final class HybridBotVoice: HybridBotVoiceSpec {
  // Only used on the main queue.
  private var call: BotVoiceCall?

  func createOffer(id: String, onState: any Callback<String, Void>) throws -> any Promise<String> {
    let promise = Promise_swift__String.pending()
    DispatchQueue.main.async {
      guard self.call == nil, UUID(uuidString: id) != nil else {
        promise.reject(error: RuntimeError("Another voice call is active."))
        return
      }
      do {
        let call = try BotVoiceCall(id: id) { onState.callAndForget($0) }
        self.call = call
        call.offer { result in
          switch result {
          case .success(let sdp): promise.resolve(result: sdp)
          case .failure(let error): promise.reject(error: error)
          }
        }
      } catch {
        promise.reject(error: error)
      }
    }
    return promise
  }

  func acceptAnswer(id: String, sdp: String) throws -> any Promise<Void> {
    let promise = Promise_void.pending()
    DispatchQueue.main.async {
      guard let call = self.call, call.id == id else {
        promise.reject(error: RuntimeError("The voice call has closed."))
        return
      }
      call.accept(sdp) { result in
        switch result {
        case .success: promise.resolve(result: ())
        case .failure(let error): promise.reject(error: error)
        }
      }
    }
    return promise
  }

  func setMuted(id: String, muted: Bool) throws { with(id) { $0.setMuted(muted) } }

  func interrupt(id: String) throws { with(id) { $0.interrupt() } }

  func close(id: String) throws {
    with(id) {
      self.call = nil
      $0.close()
    }
  }

  private func with(_ id: String, _ action: @escaping (BotVoiceCall) -> Void) {
    DispatchQueue.main.async {
      if let call = self.call, call.id == id { action(call) }
    }
  }

  deinit {
    if let call { DispatchQueue.main.async { call.close() } }
  }
}
