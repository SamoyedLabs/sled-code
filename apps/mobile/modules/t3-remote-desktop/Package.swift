// swift-tools-version: 5.9
import PackageDescription

// Expo compiles the same viewer through T3RemoteDesktop.podspec.
let package = Package(
    name: "SledDesktopViewer",
    platforms: [.iOS(.v17)],
    products: [
        .library(name: "SledDesktopViewer", targets: ["SledDesktopViewer"]),
        // The Nitro app's bot voice calls (SledKit) use this copy too: an app can link only one.
        .library(name: "LiveKitWebRTC", targets: ["LiveKitWebRTC"])
    ],
    targets: [
        .binaryTarget(name: "LiveKitWebRTC", path: "Frameworks/LiveKitWebRTC.xcframework"),
        .target(name: "SledDesktopViewer", dependencies: ["LiveKitWebRTC"], path: ".",
                exclude: ["tests", "Frameworks", "index.tsx", "package.json", "expo-module.config.json", "T3RemoteDesktop.podspec",
                          "Vendor/Client", "Vendor/Protocol", "Vendor/Transport/NativeDialer.swift", "Vendor/Transport/ByteSocketBridge.swift"],
                sources: ["ios/Stream", "Vendor/Transport/NativePeer.swift", "Vendor/Transport/CreditedByteChannel.swift",
                          "Vendor/Transport/T3IceConfiguration.swift"])
    ]
)
