using System.Collections.Concurrent;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using NhaTro.Data;
using NhaTro.Features;
using Testcontainers.PostgreSql;
using System.Globalization;

namespace NhaTro.Tests;

/// <summary>The real app on a fresh database. One Postgres container is shared per test run; Ryuk removes it.</summary>
public sealed class TestApp : WebApplicationFactory<Program>
{
    private static readonly Lazy<Task<PostgreSqlContainer>> Container = new(async () =>
    {
        var c = new PostgreSqlBuilder("postgres:17-alpine")
            .WithCommand("-c", "max_connections=500").Build(); // every test app keeps its own idle connections
        await c.StartAsync();
        return c;
    });

    public string ConnectionString { get; private init; } = "";

    private TimeProvider? _clock;

    /// <summary>A folder of the test's own to run from, so no test touches the files of this computer.</summary>
    private string? ContentRoot { get; init; }

    /// <summary>clock: what the app takes for the current month; left out, the machine's.</summary>
    public static async Task<TestApp> StartAsync(TimeProvider? clock = null, string? contentRoot = null)
    {
        var container = await Container.Value;
        var db = "t" + Guid.NewGuid().ToString("N");
        await using var conn = new NpgsqlConnection(container.GetConnectionString());
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand($"CREATE DATABASE {db}", conn);
        await cmd.ExecuteNonQueryAsync();
        return new TestApp
        {
            _clock = clock,
            ContentRoot = contentRoot,
            ConnectionString = new NpgsqlConnectionStringBuilder(container.GetConnectionString())
                // Every test database has its own pool: drop idle connections fast or the run uses them all up.
                { Database = db, MaxPoolSize = 10, ConnectionIdleLifetime = 5, ConnectionPruningInterval = 2 }.ToString(),
        };
    }

    /// <summary>Stands in for Gmail: no test sends real mail.</summary>
    public FakeMailer Mail { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:Default", ConnectionString);
        if (_clock is not null) builder.ConfigureTestServices(s => s.AddSingleton(_clock));
        if (ContentRoot is not null) builder.UseContentRoot(ContentRoot);
        builder.ConfigureServices(s => s.AddSingleton<IMailer>(Mail).AddSingleton<IStartupFilter, FreshAddress>());
    }

