import UIKit

extension XCTestCase {
    // Seeing the navigation bar only proves that the WebView has opened.
    // Both fixture scenes have non-uniform content inside the central area.
    @MainActor func captureRenderedPreview(_ name:String) {
        let deadline=Date().addingTimeInterval(40)
        repeat {
            Thread.sleep(forTimeInterval:0.5)
            let shot=XCUIScreen.main.screenshot()
            guard let image=shot.image.cgImage,
                  let pixels=CGContext(data:nil,width:32,height:48,bitsPerComponent:8,bytesPerRow:32,
                      space:CGColorSpaceCreateDeviceGray(),bitmapInfo:CGImageAlphaInfo.none.rawValue),
                  let buffer=pixels.data?.assumingMemoryBound(to:UInt8.self) else {continue}
            pixels.draw(image,in:CGRect(x:0,y:0,width:32,height:48))
            let scene=UnsafeBufferPointer(start:buffer.advanced(by:10*32),count:28*32)
            if let high=scene.max(),let low=scene.min(),Int(high)-Int(low)>45 {
                let item=XCTAttachment(screenshot:shot)
                item.name=name;item.lifetime = .keepAlways;add(item)
                return
            }
        } while Date()<deadline
        XCTFail("Preview never drew the scene: "+name)
    }
}
