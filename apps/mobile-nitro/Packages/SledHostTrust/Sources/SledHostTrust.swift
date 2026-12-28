import CryptoKit
import Foundation
import Security

/// Checks the certificates of hosts on the local network, which sign their own: no authority vouches
/// for a private address. A host is trusted by the fingerprint of its key, learned when pairing or
/// over an earlier connection. Every other server gets the system's usual checks.
///
/// Packages that cannot depend on this one (nitro-networking, enriched-markdown) look the class up
/// by its Objective-C name.
@objc(SledHostTrust)
public final class SledHostTrust: NSObject, URLSessionDelegate, @unchecked Sendable {
  @objc public static let shared = SledHostTrust()

  /// `URLSession.shared`, except that it can reach these hosts.
  public static let session = URLSession(
    configuration: .default, delegate: shared, delegateQueue: nil)

  /// What precedes the 65-byte point in every P-256 SubjectPublicKeyInfo.
  private static let p256Header = Data([
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a,
    0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
  ])

  private let lock = NSLock()
  /// Fingerprints by address, then by the environment each was learned for.
  private var fingerprints: [String: [String: String]] = [:]

  /// Accepts only the keys trusted for `url`'s address there from now on, one for each `owner`.
  public func trust(url: URL, owner: String, fingerprint: String) {
    guard let host = url.host, !fingerprint.isEmpty else { return }
    let address = Self.address(host, url.port ?? 443)
    lock.withLock { fingerprints[address, default: [:]][owner] = fingerprint }
  }

  public func isPinned(_ url: URL) -> Bool {
    guard url.scheme?.lowercased() == "https", let host = url.host else { return false }
    return lock.withLock { fingerprints[Self.address(host, url.port ?? 443)] != nil }
  }

  public func answer(
    _ challenge: URLAuthenticationChallenge
  ) -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    let space = challenge.protectionSpace
    guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      let trusted = lock.withLock({ fingerprints[Self.address(space.host, space.port)] })
    else { return (.performDefaultHandling, nil) }
    guard let trust = space.serverTrust, let presented = Self.fingerprint(trust),
      trusted.values.contains(presented)
    else { return (.rejectProtectionSpace, nil) }
    return (.useCredential, URLCredential(trust: trust))
  }

  public func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    let (disposition, credential) = answer(challenge)
    completionHandler(disposition, credential)
  }

  /// IPv6 hosts come with brackets from a URL and without them from a challenge.
  private static func address(_ host: String, _ port: Int) -> String {
    "\(host.trimmingCharacters(in: CharacterSet(charactersIn: "[]")).lowercased()):\(port)"
  }

  /// Base64url SHA-256 of the leaf's SubjectPublicKeyInfo, as the host reports it.
  private static func fingerprint(_ trust: SecTrust) -> String? {
    guard let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
      let key = SecCertificateCopyKey(leaf),
      let attributes = SecKeyCopyAttributes(key) as? [CFString: Any],
      attributes[kSecAttrKeyType] as? String == kSecAttrKeyTypeECSECPrimeRandom as String,
      let point = SecKeyCopyExternalRepresentation(key, nil) as Data?, point.count == 65
    else { return nil }
    return Data(SHA256.hash(data: p256Header + point)).base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
}
