import XCTest

// Edit a small module in the simulator, preview the change, then export
// through the system file provider. The shell harness verifies the result.
final class Probe:XCTestCase {
    @MainActor func testEdit() throws {
        continueAfterFailure=false
        let app=XCUIApplication(bundleIdentifier:"org.jalium.preview")
        app.launch()
        let editor=app.textViews["source"], build=app.buttons["编译"]
        func tap(_ text:String){
            let button=app.buttons[text].firstMatch
            XCTAssertTrue(button.waitForExistence(timeout:12),text)
            button.tap()
        }
        let ready=XCTNSPredicateExpectation(predicate:NSPredicate(format:"enabled == true"),object:build)
        XCTAssertEqual(XCTWaiter.wait(for:[ready],timeout:45),.completed)
        tap("打开"); tap("Edited")
        XCTAssertTrue(app.staticTexts["未保存"].waitForExistence(timeout:10))
        tap("mode.jal")
        editor.tap()
        tap("全选")
        editor.typeText("editedMode()=1;")
        XCTAssertEqual(editor.value as? String,"editedMode()=1;")
        if app.buttons["收起"].exists {tap("收起")}
        tap("保存"); tap("运行")
        let back=app.buttons["返回编辑器"]
        XCTAssertTrue(back.waitForExistence(timeout:45))
        captureRenderedPreview("Edited-preview")
        back.tap()
        tap("编译"); tap("ios-arm64"); tap("离线工程 · 交给 Mac")
        let done=XCTNSPredicateExpectation(predicate:NSPredicate(format:"value CONTAINS '编译成功 · ios-arm64/jalios'"),
                                          object:app.textViews["output"])
        XCTAssertEqual(XCTWaiter.wait(for:[done],timeout:45),.completed)
        tap("导出")
        sleep(7)
        for _ in 0..<3 {
            if build.isHittable {break}
            app.coordinate(withNormalizedOffset:CGVector(dx:0.87,dy:0.115)).tap()
            sleep(4)
        }
        XCTAssertTrue(build.isHittable)
    }
}
