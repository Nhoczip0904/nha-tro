using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NhaTro.Data;
using Npgsql;

namespace NhaTro.Tests;

public class AdminTests
{
    private const string Email = "lan@example.com";

    private static async Task<string> Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        return Convert.ToString(await cmd.ExecuteScalarAsync()) ?? "";
    }

    private static Task<string> Add(TestApp app, string status, string email = Email, string createdAt = "now()") => Sql(app, $"""
        INSERT INTO users ("Email", "FullName", "Phone", "Status", "IsAdmin", "CreatedAt", "PasswordHash", "SecurityStamp")
        VALUES ('{email}', 'Trần Thị Lan', '0912345678', '{status}', false, {createdAt}, '', 'x') RETURNING "Id"
        """);

    private static async Task<JsonElement[]> Users(HttpClient admin) =>
        (await admin.GetFromJsonAsync<JsonElement>("/api/admin/users")).EnumerateArray().ToArray();

    private static async Task<int> Pending(HttpClient c) => (await c.GetFromJsonAsync<JsonElement>("/api/auth/status")).GetProperty("pending").GetInt32();

    private static readonly (string Method, string Url)[] Calls =
    [
        ("GET", "/api/admin/users"), ("POST", "/api/admin/users/{0}/approve"), ("POST", "/api/admin/users/{0}/lock"),
        ("POST", "/api/admin/users/{0}/unlock"), ("DELETE", "/api/admin/users/{0}"), ("GET", "/api/admin/khong-co"),
    ];

    [Fact]
    public async Task Only_an_administrator_sees_the_administration()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var (other, id, _) = await app.SecondOwnerAsync();
        var waiting = await Add(app, "pending");
        foreach (var (method, url) in Calls)
        {
            var path = string.Format(url, waiting);
            var signedOut = await app.CreateClient().SendAsync(new HttpRequestMessage(new HttpMethod(method), path));
            Assert.Equal(HttpStatusCode.Unauthorized, signedOut.StatusCode);
            var r = await other.SendAsync(new HttpRequestMessage(new HttpMethod(method), path));
            Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
            Assert.Equal("Không tìm thấy.", (await r.Json()).GetProperty("error").GetString());
        }
        Assert.Equal("pending", await Sql(app, $"""SELECT "Status" FROM users WHERE "Id" = {waiting}"""));
        Assert.Equal(0, await Pending(other));
    }

    [Fact]
    public async Task The_list_never_carries_tenant_data()
    {
        await using var app = await TestApp.StartAsync();
        var admin = await app.OwnerClientAsync();
        var (b, id, branch) = await app.SecondOwnerAsync();
        await b.AddRoom(Api.Room("BíMật P1", tenant: "BíMật khách", phone: "0909999999"), branch);
        await b.AddRoom(Api.Room("BíMật P2", tenant: null), branch);
        await Add(app, "unconfirmed", "chua@example.com");
        await Add(app, "pending");

        var text = await admin.GetStringAsync("/api/admin/users");
        var users = await Users(admin);
        Assert.Equal(3, users.Length); // never the unconfirmed
        Assert.DoesNotContain("chua@example.com", text);
        Assert.All(users, u => Assert.Equal(["branches", "createdAt", "email", "id", "isAdmin", "name", "phone", "rooms", "status", "username"],
            u.EnumerateObject().Select(p => p.Name).Order()));
        foreach (var secret in new[] { "mật", "M\\u1EADt", "0909999999", "Nhà chính" }) Assert.DoesNotContain(secret, text);
        var theirs = users.Single(u => u.GetProperty("id").GetInt32() == id);
        Assert.Equal(("chukhac", 1, 2, "active", false), (theirs.GetProperty("name").GetString(), theirs.GetProperty("branches").GetInt32(),
            theirs.GetProperty("rooms").GetInt32(), theirs.GetProperty("status").GetString(), theirs.GetProperty("isAdmin").GetBoolean()));
        var waiting = users.Single(u => u.GetProperty("status").GetString() == "pending");
        Assert.Equal(("Trần Thị Lan", Email, "0912345678", 0, 0), (waiting.GetProperty("name").GetString(), waiting.GetProperty("email").GetString(),
            waiting.GetProperty("phone").GetString(), waiting.GetProperty("branches").GetInt32(), waiting.GetProperty("rooms").GetInt32()));
        Assert.Equal(1, await Pending(admin));
    }

    private sealed class Commands : ILoggerProvider, ILogger
    {
        public int Count;
        public ILogger CreateLogger(string category) => category == "Microsoft.EntityFrameworkCore.Database.Command" ? this : Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => level >= LogLevel.Information;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? e, Func<TState, Exception?, string> format) =>
            Interlocked.Increment(ref Count);
        public void Dispose() { }
    }

    [Fact]
    public async Task The_list_takes_the_same_number_of_commands_however_many_accounts()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var commands = new Commands();
        await using var host = app.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(commands)));
        var admin = host.CreateClient();
        await admin.PostAsJsonAsync("/api/auth/login", new { username = "chutro", password = "matkhau-123" }).Ok(HttpStatusCode.NoContent);
        async Task<int> Measure() { commands.Count = 0; await Users(admin); return commands.Count; }
        var one = await Measure();
        for (var i = 0; i < 5; i++) await Add(app, "pending", $"w{i}@example.com");
        Assert.True(one > 0);
        Assert.Equal(one, await Measure());
    }

    [Fact]
    public async Task Approving_makes_the_first_branch_once_and_tells_by_mail()
    {
        await using var app = await TestApp.StartAsync();
        var admin = await app.OwnerClientAsync();
        var id = await Add(app, "pending");
        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => admin.PostAsync($"/api/admin/users/{id}/approve", null)));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], results.Select(r => r.StatusCode).Order());
        Assert.True((await results.Single(r => r.IsSuccessStatusCode).Json()).GetProperty("mailed").GetBoolean());
        Assert.Equal("active", await Sql(app, $"""SELECT "Status" FROM users WHERE "Id" = {id}"""));
        Assert.Equal("Chi nhánh 1|cyan|1|1", await Sql(app, $"""
            SELECT concat_ws('|', b."Name", b."Color", count(*) OVER (), (SELECT count(*) FROM settings s WHERE s."BranchId" = b."Id"))
            FROM branches b WHERE b."OwnerId" = {id}
            """));
        var mail = Assert.Single(app.Mail.Sent);
        Assert.Equal(Email, mail.To);
        Assert.Contains("đã được duyệt", mail.Body);
        Assert.Equal("1", await Sql(app, "SELECT count(*) FROM mail_log"));
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, false)]
    public async Task A_mail_that_cannot_go_still_approves_and_says_so(bool fails, bool canMail)
    {
        await using var app = await TestApp.StartAsync();
        var admin = await app.OwnerClientAsync();
        var id = await Add(app, "pending");
        (app.Mail.Fails, app.Mail.CanMail) = (fails, canMail);
        var body = await admin.PostAsync($"/api/admin/users/{id}/approve", null).Ok(HttpStatusCode.OK);
        Assert.False(body.GetProperty("mailed").GetBoolean());
        Assert.Equal("active", await Sql(app, $"""SELECT "Status" FROM users WHERE "Id" = {id}"""));
    }

    [Fact]
    public async Task Wrong_states_and_yourself_are_refused_and_only_pending_accounts_are_deleted()
    {
        await using var app = await TestApp.StartAsync();
        var admin = await app.OwnerClientAsync();
        var waiting = await Add(app, "pending");
        var fresh = await Add(app, "unconfirmed", "chua@example.com");
        var (_, active, _) = await app.SecondOwnerAsync();
        async Task Is(string method, string url, HttpStatusCode code) =>
            Assert.Equal(code, (await admin.SendAsync(new HttpRequestMessage(new HttpMethod(method), "/api/admin/users/" + url))).StatusCode);

        foreach (var url in new[] { "999/approve", "999/lock", "999/unlock" }) await Is("POST", url, HttpStatusCode.NotFound);
        await Is("DELETE", "999", HttpStatusCode.NotFound);
        await Is("POST", $"{active}/approve", HttpStatusCode.Conflict);
        await Is("POST", $"{fresh}/approve", HttpStatusCode.Conflict);
        await Is("POST", "1/lock", HttpStatusCode.Conflict);
        await Is("POST", "1/unlock", HttpStatusCode.Conflict);
        await Is("DELETE", "1", HttpStatusCode.Conflict);
        await Is("DELETE", $"{active}", HttpStatusCode.Conflict);
        await Is("DELETE", fresh, HttpStatusCode.Conflict);
        await Is("POST", $"{waiting}/lock", HttpStatusCode.Conflict);
        await Is("POST", $"{active}/unlock", HttpStatusCode.Conflict);
        await Is("POST", $"{active}/lock", HttpStatusCode.NoContent);
        await Is("POST", $"{active}/lock", HttpStatusCode.Conflict);
        await Is("POST", $"{active}/unlock", HttpStatusCode.NoContent);
        await Is("DELETE", waiting, HttpStatusCode.NoContent);
        Assert.Equal("3", await Sql(app, "SELECT count(*) FROM users"));
    }

    [Fact]
    public async Task Locking_signs_out_at_once_and_unlocking_revives_no_old_cookie()
    {
        await using var app = await TestApp.StartAsync();
        var admin = await app.OwnerClientAsync();
        var (b, id, _) = await app.SecondOwnerAsync();
        await admin.PostAsync($"/api/admin/users/{id}/lock", null).Ok(HttpStatusCode.NoContent);
        Assert.Equal(HttpStatusCode.Unauthorized, (await b.GetAsync("/api/rooms")).StatusCode);
        await admin.PostAsync($"/api/admin/users/{id}/unlock", null).Ok(HttpStatusCode.NoContent);
        Assert.Equal(HttpStatusCode.Unauthorized, (await b.GetAsync("/api/rooms")).StatusCode);
        await b.PostAsJsonAsync("/api/auth/login", new { username = "chukhac", password = "matkhau-123" }).Ok(HttpStatusCode.NoContent);
        Assert.Equal(HttpStatusCode.OK, (await b.GetAsync("/api/rooms")).StatusCode);
    }
}
