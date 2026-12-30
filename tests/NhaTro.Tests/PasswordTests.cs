using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Net.NetworkInformation;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using NhaTro.Features;

namespace NhaTro.Tests;

public class PasswordTests
{
    private static readonly object Owner = new { username = "chutro", password = "matkhau-123" };
    private const string New = "matkhau-moi-456";

    private static object Change(string current = "matkhau-123", string? next = New) => new { current, next };

    private static async Task<HttpClient> SignedInAsync(TestApp app, string password = "matkhau-123")
    {
        var c = app.CreateClient();
        (await c.PostAsJsonAsync("/api/auth/login", new { username = "chutro", password })).EnsureSuccessStatusCode();
        return c;
    }

    [Fact]
    public async Task A_changed_password_signs_out_every_other_device_and_keeps_this_one()
    {
        await using var app = await TestApp.StartAsync();
        var mine = await app.OwnerClientAsync();
        var other = await SignedInAsync(app);

        Assert.Equal(HttpStatusCode.NoContent, (await mine.PostAsJsonAsync("/api/auth/password", Change())).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await mine.GetAsync("/api/rooms")).StatusCode);
        var out_ = await other.GetAsync("/api/rooms");
        Assert.Equal(HttpStatusCode.Unauthorized, out_.StatusCode);
        Assert.Equal("application/json", out_.Content.Headers.ContentType?.MediaType);
        var status = await other.GetFromJsonAsync<JsonElement>("/api/auth/status");
        Assert.Equal(JsonValueKind.Null, status.GetProperty("username").ValueKind);

