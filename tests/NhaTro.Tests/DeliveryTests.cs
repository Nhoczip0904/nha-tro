using System.Text.RegularExpressions;

namespace NhaTro.Tests;

/// <summary>How the web's own files are sent: small, and only once, since a visitor through the tunnel is far away.</summary>
public class DeliveryTests
{
    [Fact]
    public async Task The_script_is_sent_compressed_and_kept_by_the_browser_the_page_itself_is_not_kept()
    {
        await using var app = await TestApp.StartAsync();
        var c = app.CreateClient();
        c.DefaultRequestHeaders.Add("Accept-Encoding", "gzip, br");
        var page = await c.GetAsync("/");
        Assert.Equal("no-cache", page.Headers.CacheControl!.ToString());
        var plain = await app.CreateClient().GetStringAsync("/");
        var script = Regex.Match(plain, "src=\"(/assets/[^\"]+[.]js)\"").Groups[1].Value;

        var r = await c.GetAsync(script);
        Assert.Equal("br", r.Content.Headers.ContentEncoding.Single());
        Assert.Equal("public, max-age=31536000, immutable", r.Headers.GetValues("Cache-Control").Single());
        var full = (await app.CreateClient().GetByteArrayAsync(script)).Length;
        Assert.InRange((await r.Content.ReadAsByteArrayAsync()).Length, 1, full / 2);
        // cloudflared asks for gzip; the default level (fastest) leaves a third more to download than Cloudflare's own
        var gzip = app.CreateClient();
        gzip.DefaultRequestHeaders.Add("Accept-Encoding", "gzip");
        Assert.InRange((await gzip.GetByteArrayAsync(script)).Length, 1, full / 3);
        Assert.Equal("no-cache", (await c.GetAsync("/theme.js")).Headers.CacheControl!.ToString()); // no hash in its name
    }

    [Fact]
    public async Task Answers_with_data_are_compressed_and_never_kept()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        c.DefaultRequestHeaders.Add("Accept-Encoding", "br");
        var r = await c.GetAsync("/api/branches");
        Assert.Equal("br", r.Content.Headers.ContentEncoding.Single());
        Assert.Equal("no-store", r.Headers.CacheControl!.ToString());
    }
}
