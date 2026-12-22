import SwiftUI
import UniformTypeIdentifiers

private let lavender = Color(red:0.79,green:0.72,blue:1)
private let backdrop = Color(red:0.052,green:0.052,blue:0.078)

private actor Studio {
    static let shared = Studio()
    private var defaults = [Artwork:CGImage]()

    func picture(_ art: Artwork) throws -> CGImage {
        try Task.checkCancellation()
        if let cached = defaults[art] { return cached }
        let image = try art.render(width: art.banner ? 2240 : 1530)
        if art.value == art.work.info.initial { defaults[art] = image }
        return image
    }

    func save(_ art: Artwork, to url: URL) throws {
        let bitmap = NSBitmapImageRep(cgImage: try art.render(width:2400))
        guard let png = bitmap.representation(using:.png,properties:[:]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        try png.write(to:url,options:.atomic)
    }
}

struct Picture: View {
    let art: Artwork
    @State private var image: CGImage?
    @State private var failed = false

    var body: some View {
        Color.black.opacity(0.22)
            .aspectRatio(art.banner ? 3.25 : 1.7,contentMode:.fit)
            .overlay {
                if failed { Label("绘制失败",systemImage:"exclamationmark.triangle") }
                else if let image { Image(decorative:image,scale:1).resizable() }
                else { ProgressView() }
            }
            .task(id:art) {
                failed = false
                do {
                    let result = try await Studio.shared.picture(art)
                    try Task.checkCancellation()
                    image = result
                } catch { if !Task.isCancelled { failed = true } }
            }
    }
}

struct Detail: View {
    let work: Work
    @Environment(\.dismiss) private var dismiss
    @State private var value: Double
    @State private var source: String?
    @State private var error = ""
    @State private var exporting = false

    init(work: Work) {
        self.work = work
        _value = State(initialValue: Double(work.info.initial))
    }
    var art: Artwork { Artwork(work:work,value:Int(value)) }

    private func export() {
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.png]
        panel.nameFieldStringValue = "\(work.id)-\(Int(value)).png"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        exporting = true
        Task { [snapshot = art] in
            defer { exporting = false }
            do { try await Studio.shared.save(snapshot,to:url) }
            catch { self.error = error.localizedDescription }
        }
    }

    var body: some View {
        VStack(spacing:18) {
            HStack {
                Text(work.info.title).font(.title.bold())
                Spacer()
                Button("完成") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            Group {
                if let source {
                    ScrollView([.horizontal,.vertical]) {
                        Text(source).font(.system(size:14,design:.monospaced))
                            .textSelection(.enabled).padding()
                    }.background(.black.opacity(0.32))
                } else {
                    Picture(art:art).accessibilityLabel(work.info.caption)
                }
            }
            .frame(width:680,height:400)
            .clipShape(RoundedRectangle(cornerRadius:16))
            HStack(spacing:12) {
                let bounds = work.info.range
                Slider(value:$value,in:Double(bounds.lowerBound)...Double(bounds.upperBound),step:1) {
                    Text(work.info.label)
                }
                Text("\(Int(value))").monospacedDigit().frame(width:24)
                Button { value = Double(work.info.initial) } label: {
                    Label("恢复默认参数",systemImage:"arrow.counterclockwise")
                }.labelStyle(.iconOnly).help("恢复默认参数")
                Button(source == nil ? "Jalium 源码" : "返回画面") {
                    if source != nil { source = nil }
                    else if let url = Bundle.main.url(forResource:work.id,withExtension:"jal") {
                        do { source = try String(contentsOf:url,encoding:.utf8) }
                        catch { self.error = error.localizedDescription }
                    } else { error = "找不到作品源码" }
                }
                Button(exporting ? "导出中…" : "导出 PNG",action:export)
                    .keyboardShortcut("s").disabled(exporting).buttonStyle(.borderedProminent)
            }
        }
        .padding(24).background(backdrop)
        .alert("操作失败",isPresented:Binding(get:{ !error.isEmpty },set:{ _ in error = "" })) {
            Button("好") { error = "" }
        } message: { Text(error) }
    }
}

struct Gallery: View {
    private let featured = [Work.tide,.knot,.bloom,.orbit,.dusk,.coral]
    @State private var position = 0
    @State private var selection: Work?
    @State private var search = ""
    @State private var category = "全部"
    @State private var favoritesOnly = false
    @FocusState private var searching: Bool
    @AppStorage("favorites") private var saved = ""
    private var favorites: Set<String> { Set(saved.split(separator:",").map(String.init)) }
    private var results: [Work] {
        let q = search.trimmingCharacters(in:.whitespacesAndNewlines)
        return Work.allCases.filter { work in
            (!favoritesOnly || favorites.contains(work.id)) &&
            (category == "全部" || category == work.info.group) &&
            (q.isEmpty || [work.info.title,work.info.group,work.id].contains { $0.localizedCaseInsensitiveContains(q) })
        }
    }

    private var header: some View {
        HStack(spacing:16) {
            Image(systemName:"square.3.layers.3d").font(.title).foregroundStyle(lavender)
            HStack(spacing:5) { Text("Jalium").bold(); Text("Gallery").foregroundStyle(.secondary) }
            Spacer()
            HStack {
                Image(systemName:"magnifyingglass").foregroundStyle(.secondary)
                TextField("搜索作品",text:$search).textFieldStyle(.plain).focused($searching)
                if !search.isEmpty {
                    Button { search = "" } label: { Image(systemName:"xmark.circle.fill") }
                        .accessibilityLabel("清除搜索").buttonStyle(.plain)
                }
            }
            .font(.body).padding(10).frame(width:230)
            .background(.white.opacity(0.06),in:RoundedRectangle(cornerRadius:11))
            .overlay(RoundedRectangle(cornerRadius:11).stroke(searching ? lavender : .white.opacity(0.1)))
            Button {
                favoritesOnly.toggle()
            } label: {
                Label("我的收藏",systemImage:favoritesOnly ? "heart.fill" : "heart")
                    .font(.body).foregroundStyle(favoritesOnly ? lavender : .primary)
            }.controlSize(.large).keyboardShortcut("l")
        }.font(.title.bold())
    }

    private var banner: some View {
        let work = featured[position]
        return Picture(art:Artwork(work:work,value:work.info.initial,banner:true))
            .id(work)
            .overlay(LinearGradient(colors:[backdrop.opacity(0.96),backdrop.opacity(0.7),.clear,.clear],
                                    startPoint:.leading,endPoint:.trailing))
            .overlay(alignment:.leading) {
                VStack(alignment:.leading,spacing:12) {
                    Label("精选作品",systemImage:"sparkles").foregroundStyle(lavender)
                    Text(work.info.title).font(.system(size:42,weight:.bold))
                    Text(work.info.caption).font(.system(size:15)).shadow(radius:3)
                    Button { selection = work } label: {
                        HStack { Text("探索作品"); Image(systemName:"arrow.right") }
                            .font(.headline).foregroundStyle(.black)
                            .padding(.horizontal,18).padding(.vertical,11)
                            .background(.white,in:RoundedRectangle(cornerRadius:10))
                    }.buttonStyle(.plain).padding(.top,6)
                }.padding(.leading,36)
            }
            .overlay(alignment:.bottomTrailing) {
                HStack(spacing:12) {
                    Text(String(format:"%02d / %02d",position+1,featured.count)).monospacedDigit()
                    ForEach([-1,1],id:\.self) { step in
                        Button {
                            position = (position + featured.count + step) % featured.count
                        } label: {
                            Image(systemName:step < 0 ? "chevron.left" : "chevron.right")
                                .frame(width:36,height:36).background(.black.opacity(0.5),in:Circle())
                        }.buttonStyle(.plain).accessibilityLabel(step < 0 ? "上一幅" : "下一幅")
                    }
                }.padding(20)
            }
            .clipShape(RoundedRectangle(cornerRadius:22))
            .overlay(RoundedRectangle(cornerRadius:22).stroke(.white.opacity(0.12)))
    }

    private func tile(_ work: Work) -> some View {
        let liked = favorites.contains(work.id)
        return Button { selection = work } label: {
            VStack(spacing:11) {
                Picture(art:Artwork(work:work,value:work.info.initial))
                    .clipShape(RoundedRectangle(cornerRadius:15))
                HStack {
                    Text(work.info.title).font(.system(size:17,weight:.semibold))
                    Spacer()
                    Text(work.info.group).foregroundStyle(.secondary)
                }.padding(.horizontal,3)
            }.contentShape(Rectangle())
        }.buttonStyle(.plain)
        .overlay(alignment:.topTrailing) {
            Button {
                var ids = favorites
                ids.formSymmetricDifference([work.id])
                saved = ids.sorted().joined(separator:",")
            } label: {
                Image(systemName:liked ? "heart.fill" : "heart")
                    .font(.title3).foregroundStyle(liked ? lavender : .white)
                    .frame(width:36,height:36).background(.black.opacity(0.48),in:Circle())
            }.buttonStyle(.plain).padding(10)
             .accessibilityLabel((liked ? "取消收藏" : "收藏")+work.info.title)
        }
    }

    var body: some View {
        VStack(spacing:0) {
            header.padding(.horizontal,36).padding(.vertical,18)
            ScrollView {
                VStack(spacing:24) {
                    if !favoritesOnly && search.isEmpty { banner }
                    HStack {
                        Text(favoritesOnly ? "我的收藏" : search.isEmpty ? "作品集" : "搜索结果")
                            .font(.title.bold())
                        Spacer()
                        Picker("作品分类",selection:$category) {
                            ForEach(["全部","几何","自然","波场"],id:\.self) { Text($0) }
                        }.labelsHidden().pickerStyle(.segmented).frame(width:280).controlSize(.large)
                    }
                    if results.isEmpty {
                        VStack(spacing:16) {
                            Text("没有符合条件的作品")
                            Button("查看全部") { favoritesOnly = false; search = ""; category = "全部" }
                        }.padding(60)
                    }
                    LazyVGrid(columns:[GridItem(.adaptive(minimum:265),spacing:20)],spacing:26) {
                        ForEach(results) { tile($0) }
                    }
                }.padding(.horizontal,36).padding(.bottom,36)
            }
        }
        .background(backdrop.ignoresSafeArea())
        .frame(minWidth:830,minHeight:615)
        .preferredColorScheme(.dark).tint(lavender)
        .sheet(item:$selection) { Detail(work:$0).preferredColorScheme(.dark) }
        .onReceive(NotificationCenter.default.publisher(for:.findGallery)) { _ in
            if selection == nil { searching = true }
        }
    }
}

extension Notification.Name {
    static let findGallery = Notification.Name("FindGallery")
}

@main
struct GalleryApp: App {
    init() {
        if CommandLine.arguments.dropFirst().first == "--icon" {
            do {
                let image = try Artwork(work:.tide,value:5).render(width:1024,icon:true)
                let png = NSBitmapImageRep(cgImage:image).representation(using:.png,properties:[:])!
                FileHandle.standardOutput.write(png)
                exit(0)
            } catch { print(error); exit(1) }
        }
    }
    var body: some Scene {
        Window("Jalium Gallery",id:"gallery") { Gallery() }
            .defaultSize(width:1180,height:820)
            .windowStyle(.hiddenTitleBar)
            .commands {
                CommandGroup(after:.textEditing) {
                    Button("搜索作品") { NotificationCenter.default.post(name:.findGallery,object:nil) }
                        .keyboardShortcut("f")
                }
            }
    }
}
