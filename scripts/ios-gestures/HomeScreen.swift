import XCTest

// Only on a newly created, disposable simulator. The page confirms standalone
// mode, the restored book position and the new position saved by the web app.
final class HomeScreen: XCTestCase {
    private func trace(_ step: String) {
        let url = URL(string: "OBSERVER_URL?step=" + step)!
        _ = try? Data(contentsOf: url)
    }

    @MainActor
    func testInstall() throws {
        continueAfterFailure = false
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        safari.activate()
        let share = safari.buttons.matching(NSPredicate(format: "label IN %@", ["Share", "共享", "分享"] as NSArray)).firstMatch
        XCTAssertTrue(share.waitForExistence(timeout: 15), "No Safari share button")
        trace("share")
        share.tap()

        let addHome = NSPredicate(format: "label IN %@", ["Add to Home Screen", "添加到主屏幕", "加入主畫面"] as NSArray)
        let action = safari.descendants(matching: .any).matching(addHome).firstMatch
        let sheet = safari.coordinate(withNormalizedOffset: CGVector(dx: 0.50, dy: 0.85))
        for _ in 0..<4 {
            if action.waitForExistence(timeout: 3) && action.isHittable { break }
            sheet.press(forDuration: 0.1, thenDragTo: safari.coordinate(withNormalizedOffset: CGVector(dx: 0.50, dy: 0.35)))
        }
        XCTAssertTrue(action.exists && action.isHittable, "Add to Home Screen is unavailable")
        trace("choose-home")
        action.tap()

        let add = NSPredicate(format: "label IN %@", ["Add", "添加", "新增"] as NSArray)
        let confirm = safari.buttons.matching(add).firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 15), "No confirmation")
        // The Add button exists before the sheet's transition and title
        // lookup finish. A tap during that transition can be ignored.
        let title = safari.textFields.firstMatch
        let deadline = Date().addingTimeInterval(40)
        var filled = false
        while Date() < deadline {
            if confirm.isEnabled && confirm.isHittable { break }
            if !filled && title.exists && title.isHittable && (title.value as? String ?? "").isEmpty {
                title.tap()
                title.typeText("CC Reader")
                filled = true
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
        XCTAssertTrue(confirm.isEnabled && confirm.isHittable, "Add button never became ready")
        Thread.sleep(forTimeInterval: 1)
        trace("confirm")
        confirm.tap()
        trace("confirmed")
        let finish = Date().addingTimeInterval(55)
        var retried = false
        while safari.state == .runningForeground && Date() < finish {
            Thread.sleep(forTimeInterval: 1)
            if safari.state != .runningForeground { break }
            let alert = safari.alerts.firstMatch
            if alert.exists {
                XCTFail("Safari could not install the web app: \(alert.label)")
                return
            }
            if !confirm.exists || !confirm.isHittable { break }
            // Only retry the actual action if the same modal is still active.
            if !retried && finish.timeIntervalSinceNow < 42 && confirm.isEnabled {
                trace("retry-add")
                confirm.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
                retried = true
            }
        }
        if safari.state == .runningForeground {
            trace("safari-foreground")
            if confirm.exists && confirm.isHittable {
                trace("sheet-still-visible")
                print("Add button enabled \(confirm.isEnabled), frame \(confirm.frame), field present \(title.exists)")
            }
            XCUIDevice.shared.press(.home)
        }
        Thread.sleep(forTimeInterval: 2)
        trace("locate")
        let reader = NSPredicate(format: "label BEGINSWITH[c] %@ OR label CONTAINS %@ OR identifier CONTAINS %@", "CC", "伴读", "伴读")
        let icon = springboard.icons.matching(reader).firstMatch
        var launched = false
        for page in 0..<3 {
            trace("page-\(page)")
            if icon.waitForExistence(timeout: 6) && icon.isHittable {
                trace("launch")
                icon.tap()
                launched = true
                break
            }
            if page < 2 {
                let start = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.55))
                let end = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.55))
                start.press(forDuration: 0.05, thenDragTo: end)
            }
        }
        XCTAssertTrue(launched, "No CC reader icon after Add")
        let observer = URL(string: "OBSERVER_URL")!
        for _ in 0..<150 {
            let data = try Data(contentsOf: observer)
            let state = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            let action = state?["action"] as? String ?? ""
            if action == "done" { return }
            if action.hasPrefix("FAIL") { XCTFail(action); return }
            Thread.sleep(forTimeInterval: 0.5)
        }
        XCTFail("Standalone web app did not save a new position")
    }
}
