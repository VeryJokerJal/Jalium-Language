import XCTest
final class Probe: XCTestCase {
    @MainActor func testEditor() throws {
        continueAfterFailure=false
        let app=XCUIApplication(bundleIdentifier:"org.jalium.preview")
        app.launch()
        let editor=app.textViews["source"], output=app.textViews["output"]
        XCTAssertTrue(editor.waitForExistence(timeout:12))
        func text(_ s:String) {
            for _ in 0..<25 {
                if (output.value as? String ?? "").contains(s) {return}
                usleep(250000)
            }
            XCTFail("Expected "+s+", got "+String(describing:output.value))
        }
        func replace(_ s:String) {
            editor.tap()
            XCTAssertTrue(app.buttons["全选"].waitForExistence(timeout:6))
            app.buttons["全选"].tap()
            editor.typeText(s)
            XCTAssertEqual(editor.value as? String,s)
            if app.buttons["收起"].exists { app.buttons["收起"].tap() }
        }
        func waitForCompiler() {
            let enabled=NSPredicate(format:"enabled == true")
            let ready=XCTNSPredicateExpectation(predicate:enabled,object:app.buttons["运行"])
            XCTAssertEqual(XCTWaiter.wait(for:[ready],timeout:30),.completed)
        }
        waitForCompiler()
        app.buttons["打开"].tap()
        app.buttons["Geometry"].tap()
        XCTAssertTrue(app.staticTexts["未保存"].waitForExistence(timeout:5))
        app.buttons["运行"].tap()
        text("42")
        let good="use Std.Math;\nuse Geometry;\nmain = { print area(Math.max(4, 6), 9); 0; }\n"
        replace("use Geometry;\nmain = { print bad(); 0; }")
        app.buttons["检查"].tap()
        text("src/main.jal:2:")
        app.buttons["定位"].tap()
        replace(good)
        app.buttons["检查"].tap()
        text("检查通过")
        app.buttons["保存"].tap()
        text("已保存")
        app.buttons["运行"].tap()
        text("54")
        replace("main [i=0] = { i==2 => 0; next 1; }")
        app.buttons["运行"].tap()
        text("正在运行")
        app.buttons["停止"].tap()
        text("已停止")
        app.terminate()
        app.launch()
        waitForCompiler()
        app.buttons["运行"].tap()
        text("54")
        app.buttons["编译"].tap()
        app.buttons["wasm32"].tap()
        app.buttons["编译程序"].tap()
        text("编译成功")
        app.buttons["打开"].tap()
        app.buttons["Catalogue"].tap()
        app.buttons["编译"].tap()
        app.buttons["wasm32"].tap()
        app.buttons["离线 HTML"].tap()
        text("编译成功 · wasm32/html")
        app.buttons["保存"].tap()
        text("已保存")
        app.buttons["打开"].tap()
        app.buttons["Packages"].tap()
        app.buttons["Charts/Charts.jalproj  ▾"].tap()
        app.buttons.matching(identifier:"Plot/Plot.jalproj").allElementsBoundByIndex.last!.tap()
        app.buttons["运行"].tap()
        text("42")
        app.buttons["编译"].tap()
        app.buttons["wasm32"].tap()
        app.buttons["编译程序"].tap()
        text("编译成功")
        app.buttons["导出"].tap()
        sleep(2)
        let save=app.buttons["DOCPicker.actionButton"]
        XCTAssertTrue(save.waitForExistence(timeout:10))
        save.tap()
        XCTAssertTrue(save.waitForNonExistence(timeout:10))
    }
}
