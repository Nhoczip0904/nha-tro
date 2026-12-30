using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace NhaTro.Tests;

/// <summary>The app behind a Cloudflare tunnel: cloudflared calls from this computer on behalf of anyone on the Internet.</summary>
public class TunnelTests
{
    private const string Host = "abc-def.trycloudflare.com";
    private static readonly object Owner = new { username = "chutro", password = "matkhau-123" };
    private static readonly object Wrong = new { username = "chutro", password = "sai-mat-khau" };

    /// <summary>TestServer has no socket: this gives a request the address it connects from.</summary>
    private sealed class FromAddress : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((ctx, go) =>
            {
                ctx.Connection.RemoteIpAddress = IPAddress.TryParse(ctx.Request.Headers["X-Test-From"], out var ip) ? ip : IPAddress.Loopback;
                ctx.Connection.LocalIpAddress = IPAddress.Loopback;
                ctx.Request.Scheme = "http"; // what cloudflared speaks to the app, whatever the visitor used
                return go(ctx);
            });
            next(app);
        };
    }

    private static WebApplicationFactory<Program> Behind(TestApp app, string? publicHost = Host) => app.WithWebHostBuilder(b =>
    {
        if (publicHost is not null) b.UseSetting("PublicHost", publicHost);
        b.ConfigureServices(s => s.AddSingleton<IStartupFilter, FromAddress>());
    });

    private static HttpClient Visitor(WebApplicationFactory<Program> host, string? visitor = "203.0.113.7", string url = $"https://{Host}")
    {
        var c = host.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri(url), AllowAutoRedirect = false });
        if (visitor is not null) c.DefaultRequestHeaders.Add("CF-Connecting-IP", visitor);
        return c;
    }

    private static Task<HttpResponseMessage> Login(HttpClient c, object? body = null) => c.PostAsJsonAsync("/api/auth/login", body ?? Owner);

    [Fact]
    public async Task The_public_name_works_only_while_it_is_set_and_no_other_name_does()
    {
        await using var app = await TestApp.StartAsync();
        await using var off = Behind(app, null);
        Assert.Equal(HttpStatusCode.BadRequest, (await Visitor(off).GetAsync("/api/auth/status")).StatusCode);
        await using var empty = Behind(app, "");
        Assert.Equal(HttpStatusCode.BadRequest, (await Visitor(empty).GetAsync("/api/auth/status")).StatusCode);
        await using var on = Behind(app);
        Assert.Equal(HttpStatusCode.OK, (await Visitor(on).GetAsync("/api/auth/status")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Visitor(on, url: "https://other.trycloudflare.com").GetAsync("/api/auth/status")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Visitor(on, url: $"https://x.{Host}").GetAsync("/api/auth/status")).StatusCode);
    }

    [Fact]
    public async Task The_public_name_is_refused_from_another_device_and_a_tunnel_call_never_passes_as_localhost()
    {
        await using var app = await TestApp.StartAsync();
        await using var on = Behind(app);
        var wifi = Visitor(on);
        wifi.DefaultRequestHeaders.Add("X-Test-From", "192.168.1.20");
        Assert.Equal(HttpStatusCode.BadRequest, (await wifi.GetAsync("/api/auth/status")).StatusCode);
        var renamed = Visitor(on, url: "http://localhost:5287"); // cloudflared told to rewrite the Host
        Assert.Equal(HttpStatusCode.BadRequest, (await renamed.PostAsJsonAsync("/api/auth/setup", Owner)).StatusCode);
    }

    [Theory]
    [InlineData("203.0.113.7")]
    [InlineData("127.0.0.1")]
    [InlineData("::1")]
    [InlineData("rubbish")]
    [InlineData(null)]
    public async Task The_first_account_cannot_be_made_through_the_tunnel(string? visitor)
    {
        await using var app = await TestApp.StartAsync();
        await using var on = Behind(app);
        var c = Visitor(on, visitor);
        Assert.Equal(HttpStatusCode.Forbidden, (await c.PostAsJsonAsync("/api/auth/setup", Owner)).StatusCode);
        Assert.True((await c.GetFromJsonAsync<JsonElement>("/api/auth/status")).GetProperty("needsSetup").GetBoolean());
    }

    [Fact]
    public async Task Signing_in_through_the_tunnel_gives_a_secure_cookie_that_works()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        await using var on = Behind(app);
        var c = Visitor(on);
        c.DefaultRequestHeaders.Add("Origin", $"https://{Host}");
        var login = await Login(c);
        Assert.Equal(HttpStatusCode.NoContent, login.StatusCode);
        Assert.Contains("; secure", login.Headers.GetValues("Set-Cookie").Single());
        Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/api/rooms")).StatusCode);
    }

    [Theory]
    [InlineData($"http://{Host}")]
    [InlineData("https://other.trycloudflare.com")]
    [InlineData("null")]
    public async Task A_write_from_another_origin_is_refused_through_the_tunnel(string origin)
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        await using var on = Behind(app);
        var c = Visitor(on);
        c.DefaultRequestHeaders.Add("Origin", origin);
        Assert.Equal(HttpStatusCode.Forbidden, (await Login(c)).StatusCode);
    }

    [Fact]
    public async Task Guessing_through_the_tunnel_is_limited_per_visitor_and_in_all_and_never_locks_this_computer()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        await using var on = Behind(app);
        for (var i = 0; i < 10; i++) Assert.Equal(HttpStatusCode.Unauthorized, (await Login(Visitor(on), Wrong)).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Login(Visitor(on))).StatusCode);
        // 120 a minute for all of the tunnel together (10 of them used above).
        for (var i = 0; i < 110; i++) Assert.Equal(HttpStatusCode.Unauthorized, (await Login(Visitor(on, $"203.0.113.{100 + i / 10}"), Wrong)).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Login(Visitor(on, "203.0.113.200"))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Login(Visitor(on, null, "http://localhost:5287"))).StatusCode);
        var phone = Visitor(on, null, "http://192.168.1.5:5287");
        phone.DefaultRequestHeaders.Add("X-Test-From", "192.168.1.20");
        Assert.Equal(HttpStatusCode.NoContent, (await Login(phone)).StatusCode); // nor a phone at home
    }

    [Fact]
    public async Task Mail_calls_have_a_shared_tunnel_limit_of_their_own()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        await using var on = Behind(app);
        Task<HttpResponseMessage> Resend(int i) => Visitor(on, $"203.0.113.{i / 10}").PostAsJsonAsync("/api/auth/resend", new { email = "a@example.com" });
        for (var i = 0; i < 120; i++) Assert.Equal(HttpStatusCode.NoContent, (await Resend(i)).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Resend(200)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Login(Visitor(on, "203.0.113.250"))).StatusCode);
    }

    [Fact]
    public async Task IPv6_addresses_of_one_64_count_as_one_caller()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        await using var on = Behind(app);
        for (var i = 1; i <= 10; i++) Assert.Equal(HttpStatusCode.Unauthorized, (await Login(Visitor(on, $"2001:db8:1:2::{i:x}"), Wrong)).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await Login(Visitor(on, "2001:db8:1:2:ffff:ffff:ffff:ffff"))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Login(Visitor(on, "2001:db8:1:3::1"))).StatusCode);
    }

    // A real Kestrel: the limits are its own.
    [Fact]
    public async Task A_body_over_the_limit_is_refused_in_the_apps_shape()
    {
        await using var app = await TestApp.StartAsync();
        app.UseKestrel(0);
        using var factory = app.CreateClient();
        // The body waits for the server's go-ahead: a refusal is then read, not lost to the connection closing under an upload.
        using var c = new HttpClient(new SocketsHttpHandler { Expect100ContinueTimeout = TimeSpan.FromMinutes(1) })
        { BaseAddress = factory.BaseAddress, DefaultRequestHeaders = { ExpectContinue = true } };
        await c.PostAsJsonAsync("/api/auth/setup", Owner).Ok(HttpStatusCode.NoContent);
        foreach (var (path, size) in new[] { ("/api/auth/login", 20_000), ("/api/branches", 1_100_000) })
        {
            var r = await c.PostAsJsonAsync(path, new { name = new string('a', size), username = "chutro", password = "x" });
            Assert.Contains(r.StatusCode, new[] { HttpStatusCode.RequestEntityTooLarge, HttpStatusCode.BadRequest });
            Assert.False(string.IsNullOrEmpty((await r.Json()).GetProperty("error").GetString()));
        }
        // The Excel upload keeps its 2 MB and its own words.
        const string preview = "/api/invoices/import/preview?month=2026-12&branchId=1";
        ByteArrayContent Sheet(int size) => new(new byte[size]) { Headers = { ContentType = new("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") } };
        var excel = await c.PostAsync(preview, Sheet(2 * 1024 * 1024 + 10));
        Assert.Equal("File lớn hơn 2 MB.", (await excel.Json()).GetProperty("error").GetString());
        var read = await c.PostAsync(preview, Sheet(1_500_000));
        Assert.Equal(HttpStatusCode.BadRequest, read.StatusCode); // read whole, and not a workbook
    }

    // The test server has no body limit to reach: this checks that Kestrel is told one.
    [Fact]
    public async Task What_anyone_can_post_before_signing_in_is_small()
    {
        await using var app = await TestApp.StartAsync();
        var open = app.Services.GetRequiredService<EndpointDataSource>().Endpoints
            .Where(e => e.Metadata.GetMetadata<IAllowAnonymous>() is not null && e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Contains("POST")).ToList();
        Assert.Equal(7, open.Count); // setup, login, register, resend, forgot, confirm, reset
        Assert.All(open, e => Assert.InRange(e.Metadata.GetMetadata<IRequestSizeLimitMetadata>()?.MaxRequestBodySize ?? long.MaxValue, 1, 16 * 1024));
    }
}
