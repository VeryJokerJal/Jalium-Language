import AppKit

enum Work: String, CaseIterable, Identifiable {
    case knot, bloom, orbit, dusk, coral, tide
    var id: String { rawValue }
    typealias Info = (title: String, group: String, caption: String, label: String,
                      range: ClosedRange<Int>, initial: Int, count: Int, tint: Int, base: Int)
    var info: Info {
        switch self {
        case .knot: return ("绯色纽结","几何","交错的环面曲线，织成一束流动的丝线。","绕行圈数",1...9,3,2402,0x732539,0x1c0e20)
        case .bloom: return ("星籽花序","自然","微调种子的发散角，观察螺旋如何生长。","角度偏移",0...80,38,3200,0x125553,0x031b24)
        case .orbit: return ("弦月轨道","几何","沿圆周连接倍数点，让直线包络出曲面。","倍数",2...31,5,1440,0x26399c,0x060d28)
        case .dusk: return ("落日切片","波场","层层圆弧沿波面展开，折出暮色的余温。","层间距",3...20,13,56,0xac4934,0x331730)
        case .coral: return ("珊瑚之森","自然","从一根枝条开始，递归生长十二层。","分叉角度",12...48,26,8190,0x683773,0x180e2a)
        case .tide: return ("引力潮汐","波场","三组波形相互叠加，勾勒出起伏的光之山脉。","空间频率",2...12,5,43290,0x553699,0x0c102a)
        }
    }

    func samples(_ value: Int) throws -> [CGFloat] {
        guard let url = Bundle.main.url(forAuxiliaryExecutable: id), info.range.contains(value)
        else { throw CocoaError(.fileReadNoSuchFile) }
        let task = Process(), input = Pipe(), output = Pipe()
        task.executableURL = url
        task.standardInput = input
        task.standardOutput = output
        try task.run()
        input.fileHandleForWriting.write(Data([UInt8(value)]))
        input.fileHandleForWriting.closeFile()
        let bytes = output.fileHandleForReading.readDataToEndOfFile()
        task.waitUntilExit()
        var values = [CGFloat]()
        var n: CGFloat = 0
        for b in bytes {
            if b == 10 { values.append(n); n = 0 }
            else if (48...57).contains(b) { n = n * 10 + CGFloat(b-48) }
            else { throw CocoaError(.fileReadCorruptFile) }
        }
        guard task.terminationStatus == 0, values.count == info.count else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return values
    }
}

func rgb(_ hex: Int, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(red: CGFloat(hex>>16)/255, green: CGFloat(hex>>8 & 255)/255,
            blue: CGFloat(hex & 255)/255, alpha: alpha)
}

struct Artwork: Hashable {
    let work: Work
    let value: Int
    var banner = false

