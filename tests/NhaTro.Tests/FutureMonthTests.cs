using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;

namespace NhaTro.Tests;

/// <summary>Months after the current one (server local time) cannot be read or billed.</summary>
public class FutureMonthTests
{
    private const string Refused = "Chưa đến tháng 01/2027 nên chưa ghi số hay lập hóa đơn được.";

    [Fact]
    public async Task December_can_be_billed_on_25_12_2026_and_January_only_once_it_has_come()
    {
        var clock = new FixedClock("2026-12-25");
        using var app = await TestApp.StartAsync(clock);
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom();

        await c.Bill(room, "2026-12", 110, 12).Ok(HttpStatusCode.Created);
        Assert.Equal(Refused, await c.Bill(room, "2027-01", 120, 14).ErrorOf(HttpStatusCode.BadRequest));

        clock.Day = "2027-01-01";
        await c.Bill(room, "2027-01", 120, 14).Ok(HttpStatusCode.Created);
    }

    [Fact]
    public async Task Readings_and_every_bulk_path_refuse_a_future_month()
    {
        using var app = await TestApp.StartAsync(new FixedClock("2026-12-25"));
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom();
        object Saved(string month) => new { branchId = 1, month, rows = new[] { new { roomId = room, newElectric = 110, newWater = 12, version = 0 } } };
        var import = new { month = "2027-01", rows = new[] { new { roomId = room, oldElectric = 100, oldWater = 10, newElectric = 110, newWater = 12, total = 1 } } };
        using var file = new ByteArrayContent([1]);
        file.Headers.ContentType = new MediaTypeHeaderValue("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

        Assert.Equal(Refused, await c.PutAsJsonAsync("/api/readings", Saved("2027-01")).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(Refused, await c.GetAsync("/api/invoices/template?month=2027-01").ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(Refused, await c.PostAsync("/api/invoices/import/preview?month=2027-01", file).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(Refused, await c.PostAsJsonAsync("/api/invoices/import", import).ErrorOf(HttpStatusCode.BadRequest));

        await c.PutAsJsonAsync("/api/readings", Saved("2026-12")).Ok(HttpStatusCode.OK);
        Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/api/invoices/template?month=2026-12")).StatusCode);
    }

    [Fact]
    public async Task A_future_invoice_made_before_the_rule_can_still_be_viewed_edited_paid_and_deleted()
    {
        var clock = new FixedClock("2027-02-01");
        using var app = await TestApp.StartAsync(clock);
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom();
        var id = (await c.Bill(room, "2027-02", 110, 12).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        clock.Day = "2026-12-25";

        var list = await c.GetAsync("/api/invoices?month=2027-02").Ok(HttpStatusCode.OK);
        Assert.Equal(id, list.GetProperty("invoices")[0].GetProperty("id").GetInt32());
        await c.PutAsJsonAsync($"/api/invoices/{id}", new { newElectric = 111, newWater = 12 }).Ok(HttpStatusCode.OK);
        await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        await c.PostAsync($"/api/invoices/{id}/unpay", null).Ok(HttpStatusCode.OK);
        await c.DeleteAsync($"/api/invoices/{id}").Ok(HttpStatusCode.NoContent);
    }
}
