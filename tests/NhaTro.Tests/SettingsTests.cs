using System.Net;
using System.Net.Http.Json;

namespace NhaTro.Tests;

public class SettingsTests
{
    [Fact]
    public async Task Defaults_then_update_roundtrip()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var s = await c.GetAsync("/api/settings").Ok(HttpStatusCode.OK);
        Assert.Equal(0, s.GetProperty("electricPrice").GetInt64());
        var put = await c.PutAsJsonAsync("/api/settings", new { electricPrice = 3500, waterPrice = 15000 }).Ok(HttpStatusCode.OK);
        Assert.Equal(15000, put.GetProperty("waterPrice").GetInt64());
        s = await c.GetAsync("/api/settings").Ok(HttpStatusCode.OK);
        Assert.Equal(3500, s.GetProperty("electricPrice").GetInt64());
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("null")]
    [InlineData("""{"electricPrice":1}""")]
    [InlineData("""{"electricPrice":-1,"waterPrice":1}""")]
    [InlineData("""{"electricPrice":1,"waterPrice":1000000001}""")]
    [InlineData("""{"electricPrice":1,"waterPrice":null}""")]
    public async Task Invalid_input_is_400(string body)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r = await c.PutAsync("/api/settings", new StringContent(body, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.False(string.IsNullOrWhiteSpace((await r.Json()).GetProperty("error").GetString()));
    }

    private static StringContent Json(string body) => new(body, System.Text.Encoding.UTF8, "application/json");

    [Fact]
    public async Task Bank_is_null_until_set_then_roundtrips_normalized_and_clears()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var g = await c.GetAsync("/api/settings/bank").Ok(HttpStatusCode.OK);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, g.GetProperty("bankBin").ValueKind);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, g.GetProperty("accountNo").ValueKind);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, g.GetProperty("accountName").ValueKind);

        var put = await c.PutAsJsonAsync("/api/settings/bank",
            new { bankBin = "970436", accountNo = "0123456789", accountName = "  nguyễn văn Đạt " }).Ok(HttpStatusCode.OK);
        Assert.Equal("NGUYEN VAN DAT", put.GetProperty("accountName").GetString());
        g = await c.GetAsync("/api/settings/bank").Ok(HttpStatusCode.OK);
        Assert.Equal("970436", g.GetProperty("bankBin").GetString());
        Assert.Equal("0123456789", g.GetProperty("accountNo").GetString());
        Assert.Equal("NGUYEN VAN DAT", g.GetProperty("accountName").GetString());

        await c.PutAsJsonAsync("/api/settings/bank", new { bankBin = "970436", accountNo = "0123456789" }).Ok(HttpStatusCode.OK);
        g = await c.GetAsync("/api/settings/bank").Ok(HttpStatusCode.OK);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, g.GetProperty("accountName").ValueKind);

        await c.PutAsync("/api/settings/bank", Json("""{"bankBin":"","accountNo":null,"accountName":" "}""")).Ok(HttpStatusCode.OK);
        g = await c.GetAsync("/api/settings/bank").Ok(HttpStatusCode.OK);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, g.GetProperty("bankBin").ValueKind);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("""{"bankBin":"97043","accountNo":"0123456789"}""")]
    [InlineData("""{"bankBin":"9704360","accountNo":"0123456789"}""")]
    [InlineData("""{"bankBin":"97043a","accountNo":"0123456789"}""")]
    [InlineData("""{"bankBin":"970436","accountNo":"12345"}""")]
    [InlineData("""{"bankBin":"970436","accountNo":"12345678901234567890"}""")]
    [InlineData("""{"bankBin":"970436","accountNo":"12345a"}""")]
    [InlineData("""{"bankBin":"970436"}""")]
    [InlineData("""{"accountNo":"0123456789"}""")]
    [InlineData("""{"accountName":"AN"}""")]
    [InlineData("""{"bankBin":"970436","accountNo":"0123456789","accountName":"AN-BINH"}""")]
    [InlineData("""{"bankBin":"970436","accountNo":"0123456789","accountName":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}""")]
    public async Task Bank_invalid_input_is_400_vietnamese(string body)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r = await c.PutAsync("/api/settings/bank", Json(body));
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.False(string.IsNullOrWhiteSpace((await r.Json()).GetProperty("error").GetString()));
        var g = await c.GetAsync("/api/settings/bank").Ok(HttpStatusCode.OK);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, g.GetProperty("bankBin").ValueKind);
    }

    [Fact]
    public async Task Bank_does_not_change_prices()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 3500, waterPrice = 15000 }).Ok(HttpStatusCode.OK);
        await c.PutAsJsonAsync("/api/settings/bank", new { bankBin = "970436", accountNo = "0123456789" }).Ok(HttpStatusCode.OK);
        var s = await c.GetAsync("/api/settings").Ok(HttpStatusCode.OK);
        Assert.Equal(3500, s.GetProperty("electricPrice").GetInt64());
        Assert.Equal(15000, s.GetProperty("waterPrice").GetInt64());
        Assert.False(s.TryGetProperty("bankBin", out _));
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 1, waterPrice = 2 }).Ok(HttpStatusCode.OK);
        var g = await c.GetAsync("/api/settings/bank").Ok(HttpStatusCode.OK);
        Assert.Equal("970436", g.GetProperty("bankBin").GetString());
    }

    [Fact]
    public async Task Bank_name_collapses_spaces_and_empty_after_normalizing_is_null()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var put = await c.PutAsJsonAsync("/api/settings/bank",
            new { bankBin = "970436", accountNo = "0123456789", accountName = "nguyen   van\t  a" }).Ok(HttpStatusCode.OK);
        Assert.Equal("NGUYEN VAN A", put.GetProperty("accountName").GetString());
        put = await c.PutAsJsonAsync("/api/settings/bank",
            new { bankBin = "970436", accountNo = "0123456789", accountName = "\u0301" }).Ok(HttpStatusCode.OK);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, put.GetProperty("accountName").ValueKind);
        put = await c.PutAsJsonAsync("/api/settings/bank", new { accountName = "\u0301" }).Ok(HttpStatusCode.OK);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, put.GetProperty("bankBin").ValueKind);
    }
}
