import UIKit
import UniformTypeIdentifiers
import CryptoKit
import WebKit

@main final class Application: UIResponder, UIApplicationDelegate {}

final class Scene: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = Editor()
        self.window = window
        window.makeKeyAndVisible()
    }
    func sceneDidEnterBackground(_ scene: UIScene) { (window?.rootViewController as? Editor)?.stop() }
}

struct Workspace: Codable {
    var files: [String:String]
    var project: String
    var active: String
    struct Failure: LocalizedError {
        let errorDescription: String?
        init(_ message: String) { errorDescription = message }
    }
    static func read(_ folder: URL) throws -> Workspace {
        let fm = FileManager.default
        let keys: Set<URLResourceKey> = [.isSymbolicLinkKey, .isRegularFileKey, .isDirectoryKey, .fileSizeKey]
        var result = [String:String](), total = 0, count = 0
        func scan(_ url: URL, _ prefix: String, _ depth: Int) throws {
            count += 1
            guard depth < 40, count<=2048 else { throw Failure("工程目录数量或深度超过限制") }
            for file in try fm.contentsOfDirectory(at:url, includingPropertiesForKeys:Array(keys), options:.skipsHiddenFiles) {
                let info = try file.resourceValues(forKeys:keys)
                let name = file.lastPathComponent
                if info.isSymbolicLink == true { throw Failure("不支持符号链接 "+name) }
                if ["bin","obj"].contains(name) { continue }
                if info.isDirectory == true { try scan(file,prefix+name+"/",depth+1); continue }
                if ![".jal",".jalproj",".jal.lock",".jalpkg",".png",".jpg",".jpeg",".svg",".json",".txt",".bin"].contains(where:name.hasSuffix) { continue }
                let size = info.fileSize ?? -1
                guard info.isRegularFile == true, size>=0, size<=(16<<20)-total, result.count<1024
                    else { throw Failure("工程最多支持 16 MiB 和 1024 个文件") }
                let input = try FileHandle(forReadingFrom:file)
                defer { try? input.close() }
                let bytes = try input.read(upToCount:size+1) ?? Data()
                guard bytes.count==size else { throw Failure("读取期间文件发生变化 "+name) }
                total += size
                let value = ![".jal",".jalproj",".jal.lock"].contains(where:name.hasSuffix) ? bytes.base64EncodedString() : String(data:bytes,encoding:.utf8)
                guard let value = value else { throw Failure("文件不是 UTF-8 编码 "+name) }
                result[prefix+name]=value
            }
        }
        try scan(folder,"",0)
        guard let project = result.keys.sorted().first(where:{$0.hasSuffix(".jalproj")})
            else { throw Failure("请选择包含 .jalproj 的目录") }
        var snapshot = Workspace(files:result,project:project,active:project)
        snapshot.choose(project)
        return snapshot
    }
    mutating func choose(_ path: String) {
        project=path
        let prefix=String(path.prefix(upTo:path.lastIndex(of:"/").map{path.index(after:$0)} ?? path.startIndex))
        active=files.keys.sorted().first(where:{$0.hasPrefix(prefix) && ($0.hasSuffix("/main.jal") || $0=="main.jal")}) ?? path
    }
}

