using System.Diagnostics;

sealed record Inspection(string Kind, string Review) {
    // The native SDK verifies JPK1, every payload, the ABI, native target
    // headers and portable IR. Never load a DLL or run package code here.
    public static async Task<Inspection> Check(string cli, string dir, string id, string version,
                                                byte[] bytes, CancellationToken cancel) {
        string path = Path.Combine(dir,Guid.NewGuid().ToString("N")+".jalpkg");
        try {
            await File.WriteAllBytesAsync(path,bytes,cancel);
            var start = new ProcessStartInfo(cli) {
                WorkingDirectory = dir, UseShellExecute = false,
                RedirectStandardOutput = true, RedirectStandardError = true,
                RedirectStandardInput = true, ArgumentList = { "registry", "inspect", path }
            };
            start.Environment.Clear();
            using var child = Process.Start(start) ?? throw new Problem(503,"inspection unavailable");
            child.StandardInput.Close();
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            timeout.CancelAfter(TimeSpan.FromSeconds(15));
            using var kill = timeout.Token.Register(()=> {
                try { if (!child.HasExited) child.Kill(true); } catch (InvalidOperationException) {}
            });
            var errors = child.StandardError.ReadToEndAsync(timeout.Token);
            var report = child.StandardOutput.ReadToEndAsync(timeout.Token);
            await child.WaitForExitAsync(timeout.Token);
            var error = (await errors).Trim();
            var lines = (await report).Replace("\r","").Split('\n');
            if (child.ExitCode!=0)
                throw new Problem(422,"invalid JPK1: "+new string(error.Split('\n')[0].Where(c=>!char.IsControl(c)).Take(200).ToArray()));
            var header = lines[0].Split(' ');
            if (header.Length!=6 || header[0]!="JAUDIT1" || header[1]!=id || header[2]!=version ||
                header[3] is not ("source" or "native" or "portable") || header[4]!=Database.Hash(bytes) ||
                header[5] is not ("ok" or "resource"))
                throw new Problem(422,"package identity, digest or format mismatch");
            return new(header[3],header[5]=="ok" ? "" : "executable or nested archive declared as a resource");
        } finally { File.Delete(path); }
    }
}

