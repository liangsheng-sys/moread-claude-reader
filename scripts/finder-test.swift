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

let folder = target.deletingLastPathComponent()
let names = [target.lastPathComponent, target.deletingPathExtension().lastPathComponent]
func matches(_ element: AXUIElement) -> Bool {
    if let url = attribute(element, "AXURL") as? URL {
        return url.resolvingSymlinksInPath().path == target.path
    }
    // List view may only expose its filename as the text in a child cell.
    return ["AXTitle", "AXValue", "AXDescription"].contains { key in
        guard let value = attribute(element, key) as? String else { return false }
        return names.contains(value)
    }
}

func doubleClickSelection() -> Bool {
    guard let finder = NSWorkspace.shared.frontmostApplication,
          finder.bundleIdentifier == "com.apple.finder" else { return false }
    let app = AXUIElementCreateApplication(finder.processIdentifier)
    guard let focused = attribute(app, "AXFocusedWindow") else { return false }
    let window = focused as! AXUIElement
    let document = (attribute(window, "AXDocument") as? String).flatMap { URL(string: $0) }
    guard document?.resolvingSymlinksInPath().path == folder.path ||
          attribute(window, "AXTitle") as? String == folder.lastPathComponent else {
        print("Finder foreground folder did not match temporary project")
        return false
    }
    var queue = [window]
    var candidates = 0
    while let element = queue.popLast() {
        if let children = attribute(element, "AXChildren") as? [AXUIElement] {
            queue.append(contentsOf: children)
        }
        if matches(element), let pos = attribute(element, "AXPosition"), let size = attribute(element, "AXSize") {
            candidates += 1
            var origin = CGPoint.zero
            var extent = CGSize.zero
            guard AXValueGetValue(pos as! AXValue, .cgPoint, &origin),
                  AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return false }
            let point = CGPoint(x: origin.x + extent.width / 2, y: origin.y + extent.height / 2)
            var hit: AXUIElement?
            AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit)
            guard let item = hit, finder.isActive, CFEqual(item, element) || matches(item) else { continue }
            let move = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left)
            move?.post(tap: .cghidEventTap)
            Thread.sleep(forTimeInterval: 0.12)
            guard finder.isActive else { return false }
            for count: Int64 in [1, 2] {
                for type: CGEventType in [.leftMouseDown, .leftMouseUp] {
                    guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left) else { exit(3) }
                    event.setIntegerValueField(.mouseEventClickState, value: count)
                    event.post(tap: .cghidEventTap)
                    Thread.sleep(forTimeInterval: 0.045)
                }
            }
            return true
        }
    }
    print("Finder verified project folder, filename candidates: \(candidates)")
    return false
}

NSWorkspace.shared.activateFileViewerSelecting([target])
Thread.sleep(forTimeInterval: 4)
let trusted = AXIsProcessTrusted() && CGPreflightPostEventAccess()
if trusted && doubleClickSelection() {
    print("Finder double click on verified selection")
    Thread.sleep(forTimeInterval: 3)
    let current = NSWorkspace.shared.frontmostApplication?.bundleIdentifier
    print("Finder opened foreground: " + (current ?? "none"))
    if current == "com.apple.finder" {
        // Only send another click pair if Finder never handed off and the same
        // target is still under the pointer in the same project folder.
        if doubleClickSelection() {
            Thread.sleep(forTimeInterval: 2)
            print("Finder retry foreground: " + (NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "none"))
        }
    }
} else {
    print(trusted ? "Finder selection not confirmed" : "No existing Accessibility permission")
    guard NSWorkspace.shared.open(target) else { exit(4) }
    print("Default application opened original file directly")
}
