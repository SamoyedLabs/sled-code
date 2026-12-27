// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "SledStream",
    platforms: [.macOS(.v14)],
    products: [.library(name: "SledStream", targets: ["SledStream", "LiveKitWebRTC"])],
    targets: [
        .binaryTarget(name: "LiveKitWebRTC", path: "../../.tools/webrtc/LiveKitWebRTC.xcframework"),
        .target(name: "SledStream", dependencies: ["LiveKitWebRTC"]),
    ]
)