sealed partial class Database {
    public string Publish(string id, string v, string token, string reviewer, long grant,
                          Inspection result, byte[] data) {
        var u = Authenticate(token,reviewer);
        if (Authority(id,u,grant)!=grant) throw new Problem(403,"publishing grant changed");
        var digest = Hash(data);
        var old = Rows("SELECT digest,state,author FROM releases WHERE id=$0 AND version=$1",id,v).SingleOrDefault();
        if (old!=null) {
            if (old[1]=="cancelled" && grant==0)
                Exec("DELETE FROM releases WHERE id=$0 AND version=$1",id,v);
            else if (old[0]==digest && old[2]==u.Name) return Status(id,v,u);
            else throw new Problem(409,"immutable package version, choose a new version");
        }
        var state = result.Review=="" ? "listed" : "pending";
        Exec("INSERT OR IGNORE INTO packages(id) VALUES($0)",id);
        Exec("""
            INSERT INTO releases(id,version,digest,author,authority,kind,state,reason,data)
            VALUES($0,$1,$2,$3,$4,$5,$6,$7,$8)
            """,id,v,digest,u.Name,grant,result.Kind,state,result.Review,data);
        Record(id,v,u,state,result.Review);
        return Status(id,v,u);
    }
    string[] Release(string id,string v) {
        Identity(id,v);
        return Rows("""
            SELECT state,author,authority,reason,prior FROM releases WHERE id=$0 AND version=$1
            """,id,v).SingleOrDefault() ?? throw new Problem(404,"version not found");
    }
    public string Status(string id,string v,User u) {
        var r = Release(id,v);
        if (!u.Reviewer && r[1]!=u.Name && Owner(id.Split('.')[0])!=u.Email)
            throw new Problem(403,"publisher or reviewer required");
        var audit = Rows("""
            SELECT seq,at,actor,action,reason FROM events
            WHERE id=$0 AND (version=$1 OR version='') ORDER BY seq
            """,id,v);
        return $"{id}@{v} {r[0]} publisher={r[1]} {r[3]}\n"+
            string.Join('\n',audit.Select(x=>string.Join(' ',x).TrimEnd()))+
            (r[0] is "pending" or "rejected" or "quarantined" ? $"\nappeal: jal registry appeal {id} {v} MESSAGE" : "");
    }
    static void Moderator(User u) {
        if (!u.Reviewer) throw new Problem(403,"reviewer required");
    }
    string Change(string action, string id, string version, string reason, User u) {
        var r = Release(id,version);
        var state = r[0];
        if (action=="yank") {
            RequireOwner(id,u);
            if (state!="listed") throw new Problem(409,"only listed releases can be yanked");
            state="yanked";
        } else if (action=="appeal") {
            if (u.Name!=r[1]) RequireOwner(id,u);
            if (state is not ("quarantined" or "pending" or "rejected"))
                throw new Problem(409,"version cannot be appealed");
            if (state!="quarantined") state="appealed";
        } else {
            Moderator(u);
            if (action=="quarantine") {
                if (state is not ("listed" or "yanked")) throw new Problem(409,"expected a published release");
                Exec("UPDATE releases SET prior=state WHERE id=$0 AND version=$1",id,version);
                state="quarantined";
            } else if (action=="restore") {
                if (state!="quarantined") throw new Problem(409,"not quarantined");
                state=r[4]; // Restoring a false positive must not undo an ordinary yank.
            } else if (action=="reject" && state=="quarantined") {
                action="appeal-denied";
            } else {
                if (state is not ("pending" or "appealed")) throw new Problem(409,"no active review");
                if (action=="approve") {
                    if (r[1]==u.Name) throw new Problem(403,"cannot approve your own release");
                    var author = new User(Owner(r[1]),r[1],false);
                    long required = long.Parse(r[2]);
                    if (Authority(id,author,required)!=required) throw new Problem(403,"publishing grant changed");
                    state="listed";
                } else if (action=="reject") state="rejected";
                else throw new Problem(400,"unknown decision");
            }
        }
        if (action is "quarantine" or "restore") Exec("UPDATE policy SET revision=revision+1");
        Exec("UPDATE releases SET state=$2,reason=$3 WHERE id=$0 AND version=$1",
             id,version,state,action=="appeal" && state=="quarantined" ? r[3] : reason);
        Record(id,version,u,action,reason);
        return Status(id,version,u);
    }
    public string Action(string op, string[] args, string token, string reviewer, string outbox) {
        if (op=="register") return Challenge(args[0],args[1],outbox);
        if (op=="login") return Challenge(args[0],"",outbox);
        if (op=="verify") return Verify(args[0],args[1]);
        if (op=="search") {
            var packages = Rows("""
                SELECT r.id,r.version,r.kind,r.author,r.state,p.successor
                FROM releases r JOIN packages p ON p.id=r.id
                WHERE (r.state='listed' OR (r.state='yanked' AND p.successor IS NOT NULL))
                  AND instr(lower(r.id),lower($0))>0 ORDER BY r.id,r.rowid DESC LIMIT 200
                """,args[0]);
            return string.Join('\n',packages.Select(r=>
                $"{r[0]}@{r[1]} {r[2]} owner={r[0].Split('.')[0]} publisher={r[3]} {r[4]}"+
                (r[5]!="" ? " migrate="+r[5] : "")));
        }
        var u = Authenticate(token,reviewer);
        switch (op) {
            case "whoami": return u.Name+(u.Reviewer?" (reviewer)":"");
            case "logout":
                Exec("DELETE FROM sessions WHERE digest=$0",Hash(token));
                return "logged out";
            case "org":
                Claim(args[0],u.Email);
                return $"organization {args[0]} owner={u.Name}";
            case "grant": case "revoke": case "transfer":
                return Delegate(op,args[0],args[1],u);
            case "status": return Status(args[0],args[1],u);
            case "queue":
                Moderator(u);
                return string.Join('\n',Rows("""
                    SELECT id,version,state,author,reason FROM releases WHERE state IN
                    ('pending','appealed','quarantined') ORDER BY rowid
                    """).Select(r=>string.Join(' ',r)));
            case "yank": case "appeal": case "approve": case "reject":
            case "quarantine": case "restore":
                return Change(op,args[0],args[1],args[2],u);
            default: throw new Problem(404,"unknown registry operation");
        }
    }

    public string Index(string id, bool includePublisher=false) {
        RequirePackage(id);
        var versions = Rows("""
            SELECT version,digest,state,author FROM releases WHERE id=$0 AND state IN ('listed','yanked') ORDER BY version
            """,id);
        if (versions.Count==0) throw new Problem(404,"no visible releases");
        if (!includePublisher)
            return $"JALINDEX 1 {id}\n"+string.Concat(versions.Select(r=>$"{r[0]} {r[1]} {r[2]}\n"));
        var next = Get("SELECT successor FROM packages WHERE id=$0",id) ?? "-";
        return $"JALINDEX 2 {id}\n"+string.Concat(versions.Select(r=>$"{r[0]} {r[1]} {r[3]} {next} {r[2]}\n"));
    }
    public string Policy() {
        var items = Rows("SELECT id,version,digest FROM releases WHERE state='quarantined' ORDER BY id,version");
        return $"JALBLOCK 1\n{Get("SELECT revision FROM policy")} {Now}\n"+
            string.Concat(items.Select(r=>string.Join(' ',r)+"\n"));
    }
    public byte[] Download(string id,string v,string ifMatch) {
        var release = Release(id,v);
        if (release[0]=="quarantined") throw new Problem(410,"quarantined");
        if (release[0]=="yanked") {
            var digest = Get("SELECT digest FROM releases WHERE id=$0 AND version=$1",id,v);
            if (ifMatch!="\""+digest+"\"") throw new Problem(410,"yanked, locked restore only");
        } else if (release[0]!="listed") throw new Problem(404,"version unavailable");
        return (byte[])Value("SELECT data FROM releases WHERE id=$0 AND version=$1",id,v)!;
    }
}
