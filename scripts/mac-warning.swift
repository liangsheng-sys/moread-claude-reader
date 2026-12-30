// Hosted, synthetic desktop only. Some macOS alerts expose no accessible
// text. Use local Vision once. No image or recognized text is saved or sent.
import AppKit
import ScreenCaptureKit
import Vision

let env = ProcessInfo.processInfo.environment
guard env["GITHUB_ACTIONS"] == "true", env["RUNNER_ENVIRONMENT"] == "github-hosted",
      CGPreflightScreenCaptureAccess() else {
    print("unavailable")
    exit(0)
}
let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
guard let display = content.displays.first else { exit(2) }
let filter = SCContentFilter(display: display, excludingWindows: [])
let config = SCStreamConfiguration()
config.width = display.width
config.height = display.height
let image: CGImage = try await withCheckedThrowingContinuation { continuation in
    SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { frame, error in
        if let frame { continuation.resume(returning: frame) }
        else { continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown)) }
    }
}
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["en-US", "zh-Hans"]
try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ").lowercased()
if text.contains("malware") && (text.contains("could not verify") || text.contains("cannot verify")) &&
    (text.contains(".command") || text.contains("启动阅读器")) {
    print("unverified download")
} else if text.contains("terminal") && text.contains("access") && text.contains("downloads folder") {
    print("folder access")
} else if text.contains("downloaded from the internet") && text.contains(".command") && text.contains("open") {
    print("internet confirmation")
} else {
    let words = ["verify", "malware", "move to trash", "done", "unidentified", "cannot", "not opened", "blocked", "damaged", "command", "permission denied", "access files"]
    print("unconfirmed " + words.filter { text.contains($0) }.joined(separator: ","))
}
