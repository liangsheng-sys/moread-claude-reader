// Only inspect the disposable hosted desktop. No screenshots, permission
// changes or interactions with Gatekeeper and folder access dialogs.
import AppKit
import ApplicationServices

let env = ProcessInfo.processInfo.environment
guard env["GITHUB_ACTIONS"] == "true", env["RUNNER_ENVIRONMENT"] == "github-hosted",
      CommandLine.arguments.count == 2, AXIsProcessTrusted() else { exit(2) }
let download = CommandLine.arguments[1] == "download"

func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

var apps = download ? ["com.apple.Safari"] : [
    "com.apple.CoreServicesUIAgent", "com.apple.finder", "com.apple.Terminal",
    "com.apple.SecurityAgent", "com.apple.UserNotificationCenter", "com.apple.tccd"
]
let folderCheck = CommandLine.arguments[1] == "folder"
var summary = [String]()
if !download, let front = NSWorkspace.shared.frontmostApplication?.bundleIdentifier,
   front.hasPrefix("com.apple."), !apps.contains(front) {
    apps.append(front)
}
if !download {
    // System alerts can be owned by a helper instead of the app that triggered them.
    for app in NSWorkspace.shared.runningApplications {
        guard let id = app.bundleIdentifier, id.hasPrefix("com.apple."), !apps.contains(id) else { continue }
        if ["alert", "notification", "security", "coreservicesui", "xprotect"].contains(where: { id.lowercased().contains($0) }) {
            apps.append(id)
        }
    }
}
for id in apps {
    for app in NSRunningApplication.runningApplications(withBundleIdentifier: id) {
        let process = AXUIElementCreateApplication(app.processIdentifier)
        guard let windows = attribute(process, "AXWindows") as? [AXUIElement] else { continue }
        for window in windows {
            var elements = [window]
            var lines = [String]()
            var allow: AXUIElement?
            var remaining = 400
            while let element = elements.popLast(), remaining > 0 {
                remaining -= 1
                let role = attribute(element, "AXRole") as? String
                if role == "AXStaticText" || role == "AXButton" || role == "AXGroup" || role == "AXWindow" || role == "AXHeading" {
                    for key in ["AXValue", "AXTitle", "AXDescription"] {
                        if let text = attribute(element, key) as? String {
                            lines.append(text.lowercased())
                            if role == "AXButton" && text == "Allow" { allow = element }
                        }
                    }
                }
                if let children = attribute(element, "AXChildren") as? [AXUIElement] {
                    elements.append(contentsOf: children)
                }
            }
            let text = lines.joined(separator: " ")
            if !download {
                let words = ["启动阅读器", "verify", "malware", "trash", "done", "unidentified", "open", "access", "developer", "folder", "permission", "internet", "cannot", "not opened", "blocked", "damaged"]
                let tags = words.filter { text.contains($0) }.joined(separator: ",")
                summary.append(id + "[" + tags + "]")
            }
            if download {
                // Accept only Safari's download of the loopback test fixture.
                if let button = allow, app.isActive, lines.contains(where: {
                    $0.contains("127.0.0.1") && $0.contains("allow downloads")
                }), AXUIElementPerformAction(button, "AXPress" as CFString) == .success {
                    print("Safari localhost download")
                    exit(0)
                }
            } else if !folderCheck && text.contains("启动阅读器") {
                if text.contains("malware") && (text.contains("could not verify") || text.contains("cannot verify")) {
                    print("unverified download")
                    exit(0)
                }
                if text.contains("unidentified developer") || text.contains("developer cannot be verified") {
                    print("unverified developer")
                    exit(0)
                }
                if text.contains("downloaded from the internet") && text.contains("open") {
                    print("internet confirmation")
                    exit(0)
                }
                if text.contains("damaged") || text.contains("will damage") {
                    print("damage warning")
                    exit(0)
                }
            }
            if !download && text.contains("terminal") && text.contains(folderCheck ? "documents" : "downloads") && text.contains("access") {
                print("folder access")
                exit(0)
            }
        }
    }
}
if !download { print("Windows " + summary.joined(separator: " ")) }
print("none")
