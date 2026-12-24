import XCTest

final class Probe: XCTestCase {
    @MainActor func testPwaExport() throws {
        continueAfterFailure=false
        let app=XCUIApplication(bundleIdentifier:"org.jalium.preview")
        app.launch()
        let build=app.buttons["编译"]
        let ready=XCTNSPredicateExpectation(predicate:NSPredicate(format:"enabled == true"),object:build)
        XCTAssertEqual(XCTWaiter.wait(for:[ready],timeout:45),.completed)
        app.buttons["打开"].tap()
        app.buttons["Catalogue"].tap()
        XCTAssertTrue(app.staticTexts["未保存"].waitForExistence(timeout:10))
        build.tap()
        app.buttons["wasm32"].tap()
        app.buttons["PWA"].tap()
        let status=NSPredicate(format:"value CONTAINS %@", "编译成功 · wasm32/pwa")
        let done=XCTNSPredicateExpectation(predicate:status,object:app.textViews["output"])
        XCTAssertEqual(XCTWaiter.wait(for:[done],timeout:45),.completed)
        app.buttons["导出"].tap()
        // Wait for the system provider to attach its remote view before
        // querying buttons. Some simulator builds expose only a localized label.
        sleep(3)
        let candidates=app.buttons.matching(NSPredicate(
            format:"identifier == %@ OR label IN %@", "DOCPicker.actionButton", ["保存","Save"]))
        for _ in 0..<20 {
            if let save=candidates.allElementsBoundByIndex.last(where:{
                $0.isHittable && $0.frame.midX>app.frame.width*0.81 && $0.frame.midY<app.frame.height*0.22
            }) {
                save.tap()
                sleep(2)
                return
            }
            usleep(500000)
        }
        // The remote picker can be visible with no accessibility nodes.
        // Only use this fallback in the isolated portrait simulator. The
        // shell harness requires the saved provider file and compares bytes.
        app.coordinate(withNormalizedOffset:CGVector(dx:0.88,dy:0.118)).tap()
        sleep(2)
    }
}
