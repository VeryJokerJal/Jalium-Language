using System.Net;
using System.Security.Cryptography.X509Certificates;
using System.Text;

// This executable is the isolated registry host. It has no endpoints for
// retrieving verification mail, minting reviewer rights or browsing files.
if (args.Length!=6 || !int.TryParse(args[0],out var port) || port is <0 or >65535) {
    Console.Error.WriteLine("usage: Jalium.Registry PORT PRIVATE_DIR CERT.pem KEY.pem PATH_TO_JAL REVIEWER_EMAIL");
    return 64;
}
string PrivateDirectory(string path) {
    var dir = new DirectoryInfo(Path.GetFullPath(path));
    if (dir.LinkTarget!=null) throw new InvalidOperationException("expected a private directory");
    if (OperatingSystem.IsWindows()) dir.Create();
    else {
        const UnixFileMode mode=UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.UserExecute;
        Directory.CreateDirectory(dir.FullName,mode);
        if ((File.GetUnixFileMode(dir.FullName) & ~mode)!=0)
            throw new InvalidOperationException("select a new directory or an existing owner-only directory");
    }
    return dir.FullName;
}
string root=PrivateDirectory(args[1]), outbox=PrivateDirectory(Path.Combine(root,"mail")),
       staging=PrivateDirectory(Path.Combine(root,"inspection")), cli=Path.GetFullPath(args[4]),
       reviewer=Database.Email(args[5]);
if (!File.Exists(cli)) throw new FileNotFoundException("missing SDK validator",cli);
using var certificate = X509Certificate2.CreateFromPemFile(args[2],args[3]);
var store = new Store(Path.Combine(root,"registry.sqlite"));
store.Initialize();
const int limit = 128<<20;
var builder = WebApplication.CreateSlimBuilder();
builder.Configuration.Sources.Clear();
builder.Logging.ClearProviders();
builder.WebHost.ConfigureKestrel(k=>{
    k.AddServerHeader=false;
    k.Limits.MaxRequestBodySize=limit;
    k.Limits.MaxConcurrentConnections=32;
    k.Listen(IPAddress.Loopback,port,listen=>listen.UseHttps(certificate));
});
var app = builder.Build();
using var slots = new SemaphoreSlim(2);
app.Use(async (context,next)=>{
    context.Response.Headers.CacheControl="no-store";
    try { await next(context); }
    catch (Problem p) {
        context.Response.StatusCode=p.Status;
        await context.Response.WriteAsync(p.Message+"\n");
    }
    catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested) {}
    catch (Exception e) {
        Console.Error.WriteLine("registry failure: "+e.GetType().Name);
        if (!context.Response.HasStarted) {
            context.Response.StatusCode=503;
            await context.Response.WriteAsync("registry temporarily unavailable\n");
        }
    }
});
static string Token(HttpRequest request) {
    var header = request.Headers.Authorization.ToString();
    return header.StartsWith("Bearer ",StringComparison.Ordinal) ? header[7..] : "";
}
static async Task<byte[]> ReadBody(HttpRequest request,int max,CancellationToken ct) {
    if (request.ContentLength is not long count || count>max) throw new Problem(413,"expected a bounded request");
    var data = new byte[(int)count];
    await request.Body.ReadExactlyAsync(data,ct);
    return data;
}

app.MapPost("/v1/publish/{id}/{version}",async (HttpRequest req,string id,string version,CancellationToken ct)=>{
    Database.Identity(id,version);
    var token=Token(req);
    var grant=store.Write(d=>d.Authority(id,d.Authenticate(token,reviewer)));
    if (!await slots.WaitAsync(TimeSpan.FromSeconds(5),ct)) throw new Problem(429,"review busy");
    try {
        var data=await ReadBody(req,limit,ct);
        var inspection=await Inspection.Check(cli,staging,id,version,data,ct);
        ct.ThrowIfCancellationRequested();
        return Results.Text(store.Write(d=>d.Publish(id,version,token,reviewer,grant,inspection,data))+"\n");
    } finally { slots.Release(); }
});
app.MapPost("/v1/{op}",async (HttpRequest req,string op,CancellationToken ct)=>{
    var count=op switch {
        "whoami" or "logout" or "queue" => 0,
        "login" or "org" or "search" => 1,
        "register" or "verify" or "grant" or "revoke" or "transfer" or "status" => 2,
        "appeal" or "approve" or "reject" or "quarantine" or "restore" or "yank" => 3,
        _ => throw new Problem(404,"unknown operation")
    };
    string body;
    try { body = new UTF8Encoding(false,true).GetString(await ReadBody(req,4096,ct)); }
    catch (DecoderFallbackException) { throw new Problem(400,"invalid UTF-8"); }
    string[] fields = body=="" && count==0 ? [] : body.Split('\n');
    if (fields.Length!=count || fields.Any(f=>f.Length>512 || f.Any(char.IsControl) ||
        (op!="search" && string.IsNullOrWhiteSpace(f)))) throw new Problem(400,"invalid fields for "+op);
    var answer=store.Write(d=>d.Action(op,fields,Token(req),reviewer,outbox));
    return Results.Text(answer+"\n");
});
app.MapGet("/v1/index/{id}",(string id)=>Results.Text(store.Write(d=>d.Index(id,true))));
app.MapGet("/v1/blocks",()=>Results.Text(store.Write(d=>d.Policy())));
app.MapGet("/{leaf}",(HttpRequest req,string leaf)=>{
    if (leaf.EndsWith(".jalindex",StringComparison.Ordinal))
        return Results.Text(store.Write(d=>d.Index(leaf[..^9])));
    if (!leaf.EndsWith(".jalpkg",StringComparison.Ordinal) || leaf.LastIndexOf('-') is not >0)
        throw new Problem(404,"not found");
    var i=leaf.LastIndexOf('-');
    var bytes=store.Write(d=>d.Download(leaf[..i],leaf[(i+1)..^7],req.Headers.IfMatch.ToString()));
    return Results.Bytes(bytes,"application/octet-stream");
});
await app.StartAsync();
Console.WriteLine(app.Urls.Single());
await app.WaitForShutdownAsync();
return 0;
