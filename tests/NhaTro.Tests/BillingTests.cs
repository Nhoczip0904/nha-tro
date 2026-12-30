using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using NhaTro.Features;

namespace NhaTro.Tests;

public class BillingTests
{
    [Theory]
    [InlineData(2_000_000, 15, 31, 967_742)]
    [InlineData(2_000_000, 16, 31, 1_032_258)]
    [InlineData(1_234_567, 28, 28, 1_234_567)]
    [InlineData(3_000_000, 1, 30, 100_000)]
    [InlineData(1_500, 1, 1, 1_500)]
    [InlineData(1, 1, 2, 1)]   // half a đồng -> up
    [InlineData(1, 1, 4, 0)]
    public void Prorate_rounds_half_up_to_the_dong(long amount, int days, int monthDays, long expected) =>
        Assert.Equal(expected, Billing.Prorate(amount, days, monthDays));

    [Theory]
    [InlineData(0, 0)]
    [InlineData(499, 0)]
    [InlineData(500, 1_000)]
    [InlineData(887_097, 887_000)]
    public void A_total_rounds_half_up_to_thousand(long sum, long expected) => Assert.Equal(expected, Billing.RoundTotal(sum));

    [Theory]
    [InlineData(1_000, 1, 0)]
    [InlineData(1_000, -1, 30)]
    [InlineData(1_000, 31, 30)]
    public void Prorate_rejects_days_outside_the_month(long amount, int days, int monthDays) =>
        Assert.Throws<ArgumentOutOfRangeException>(() => Billing.Prorate(amount, days, monthDays));

    [Theory]
    [InlineData("person", 60_000, 2, 30, 30, 120_000)]
    [InlineData("person", 60_000, 2, 15, 30, 60_000)]
    [InlineData("person", 50_001, 3, 16, 31, 77_421)] // one rounding, of the whole line: 150.003 × 16/31
    [InlineData("room", 100_000, null, 31, 31, 100_000)]
    [InlineData("room", 100_000, null, 15, 30, 50_000)]
    [InlineData("none", 0, null, 30, 30, 0)]
    [InlineData("meter", 15_000, null, 30, 30, 0)] // billed from the readings instead
    public void Water_without_a_meter_is_a_share_of_the_month(string mode, long price, int? people, int days, int monthDays, long expected) =>
        Assert.Equal(expected, Billing.WaterFixed(mode, price, people, days, monthDays));

    [Fact]
    public void Total_adds_water_that_no_meter_counts() =>
        Assert.Equal(2_225_000, Billing.Total(2_000_000, 100, 130, 3_500, 10, 10, 60_000, 0, 120_000));

    [Fact]
    public void Total_adds_rent_usage_and_fee()
    {
        // 2_000_000 + 30*3_500 + 5*15_000 + 100_000
        Assert.Equal(2_280_000, Billing.Total(2_000_000, 100, 130, 3_500, 10, 15, 15_000, 100_000));
    }

    [Fact]
    public void Total_does_not_overflow_at_the_caps()
    {
        var t = Billing.Total(Billing.MaxMoney, 0, Billing.MaxReading, Billing.MaxMoney,
            0, Billing.MaxReading, Billing.MaxMoney, Billing.MaxMoney);
        Assert.Equal(1_000_000_000L * 2 + 2L * Billing.MaxReading * 1_000_000_000, t);
    }

    [Theory]
    [InlineData("2026-12", true)]
    [InlineData("2026-1", false)]
    [InlineData("2026-13", false)]
    [InlineData("2026-12-01", false)]
    [InlineData(" 2026-12", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void Month_is_parsed_strictly(string? s, bool ok)
    {
        Assert.Equal(ok, Billing.TryParseMonth(s, out var m));
        if (ok) Assert.Equal(new DateOnly(2026, 12, 1), m);
    }
}

/// <summary>Small helpers shared by the API tests.</summary>
internal static class Api
{
    public static async Task<JsonElement> Json(this HttpResponseMessage r) =>
        await r.Content.ReadFromJsonAsync<JsonElement>();

    public static async Task<JsonElement> Ok(this Task<HttpResponseMessage> t, HttpStatusCode code)
    {
        var r = await t;
        Assert.Equal(code, r.StatusCode);
        return r.StatusCode == HttpStatusCode.NoContent ? default : await r.Json();
    }

    public static async Task<string> ErrorOf(this Task<HttpResponseMessage> t, HttpStatusCode code)
    {
        var r = await t;
        Assert.Equal(code, r.StatusCode);
        return (await r.Json()).GetProperty("error").GetString()!;
    }

    public static object Room(string name = "P101", long rent = 2_000_000, string? tenant = "An", string? phone = "0901000000",
        int e = 100, int w = 10, bool active = true) =>
        new { name, floor = 1, monthlyRent = rent, tenantName = tenant, phone, initialElectric = e, initialWater = w, isActive = active };

    /// <summary>Creates the room, then its tenant when the object names one (tenantName and phone are no longer room fields).</summary>
    public static async Task<int> AddRoom(this HttpClient c, object? room = null, int branchId = 1)
    {
        var body = JsonSerializer.SerializeToElement(room ?? Room());
        var id = (await c.PostAsJsonAsync($"/api/rooms?branchId={branchId}", body).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var name = body.TryGetProperty("tenantName", out var n) ? n.GetString() : null;
        if (!string.IsNullOrWhiteSpace(name))
            await c.PostAsJsonAsync("/api/tenants", Tenant(name, body.TryGetProperty("phone", out var p) ? p.GetString() : null, roomId: id))
                .Ok(HttpStatusCode.Created);
        return id;
    }

    public static object Tenant(string name = "An", string? phone = null, string? idNumber = null, int? roomId = null, bool? isMain = null, string? movedOn = null) =>
        new { name, phone, idNumber, roomId, isMain, movedOn };

    public static async Task<JsonElement> AddTenant(this HttpClient c, object tenant) =>
        await c.PostAsJsonAsync("/api/tenants", tenant).Ok(HttpStatusCode.Created);

    public static Task<HttpResponseMessage> Bill(this HttpClient c, int roomId, string month, int e, int w) =>
        c.PostAsJsonAsync("/api/invoices", new { roomId, month, newElectric = e, newWater = w });
}
