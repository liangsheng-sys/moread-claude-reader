import XCTest

final class Gestures: XCTestCase {
    private struct State: Decodable {
        let action: String
        let x: Double?
        let y: Double?
        let width: Double?
        let height: Double?
    }

    private func waitFor(_ expected: String) throws -> State {
        let url = URL(string: "OBSERVER_URL")!
        var last = ""
        for _ in 0..<80 {
            let state = try JSONDecoder().decode(State.self, from: Data(contentsOf: url))
            if state.action == expected { return state }
            last = state.action
            if last.hasPrefix("FAIL") { break }
            Thread.sleep(forTimeInterval: 0.4)
        }
        throw NSError(domain: "Reader", code: 1, userInfo: [NSLocalizedDescriptionKey: "Expected \(expected), saw \(last)"])
    }

    @MainActor
    func testSafari() throws {
        continueAfterFailure = false
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.activate()
        let device = XCUIDevice.shared
        defer { device.orientation = .portrait }
        _ = try waitFor("rotate")
        device.orientation = .landscapeLeft
        _ = try waitFor("landscape")
        device.orientation = .portrait
        _ = try waitFor("portrait")
        device.press(.home)
        _ = try waitFor("hidden")
        safari.activate()
        let word = try waitFor("press")
        let web = safari.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 10))
        func point(_ state: State) -> XCUICoordinate {
            let frame = web.frame
            let scale = frame.width / CGFloat(state.width!)
            let x = CGFloat(state.x!) * scale
            let y = CGFloat(state.y!) * scale
            print("Safari frame \(frame), viewport \(state.width!) x \(state.height!), point \(x) \(y)")
            return web.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
        }
        point(word).press(forDuration: 1.1)
        let button = try waitFor("highlight")
        point(button).tap()
        _ = try waitFor("done")
    }
}
