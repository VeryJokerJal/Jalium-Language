using Microsoft.Data.Sqlite;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

sealed class Problem(int status, string message) : Exception(message) {
    public int Status => status;
}

sealed class Store(string database) {
    readonly string connectionString = new SqliteConnectionStringBuilder {
        DataSource = database, ForeignKeys = true, DefaultTimeout = 10
    }.ToString();

    // BEGIN IMMEDIATE makes the last authority check, state change, audit
    // record and public index visibility a single decision, even on restart.
    public T Write<T>(Func<Database,T> operation) {
        using var db = new SqliteConnection(connectionString);
        db.Open();
        using var tx = db.BeginTransaction(deferred: false);
        var value = operation(new Database(db, tx));
        tx.Commit();
        return value;
    }
    public void Initialize() => Write(d => d.Exec("""
        CREATE TABLE IF NOT EXISTS accounts(
            email TEXT PRIMARY KEY, personal TEXT NOT NULL UNIQUE COLLATE NOCASE);
        CREATE TABLE IF NOT EXISTS publishers(
            name TEXT PRIMARY KEY COLLATE NOCASE, owner TEXT NOT NULL REFERENCES accounts(email));
        CREATE TABLE IF NOT EXISTS challenges(
            email TEXT PRIMARY KEY, prefix TEXT NOT NULL, digest TEXT NOT NULL, expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions(
            digest TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES accounts(email), expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS packages(
            id TEXT PRIMARY KEY COLLATE NOCASE, successor TEXT);
        CREATE TABLE IF NOT EXISTS grants(
            generation INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL REFERENCES packages(id),
            delegate TEXT NOT NULL REFERENCES publishers(name), UNIQUE(id,delegate));
        CREATE TABLE IF NOT EXISTS releases(
            id TEXT NOT NULL REFERENCES packages(id), version TEXT NOT NULL, digest TEXT NOT NULL,
            author TEXT NOT NULL, authority INTEGER NOT NULL, kind TEXT NOT NULL,
            state TEXT NOT NULL, reason TEXT NOT NULL, prior TEXT, data BLOB NOT NULL,
            PRIMARY KEY(id,version));
        CREATE TABLE IF NOT EXISTS events(
            seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, version TEXT NOT NULL,
            actor TEXT NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS policy(revision INTEGER PRIMARY KEY);
        INSERT INTO policy SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM policy);
        """));
}

sealed partial class Database(SqliteConnection db, SqliteTransaction tx) {
    SqliteCommand Command(string sql, object[] args) {
        var cmd = db.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = sql;
        for (int i=0; i<args.Length; i++) cmd.Parameters.AddWithValue("$"+i, args[i]);
        return cmd;
    }
    public int Exec(string sql, params object[] args) {
        using var cmd = Command(sql, args);
        return cmd.ExecuteNonQuery();
    }
    object? Value(string sql, params object[] args) {
        using var cmd = Command(sql, args);
        var result = cmd.ExecuteScalar();
        return result is DBNull ? null : result;
    }
    string? Get(string sql, params object[] args) => Value(sql,args)?.ToString();
    List<string[]> Rows(string sql, params object[] args) {
        using var cmd = Command(sql, args);
        using var r = cmd.ExecuteReader();
        var result = new List<string[]>();
        while (r.Read()) {
            var row = new string[r.FieldCount];
            for (int i=0; i<row.Length; i++) row[i] = r[i].ToString() ?? "";
            result.Add(row);
        }
        return result;
    }
    public static long Now => DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    public static string Hash(byte[] data) => Convert.ToHexStringLower(SHA256.HashData(data));
    static string Hash(string text) => Hash(Encoding.UTF8.GetBytes(text));
    static string Secret() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
    static bool ValidPrefix(string s) => Regex.IsMatch(s, @"\A[A-Za-z_][A-Za-z0-9_]{0,62}\z");
    static void AvailablePrefix(string name) {
        if (!ValidPrefix(name)) throw new Problem(400,"invalid publisher prefix");
        if (name.Equals("Std",StringComparison.OrdinalIgnoreCase) ||
            name.Equals("Jalium",StringComparison.OrdinalIgnoreCase))
            throw new Problem(403,"reserved publisher prefix");
    }
    public static string Email(string s) {
        if (s.Length>150 || !Regex.IsMatch(s, @"\A[A-Za-z0-9][A-Za-z0-9_+.-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\z"))
            throw new Problem(400,"invalid email");
        return s.ToLowerInvariant();
    }
    public static void Identity(string id, string? version = null) {
        var parts = id.Split('.');
        if (id.Length>127 || parts.Length<2 || !ValidPrefix(parts[0]) ||
            parts.Skip(1).Any(x=>!Regex.IsMatch(x,@"\A[A-Za-z_][A-Za-z0-9_]*\z")))
            throw new Problem(400,"invalid publisher.package");
        if (version != null && !Regex.IsMatch(version,@"\A(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}\z"))
            throw new Problem(400,"expected major.minor.patch");
    }
    void Claim(string prefix, string email) {
        AvailablePrefix(prefix);
        if (Exec("INSERT OR IGNORE INTO publishers VALUES($0,$1)",prefix,email)==0)
            throw new Problem(409,"publisher prefix already claimed");
    }

