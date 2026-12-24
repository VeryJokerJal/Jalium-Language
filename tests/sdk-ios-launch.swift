import XCTest

final class Probe:XCTestCase {
    @MainActor func testNative() throws {
        continueAfterFailure=false
        func capture(_ name:String){
            let item=XCTAttachment(screenshot:XCUIScreen.main.screenshot())
            item.name=name; item.lifetime = .keepAlways;add(item)
        }
        let edited=XCUIApplication(bundleIdentifier:"org.jalium.edited")
        edited.launch()
        sleep(3)
        XCTAssertTrue(edited.state == .runningForeground)
        capture("Edited-native")
        let app=XCUIApplication(bundleIdentifier:"org.jalium.catalogue")
        XCUIDevice.shared.orientation = .portrait
        app.launch()
        sleep(2)
        XCUIDevice.shared.orientation = .landscapeLeft
        defer {XCUIDevice.shared.orientation = .portrait}
        let search=app.textFields["5"]
        XCTAssertTrue(search.waitForExistence(timeout:15))
        // Wait for the rotation transaction and software keyboard to finish.
        sleep(2)
        search.tap()
        sleep(2)
        capture("Focus-landscape")
        search.typeText("Calendar")
        XCTAssertEqual(search.value as? String,"Calendar")
        capture("Search-landscape")
        XCUIDevice.shared.press(.home)
        sleep(2)
        app.activate()
        XCTAssertTrue(app.wait(for:.runningForeground,timeout:10))
        XCTAssertTrue(search.waitForExistence(timeout:10))
        sleep(2)
        XCTAssertEqual(search.value as? String,"Calendar")
        capture("Restored-landscape")
    }
}
