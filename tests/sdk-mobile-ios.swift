import XCTest

// Requires a fresh simulator. The harness copies two examples and an
// ephemeral QA-Signing.pem into Documents outside the project directories.
final class Probe:XCTestCase {
    @MainActor func testMobile() throws {
        continueAfterFailure=false
        let app=XCUIApplication(bundleIdentifier:"org.jalium.preview")
        app.launch()
        let build=app.buttons["编译"], run=app.buttons["运行"], status=app.textViews["output"]
        func wait(_ text:String){
            let condition=NSPredicate(format:"value CONTAINS %@",text)
            let done=XCTNSPredicateExpectation(predicate:condition,object:status)
            XCTAssertEqual(XCTWaiter.wait(for:[done],timeout:45),.completed,String(describing:status.value))
        }
        func tap(_ text:String) {
            let b=app.buttons[text].firstMatch
            XCTAssertTrue(b.waitForExistence(timeout:8),text)
            b.tap()
        }
        func capture(_ name:String) {
            let shot=XCTAttachment(screenshot:XCUIScreen.main.screenshot())
            shot.lifetime = .keepAlways
            shot.name=name
            add(shot)
        }
        let enabled=XCTNSPredicateExpectation(predicate:NSPredicate(format:"enabled == true"),object:build)
        XCTAssertEqual(XCTWaiter.wait(for:[enabled],timeout:45),.completed)
        for project in ["Bay","Catalogue"] {
            tap("打开")
            tap(project)
            XCTAssertTrue(app.staticTexts["未保存"].waitForExistence(timeout:10))
            tap("保存")
            run.tap()
            let back=app.buttons["返回编辑器"]
            XCTAssertTrue(back.waitForExistence(timeout:45))
            captureRenderedPreview(project+"-preview")
            back.tap()
            for (name,option,target) in [
                ("ios-arm64","离线工程 · 交给 Mac","ios-arm64/jalios"),
                ("android-universal","APK · 安装与升级","android-universal/apk"),
                ("android-universal","AAB · 商店发布","android-universal/aab")
            ] {
                build.tap()
                tap(name)
                tap(option)
                if name=="android-universal" {
                    if project=="Bay" && target=="android-universal/apk" &&
                        app.buttons["导入本机 android.jalpack"].waitForExistence(timeout:2) {
                        tap("导入本机 android.jalpack")
                        capture("component")
                    }
                    tap("从本机文稿选取")
                    tap("QA-Signing.pem")
                }
                wait("编译成功 · "+target)
                tap("导出")
                sleep(7)
                capture(project+"-export")
                // Files is a remote view on some simulator versions. Check
                // the saved document independently after the test.
                for _ in 0..<3 {
                    if build.isHittable {break}
                    app.coordinate(withNormalizedOffset:CGVector(dx:0.87,dy:0.115)).tap()
                    sleep(4)
                }
                XCTAssertTrue(build.isHittable)
            }
        }
    }
}