final class Editor: UIViewController, UITextViewDelegate, UIDocumentPickerDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    private let ink=UIColor(red:0.88,green:0.92,blue:0.96,alpha:1)
    private let mint=UIColor(red:0.47,green:0.91,blue:0.71,alpha:1)
    private let rail=UIColor(red:0.09,green:0.13,blue:0.17,alpha:1)
    private let canvas=UIColor(red:0.067,green:0.094,blue:0.122,alpha:1)
    private let stack=UIStackView(), tabs=UIStackView(), strip=UIScrollView()
    private let source=UITextView(), output=UITextView(), status=UILabel()
    private var heading=UIButton(), play=UIButton(), build=UIButton(), check=UIButton(), export=UIButton(), jump=UIButton()
    private var engine: WKWebView!
    private var workspace=Workspace(files:[:],project:"",active:"")
    private var revision=0, ready=false, busy=false, dirty=false
    private var image: Data?, diagnostic: (String,Int)?
    private var target="wasm32"
    private var exportSuffix:String?
    private var copyID=UUID().uuidString
    private var storage:URL {URL.applicationSupportDirectory.appendingPathComponent(copyID+".json")}
    private var saved:[String:String] {
        get { UserDefaults.standard.dictionary(forKey:"savedWorkspaces") as? [String:String] ?? [:] }
        set { UserDefaults.standard.set(newValue,forKey:"savedWorkspaces") }
    }
    private func restore(_ id:String) {
        do {
            let url=URL.applicationSupportDirectory.appendingPathComponent(id+".json")
            let copy=try JSONDecoder().decode(Workspace.self,from:Data(contentsOf:url))
            copyID=id
            load(copy,false)
        } catch {message(error.localizedDescription)}
    }
    private var watchdog: Timer?
    private func row() -> UIStackView {
        let group=UIStackView()
        group.axis = .horizontal
        group.backgroundColor=rail
        group.isLayoutMarginsRelativeArrangement=true
        group.directionalLayoutMargins = .init(top:0,leading:10,bottom:0,trailing:10)
        group.heightAnchor.constraint(equalToConstant:48).isActive=true
        stack.addArrangedSubview(group)
        return group
    }
    @discardableResult private func button(_ group:UIStackView, _ name:String, _ body:@escaping (Editor)->Void) -> UIButton {
        let b=UIButton(type:.system)
        b.tintColor=ink
        b.setTitle(name,for:.normal)
        b.titleLabel?.font = .preferredFont(forTextStyle:.subheadline)
        b.titleLabel?.adjustsFontForContentSizeCategory=true
        b.titleLabel?.lineBreakMode = .byTruncatingMiddle
        b.addAction(UIAction { [weak self] _ in if let self=self { body(self) } },for:.touchUpInside)
        b.widthAnchor.constraint(greaterThanOrEqualToConstant:50).isActive=true
        group.addArrangedSubview(b)
        return b
    }
    private func message(_ text:String) {
        output.text=text
        output.setContentOffset(.zero,animated:false)
        diagnostic=nil
        jump.isHidden=true
        if UIAccessibility.isVoiceOverRunning { UIAccessibility.post(notification:.announcement,argument:text) }
    }
    private func mark(_ value:Bool) { dirty=value; status.text=value ? "未保存" : "本机副本" }
    private func controls(_ on:Bool) {
        busy=on
        play.isEnabled = ready || on
        check.isEnabled = ready && !on
        build.isEnabled = ready && !on
        play.setTitle(on ? "停止" : "运行",for:.normal)
        play.backgroundColor=on ? UIColor(red:1,green:0.66,blue:0.64,alpha:1) : mint
        if !on { watchdog?.invalidate() }
    }
    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .dark
        view.backgroundColor=canvas
        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints=false
        view.addSubview(stack)
        let safe=view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo:safe.leadingAnchor),stack.trailingAnchor.constraint(equalTo:safe.trailingAnchor),
            stack.topAnchor.constraint(equalTo:safe.topAnchor),stack.bottomAnchor.constraint(equalTo:view.keyboardLayoutGuide.topAnchor)
        ])
        let header=row(), brand=UILabel()
        brand.text="Jalium SDK"
        brand.font = .preferredFont(forTextStyle:.headline)
        brand.textColor=ink
        header.addArrangedSubview(brand)
        let open=button(header,"打开"){_ in}
        open.showsMenuAsPrimaryAction=true
        open.menu=UIMenu(children:[UIDeferredMenuElement.uncached { [weak self] finish in
            guard let self=self else {finish([]);return}
            var items:[UIMenuElement]=[UIAction(title:"从文件选取目录",image:UIImage(systemName:"folder")){ [weak self] _ in
                self?.confirmSwitch {self?.picker()}
            }]
            let keys:Set<URLResourceKey>=[.isDirectoryKey,.isSymbolicLinkKey]
            let local=(try? FileManager.default.contentsOfDirectory(at:URL.documentsDirectory,
                includingPropertiesForKeys:Array(keys),options:.skipsHiddenFiles)) ?? []
            let folders=local.filter { url in
                let info=try? url.resourceValues(forKeys:keys)
                return info?.isDirectory==true && info?.isSymbolicLink != true
            }.sorted{$0.lastPathComponent<$1.lastPathComponent}
            if !folders.isEmpty {
                items.append(UIMenu(title:"本机文稿",options:.displayInline,children:folders.map{url in
                    UIAction(title:url.lastPathComponent,image:UIImage(systemName:"folder.fill")){ [weak self] _ in
                        self?.confirmSwitch {self?.readDirectory(url)}
                    }
                }))
            }
            finish(items)
        }])
        button(header,"保存"){$0.save()}
        export=button(header,"导出"){$0.exportFile()}
        let meta=row()
        heading=button(meta,"") {_ in}
        heading.tintColor=mint
        heading.showsMenuAsPrimaryAction=true
        heading.contentHorizontalAlignment = .leading
        heading.setContentCompressionResistancePriority(.defaultLow,for:.horizontal)
        status.font = .preferredFont(forTextStyle:.footnote)
        status.textColor=ink
        status.setContentHuggingPriority(.required,for:.horizontal)
        meta.addArrangedSubview(status)
        strip.addSubview(tabs)
        tabs.translatesAutoresizingMaskIntoConstraints=false
        tabs.spacing=18
        tabs.isLayoutMarginsRelativeArrangement=true
        tabs.directionalLayoutMargins = .init(top:0,leading:12,bottom:0,trailing:12)
        stack.addArrangedSubview(strip)
        NSLayoutConstraint.activate([strip.heightAnchor.constraint(equalToConstant:46),
            tabs.leadingAnchor.constraint(equalTo:strip.contentLayoutGuide.leadingAnchor),
            tabs.trailingAnchor.constraint(equalTo:strip.contentLayoutGuide.trailingAnchor),
            tabs.topAnchor.constraint(equalTo:strip.contentLayoutGuide.topAnchor),
            tabs.bottomAnchor.constraint(equalTo:strip.contentLayoutGuide.bottomAnchor),
            tabs.heightAnchor.constraint(equalTo:strip.frameLayoutGuide.heightAnchor)])
        for text in [source,output] {
            text.font=UIFontMetrics.default.scaledFont(for:.monospacedSystemFont(ofSize:16,weight:.regular))
            text.adjustsFontForContentSizeCategory=true
            text.textContainerInset=UIEdgeInsets(top:12,left:8,bottom:12,right:8)
            text.backgroundColor=canvas
            text.autocorrectionType = .no
            text.autocapitalizationType = .none
            text.spellCheckingType = .no
            text.smartQuotesType = .no
            text.smartDashesType = .no
            text.smartInsertDeleteType = .no
            text.keyboardDismissMode = .interactive
        }
        source.textColor=ink
        source.accessibilityIdentifier="source"
        source.accessibilityLabel="Jalium 源码"
        source.delegate=self
        let keyboard=UIToolbar()
        keyboard.sizeToFit()
        func key(_ label:String,_ action:@escaping (UITextView)->Void) -> UIBarButtonItem {
            UIBarButtonItem(title:label,primaryAction:UIAction { [weak source] _ in
                if let source=source { action(source) }
            })
        }
        keyboard.items=[key("全选"){$0.selectAll(nil)},key("缩进"){$0.insertText("    ")},
                        key("{"){$0.insertText("{")},key("}"){$0.insertText("}")},
                        key(";"){$0.insertText(";")},.flexibleSpace(),key("收起"){$0.resignFirstResponder()}]
        source.inputAccessoryView=keyboard
        stack.addArrangedSubview(source)
        let bar=row()
        check=button(bar,"检查"){$0.start("check")}
        build=button(bar,"编译"){_ in}
        build.showsMenuAsPrimaryAction=true
        let targets=["wasm32","macos-arm64","macos-x64","linux-arm64","linux-x64","windows-arm64","windows-x64","android-universal","android-arm64","android-x64","ios-arm64"]
        build.menu=UIMenu(title:"编译目标",children:targets.map{ name in
            let formats = name.hasPrefix("android-") ? ["apk","aab"] :
                name=="ios-arm64" ? ["jalios"] : name=="wasm32" ? ["","html","site","pwa"] :
                name.hasPrefix("windows") ? ["","exe","msi","msix","zip"] :
                name.hasPrefix("linux") ? ["","appimage","tar.gz","deb","rpm"] : ["","zip","dmg","pkg"]
            let labels=["jalios":"离线工程 · 交给 Mac","apk":"APK · 安装与升级","aab":"AAB · 商店发布","":"编译程序","html":"离线 HTML","site":"静态网站","pwa":"PWA","zip":"便携应用 ZIP"]
            return UIMenu(title:name,children:formats.map{ format in
                UIAction(title:labels[format] ?? format.uppercased()) { [weak self] _ in
                    self?.target=name+(format.isEmpty ? "" : "/"+format)
                    if name.hasPrefix("android-") {self?.prepareAndroid()}
                    else {self?.start("build")}
                }
            })
        })
        jump=button(bar,"定位"){$0.locate()}
        bar.addArrangedSubview(UIView())
        play=button(bar,"运行") { e in if e.busy {e.stop()} else {e.start("run")} }
        play.widthAnchor.constraint(equalToConstant:88).isActive=true
        play.tintColor=canvas
        output.isEditable=false
        output.textColor=mint
        output.accessibilityIdentifier="output"
        output.accessibilityLabel="输出"
        stack.addArrangedSubview(output)
        output.heightAnchor.constraint(equalTo:source.heightAnchor,multiplier:0.38).isActive=true
        controls(false)
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self,name:"preview")
        engine=WKWebView(frame:.zero,configuration:config)
        engine.navigationDelegate=self
        engine.isHidden=true
        view.addSubview(engine)
        do {
            let sample=Bundle.main.bundleURL.appendingPathComponent("Geometry")
            let html=try String(contentsOf:Bundle.main.bundleURL.appendingPathComponent("engine.html"),encoding:.utf8)
            engine.loadHTMLString(html,baseURL:nil)
            let fm=FileManager.default
            if !fm.fileExists(atPath:URL.documentsDirectory.appendingPathComponent("Geometry").path) {
                try? fm.copyItem(at:sample,to:URL.documentsDirectory.appendingPathComponent("Geometry"))
            }
            load(try Workspace.read(sample),false)
            if let id=UserDefaults.standard.string(forKey:"lastWorkspace") {restore(id)}
        } catch { message(error.localizedDescription) }
    }
    private func load(_ item:Workspace,_ changed:Bool) {
        stop()
        image=nil
        export.isEnabled=false
        workspace=item
        mark(changed)
        heading.setTitle(item.project+"  ▾",for:.normal)
        let paths=item.files.keys.sorted()
        updateMenu()
        for tab in tabs.arrangedSubviews {tab.removeFromSuperview()}
        for path in paths where path.hasSuffix(".jal") || path.hasSuffix(".jalproj") {
            button(tabs,path){$0.select(path)}
        }
        select(item.active)
        message(ready ? "就绪 · 本机预览" : "正在启动编译器…")
    }
    private func updateMenu() {
        var entries:[UIMenuElement]=workspace.files.keys.sorted().filter{$0.hasSuffix(".jalproj")}.map{ path in
            UIAction(title:path) { [weak self] _ in
                guard let self=self else {return}
                self.workspace.choose(path)
                self.load(self.workspace,true)
            }
        }
        let prior=saved.filter{$0.key != copyID}.sorted{$0.value<$1.value}
        if !prior.isEmpty {
            entries.append(UIMenu(title:"已保存的工程",children:prior.map{ id,label in
                UIAction(title:label) { [weak self] _ in self?.confirmSwitch {self?.restore(id)} }
            }))
        }
        heading.menu=UIMenu(title:"当前工程",children:entries)
    }
    private func select(_ file:String) {
        workspace.active=file
        source.text=workspace.files[file]
        source.accessibilityLabel="Jalium 源码 "+file
        source.selectedRange=NSRange(location:0,length:0)
        source.scrollRangeToVisible(source.selectedRange)
        view.layoutIfNeeded()
        for case let tab as UIButton in tabs.arrangedSubviews {
            let selected=tab.currentTitle==file
            tab.tintColor=selected ? mint : ink
            if selected {
                tab.accessibilityTraits.insert(.selected)
                strip.scrollRectToVisible(tab.frame,animated:false)
            } else { tab.accessibilityTraits.remove(.selected) }
        }
    }
    private func locate() {
        guard let (file,line)=diagnostic else { return }
        select(file)
        let lines=source.text.components(separatedBy:"\n")
        guard line>0 && line<=lines.count else { return }
        let offset=lines.prefix(line-1).reduce(0){$0+$1.utf16.count+1}
        source.becomeFirstResponder()
        source.selectedRange=NSRange(location:offset,length:lines[line-1].utf16.count)
        source.scrollRangeToVisible(source.selectedRange)
    }
    func textViewDidChange(_ textView:UITextView) {
        stop()
        image=nil
        export.isEnabled=false
        mark(true)
        workspace.files[workspace.active]=source.text
    }
    private func save() {
        do {
            try FileManager.default.createDirectory(at:storage.deletingLastPathComponent(),withIntermediateDirectories:true)
            try JSONEncoder().encode(workspace).write(to:storage,options:.atomic)
            saved[copyID]=workspace.project+" · "+Date().formatted(date:.numeric,time:.shortened)
            UserDefaults.standard.set(copyID,forKey:"lastWorkspace")
            updateMenu()
            mark(false)
            message("已保存到本机")
        } catch {message(error.localizedDescription)}
    }
    private struct Edition:Decodable {
        struct Pin:Decodable {let included:Bool;let bytes:Int;let sha256:String}
        let components:[String:Pin]
        let version:String
    }
    private weak var componentPicker:UIDocumentPickerViewController?
    private weak var keyPicker:UIDocumentPickerViewController?
    private func androidPin() throws -> Edition.Pin {
        let file=Bundle.main.bundleURL.appendingPathComponent("SDK.json")
        let edition=try JSONDecoder().decode(Edition.self,from:Data(contentsOf:file))
        guard let pin=edition.components["android"], pin.bytes>0, pin.bytes<16<<20 else {
            throw Workspace.Failure("缺少 Android 组件清单")
        }
        return pin
    }
    private func componentFile(_ pin:Edition.Pin)->URL {
        URL.applicationSupportDirectory.appendingPathComponent(pin.sha256+".jalpack")
    }
    private func verifiedPack(_ file:URL,_ pin:Edition.Pin) throws -> Data {
        let meta=try file.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey,.fileSizeKey])
        guard meta.isRegularFile==true && meta.isSymbolicLink != true && meta.fileSize==pin.bytes else {
            throw Workspace.Failure("组件不完整，请选取同版 android.jalpack")
        }
        let handle=try FileHandle(forReadingFrom:file)
        defer {try? handle.close()}
        guard let data=try handle.read(upToCount:pin.bytes+1),data.count==pin.bytes,
              SHA256.hash(data:data).map({String(format:"%02x",$0)}).joined()==pin.sha256 else {
            throw Workspace.Failure("组件校验失败，原版本已保留")
        }
        return data
    }
    private func prepareAndroid() {
        do {
            let pin=try androidPin()
            if pin.included || (try? verifiedPack(componentFile(pin),pin)) != nil {signingKey();return}
            let dialog=UIAlertController(title:"导入 Android 组件",message:"请选择同版 android.jalpack。校验后保存在本机，可离线编译。",preferredStyle:.alert)
            let local=URL.documentsDirectory.appendingPathComponent("android.jalpack")
            if FileManager.default.fileExists(atPath:local.path) {
                dialog.addAction(UIAlertAction(title:"导入本机 android.jalpack",style:.default){ [weak self] _ in
                    self?.importComponent(local)
                })
            }
            dialog.addAction(UIAlertAction(title:"从文件选取组件",style:.default){[weak self] _ in
                guard let self=self else{return}
                let picker=UIDocumentPickerViewController(forOpeningContentTypes:[.data],asCopy:false)
                picker.delegate=self
                self.componentPicker=picker
                self.present(picker,animated:true)
            })
            dialog.addAction(UIAlertAction(title:"取消",style:.cancel))
            present(dialog,animated:true)
        } catch {message(error.localizedDescription)}
    }
    private func importComponent(_ file:URL) {
        let granted=file.startAccessingSecurityScopedResource()
        defer {if granted {file.stopAccessingSecurityScopedResource()}}
        do {
            let pin=try androidPin(), data=try verifiedPack(file,pin)
            try FileManager.default.createDirectory(at:URL.applicationSupportDirectory,withIntermediateDirectories:true)
            try data.write(to:componentFile(pin),options:.atomic)
            message("Android 组件已就绪")
            DispatchQueue.main.async { [weak self] in self?.signingKey() }
        } catch {message(error.localizedDescription)}
    }
    private func signingKey() {
        image=nil
        export.isEnabled=false
        let alert=UIAlertController(title:"签名 Android 应用",
            message:"选择含 RSA 私钥和证书的 PEM 文件。密钥仅用于此次本地签名，升级请使用原密钥并递增 build。",
            preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:"取消",style:.cancel))
        alert.addAction(UIAlertAction(title:"从本机文稿选取",style:.default){[weak self] _ in
            self?.localSigningKey()
        })
        alert.addAction(UIAlertAction(title:"从文件选取 PEM",style:.default){[weak self] _ in
            guard let self=self else {return}
            let picker=UIDocumentPickerViewController(forOpeningContentTypes:[.data],asCopy:false)
            picker.delegate=self
            picker.directoryURL=URL.documentsDirectory
            self.keyPicker=picker
            self.present(picker,animated:true)
        })
        present(alert,animated:true)
    }
    private func localSigningKey() {
        do {
            let keys:Set<URLResourceKey>=[.isRegularFileKey,.isSymbolicLinkKey]
            let files=try FileManager.default.contentsOfDirectory(at:URL.documentsDirectory,
                includingPropertiesForKeys:Array(keys),options:.skipsHiddenFiles).filter{ url in
                guard url.pathExtension.lowercased()=="pem" else {return false}
                let info=try? url.resourceValues(forKeys:keys)
                return info?.isRegularFile==true && info?.isSymbolicLink != true
            }.sorted { $0.lastPathComponent<$1.lastPathComponent }
            let alert=UIAlertController(title:"本机文稿",
                message:files.isEmpty ? "没有 PEM 文件。可通过“从文件选取 PEM”打开其他位置。":"仅在本次签名时读取所选文件。",
                preferredStyle:.alert)
            for url in files {
                alert.addAction(UIAlertAction(title:url.lastPathComponent,style:.default){[weak self] _ in
                    self?.readSigningKey(url)
                })
            }
            alert.addAction(UIAlertAction(title:"取消",style:.cancel))
            present(alert,animated:true)
        } catch {message(error.localizedDescription)}
    }
    private func readSigningKey(_ url:URL) {
        let granted=url.startAccessingSecurityScopedResource()
        defer {if granted {url.stopAccessingSecurityScopedResource()}}
        do {
            let file=try FileHandle(forReadingFrom:url)
            defer {try? file.close()}
            guard let data=try file.read(upToCount:65537), data.count<=65536,
                  let pem=String(data:data,encoding:.utf8) else {throw Workspace.Failure("签名文件无效")}
            start("build",pem:pem)
        } catch {message("请选取有效的签名 PEM，文件不能超过 64 KiB。")}
    }
    private func picker() {
        let picker=UIDocumentPickerViewController(forOpeningContentTypes:[.folder],asCopy:false)
        picker.delegate=self
        picker.directoryURL=URL.documentsDirectory
        present(picker,animated:true)
    }
    private func confirmSwitch(_ action:@escaping ()->Void) {
        if !dirty {action();return}
        let alert=UIAlertController(title:"放弃未保存的修改并打开其他工程？",message:nil,preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:"取消",style:.cancel))
        alert.addAction(UIAlertAction(title:"继续",style:.destructive){_ in action()})
        present(alert,animated:true)
    }
    func documentPicker(_ controller:UIDocumentPickerViewController,didPickDocumentsAt urls:[URL]) {
        guard let url=urls.first else {return}
        if controller===componentPicker {importComponent(url)}
        else if controller===keyPicker {readSigningKey(url)}
        else {readDirectory(url)}
    }
    private func readDirectory(_ url:URL) {
        let granted=url.startAccessingSecurityScopedResource()
        defer {if granted {url.stopAccessingSecurityScopedResource()}}
        var error:NSError?
        NSFileCoordinator().coordinate(readingItemAt:url,options:[],error:&error) { folder in
            do {
                let copy=try Workspace.read(folder)
                copyID=UUID().uuidString
                load(copy,true)
            }
            catch {message(error.localizedDescription)}
        }
        if let error=error {message(error.localizedDescription)}
    }
    private func exportFile() {
        guard let bytes=image else {return}
        do {
            let name=URL(fileURLWithPath:workspace.project).deletingPathExtension().lastPathComponent
            let suffix=exportSuffix.map{"."+$0} ?? (target=="wasm32" ? ".wasm" : target.hasPrefix("windows") ? ".exe" : "")
            let platform=target.components(separatedBy:"/")[0]
            let file=URL.temporaryDirectory.appendingPathComponent(name+"-"+platform+suffix)
            try bytes.write(to:file,options:.atomic)
            present(UIDocumentPickerViewController(forExporting:[file],asCopy:true),animated:true)
        } catch {message(error.localizedDescription)}
    }
    private func preview(_ html:Data) {
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view=WKWebView(frame:.zero,configuration:config)
        let content=UIViewController()
        content.view=view
        content.title="离线预览"
        let nav=UINavigationController(rootViewController:content)
        let appearance=UINavigationBarAppearance()
        appearance.configureWithOpaqueBackground()
        appearance.backgroundColor=rail
        appearance.titleTextAttributes=[.foregroundColor:ink]
        nav.navigationBar.standardAppearance=appearance
        nav.navigationBar.scrollEdgeAppearance=appearance
        nav.navigationBar.tintColor=mint
        nav.overrideUserInterfaceStyle = .dark
        content.navigationItem.leftBarButtonItem=UIBarButtonItem(title:"返回编辑器",primaryAction:UIAction{[weak nav] _ in
            nav?.dismiss(animated:true)
        })
        nav.modalPresentationStyle = .fullScreen
        present(nav,animated:true)
        view.load(html,mimeType:"text/html",characterEncodingName:"utf-8",baseURL:URL(string:"https://preview.invalid/")!)
    }
    private func start(_ action:String,pem:String="") {
        guard ready else {message("编译器尚未就绪，请稍后重试");return}
        image=nil
        export.isEnabled=false
        revision+=1
        controls(true)
        message("正在编译…")
        do {
            var task:[String:Any]=["id":revision,"action":action,"target":target,"pem":pem,
                "snapshot":["files":workspace.files,"project":workspace.project] as [String:Any]]
            if action=="build" && target.hasPrefix("android-") {
                let pin=try androidPin()
                if !pin.included {task["component"]=try verifiedPack(componentFile(pin),pin).base64EncodedString()}
            }
            let input=try JSONSerialization.data(withJSONObject:task).base64EncodedString()
            engine.evaluateJavaScript("startJob('\(input)')"){ [weak self] _,error in
                if let error=error { self?.controls(false); self?.message(error.localizedDescription) }
            }
            watchdog=Timer.scheduledTimer(withTimeInterval:43,repeats:false) { [weak self] _ in
                DispatchQueue.main.async { self?.stop() }
            }
        } catch {controls(false);message(error.localizedDescription)}
    }
    func stop() {
        guard busy else {return}
        revision+=1
        engine.evaluateJavaScript("stopJob()")
        controls(false)
        message("已停止")
    }
    func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
        ready=false
        controls(false)
        message("预览进程已退出，请重新运行")
        webView.reload()
    }
    func userContentController(_ controller:WKUserContentController,didReceive message:WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let raw=message.body as? String,
              let data=try? JSONSerialization.jsonObject(with:Data(raw.utf8)) as? [String:Any],
              let kind=data["type"] as? String else {return}
        if kind=="ready" {
            ready=true
            controls(busy)
            if output.text=="正在启动编译器…" { self.message("就绪 · 本机预览") }
            return
        }
        guard data["id"] as? Int==revision && busy else {return}
        if kind=="running" {self.message("正在运行…");return}
        controls(false)
        if let reason=data["message"] as? String {
            self.message(reason)
            if let file=data["path"] as? String,workspace.files[file] != nil,let line=data["line"] as? Int {
                diagnostic=(file,line)
                jump.isHidden=false
            }
        } else if let encoded=data["image"] as? String,let bytes=Data(base64Encoded:encoded) {
            if data["preview"] as? Bool==true { preview(bytes);self.message("离线预览");return }
            exportSuffix=data["suffix"] as? String
            image=bytes
            export.isEnabled=true
            self.message("编译成功 · \(target) · \(bytes.count) 字节")
        } else if let result=data["output"] as? String {
            self.message("退出码 \(data["status"] as? Int ?? 0)\n"+result)
        } else {self.message("检查通过")}
    }
}
