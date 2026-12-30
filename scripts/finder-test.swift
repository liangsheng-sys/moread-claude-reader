// Disposable macOS CI only. Do not request or change Accessibility permissions.
import AppKit
import ApplicationServices

guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true",
      CommandLine.arguments.count == 2 else { exit(2) }
let target = URL(fileURLWithPath: CommandLine.arguments[1]).resolvingSymlinksInPath()
let temp = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
guard target.path.hasPrefix(temp.path + (temp.path.hasSuffix("/") ? "" : "/")),
      ["启动阅读器.command", "和Claude一起读.command"].contains(target.lastPathComponent),
      target.deletingLastPathComponent().deletingLastPathComponent().lastPathComponent.hasPrefix("墨知 Desktop ") else { exit(2) }

func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

func isTarget(_ element: AXUIElement) -> Bool {
    guard let url = attribute(element, "AXURL") as? URL else { return false }
    return url.resolvingSymlinksInPath().path == target.path
}

func doubleClickSelection() -> Bool {
    guard let finder = NSWorkspace.shared.frontmostApplication,
          finder.bundleIdentifier == "com.apple.finder" else { return false }
    let app = AXUIElementCreateApplication(finder.processIdentifier)
    guard let window = attribute(app, "AXFocusedWindow") else { return false }
    var queue = [window as! AXUIElement]
    while let element = queue.popLast() {
        if let selected = attribute(element, "AXSelectedChildren") as? [AXUIElement],
           selected.count == 1, let file = selected.first, isTarget(file),
           let pos = attribute(file, "AXPosition"), let size = attribute(file, "AXSize") {
            var origin = CGPoint.zero
            var extent = CGSize.zero
            guard AXValueGetValue(pos as! AXValue, .cgPoint, &origin),
                  AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return false }
            let point = CGPoint(x: origin.x + extent.width / 2, y: origin.y + extent.height / 2)
            var hit: AXUIElement?
            AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit)
            guard let item = hit, isTarget(item), finder.isActive else { return false }
            for count: Int64 in [1, 2] {
                for type: CGEventType in [.leftMouseDown, .leftMouseUp] {
                    guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left) else { exit(3) }
                    event.setIntegerValueField(.mouseEventClickState, value: count)
                    event.post(tap: .cghidEventTap)
                }
            }
            return true
        }
        if let children = attribute(element, "AXChildren") as? [AXUIElement] {
            queue.append(contentsOf: children)
        }
    }
    return false
}

NSWorkspace.shared.activateFileViewerSelecting([target])
Thread.sleep(forTimeInterval: 2)
let trusted = AXIsProcessTrusted() && CGPreflightPostEventAccess()
if trusted && doubleClickSelection() {
    print("Finder double click on verified selection")
} else {
    print(trusted ? "Finder selection not confirmed" : "No existing Accessibility permission")
    guard NSWorkspace.shared.open(target) else { exit(4) }
    print("Default application opened original file directly")
}
