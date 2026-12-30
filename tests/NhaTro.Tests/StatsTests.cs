using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace NhaTro.Tests;

public class StatsTests
{
    [Fact]
    public async Task A_month_with_a_closing_and_a_regular_invoice_of_one_room_sums_both()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 3_500, waterPrice = 15_000 }).Ok(HttpStatusCode.OK);
        var room = await c.AddRoom(Api.Room("A", rent: 2_000_000, e: 100, w: 10));
        var closing = await InvoicePeriodTests.InsertClosing(app, room, "2026-12-15", 968_000, 130, 15); // 968_000 + 30*3500 + 5*15000 = 1_148_000
        var regular = (await c.Bill(room, "2026-12", 150, 17).Ok(HttpStatusCode.Created)); // 1_032_000 + 20*3500 + 2*15000 = 1_132_000
        Assert.Equal(1_132_000, regular.GetProperty("total").GetInt64());
        await c.PostAsync($"/api/invoices/{closing}/pay", null).Ok(HttpStatusCode.OK);

        var s = await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal(2_280_000, s.GetProperty("due").GetInt64());
        Assert.Equal(1_148_000, s.GetProperty("collected").GetInt64());
        Assert.Equal(1_132_000, s.GetProperty("outstanding").GetInt64());
        var dec = s.GetProperty("series").EnumerateArray().Last();
        Assert.Equal(1_148_000, dec.GetProperty("collected").GetInt64());
        Assert.Equal(1_132_000, dec.GetProperty("outstanding").GetInt64());
        Assert.Equal(50, dec.GetProperty("electricUsage").GetInt64());
        Assert.Equal(7, dec.GetProperty("waterUsage").GetInt64());
    }

    [Fact]
    public async Task Series_has_12_months_across_a_year_boundary_with_zero_fill()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 1_000, waterPrice = 2_000 }).Ok(HttpStatusCode.OK);
        var a = await c.AddRoom(Api.Room("A", rent: 10_000, e: 0, w: 0));
        var b = await c.AddRoom(Api.Room("B", rent: 20_000, e: 0, w: 0));
        await c.AddRoom(Api.Room("empty", tenant: null));
        await c.AddRoom(Api.Room("off", active: false));

        async Task<int> Bill(int room, string month, int e, int w) =>
            (await c.Bill(room, month, e, w).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

        await Bill(a, "2025-02", 5, 1);   // before the window: ignored
        var mar = await Bill(a, "2025-03", 10, 2);  // 10_000 + 5*1000 + 1*2000 = 17_000 (paid below)
        var feb = await Bill(a, "2026-02", 30, 4);  // 10_000 + 20*1000 + 2*2000 = 34_000
        await Bill(b, "2026-02", 7, 3);             // 20_000 + 7*1000 + 3*2000 = 33_000
        await Bill(a, "2026-03", 40, 5);            // after the month: ignored
        await c.PostAsync($"/api/invoices/{mar}/pay", null).Ok(HttpStatusCode.OK);
        await c.PostAsync($"/api/invoices/{feb}/pay", null).Ok(HttpStatusCode.OK);

        var s = await c.GetAsync("/api/stats?month=2026-02").Ok(HttpStatusCode.OK);
        Assert.Equal("2026-02", s.GetProperty("month").GetString());
        Assert.Equal(67_000, s.GetProperty("due").GetInt64());
        Assert.Equal(34_000, s.GetProperty("collected").GetInt64());
        Assert.Equal(33_000, s.GetProperty("outstanding").GetInt64());
        Assert.Equal(3, s.GetProperty("totalRooms").GetInt32());
        Assert.Equal(1, s.GetProperty("vacantRooms").GetInt32());

        var series = s.GetProperty("series").EnumerateArray().ToList();
        Assert.Equal(12, series.Count);
        Assert.Equal("2025-03", series[0].GetProperty("month").GetString());
        Assert.Equal("2025-12", series[9].GetProperty("month").GetString());
        Assert.Equal("2026-01", series[10].GetProperty("month").GetString());
        Assert.Equal("2026-02", series[11].GetProperty("month").GetString());
        Assert.Equal(17_000, series[0].GetProperty("collected").GetInt64());
        Assert.Equal(0, series[0].GetProperty("outstanding").GetInt64());
        Assert.Equal(5, series[0].GetProperty("electricUsage").GetInt64());
        Assert.Equal(1, series[0].GetProperty("waterUsage").GetInt64());
        Assert.All(series.Skip(1).Take(10), x =>
        {
            Assert.Equal(0, x.GetProperty("collected").GetInt64());
            Assert.Equal(0, x.GetProperty("electricUsage").GetInt64());
        });
        Assert.Equal(34_000, series[11].GetProperty("collected").GetInt64());
        Assert.Equal(33_000, series[11].GetProperty("outstanding").GetInt64());
        Assert.Equal(27, series[11].GetProperty("electricUsage").GetInt64());
        Assert.Equal(5, series[11].GetProperty("waterUsage").GetInt64());
    }

    [Fact]
    public async Task Empty_database_gives_zeros_and_12_entries()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var s = await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal(0, s.GetProperty("due").GetInt64());
        Assert.Equal(0, s.GetProperty("totalRooms").GetInt32());
        Assert.Equal(12, s.GetProperty("series").GetArrayLength());
        Assert.Equal("2026-01", s.GetProperty("series")[0].GetProperty("month").GetString());
    }

    [Theory]
    [InlineData("")]
    [InlineData("?month=")]
    [InlineData("?month=2026-1")]
    [InlineData("?month=x")]
    [InlineData("?month=2026-12-01")]
    public async Task Bad_or_missing_month_is_400(string query)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.GetAsync("/api/stats" + query).ErrorOf(HttpStatusCode.BadRequest);
    }
}
