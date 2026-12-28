import AVFoundation
import Foundation
import ObjectiveC
import UniformTypeIdentifiers

/// AVFoundation connects outside the app and never asks about a certificate, so it refuses a host
/// that signed its own. For those hosts the asset gets a scheme AVFoundation does not know, which
/// makes it ask here for each range of bytes.
public enum PinnedMedia {
  public static func asset(url: URL) -> AVURLAsset {
    guard SledHostTrust.shared.isPinned(url),
      var components = URLComponents(url: url, resolvingAgainstBaseURL: false)
    else { return AVURLAsset(url: url) }
    components.scheme = "sled-https"
    guard let stand = components.url else { return AVURLAsset(url: url) }
    let asset = AVURLAsset(url: stand)
    let loader = PinnedMediaLoader(url: url)
    asset.resourceLoader.setDelegate(loader, queue: loader.queue)
    // The asset holds its delegate weakly.
    objc_setAssociatedObject(asset, &PinnedMediaLoader.key, loader, .OBJC_ASSOCIATION_RETAIN)
    return asset
  }
}

private final class PinnedMediaLoader: NSObject, AVAssetResourceLoaderDelegate {
  nonisolated(unsafe) static var key: UInt8 = 0

  let queue = DispatchQueue(label: "com.samoyedlabs.sled.pinned-media")
  private let url: URL
  /// Accessed only on `queue`, like everything below.
  private var requests: [Int: AVAssetResourceLoadingRequest] = [:]
  private let session: URLSession

  init(url: URL) {
    self.url = url
    let relay = PinnedMediaSessionDelegate()
    let operations = OperationQueue()
    operations.underlyingQueue = queue
    session = URLSession(configuration: .default, delegate: relay, delegateQueue: operations)
    super.init()
    relay.loader = self
  }

  deinit { session.invalidateAndCancel() }

  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader,
    shouldWaitForLoadingOfRequestedResource loading: AVAssetResourceLoadingRequest
  ) -> Bool {
    var request = URLRequest(url: url)
    if let data = loading.dataRequest {
      let end =
        data.requestsAllDataToEndOfResource
        ? "" : String(data.requestedOffset + Int64(data.requestedLength) - 1)
      request.setValue("bytes=\(data.requestedOffset)-\(end)", forHTTPHeaderField: "Range")
    }
    let task = session.dataTask(with: request)
    requests[task.taskIdentifier] = loading
    task.resume()
    return true
  }

  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader, didCancel loading: AVAssetResourceLoadingRequest
  ) {
    guard let id = requests.first(where: { $0.value === loading })?.key else { return }
    requests[id] = nil
    session.getAllTasks { tasks in tasks.first { $0.taskIdentifier == id }?.cancel() }
  }

  /// Whether to go on reading the body.
  fileprivate func received(_ response: URLResponse, for task: URLSessionTask) -> Bool {
    guard let loading = requests[task.taskIdentifier] else { return false }
    let offset = loading.dataRequest?.requestedOffset ?? 0
    // A server without ranges answers with the whole file, which only serves a read from its start.
    guard let http = response as? HTTPURLResponse,
      http.statusCode == 206 || (http.statusCode == 200 && offset == 0)
    else {
      fail(task, URLError(.badServerResponse))
      return false
    }
    if let information = loading.contentInformationRequest {
      let total = http.value(forHTTPHeaderField: "Content-Range")?
        .split(separator: "/").last.flatMap { Int64($0) }
      information.contentType = http.mimeType.flatMap { UTType(mimeType: $0)?.identifier }
      information.contentLength = total ?? http.expectedContentLength
      information.isByteRangeAccessSupported = http.statusCode == 206
    }
    return true
  }

  fileprivate func received(_ data: Data, for task: URLSessionTask) {
    requests[task.taskIdentifier]?.dataRequest?.respond(with: data)
  }

  fileprivate func finished(_ task: URLSessionTask, _ error: Error?) {
    if let error { return fail(task, error) }
    requests.removeValue(forKey: task.taskIdentifier)?.finishLoading()
  }

  private func fail(_ task: URLSessionTask, _ error: Error) {
    requests.removeValue(forKey: task.taskIdentifier)?.finishLoading(with: error)
  }
}

/// A session retains its delegate, so the loader cannot be one and still be released.
private final class PinnedMediaSessionDelegate: NSObject, URLSessionDataDelegate {
  weak var loader: PinnedMediaLoader?

  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    SledHostTrust.shared.urlSession(
      session, didReceive: challenge, completionHandler: completionHandler)
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    completionHandler(loader?.received(response, for: dataTask) == true ? .allow : .cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    loader?.received(data, for: dataTask)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    loader?.finished(task, error)
  }
}