    // Isolated delivery adapter. Only the server operator can access this
    // spool. The HTTPS response never discloses the verification code.
    public string Challenge(string address, string prefix, string outbox) {
        var email = Email(address);
        bool known = Get("SELECT personal FROM accounts WHERE email=$0",email)!=null;
        if (prefix.Length>0) {
            AvailablePrefix(prefix);
            if (known || Get("SELECT name FROM publishers WHERE name=$0",prefix)!=null)
                throw new Problem(409,"email or publisher prefix already claimed");
        } else if (!known) throw new Problem(403,"account not verified");
        var code = Secret();
        Exec("INSERT OR REPLACE INTO challenges VALUES($0,$1,$2,$3)",email,prefix,Hash(code),Now+600);
        var path = Path.Combine(outbox,email+".code");
        var tmp = Path.Combine(outbox,Guid.NewGuid().ToString("N"));
        File.WriteAllText(tmp,code+"\n");
        File.Move(tmp,path,true);
        return "check the isolated mailbox, then run jal verify "+email;
    }
    public string Verify(string address, string code) {
        var email = Email(address);
        var prefix = Get("SELECT prefix FROM challenges WHERE email=$0 AND digest=$1 AND expires>$2",
                         email,Hash(code),Now) ?? throw new Problem(403,"invalid or expired verification code");
        if (prefix.Length>0) {
            if (Exec("INSERT OR IGNORE INTO accounts VALUES($0,$1)",email,prefix)==0)
                throw new Problem(409,"email or publisher prefix already claimed");
            Claim(prefix,email);
        }
        Exec("DELETE FROM challenges WHERE email=$0 OR expires<=$1",email,Now);
        Exec("DELETE FROM sessions WHERE expires<=$0",Now);
        var token = Secret();
        Exec("INSERT INTO sessions VALUES($0,$1,$2)",Hash(token),email,Now+86400);
        return token;
    }
    public record User(string Email, string Name, bool Reviewer);
    public User Authenticate(string token, string reviewer) {
        var email = Get("SELECT email FROM sessions WHERE digest=$0 AND expires>$1",Hash(token),Now)
            ?? throw new Problem(401,"login or verification required");
        return new(email,Get("SELECT personal FROM accounts WHERE email=$0",email)!,email==reviewer);
    }
    string Owner(string prefix) => Get("SELECT owner FROM publishers WHERE name=$0 COLLATE BINARY",prefix)
        ?? throw new Problem(403,"unverified publisher or wrong prefix spelling");
    string RequireOwner(string id, User u) {
        Identity(id);
        var prefix = id.Split('.')[0];
        if (Owner(prefix)!=u.Email) throw new Problem(403,"publisher owner required for "+id);
        return prefix;
    }
    void RequirePackage(string id) {
        Identity(id);
        if (Get("SELECT id FROM packages WHERE id=$0",id)!=id) throw new Problem(404,"unknown package "+id);
    }
    void Record(string id, string version, User u, string action, string reason) =>
        Exec("INSERT INTO events(id,version,actor,action,reason,at) VALUES($0,$1,$2,$3,$4,$5)",
             id,version,u.Name,action,reason,Now);

    // A newly re-granted permission cannot revive a submission made under
    // an earlier grant. An owner has generation zero.
    public long Authority(string id, User u, long? required = null) {
        Identity(id);
        string prefix = id.Split('.')[0];
        var owner = Owner(prefix);
        var row = Rows("SELECT id,successor FROM packages WHERE id=$0",id).SingleOrDefault();
        if (row!=null) {
            if (row[0]!=id) throw new Problem(409,"package spelling already reserved: "+row[0]);
            if (row[1]!="") throw new Problem(409,"publication moved to "+row[1]);
        }
        if (owner==u.Email) return 0;
        var grant = Value("""
            SELECT generation FROM grants g JOIN publishers p ON p.name=g.delegate
            WHERE g.id=$0 AND p.owner=$1 AND ($2=-1 OR g.generation=$2) ORDER BY generation LIMIT 1
            """,id,u.Email,required ?? -1);
        return grant is long generation ? generation : throw new Problem(403,"no active publishing grant for "+id);
    }
    public string Delegate(string action, string id, string target, User u) {
        var prefix = RequireOwner(id,u);
        RequirePackage(id);
        if (prefix==target || Owner(target)==u.Email) throw new Problem(400,"expected another verified publisher");
        if (Get("SELECT successor FROM packages WHERE id=$0",id)!=null)
            throw new Problem(409,"package already transferred");
        if (action=="grant") {
            if (Exec("INSERT OR IGNORE INTO grants(id,delegate) VALUES($0,$1)",id,target)==0)
                throw new Problem(409,"grant already exists");
        } else if (action=="revoke") {
            var grant = Value("SELECT generation FROM grants WHERE id=$0 AND delegate=$1",id,target)
                ?? throw new Problem(404,"grant not found");
            Exec("DELETE FROM grants WHERE generation=$0",grant);
            CancelPending(id,(long)grant,"publishing permission revoked",u);
        } else {
            if (Get("SELECT 1 FROM releases WHERE id=$0 AND state IN ('listed','yanked','quarantined')",id)==null)
                throw new Problem(409,"transfer requires published history");
            target += id[prefix.Length..];
            Identity(target);
            if (Exec("INSERT OR IGNORE INTO packages(id) VALUES($0)",target)==0)
                throw new Problem(409,"destination name already taken");
            Exec("UPDATE packages SET successor=$0 WHERE id=$1",target,id);
            Exec("DELETE FROM grants WHERE id=$0",id);
            CancelPending(id,-1,"publication moved to "+target,u);
        }
        Record(id,"",u,action,target);
        return $"{action} {id} -> {target}";
    }
    void CancelPending(string id,long grant,string reason,User u) {
        foreach (var r in Rows("""
            SELECT version FROM releases WHERE id=$0 AND (authority=$1 OR $1=-1)
            AND state IN ('pending','rejected','appealed')
            """,id,grant)) {
            Exec("UPDATE releases SET state='cancelled',reason=$2 WHERE id=$0 AND version=$1",id,r[0],reason);
            Record(id,r[0],u,"cancelled",reason);
        }
    }
}
