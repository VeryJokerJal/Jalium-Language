// Installed Mac helper. Only the SDK's launcher and verified scene enter Payload.
// The profile and Keychain identity are supplied at the last step on the Mac.
import Foundation
import Security
import CryptoKit
import CoreGraphics
import ImageIO

typealias Plist = [String:Any]
struct Failure: Error { let message:String }
func check(_ ok:Bool,_ message:String) throws {
    if !ok { throw Failure(message:message) }
}
@discardableResult func run(_ tool:String,_ args:[String]) throws -> Data {
    let process=Process(), pipe=Pipe()
    process.executableURL=URL(fileURLWithPath:tool)
    process.arguments=args
    process.standardOutput=pipe
    try process.run()
    let output=pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    if process.terminationStatus != 0 {
        FileHandle.standardError.write(output)
        throw Failure(message:"\(tool) exited \(process.terminationStatus)")
    }
    return output
}
func plist(_ data:Data) throws -> Plist {
    guard let value=try PropertyListSerialization.propertyList(from:data,options:[],format:nil) as? Plist
        else {throw Failure(message:"invalid property list")}
    return value
}
func write(_ value:Plist,_ path:URL) throws {
    try PropertyListSerialization.data(fromPropertyList:value,format:.xml,options:0).write(to:path)
}
func signing(_ file:URL,_ identity:String,_ id:String,_ dev:Bool,_ app:URL,_ work:URL) throws -> [String] {
    let profile=app.appendingPathComponent("embedded.mobileprovision")
    let meta=try file.resourceValues(forKeys:[.fileSizeKey,.isRegularFileKey,.isSymbolicLinkKey])
    try check(meta.isRegularFile==true && meta.isSymbolicLink != true && (meta.fileSize ?? Int.max)<(4<<20),
              "expected a regular provisioning profile")
    try FileManager.default.copyItem(at:file,to:profile)
    let p=try plist(run("/usr/bin/security",["cms","-D","-i",profile.path]))
    guard let from=p["CreationDate"] as? Date, let until=p["ExpirationDate"] as? Date,
          let team=(p["TeamIdentifier"] as? [String])?.first,
          let prefix=(p["ApplicationIdentifierPrefix"] as? [String])?.first,
          let platforms=p["Platform"] as? [String], platforms.contains("iOS"),
          let certificates=p["DeveloperCertificates"] as? [Data],
          let ent=p["Entitlements"] as? Plist,
          let allowed=ent["application-identifier"] as? String else {
        throw Failure(message:"incomplete iOS provisioning profile")
    }
    try check(from<=Date() && Date()<until,"expired or not yet valid provisioning profile")
    let appID=prefix+"."+id
    try check(ent["com.apple.developer.team-identifier"] as? String==team &&
              (allowed==appID || (dev && allowed.hasSuffix(".*") && appID.hasPrefix(allowed.dropLast()))),
              "profile team or application identifier mismatch")
    let devices=p["ProvisionedDevices"] as? [String]
    try check(p["ProvisionsAllDevices"] as? Bool != true && ent["get-task-allow"] as? Bool==dev &&
              (dev ? !(devices ?? []).isEmpty : devices==nil && ent["beta-reports-active"] as? Bool==true),
              dev ? "expected a development profile with devices" : "expected App Store distribution profile")
    let valid=String(decoding:try run("/usr/bin/security",["find-identity","-v","-p","codesigning"]),as:UTF8.self)
    var matches=[String]()
    for data in certificates {
        guard let cert=SecCertificateCreateWithData(nil,data as CFData),
              let label=SecCertificateCopySubjectSummary(cert) as String? else {continue}
        // codesign and security use the certificate SHA-1 fingerprint for identity selection.
        let fingerprint=Insecure.SHA1.hash(data:data).map{String(format:"%02X",$0)}.joined()
        let prefix=dev ? "Apple Development: " : "Apple Distribution: "
        if (identity==label || identity.uppercased()==fingerprint) && label.hasPrefix(prefix) &&
           valid.contains(" "+fingerprint+" \"") { matches.append(fingerprint) }
    }
    try check(matches.count==1,"select one valid Keychain signing identity listed by this profile")
    var requested:Plist=["application-identifier":appID,"com.apple.developer.team-identifier":team,"get-task-allow":dev]
    if !dev {requested["beta-reports-active"]=true}
    let rights=work.appendingPathComponent("Entitlements.plist")
    try write(requested,rights)
    return ["--sign",matches[0],"--entitlements",rights.path,"--generate-entitlement-der"]
}
func icons(_ work:URL,_ app:URL,_ platform:String) throws -> Plist {
    let catalog=work.appendingPathComponent("Jalium.xcassets")
    let set=catalog.appendingPathComponent("AppIcon.appiconset")
    try FileManager.default.createDirectory(at:set,withIntermediateDirectories:true)
    let source=work.appendingPathComponent("icon.png")
    guard let src=CGImageSourceCreateWithURL(source as CFURL,nil),
          let image=CGImageSourceCreateImageAtIndex(src,0,nil),
          let context=CGContext(data:nil,width:1024,height:1024,bitsPerComponent:8,bytesPerRow:0,
                                space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue),
          let out=CGImageDestinationCreateWithURL(set.appendingPathComponent("App.png") as CFURL,
                                                  "public.png" as CFString,1,nil)
        else {throw Failure(message:"could not prepare app icon")}
    let rect=CGRect(x:0,y:0,width:1024,height:1024)
    context.setFillColor(red:1,green:1,blue:1,alpha:1)
    context.fill(rect)
    context.interpolationQuality = .high
    context.draw(image,in:rect)
    guard let bitmap=context.makeImage() else {throw Failure(message:"invalid icon pixels")}
    CGImageDestinationAddImage(out,bitmap,nil)
    try check(CGImageDestinationFinalize(out),"failed to encode app icon")
    let info:Plist=["author":"jalium","version":1]
    try JSONSerialization.data(withJSONObject:["info":info]).write(to:catalog.appendingPathComponent("Contents.json"))
    let single=["idiom":"universal","platform":"ios","size":"1024x1024","filename":"App.png"]
    try JSONSerialization.data(withJSONObject:["info":info,"images":[single]] as Plist)
        .write(to:set.appendingPathComponent("Contents.json"))
    let parts=work.appendingPathComponent("icons.plist")
    try run("/usr/bin/xcrun",["--sdk",platform,"actool",catalog.path,"--compile",app.path,"--platform",platform,
          "--minimum-deployment-target","16.0","--target-device","iphone","--target-device","ipad",
          "--app-icon","AppIcon","--output-partial-info-plist",parts.path,"--errors","--warnings"])
    let result=try plist(Data(contentsOf:parts))
    try check(result["CFBundleIcons"] != nil,"actool produced no primary app icon")
    return result
}
func build(_ args:[String]) throws {
    try check(args.count==10,"jal-ios is invoked through jal ui package")
    let work=URL(fileURLWithPath:args[1]), mode=args[2], id=args[3], version=args[5], number=args[6]
    let sim=mode=="simulator",dev=mode=="development"
    let app=work.appendingPathComponent("Payload/Jalium.app")
    try check(work.path.hasPrefix("/") && FileManager.default.fileExists(atPath:app.appendingPathComponent("scene.wasm").path),
              "missing validated mobile scene")
    let platform=sim ? "iphonesimulator" : "iphoneos"
    try check(sim || dev || mode=="ipa","unknown iOS export mode")
    try check(!id.contains("_") && id.contains(".") && version.range(of:"^[0-9]+[.][0-9]+[.][0-9]+$",options:.regularExpression) != nil &&
              (Int(number) ?? 0)>0,"invalid bundle identifier, version or build")
    let sign=sim ? ["--sign","-"] : try signing(URL(fileURLWithPath:args[8]),args[7],id,dev,app,work)
    let sdk=String(decoding:try run("/usr/bin/xcrun",["--sdk",platform,"--show-sdk-version"]),as:UTF8.self)
        .trimmingCharacters(in:.whitespacesAndNewlines)
    let scene=["UISceneConfigurationName":"Jalium","UISceneDelegateClassName":"WindowDelegate"]
    var info:Plist=[
        "CFBundleIdentifier":id,"CFBundleDisplayName":args[4],"CFBundleName":"Jalium","CFBundleExecutable":"Jalium",
        "CFBundleVersion":number,"CFBundleShortVersionString":version,"CFBundlePackageType":"APPL",
        "CFBundleInfoDictionaryVersion":"6.0","CFBundleDevelopmentRegion":"en","MinimumOSVersion":"16.0",
        "CFBundleSupportedPlatforms":[sim ? "iPhoneSimulator":"iPhoneOS"],"DTPlatformName":platform,
        "DTPlatformVersion":sdk,"DTSDKName":platform+sdk,"UIDeviceFamily":[1,2],"LSRequiresIPhoneOS":true,
        "UILaunchScreen":Plist(),"UIApplicationSceneManifest":["UIApplicationSupportsMultipleScenes":false,
            "UISceneConfigurations":["UIWindowSceneSessionRoleApplication":[scene]]] as Plist,
        "UISupportedInterfaceOrientations":["Portrait","PortraitUpsideDown","LandscapeLeft","LandscapeRight"].map{"UIInterfaceOrientation"+$0}
    ]
    info.merge(try icons(work,app,platform)){old,_ in old}
    try write(info,app.appendingPathComponent("Info.plist"))
    try run("/usr/bin/codesign",["--force"]+sign+[app.path])
    try run("/usr/bin/codesign",["--verify","--strict","--deep",app.path])
    if !sim {
        try run("/usr/bin/ditto",["-c","-k","--keepParent","--norsrc",work.appendingPathComponent("Payload").path,args[9]])
    }
    print("Verified \(mode) · \(id) · \(version) (\(number))")
}
do { try build(CommandLine.arguments) }
catch {
    let message=(error as? Failure)?.message ?? error.localizedDescription
    FileHandle.standardError.write(Data(("Jalium iOS: "+message+"\n").utf8))
    exit(65)
}