    /// <summary>A client whose every request comes from an address of its own, still on this computer: tests about something
    /// else than the sign-in limit do not run into it.</summary>
    public HttpClient Unlimited()
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Add(FreshAddress.Header, "1");
        return client;
    }

    /// <summary>Waits until everything queued for the mail has run.</summary>
    public Task MailIdle() => Services.GetRequiredService<MailQueue>().Idle();

    private sealed class FreshAddress : IStartupFilter
    {
        public const string Header = "X-Test-Fresh";
        private static int _next = 1;

        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((ctx, go) =>
            {
                if (ctx.Request.Headers.ContainsKey(Header))
                {
                    var n = Interlocked.Increment(ref _next);
                    ctx.Connection.RemoteIpAddress = new System.Net.IPAddress([127, (byte)(n >> 16), (byte)(n >> 8), (byte)n]);
                }
                return go(ctx);
            });
            next(app);
        };
    }

    /// <summary>A client signed in as the owner (first-run setup); its cookie jar keeps the session.</summary>
    public async Task<HttpClient> OwnerClientAsync()
    {
        var client = CreateDefaultClient(new DefaultBranch(ConnectionString));
        (await client.PostAsJsonAsync("/api/auth/setup", new { username = "chutro", password = "matkhau-123" }))
            .EnsureSuccessStatusCode();
        return client;
    }

    /// <summary>Another active landlord, put straight into the database with a first branch (as approval makes one), signed in.</summary>
    public async Task<(HttpClient Client, int Id, int BranchId)> SecondOwnerAsync(string username = "chukhac")
    {
        int id, branchId;
        await using (var scope = Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            var user = new User { Username = username, SecurityStamp = Guid.NewGuid().ToString("N"), Status = "active", CreatedAt = DateTime.UtcNow };
            user.PasswordHash = new PasswordHasher<User>().HashPassword(user, "matkhau-123");
            db.Users.Add(user);
            await db.SaveChangesAsync();
            db.OwnerId = id = user.Id;
            var branch = new Branch { Name = "Nhà chính" };
            db.Branches.Add(branch);
            await db.SaveChangesAsync();
            branchId = branch.Id;
            db.Settings.Add(new Settings { Id = branchId, BranchId = branchId });
            await db.SaveChangesAsync();
        }
        var client = CreateDefaultClient(new DefaultBranch(ConnectionString, branchId));
        (await client.PostAsJsonAsync("/api/auth/login", new { username, password = "matkhau-123" })).EnsureSuccessStatusCode();
        return (client, id, branchId);
    }

    /// <summary>Most tests work in branch 1: adds branchId=1 to the calls that now require one, unless the URL already has it.
    /// Keeps its own cookie jar (a handler added this way bypasses the factory's).
    /// An edit of a room, tenant or invoice that names no version gets the record's present one, as a form opened just now
    /// would. Read straight from the database, so a call on another owner's record is refused for the ownership alone.
    /// A test of the version itself sends the property, null included.</summary>
    private sealed class DefaultBranch(string connection, int branchId = 1) : DelegatingHandler
    {
        private readonly System.Net.CookieContainer _jar = new();

        private static bool NeedsBranch(HttpMethod m, string path) => path switch
        {
            "/api/settings" or "/api/settings/bank" or "/api/fees" => m != HttpMethod.Delete,
            "/api/rooms" or "/api/invoices/import" => m == HttpMethod.Post,
            "/api/invoices/template" or "/api/invoices/import/preview" => true,
            _ => false,
        };

        private static readonly Regex Versioned = new(@"^/api/(rooms|tenants|invoices)/(\d+)(/contract|/move-out)?$");

        private static readonly Regex Deposit = new(@"^/api/rooms/\d+/deposit$");

        private async Task AddVersion(HttpRequestMessage req, string path, CancellationToken ct)
        {
            if (req.Method == HttpMethod.Put && Deposit.IsMatch(path) && req.Content is not null
                && JsonNode.Parse(await req.Content.ReadAsStringAsync(ct)) is JsonObject d && !d.ContainsKey("version") && d["depositId"] is { } open)
            {
                await SetVersion(req, d, "deposits", open.GetValue<int>(), ct);
                return;
            }
            var m = Versioned.Match(path);
            if (!m.Success || req.Content is null || (req.Method == HttpMethod.Post) != (m.Groups[3].Value == "/move-out")) return;
            if (JsonNode.Parse(await req.Content.ReadAsStringAsync(ct)) is not JsonObject body || body.ContainsKey("version")) return;
            await SetVersion(req, body, m.Groups[1].Value, int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture), ct);
        }

        private async Task SetVersion(HttpRequestMessage req, JsonObject body, string table, int id, CancellationToken ct)
        {
            await using var conn = new NpgsqlConnection(connection);
            await conn.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand($"SELECT xmin::text::bigint FROM {table} WHERE \"Id\" = {id}", conn);
            // A missing row still needs a version, or the call is refused for that instead of answering 404.
            body["version"] = (uint)(await cmd.ExecuteScalarAsync(ct) is long v ? v : 1);
            req.Content = new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json");
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
        {
            var uri = req.RequestUri!;
            if (!uri.IsAbsoluteUri) uri = new Uri(new Uri("http://localhost"), uri);
            if (NeedsBranch(req.Method, uri.AbsolutePath) && !uri.Query.Contains("branchId="))
                req.RequestUri = new Uri(uri + (uri.Query.Length == 0 ? "?" : "&") + "branchId=" + branchId);
            await AddVersion(req, uri.AbsolutePath, ct);
            var cookies = _jar.GetCookieHeader(uri);
            if (cookies.Length > 0) req.Headers.TryAddWithoutValidation("Cookie", cookies);
            var res = await base.SendAsync(req, ct);
            if (res.Headers.TryGetValues("Set-Cookie", out var set)) foreach (var c in set) _jar.SetCookies(uri, c);
            return res;
        }
    }
}

/// <summary>A clock stopped at noon of a day; a test may move it.</summary>
public sealed class FixedClock(string day) : TimeProvider
{
    public string Day { get; set; } = day;

    public override DateTimeOffset GetUtcNow() =>
        new DateTimeOffset(DateOnly.Parse(Day, CultureInfo.InvariantCulture).ToDateTime(new TimeOnly(12, 0))).ToUniversalTime();
}

public sealed class FakeMailer : IMailer
{
    public bool CanMail { get; set; } = true;
    public bool Fails { get; set; }
    public ConcurrentQueue<(string To, string Subject, string Body)> Sent { get; } = new();

    public Task SendAsync(string to, string subject, string body, CancellationToken ct)
    {
        if (Fails) throw new System.Net.Mail.SmtpException($"Mailbox unavailable: {to}");
        Sent.Enqueue((to, subject, body));
        return Task.CompletedTask;
    }

    /// <summary>The six digits of the last mail to the address.</summary>
    public string Code(string to) =>
        System.Text.RegularExpressions.Regex.Match(Sent.Last(m => m.To == to).Body, @"\b\d{6}\b").Value is { Length: 6 } code
            ? code : throw new InvalidOperationException("No code in the last mail.");
}
