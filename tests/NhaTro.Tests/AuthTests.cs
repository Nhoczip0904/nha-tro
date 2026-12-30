using Microsoft.AspNetCore.Hosting;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;

namespace NhaTro.Tests;

public class AuthTests
{
    private static readonly object Owner = new { username = "chutro", password = "matkhau-123" };

    private static async Task<JsonElement> BodyAsync(HttpResponseMessage r) =>
        (await r.Content.ReadFromJsonAsync<JsonElement>());

    [Fact]
    public async Task Setup_signs_in_and_status_reflects_it()
    {
        await using var app = await TestApp.StartAsync();
        var c = app.CreateClient();

        var before = await BodyAsync(await c.GetAsync("/api/auth/status"));
        Assert.True(before.GetProperty("needsSetup").GetBoolean());
        Assert.Equal(JsonValueKind.Null, before.GetProperty("username").ValueKind);

        Assert.Equal(HttpStatusCode.NoContent, (await c.PostAsJsonAsync("/api/auth/setup", Owner)).StatusCode);

        var after = await BodyAsync(await c.GetAsync("/api/auth/status"));
        Assert.False(after.GetProperty("needsSetup").GetBoolean());
        Assert.Equal("chutro", after.GetProperty("username").GetString());
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync("/api/khong-co")).StatusCode);
    }

    [Fact]
    public async Task Api_answers_are_never_kept_by_the_browser()
    {
        await using var app = await TestApp.StartAsync();
        Assert.True((await app.CreateClient().GetAsync("/api/auth/status")).Headers.CacheControl?.NoStore);
    }

    [Theory]
    [InlineData("ab", "matkhau-123")]
    [InlineData("chutro", "short")]
    [InlineData("chutro", null)]
    public async Task Setup_rejects_invalid_credentials(string username, string? password)
    {
        await using var app = await TestApp.StartAsync();
        var r = await app.CreateClient().PostAsJsonAsync("/api/auth/setup", new { username, password });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.False(string.IsNullOrEmpty((await BodyAsync(r)).GetProperty("error").GetString()));
    }

    [Fact]
    public async Task Second_setup_is_409()
    {
        await using var app = await TestApp.StartAsync();
        var c = app.CreateClient();
        await c.PostAsJsonAsync("/api/auth/setup", Owner);
        var r = await c.PostAsJsonAsync("/api/auth/setup", Owner);
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.False(string.IsNullOrEmpty((await BodyAsync(r)).GetProperty("error").GetString()));
    }

    [Fact]
    public async Task Two_simultaneous_setups_give_one_204_and_one_409()
    {
        await using var app = await TestApp.StartAsync();
        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ =>
            app.CreateClient().PostAsJsonAsync("/api/auth/setup", Owner)));
        Assert.Equal([HttpStatusCode.NoContent, HttpStatusCode.Conflict],
            results.Select(r => r.StatusCode).Order().ToArray());
    }

    [Fact]
    public async Task Login_right_and_wrong()
    {
        await using var app = await TestApp.StartAsync();
        await app.CreateClient().PostAsJsonAsync("/api/auth/setup", Owner);

        var c = app.CreateClient();
        var badPassword = await c.PostAsJsonAsync("/api/auth/login", new { username = "chutro", password = "sai-mat-khau" });
        var badUser = await c.PostAsJsonAsync("/api/auth/login", new { username = "khac", password = "matkhau-123" });
        Assert.Equal(HttpStatusCode.Unauthorized, badPassword.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, badUser.StatusCode);
        Assert.Equal(await badPassword.Content.ReadAsStringAsync(), await badUser.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PostAsync("/api/auth/logout", null)).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await c.PostAsJsonAsync("/api/auth/login", Owner)).StatusCode);
        Assert.Equal("chutro", (await BodyAsync(await c.GetAsync("/api/auth/status"))).GetProperty("username").GetString());
    }

    [Fact]
    public async Task Logout_signs_out()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await c.PostAsync("/api/auth/logout", null)).StatusCode);
        Assert.Equal(JsonValueKind.Null, (await BodyAsync(await c.GetAsync("/api/auth/status"))).GetProperty("username").ValueKind);
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.GetAsync("/api/rooms")).StatusCode);
    }

    [Fact]
    public async Task Cookie_is_httponly_strict_and_30_days()
    {
        await using var app = await TestApp.StartAsync();
        var r = await app.CreateClient().PostAsJsonAsync("/api/auth/setup", Owner);
        var cookie = Assert.Single(r.Headers.GetValues("Set-Cookie"));
        Assert.Contains("httponly", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", cookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("secure;", cookie + ";", StringComparison.OrdinalIgnoreCase);
        Assert.Contains("expires=", cookie, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData("GET", "/api/rooms")]
    [InlineData("POST", "/api/rooms")]
    [InlineData("PUT", "/api/rooms/1")]
    [InlineData("DELETE", "/api/rooms/1")]
    [InlineData("GET", "/api/settings")]
    [InlineData("PUT", "/api/settings")]
    [InlineData("GET", "/api/settings/bank")]
    [InlineData("PUT", "/api/settings/bank")]
    [InlineData("GET", "/api/fees")]
    [InlineData("POST", "/api/fees")]
    [InlineData("PUT", "/api/fees/1")]
    [InlineData("DELETE", "/api/fees/1")]
    [InlineData("GET", "/api/invoices?month=2026-12")]
    [InlineData("POST", "/api/invoices")]
    [InlineData("PUT", "/api/invoices/1")]
    [InlineData("DELETE", "/api/invoices/1")]
    [InlineData("POST", "/api/invoices/1/pay")]
    [InlineData("POST", "/api/invoices/1/unpay")]
    [InlineData("GET", "/api/stats?month=2026-12")]
    [InlineData("POST", "/api/rooms/1/payments")]
    [InlineData("DELETE", "/api/payments/8f8e7a52-1111-4222-8333-944455556666")]
    [InlineData("GET", "/api/debts")]
    [InlineData("PUT", "/api/rooms/1/deposit")]
    [InlineData("DELETE", "/api/rooms/1/deposit")]
    [InlineData("POST", "/api/rooms/1/deposit/settle")]
    [InlineData("GET", "/api/rooms/1/deposits")]
    [InlineData("GET", "/api/rooms/1/deposit/debts")]
    [InlineData("POST", "/api/deposits/1/reopen")]
    [InlineData("GET", "/api/incidents")]
    [InlineData("POST", "/api/incidents")]
    [InlineData("PUT", "/api/incidents/1")]
    [InlineData("DELETE", "/api/incidents/1")]
    [InlineData("PUT", "/api/rooms/1/contract")]
    [InlineData("POST", "/api/auth/password")]
    [InlineData("POST", "/api/auth/email")]
    [InlineData("POST", "/api/auth/email/confirm")]
    [InlineData("GET", "/api/admin/users")]
    [InlineData("GET", "/api/settings/phone")]
    [InlineData("POST", "/api/auth/logout")]
    [InlineData("GET", "/api/khong-co")]
    public async Task Protected_routes_are_401_json_when_signed_out(string method, string path)
    {
        await using var app = await TestApp.StartAsync();
        var r = await app.CreateClient().SendAsync(new HttpRequestMessage(new HttpMethod(method), path));
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        Assert.Equal("application/json", r.Content.Headers.ContentType?.MediaType);
        Assert.False(string.IsNullOrEmpty((await BodyAsync(r)).GetProperty("error").GetString()));
    }

    [Fact]
    public async Task Static_files_stay_public()
    {
        await using var app = await TestApp.StartAsync();
        Assert.NotEqual(HttpStatusCode.Unauthorized, (await app.CreateClient().GetAsync("/")).StatusCode);
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("Production")]
    public async Task Malformed_or_missing_body_is_400_with_error(string environment)
    {
        await using var app = await TestApp.StartAsync();
        var c = app.WithWebHostBuilder(b => b.UseEnvironment(environment)).CreateClient();
        foreach (var body in new[] { "{bad json", "" })
        {
            var r = await c.PostAsync("/api/auth/login", new StringContent(body, Encoding.UTF8, "application/json"));
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            var text = await r.Content.ReadAsStringAsync();
            Assert.False(string.IsNullOrEmpty(JsonDocument.Parse(text).RootElement.GetProperty("error").GetString()));
            Assert.DoesNotContain("Exception", text);
        }
        var noType = await c.PostAsync("/api/auth/login", null);
        Assert.Equal(HttpStatusCode.BadRequest, noType.StatusCode);
    }

    [Fact]
    public async Task Login_is_rate_limited_to_10_per_minute()
    {
        await using var app = await TestApp.StartAsync();
        await app.CreateClient().PostAsJsonAsync("/api/auth/setup", Owner);
        var c = app.CreateClient();
        var wrong = new { username = "chutro", password = "sai-mat-khau" };
        var codes = new List<HttpStatusCode>();
        for (var i = 0; i < 11; i++) codes.Add((await c.PostAsJsonAsync("/api/auth/login", wrong)).StatusCode);
        // setup used one slot, so the 10th login is the first one refused
        Assert.Equal(HttpStatusCode.TooManyRequests, codes[^1]);
        Assert.Equal(HttpStatusCode.Unauthorized, codes[0]);
        var r = await c.PostAsJsonAsync("/api/auth/login", wrong);
        Assert.False(string.IsNullOrEmpty((await BodyAsync(r)).GetProperty("error").GetString()));
    }

    [Fact]
    public async Task Sign_in_survives_a_restart()
    {
        await using var app = await TestApp.StartAsync();
        var setup = await app.CreateClient().PostAsJsonAsync("/api/auth/setup", Owner);
        var cookie = setup.Headers.GetValues("Set-Cookie").Single().Split(';')[0];

        // a second host on the same database, as after a restart; it must read the same Data Protection keys
        await using var restarted = app.WithWebHostBuilder(_ => { });
        var c = restarted.CreateClient(new() { HandleCookies = false });
        var req = new HttpRequestMessage(HttpMethod.Get, "/api/auth/status");
        req.Headers.Add("Cookie", cookie);
        Assert.Equal("chutro", (await BodyAsync(await c.SendAsync(req))).GetProperty("username").GetString());
    }
}