    func render(width: Int, icon: Bool = false) throws -> CGImage {
        let data = try work.samples(value)
        let w = CGFloat(width), h = icon ? w : round(w / (banner ? 3.25 : 1.7))
        let space = CGColorSpaceCreateDeviceRGB()
        guard let c = CGContext(data: nil, width: width, height: Int(h), bitsPerComponent: 8,
                                bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { throw CocoaError(.fileWriteUnknown) }
        c.translateBy(x: 0, y: h)
        c.scaleBy(x: 1, y: -1)
        if icon {
            c.addPath(CGPath(roundedRect: CGRect(x: w*0.09,y: h*0.09,width: w*0.82,height: h*0.82),
                             cornerWidth: w*0.19, cornerHeight: h*0.19, transform: nil))
            c.clip()
        }
        let center = CGPoint(x: w * (banner ? 0.69 : 0.5), y: h/2)
        let tau = 2 * CGFloat.pi
        func glow(_ point: CGPoint, _ radius: CGFloat, _ colors: [CGColor]) {
            let gradient = CGGradient(colorsSpace: space, colors: colors as CFArray, locations: nil)!
            c.drawRadialGradient(gradient, startCenter: point, startRadius: 0, endCenter: point,
                                 endRadius: radius, options: .drawsAfterEndLocation)
        }
        func dot(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ color: CGColor) {
            c.setFillColor(color)
            c.fillEllipse(in: CGRect(x:x-r,y:y-r,width:2*r,height:2*r))
        }
        glow(center,h*0.82,[rgb(work.info.tint),rgb(work.info.base)])
        var seed = 7357
        func random() -> CGFloat {
            seed = seed * 16807 % 2147483647
            return CGFloat(seed)/2147483647
        }
        for _ in 0..<Int(900*w/h) {
            dot(random()*w,random()*h,(0.25+pow(random(),5)*1.6)*h/600,rgb(0xf0ddff,0.48))
        }
        if work != .tide {
            c.translateBy(x:center.x,y:center.y)
            c.scaleBy(x:h/600,y:h/600)
            c.setBlendMode(.plusLighter)
        }
        switch work {
        case .tide:
            let sky = CGPoint(x:center.x,y:h*(icon ? 0.36 : 0.30))
            glow(sky,h*0.46,[rgb(0xf7dbff,0.8),rgb(0xaa77ff,0.4),rgb(0x826eff,0)])
            let radius = h * (icon ? 0.17 : 0.13)
            c.saveGState()
            c.addEllipse(in:CGRect(x:sky.x-radius,y:sky.y-radius,width:2*radius,height:2*radius))
            c.clip()
            glow(CGPoint(x:sky.x,y:sky.y-radius),radius*2,[rgb(0xffffff),rgb(0xbd94ff)])
            c.restoreGState()
            let stops = [0x8173fe,0x7863f8,0xe79cff,0x918aff,0x5bdeff].map { rgb($0) }
            let line = CGGradient(colorsSpace:space, colors:stops as CFArray, locations:nil)!
            for row in 0..<90 {
                let path = CGMutablePath()
                for i in 0...480 {
                    let u = CGFloat(i)/480
                    let y = (data[row*481+i]-1280)/1280
                    let base = 0.53 + CGFloat(row)*0.0059 + y*0.24
                    let p = CGPoint(x:w*u,y:h*(base+0.058*sin(12*u+CGFloat(row)*0.034)))
                    if i == 0 { path.move(to:p) } else { path.addLine(to:p) }
                }
                c.saveGState()
                c.setLineWidth(h/600 * (row%5 == 0 ? 2.2 : 1.25))
                c.addPath(path)
                c.replacePathWithStrokedPath()
                c.clip()
                c.drawLinearGradient(line,start:.zero,end:CGPoint(x:w,y:0),options:[])
                c.restoreGState()
                path.addLine(to:CGPoint(x:w,y:h))
                path.addLine(to:CGPoint(x:0,y:h))
                c.addPath(path)
                c.setFillColor(rgb(0x0c0c26,0.12))
                c.fillPath()
            }
        case .knot:
            c.rotate(by:-0.35)
            c.scaleBy(x:0.87,y:0.87)
            c.setLineWidth(1.3)
            for j in 0..<100 {
                let phase = CGFloat(j)*tau/100
                for i in stride(from:0,to:data.count,by:2) {
                    let a = data[i]*tau/1200, b = data[i+1]*tau/1200
                    let r = 197 + 90*cos(b) + 52*cos(phase+b)
                    let p = CGPoint(x:r*cos(a)*1.2,y:r*sin(a)*0.84+60*sin(b+phase))
                    if i == 0 { c.move(to:p) } else { c.addLine(to:p) }
                }
                c.setStrokeColor(j%5 == 0 ? rgb(0xffbc73,0.42) : rgb(0xff6639,0.17))
                c.strokePath()
            }
        case .bloom:
            for (i,v) in data.enumerated() {
                let a = v * .pi / 180000, r = sqrt(CGFloat(i))*7.6
                c.saveGState()
                c.translateBy(x:r*cos(a),y:r*sin(a))
                c.rotate(by:a+0.7)
                c.scaleBy(x:1.7,y:0.78)
                dot(0,0,2+r*0.01,NSColor(srgbRed:0.28,green:0.99,blue:min(1,r/320),alpha:1-CGFloat(i)/3400).cgColor)
                c.restoreGState()
            }
        case .orbit:
            c.setLineWidth(1.2)
            for (i,v) in data.enumerated() {
                let a = CGFloat(i)*tau/1440, b = v*tau/1440
                c.move(to:CGPoint(x:282*cos(a),y:282*sin(a)))
                c.addLine(to:CGPoint(x:282*cos(b),y:282*sin(b)))
                c.setStrokeColor(rgb(0x258aff,0.24))
                c.strokePath()
            }
        case .dusk:
            c.scaleBy(x:0.86,y:0.86)
            c.setLineWidth(2.5)
            for (i,v) in data.enumerated() {
                let r = sqrt(v)/3.5
                c.saveGState()
                c.translateBy(x:0,y:190-CGFloat(i)*7)
                c.rotate(by:0.36*sin(CGFloat(i)*0.09))
                c.setStrokeColor(rgb(0xff6232+i*0x200))
                c.strokeEllipse(in:CGRect(x:-r,y:-r*0.39,width:2*r,height:r*0.78))
                c.restoreGState()
            }
        case .coral:
            var i = 0
            func branch(_ p: CGPoint) {
                let d = data[i], a = data[i+1] * .pi / 180
                i += 2
                let length = 110*pow(0.81,12-d)
                let q = CGPoint(x:p.x+length*cos(a),y:p.y+length*sin(a))
                c.setLineWidth(d*0.55)
                c.setStrokeColor(rgb(0xeda7fc,0.56))
                c.strokeLineSegments(between:[p,q])
                if d == 1 { dot(q.x,q.y,2,rgb(0xffab6c,0.7)) }
                else { branch(q); branch(q) }
            }
            branch(CGPoint(x:0,y:280))
        }
        guard let image = c.makeImage() else { throw CocoaError(.fileWriteUnknown) }
        return image
    }
}
