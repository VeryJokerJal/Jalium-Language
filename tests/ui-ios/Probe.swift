import XCTest
final class Probe: XCTestCase {
    @MainActor func testScene() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "org.jalium.m16.prism")
        XCUIDevice.shared.orientation = .portrait
        app.launchEnvironment["JALIUM_UI_TRACE"]="1"
        app.launch()
        XCTAssertTrue(app.buttons["32"].waitForExistence(timeout: 12))
        capture("portrait")
        let a = app.coordinate(withNormalizedOffset: CGVector(dx:0.49,dy:0.52))
        let b = app.coordinate(withNormalizedOffset: CGVector(dx:0.76,dy:0.38))
        a.press(forDuration: 0.1, thenDragTo: b)
        app.buttons["32"].tap()
        sleep(5)
        app.buttons["32"].tap()
        XCTAssertEqual(app.buttons["32"].label, "继续")
        XCUIDevice.shared.press(.home)
        sleep(1)
        app.activate()
        XCTAssertEqual(app.buttons["32"].label, "继续")
        XCUIDevice.shared.orientation = .landscapeLeft
        sleep(2)
        capture("rotated")
        app.buttons["33"].tap()
        XCTAssertEqual(app.buttons["32"].label, "播放")
        XCUIDevice.shared.orientation = .portrait
        app.terminate()
    }

    @MainActor func capture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    @MainActor func testCard() throws {
        let app = XCUIApplication(bundleIdentifier: "org.jalium.m16.postcard")
        app.launch()
        let field = app.textFields["7"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        app.buttons["11"].tap()
        capture("card")
        app.buttons["15"].tap()
        sleep(2)
        capture("open")
        let cancel = app.buttons.matching(NSPredicate(format: "label IN %@", ["取消","Cancel"])).firstMatch
        if cancel.waitForExistence(timeout: 5) {
            cancel.tap()
            XCTAssertEqual(field.value as? String, "山海之间")
        } else { print(app.debugDescription); XCTFail("No Cancel") }
        app.terminate()
    }
}