        var old = await app.CreateClient().PostAsJsonAsync("/api/auth/login", Owner);
        Assert.Equal(HttpStatusCode.Unauthorized, old.StatusCode);
        await SignedInAsync(app, New);
    }

    [Theory]
    [InlineData("sai-mat-khau", New)]
    [InlineData("matkhau-123", "ngan")]
    [InlineData("matkhau-123", null)]
    public async Task A_wrong_current_or_weak_new_password_changes_nothing(string current, string? next)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r = await c.PostAsJsonAsync("/api/auth/password", Change(current, next));
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        var text = await r.Content.ReadAsStringAsync();
        Assert.DoesNotContain(current, text);
        Assert.False(string.IsNullOrEmpty(JsonDocument.Parse(text).RootElement.GetProperty("error").GetString()));
        await SignedInAsync(app);
    }

    [Theory]
    [InlineData("12345678")]
    [InlineData("23456789")]
    [InlineData("87654321")]
    [InlineData("abcdefgh")]
    [InlineData("ABCDefgh")]
    [InlineData("aaaaaaaa")]
    [InlineData("AaAaAaAa")]
    [InlineData("1234567890")]
    [InlineData("Password")]
    [InlineData("matkhau123")]
    [InlineData("12345678a")]
    [InlineData("11111112")]
    [InlineData("aa11aa11")]
    [InlineData("qwertyuiop")]
    [InlineData("NguyenVanAn")] // the username
    public async Task An_easy_password_is_refused_for_the_first_account_and_for_a_change(string easy)
    {
        await using var app = await TestApp.StartAsync();
        var c = app.CreateClient();
        var setup = c.PostAsJsonAsync("/api/auth/setup", new { username = "nguyenvanan", password = easy });
        Assert.StartsWith("Mật khẩu quá dễ đoán", await setup.ErrorOf(HttpStatusCode.BadRequest));
        await c.PostAsJsonAsync("/api/auth/setup", new { username = "nguyenvanan", password = "matkhau-123" }).Ok(HttpStatusCode.NoContent);
        var change = c.PostAsJsonAsync("/api/auth/password", Change(next: easy));
        Assert.StartsWith("Mật khẩu quá dễ đoán", await change.ErrorOf(HttpStatusCode.BadRequest));
    }

    // The web puts a message at the field its opening names, so no message about the new password may open like the other two.
    [Fact]
    public async Task Each_message_opens_with_the_name_of_its_field()
    {
        await using var app = await TestApp.StartAsync();
        var c = app.CreateClient();
        var name = c.PostAsJsonAsync("/api/auth/setup", new { username = "ab", password = "matkhau-123" });
        Assert.StartsWith("Tên đăng nhập", await name.ErrorOf(HttpStatusCode.BadRequest));
        await c.PostAsJsonAsync("/api/auth/setup", new { username = "chutro", password = "matkhau-123" }).Ok(HttpStatusCode.NoContent);
        var current = c.PostAsJsonAsync("/api/auth/password", Change("sai-mat-khau"));
        Assert.StartsWith("Mật khẩu hiện tại", await current.ErrorOf(HttpStatusCode.BadRequest));
        foreach (var next in new[] { "ngan", "12345678", new string('x', 129), null })
        {
            var error = await c.PostAsJsonAsync("/api/auth/password", Change(next: next)).ErrorOf(HttpStatusCode.BadRequest);
            Assert.StartsWith("Mật khẩu", error);
            Assert.False(error.StartsWith("Mật khẩu hiện tại", StringComparison.Ordinal), error);
        }
    }

    [Fact]
    public async Task An_account_with_an_easy_password_from_before_can_still_sign_in()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var hash = new PasswordHasher<NhaTro.Data.User>().HashPassword(new NhaTro.Data.User { Status = "active" }, "12345678");
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand("""UPDATE users SET "PasswordHash" = @h""", conn);
        cmd.Parameters.AddWithValue("h", hash);
        await cmd.ExecuteNonQueryAsync();
        await SignedInAsync(app, "12345678");
    }

    [Fact]
    public async Task Password_changes_share_the_sign_in_limit()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync(); // one slot
        for (var i = 0; i < 9; i++)
            Assert.Equal(HttpStatusCode.BadRequest, (await c.PostAsJsonAsync("/api/auth/password", Change("sai-mat-khau"))).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await app.CreateClient().PostAsJsonAsync("/api/auth/login", Owner)).StatusCode);
    }

    [Fact]
    public async Task A_cookie_from_before_the_stamp_or_for_a_deleted_account_is_just_signed_out()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var (c, id, _) = await app.SecondOwnerAsync();
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<NhaTro.Data.AppDb>();
            db.OwnerId = id;
            db.Branches.RemoveRange(db.Branches); // an account with data cannot be deleted
            await db.SaveChangesAsync();
            db.Users.Remove(db.Users.Single(u => u.Id == id));
            await db.SaveChangesAsync();
        }
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.GetAsync("/api/rooms")).StatusCode);
    }

    /// <summary>Runs the built app as somebody at this computer would, typing the lines into it.</summary>
    private static async Task<(int Code, string Out)> ResetCommand(TestApp app, params string[] typed)
    {
        var start = new ProcessStartInfo("dotnet")
        {
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardInputEncoding = new UTF8Encoding(false),
            WorkingDirectory = AppContext.BaseDirectory,
        };
        start.ArgumentList.Add(Path.Combine(AppContext.BaseDirectory, "NhaTro.dll"));
        start.ArgumentList.Add("--dat-lai-mat-khau");
        start.Environment["ConnectionStrings__Default"] = app.ConnectionString;
        using var process = Process.Start(start)!;
        var output = process.StandardOutput.ReadToEndAsync();
        var errors = process.StandardError.ReadToEndAsync();
        foreach (var line in typed) await process.StandardInput.WriteLineAsync(line);
        process.StandardInput.Close();
        using var limit = new CancellationTokenSource(TimeSpan.FromMinutes(2));
        await process.WaitForExitAsync(limit.Token); // it must end by itself, never start the web
        return (process.ExitCode, await output + await errors);
    }

    [Theory]
    [InlineData("ngan", "ngan")]
    [InlineData("12345678", "12345678")]
    [InlineData(New, "mat-khau-khac-789")]
    public async Task The_reset_command_refuses_a_weak_or_mistyped_password(string first, string again)
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        Assert.Equal(1, (await ResetCommand(app, first, again)).Code);
        await SignedInAsync(app);
    }

    [Fact]
    public async Task The_reset_command_changes_only_the_first_accounts_password_and_signs_it_out_everywhere()
    {
        await using var app = await TestApp.StartAsync();
        var mine = await app.OwnerClientAsync();
        var (other, _, _) = await app.SecondOwnerAsync();

        var (code, output) = await ResetCommand(app, New, New);

        Assert.True(code == 0, output);
        Assert.Contains("chutro", output);
        Assert.DoesNotContain(New, output);
        Assert.DoesNotContain("DbCommand", output); // a conversation, not a log
        Assert.Equal(HttpStatusCode.Unauthorized, (await mine.GetAsync("/api/rooms")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await other.GetAsync("/api/rooms")).StatusCode);
        await SignedInAsync(app, New);
        Assert.Single((await mine.PostAsJsonAsync("/api/auth/login", new { username = "chutro", password = New })).Headers.GetValues("Set-Cookie"));
    }

    /// <summary>TestServer has no socket: this gives a request the caller address it names.</summary>
    private sealed class FromAddress : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((ctx, go) =>
            {
                if (IPAddress.TryParse(ctx.Request.Headers["X-Test-From"], out var ip)) ctx.Connection.RemoteIpAddress = ip;
                return go(ctx);
            });
            next(app);
        };
    }

    [Theory]
    [InlineData("192.168.1.20", "http://localhost", HttpStatusCode.Forbidden)]
    [InlineData("::ffff:192.168.1.20", "http://localhost", HttpStatusCode.Forbidden)]
    [InlineData("127.0.0.1", "http://localhost:5287", HttpStatusCode.NoContent)]
    [InlineData("::1", "http://[::1]:5287", HttpStatusCode.NoContent)]
    [InlineData("::ffff:127.0.0.1", "http://127.0.0.1:5287", HttpStatusCode.NoContent)]
    public async Task The_first_account_can_only_be_made_on_this_computer(string from, string url, HttpStatusCode expected)
    {
        await using var app = await TestApp.StartAsync();
        await using var host = app.WithWebHostBuilder(b => b.ConfigureServices(s => s.AddSingleton<IStartupFilter, FromAddress>()));
        var c = host.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri(url) });
        c.DefaultRequestHeaders.Add("X-Test-From", from);
        Assert.Equal(expected, (await c.PostAsJsonAsync("/api/auth/setup", Owner)).StatusCode);
        var status = await c.GetFromJsonAsync<JsonElement>("/api/auth/status");
        Assert.Equal(expected == HttpStatusCode.Forbidden, status.GetProperty("needsSetup").GetBoolean());
    }

    [Theory]
    [InlineData("http://192.168.1.5:5287", HttpStatusCode.NoContent)]
    [InlineData("http://192.168.1.5:8080", HttpStatusCode.Forbidden)] // same site, another program: SameSite lets it through
    [InlineData("http://evil.example", HttpStatusCode.Forbidden)]
    [InlineData("null", HttpStatusCode.Forbidden)]
    public async Task A_write_from_another_origin_is_refused(string origin, HttpStatusCode expected)
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var c = app.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("http://192.168.1.5:5287") });
        (await c.PostAsJsonAsync("/api/auth/login", Owner)).EnsureSuccessStatusCode();
        var req = new HttpRequestMessage(HttpMethod.Post, "/api/auth/logout");
        req.Headers.Add("Origin", origin);
        Assert.Equal(expected, (await c.SendAsync(req)).StatusCode);
    }

    private static PhoneAddresses.Adapter Adapter(bool up, bool gateway, params string[] ips) =>
        new(up, NetworkInterfaceType.Ethernet, gateway, ips.Select(IPAddress.Parse).ToArray());

    [Fact]
    public void Only_private_ipv4_addresses_of_adapters_with_a_router_are_offered()
    {
        var found = PhoneAddresses.Pick([
            Adapter(true, true, "192.168.1.5", "fe80::1", "169.254.3.3"),
            Adapter(true, true, "10.0.0.7"),
            Adapter(true, true, "172.31.0.2", "172.32.0.2", "8.8.8.8", "100.64.0.1"),
            Adapter(true, false, "172.18.0.1"), // WSL, Hyper-V, Docker, VMware host-only: no router behind them
            Adapter(false, true, "192.168.9.9"),
            new(true, NetworkInterfaceType.Loopback, true, [IPAddress.Loopback]),
            new(true, NetworkInterfaceType.Tunnel, true, [IPAddress.Parse("10.8.0.2")]),
        ]);
        Assert.Equal(["192.168.1.5", "10.0.0.7", "172.31.0.2"], found);
    }

    [Fact]
    public async Task Phone_settings_answer_with_addresses()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r = await c.GetFromJsonAsync<JsonElement>("/api/settings/phone");
        Assert.Equal(JsonValueKind.Array, r.GetProperty("addresses").ValueKind);
        Assert.False(r.GetProperty("open").GetBoolean()); // the test server listens on nothing
    }
}
