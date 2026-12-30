using System.Diagnostics;
using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NhaTro.Data;
using NhaTro.Features;
using Npgsql;

namespace NhaTro.Tests;

/// <summary>What changes once other devices on the wifi can reach the app.</summary>
public class SecurityTests
{
    private static readonly object Owner = new { username = "chutro", password = "matkhau-123" };
    private static readonly object Wrong = new { username = "chutro", password = "sai-mat-khau" };

    /// <summary>TestServer has no socket: this gives a request the caller address it names.</summary>
    private sealed class FromAddress : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((ctx, go) =>
            {
                if (IPAddress.TryParse(ctx.Request.Headers["X-Test-From"], out var ip)) ctx.Connection.RemoteIpAddress = ip;
                if (IPAddress.TryParse(ctx.Request.Headers["X-Test-At"], out var at)) ctx.Connection.LocalIpAddress = at;
                return go(ctx);
            });
            next(app);
        };
    }

    private sealed class Clock : TimeProvider
    {
        public TimeSpan Ahead;
        public override DateTimeOffset GetUtcNow() => base.GetUtcNow() + Ahead;
    }

    private static WebApplicationFactory<Program> Networked(TestApp app, Clock? clock = null) =>
        app.WithWebHostBuilder(b => b.ConfigureServices(s =>
        {
            s.AddSingleton<IStartupFilter, FromAddress>();
            if (clock is not null) s.Configure<CookieAuthenticationOptions>("Cookies", o => o.TimeProvider = clock);
        }));

    private static HttpClient From(WebApplicationFactory<Program> host, string? ip = null, string url = "http://localhost")
    {
        var c = host.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri(url) });
        if (ip is not null) c.DefaultRequestHeaders.Add("X-Test-From", ip);
        return c;
    }

    private static async Task<HttpStatusCode> Login(HttpClient c, object? body = null) =>
        (await c.PostAsJsonAsync("/api/auth/login", body ?? Owner)).StatusCode;

    private static async Task<HttpStatusCode> Rooms(HttpClient c) => (await c.GetAsync("/api/rooms")).StatusCode;

    [Fact]
    public async Task Signing_out_signs_every_device_out_and_a_copied_cookie_dies()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var mine = app.CreateClient();
        var login = await mine.PostAsJsonAsync("/api/auth/login", Owner);
        var copied = app.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        copied.DefaultRequestHeaders.Add("Cookie", login.Headers.GetValues("Set-Cookie").Single().Split(';')[0]);
        var other = app.CreateClient();
        Assert.Equal(HttpStatusCode.NoContent, await Login(other));
        Assert.Equal(HttpStatusCode.OK, await Rooms(copied));

        Assert.Equal(HttpStatusCode.NoContent, (await mine.PostAsync("/api/auth/logout", null)).StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, await Rooms(copied));
        Assert.Equal(HttpStatusCode.Unauthorized, await Rooms(other));
        Assert.Equal(HttpStatusCode.NoContent, await Login(mine));
        Assert.Equal(HttpStatusCode.OK, await Rooms(mine));
    }

    [Theory]
    [InlineData("192.168.1.20", HttpStatusCode.Unauthorized)]
    [InlineData("127.0.0.1", HttpStatusCode.OK)]
    [InlineData(null, HttpStatusCode.OK)]
    public async Task Another_device_signs_in_for_30_days_at_most_this_computer_slides(string? ip, HttpStatusCode after31Days)
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var clock = new Clock();
        await using var host = Networked(app, clock);
        var c = From(host, ip);
        Assert.Equal(HttpStatusCode.NoContent, await Login(c));
        clock.Ahead = TimeSpan.FromDays(20); // past half the life: a sliding cookie is renewed here
        Assert.Equal(HttpStatusCode.OK, await Rooms(c));
        clock.Ahead = TimeSpan.FromDays(31);
        Assert.Equal(after31Days, await Rooms(c));
    }

    [Fact]
    public async Task This_computer_opened_by_its_own_network_address_counts_as_this_computer_except_for_setup()
    {
        await using var app = await TestApp.StartAsync();
        var clock = new Clock();
        await using var host = Networked(app, clock);
        var own = From(host, "192.168.1.5", "http://localhost");
        own.DefaultRequestHeaders.Add("X-Test-At", "::ffff:192.168.1.5");
        Assert.Equal(HttpStatusCode.Forbidden, (await own.PostAsJsonAsync("/api/auth/setup", Owner)).StatusCode);
        await app.OwnerClientAsync();
        // Other devices use up the shared limit: this computer is not held by it.
        for (var device = 10; device < 13; device++)
        {
            var other = From(host, $"192.168.1.{device}");
            for (var i = 0; i < 10; i++) await Login(other, Wrong);
        }
        Assert.Equal(HttpStatusCode.NoContent, await Login(own));
        clock.Ahead = TimeSpan.FromDays(20);
        Assert.Equal(HttpStatusCode.OK, await Rooms(own));
        clock.Ahead = TimeSpan.FromDays(31);
        Assert.Equal(HttpStatusCode.OK, await Rooms(own));
    }

    [Fact]
    public async Task Changing_the_password_on_another_device_keeps_its_30_day_end()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var clock = new Clock();
        await using var host = Networked(app, clock);
        var phone = From(host, "192.168.1.20");
        Assert.Equal(HttpStatusCode.NoContent, await Login(phone));
        var change = await phone.PostAsJsonAsync("/api/auth/password", new { current = "matkhau-123", next = "matkhau-moi-456" });
        Assert.Equal(HttpStatusCode.NoContent, change.StatusCode);
        clock.Ahead = TimeSpan.FromDays(20);
        Assert.Equal(HttpStatusCode.OK, await Rooms(phone));
        clock.Ahead = TimeSpan.FromDays(31);
        Assert.Equal(HttpStatusCode.Unauthorized, await Rooms(phone));
    }

    [Fact]
    public async Task No_answer_outside_the_tenant_screens_carries_an_ID_number()
    {
        const string id = "001099000001";
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = (await c.AddTenant(Api.Tenant("An", "0901000000", id, roomId: room))).GetProperty("id").GetInt32();
        var invoice = await c.Bill(room, "2026-12", 110, 11).Ok(HttpStatusCode.Created);

        var bodies = new List<string> { invoice.GetRawText() };
        foreach (var url in new[]
        {
            "/api/rooms?branchId=1", "/api/invoices?month=2026-12", "/api/debts", $"/api/rooms/{room}/history", $"/api/tenants/{an}/stays",
            $"/api/rooms/{room}/deposits", "/api/incidents", "/api/stats?month=2026-12", "/api/stats/branches?month=2026-12",
        })
            bodies.Add(await c.GetStringAsync(url));
        var left = await c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = "2026-12-20" });
        Assert.Equal(HttpStatusCode.OK, left.StatusCode);
        bodies.Add(await left.Content.ReadAsStringAsync());

        Assert.All(bodies, b => Assert.DoesNotContain(id, b));
    }

    [Fact]
    public async Task Every_answer_carries_the_content_security_policy()
    {
        await using var app = await TestApp.StartAsync();
        var c = app.CreateClient();
        foreach (var url in new[] { "/", "/api/auth/status", "/api/khong-co" })
            Assert.Equal("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tile.openstreetmap.org; "
                + "font-src 'self' data:; connect-src 'self' https://nominatim.openstreetmap.org; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
                (await c.GetAsync(url)).Headers.GetValues("Content-Security-Policy").Single());
    }

    private sealed class Lines : ILoggerProvider, ILogger
    {
        public readonly ConcurrentQueue<(LogLevel Level, string Text)> All = new();
        public ILogger CreateLogger(string category) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? e, Func<TState, Exception?, string> format) =>
            All.Enqueue((level, format(state, e)));
        public void Dispose() { }
    }

    [Fact]
    public async Task A_failed_sign_in_is_logged_with_the_address_and_nothing_that_was_typed()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var lines = new Lines();
        await using var host = Networked(app).WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(lines)));
        var phone = From(host, "192.168.1.20");
        Assert.Equal(HttpStatusCode.Unauthorized, await Login(phone, new { username = "ten-go-nham", password = "mat-khau-go-nham" }));
        Assert.Equal(HttpStatusCode.Unauthorized, await Login(phone, Wrong));

        Assert.Equal(2, lines.All.Count(x => x.Level == LogLevel.Warning && x.Text.Contains("192.168.1.20")));
        Assert.DoesNotContain(lines.All, x => x.Text.Contains("ten-go-nham") || x.Text.Contains("mat-khau-go-nham") || x.Text.Contains("sai-mat-khau"));
    }

    [Fact]
    public void The_database_log_never_prints_the_values_of_a_refused_row() =>
        Assert.Contains("\"log_error_verbosity=terse\"", File.ReadAllText(Path.Combine(Root(), "docker-compose.yml")));

    [Fact]
    public async Task Other_devices_share_one_limit_and_cannot_lock_this_computer_out()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        await using var host = Networked(app);
        var codes = new List<HttpStatusCode>();
        for (var device = 1; device <= 3; device++)
        {
            var c = From(host, $"192.168.1.{device}");
            for (var i = 0; i < 12; i++) codes.Add(await Login(c, Wrong)); // 2 past its own limit: these use up nothing shared
        }
        Assert.Equal(30, codes.Count(x => x == HttpStatusCode.Unauthorized));
        Assert.Equal(HttpStatusCode.TooManyRequests, await Login(From(host, "192.168.1.9")));
        Assert.Equal(HttpStatusCode.NoContent, await Login(From(host, "127.0.0.1")));
    }

    [Fact]
    public async Task A_request_from_another_origin_uses_up_no_sign_in_attempts()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var c = app.CreateClient();
        for (var i = 0; i < 15; i++)
        {
            var req = new HttpRequestMessage(HttpMethod.Post, "/api/auth/login") { Content = JsonContent.Create(Wrong) };
            req.Headers.Add("Origin", "http://evil.example");
            Assert.Equal(HttpStatusCode.Forbidden, (await c.SendAsync(req)).StatusCode);
        }
        Assert.Equal(HttpStatusCode.NoContent, await Login(c));
    }

    [Theory]
    [InlineData("http://nha.example", HttpStatusCode.BadRequest)]
    [InlineData("http://maytinh:5287", HttpStatusCode.BadRequest)]
    [InlineData("http://localhost:5287", HttpStatusCode.OK)]
    [InlineData("http://127.0.0.1:5287", HttpStatusCode.OK)]
    [InlineData("http://192.168.1.5:5287", HttpStatusCode.OK)]
    [InlineData("http://[::1]:5287", HttpStatusCode.OK)]
    public async Task Only_localhost_or_an_ip_address_is_answered_and_every_answer_carries_the_headers(string url, HttpStatusCode expected)
    {
        await using var app = await TestApp.StartAsync();
        var c = From(app, null, url);
        foreach (var path in new[] { "/", "/api/auth/status", "/api/rooms", "/khong-co" })
        {
            var r = await c.GetAsync(path);
            if (path == "/api/auth/status" || expected != HttpStatusCode.OK) Assert.Equal(expected, r.StatusCode);
            Assert.Equal("DENY", r.Headers.GetValues("X-Frame-Options").Single());
            Assert.Equal("nosniff", r.Headers.GetValues("X-Content-Type-Options").Single());
        }
    }

    [Fact]
    public async Task A_cookie_from_before_the_stamp_is_refused_and_signing_in_works_again()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        db.Users.Single().SecurityStamp = ""; // as the migration leaves an existing account
        await db.SaveChangesAsync();
        // Exactly what the old version issued: the name and nothing else, protected with the app's own key.
        var options = app.Services.GetRequiredService<IOptionsMonitor<CookieAuthenticationOptions>>().Get("Cookies");
        var old = options.TicketDataFormat.Protect(new AuthenticationTicket(
            new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Name, "chutro")], "Cookies")),
            new AuthenticationProperties { IssuedUtc = DateTimeOffset.UtcNow, ExpiresUtc = DateTimeOffset.UtcNow.AddDays(30) }, "Cookies"));
        var c = app.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false });
        c.DefaultRequestHeaders.Add("Cookie", $".AspNetCore.Cookies={old}");
        Assert.Equal(HttpStatusCode.Unauthorized, await Rooms(c));

        var again = app.CreateClient();
        Assert.Equal(HttpStatusCode.NoContent, await Login(again));
        Assert.Equal(HttpStatusCode.OK, await Rooms(again));
        Assert.NotEqual("", db.Users.Select(u => u.SecurityStamp).Single()); // no cookie is ever issued with an empty stamp
    }

    // ---- scripts ----

    private static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(dir.FullName, "start.ps1"))) dir = dir.Parent!;
        return dir.FullName;
    }

    [Fact]
    public async Task Restoring_signs_every_device_out_whether_or_not_the_backup_knew_stamps()
    {
        var sql = File.ReadAllText(Path.Combine(Root(), "restore.ps1")).Split("@'")[1].Split("'@")[0];
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        async Task<object?> Run(string q) => await new NpgsqlCommand(q, conn).ExecuteScalarAsync();
        const string Stamp = """SELECT "SecurityStamp" FROM users""";
        var before = await Run(Stamp);
        await Run(sql);
        Assert.NotEqual(before, await Run(Stamp));
        await Run("""ALTER TABLE users DROP COLUMN "SecurityStamp" """);
        await Run(sql); // an older backup: nothing to set, no error
    }

    /// <summary>Runs Get-ListenUrl from start.ps1 with a stand-in for the registry; the script itself is not run.</summary>
    [Theory]
    [InlineData("v2.33|Action=Allow|Active=TRUE|Dir=In|Protocol=6|LPort=5287|", "http://0.0.0.0:5287")]
    [InlineData("v2.33|Action=Allow|Active=FALSE|Dir=In|", "http://localhost:5287")]
    [InlineData("v2.33|Action=Block|Active=TRUE|Dir=In|", "http://localhost:5287")]
    [InlineData(null, "http://localhost:5287")] // no such rule
    [InlineData("unreadable", "warned|http://localhost:5287")]
    public void Start_listens_beyond_this_computer_only_with_the_rule_on(string? value, string expected)
    {
        if (!OperatingSystem.IsWindows()) return;
        var registry = value == "unreadable" ? "Write-Error 'denied' -ErrorAction Stop"
            : value is null ? "[pscustomobject]@{ Other = 'x' }" : $"[pscustomobject]@{{ 'NhaTro-DienThoai' = '{value}' }}";
        var file = Path.Combine(Path.GetTempPath(), $"listen-{Guid.NewGuid():N}.ps1");
        File.WriteAllText(file, $$"""
            $ast = [System.Management.Automation.Language.Parser]::ParseFile('{{Path.Combine(Root(), "start.ps1")}}', [ref]$null, [ref]$null)
            $f = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-ListenUrl' }, $true)
            Invoke-Expression $f.Extent.Text
            function Get-ItemProperty { param($Path, $ErrorAction) if ($Path -notlike 'HKLM:\*\FirewallPolicy\FirewallRules') { throw 'wrong key' }; {{registry}} }
            function Get-NetFirewallRule { throw 'too slow to use at every start' }
            function Write-Host { Write-Output 'warned' }
            (@(Get-ListenUrl) -join '|')
            """);
        var start = new ProcessStartInfo("powershell.exe") { RedirectStandardOutput = true };
        foreach (var a in new[] { "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file }) start.ArgumentList.Add(a);
        using var p = Process.Start(start)!;
        var output = p.StandardOutput.ReadToEnd().Trim();
        p.WaitForExit();
        File.Delete(file);
        Assert.Equal(expected, output);
    }

    [Theory]
    [InlineData(false, "http://localhost:5287")]
    [InlineData(false, "http://127.0.0.1:5287", "http://[::1]:5287")]
    [InlineData(true, "http://0.0.0.0:5287")]
    [InlineData(true, "http://[::]:5287")]
    [InlineData(true, "http://*:5287")]
    [InlineData(true, "http://localhost:5287", "http://192.168.1.5:5287")]
    [InlineData(false)]
    public void Phone_access_is_open_only_when_the_server_listens_beyond_this_computer(bool open, params string[] addresses) =>
        Assert.Equal(open, PhoneAddresses.BeyondThisComputer(addresses));
}
