using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace NhaTro.Tests;

public class InvoiceFeeTests
{
    private static Task<HttpResponseMessage> Bill(HttpClient c, int roomId, object? fees) =>
        c.PostAsJsonAsync("/api/invoices", new { roomId, month = "2026-12", newElectric = 100, newWater = 10, fees });

    private static string[] Fees(JsonElement invoice) => invoice.GetProperty("fees").EnumerateArray()
        .Select(f => $"{f.GetProperty("name").GetString()}={f.GetProperty("amount").GetInt64()}").ToArray();

    [Fact]
    public async Task Fees_are_optional()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var invoice = await c.Bill(await c.AddRoom(), "2026-12", 100, 10).Ok(HttpStatusCode.Created);
        Assert.Empty(Fees(invoice));
        Assert.Equal(2_000_000, invoice.GetProperty("total").GetInt64());
    }

    [Fact]
    public async Task Fees_are_saved_in_order_added_to_the_total_and_listed()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await Bill(c, await c.AddRoom(), new[] { new { name = " Sửa khóa ", amount = 150_000 }, new { name = "Gửi xe", amount = 50_000 } })
            .Ok(HttpStatusCode.Created);
        var invoice = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal(["Sửa khóa=150000", "Gửi xe=50000"], Fees(invoice));
        Assert.Equal(2_200_000, invoice.GetProperty("total").GetInt64());
        var stats = await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal(2_200_000, stats.GetProperty("due").GetInt64());
    }

    [Fact]
    public async Task Edit_replaces_fees_and_an_edit_without_fees_keeps_them()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var id = (await Bill(c, await c.AddRoom(), new[] { new { name = "Gửi xe", amount = 50_000 } }).Ok(HttpStatusCode.Created))
            .GetProperty("id").GetInt32();

        var kept = await c.PutAsJsonAsync($"/api/invoices/{id}", new { newElectric = 100, newWater = 10 }).Ok(HttpStatusCode.OK);
        Assert.Equal(["Gửi xe=50000"], Fees(kept));
        Assert.Equal(2_050_000, kept.GetProperty("total").GetInt64());

        var replaced = await c.PutAsJsonAsync($"/api/invoices/{id}",
            new { newElectric = 100, newWater = 10, fees = new[] { new { name = "Rác", amount = 20_000 } } }).Ok(HttpStatusCode.OK);
        Assert.Equal(["Rác=20000"], Fees(replaced));
        Assert.Equal(2_020_000, replaced.GetProperty("total").GetInt64());

        var cleared = await c.PutAsJsonAsync($"/api/invoices/{id}",
            new { newElectric = 100, newWater = 10, fees = Array.Empty<object>() }).Ok(HttpStatusCode.OK);
        Assert.Empty(Fees(cleared));
        Assert.Equal(2_000_000, cleared.GetProperty("total").GetInt64());
    }

    [Fact]
    public async Task Edit_keeps_the_order_of_several_fees_and_next_month_starts_without_fees()
    {
        await using var app = await TestApp.StartAsync(new FixedClock("2027-12-15"));
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom();
        var id = (await Bill(c, room, new[] { new { name = "A", amount = 1 } }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var fees = new[] { new { name = "C", amount = 3 }, new { name = "A", amount = 1 }, new { name = "B", amount = 2 } };
        var edited = await c.PutAsJsonAsync($"/api/invoices/{id}", new { newElectric = 100, newWater = 10, fees }).Ok(HttpStatusCode.OK);
        Assert.Equal(["C=3", "A=1", "B=2"], Fees(edited));
        var next = await c.Bill(room, "2027-01", 100, 10).Ok(HttpStatusCode.Created);
        Assert.Empty(Fees(next));
        Assert.Equal(2_000_000, next.GetProperty("total").GetInt64());
    }

    [Fact]
    public async Task Invoice_with_fees_can_be_deleted()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var id = (await Bill(c, await c.AddRoom(), new[] { new { name = "Gửi xe", amount = 50_000 } }).Ok(HttpStatusCode.Created))
            .GetProperty("id").GetInt32();
        await c.DeleteAsync($"/api/invoices/{id}").Ok(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task Invalid_fees_are_400_and_nothing_is_saved()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom();
        object?[] bad =
        [
            new object?[] { null },
            new object[] { new { name = " ", amount = 1 } },
            new object[] { new { name = new string('a', 101), amount = 1 } },
            new object[] { new { name = "Gửi xe" } },
            new object[] { new { name = "Gửi xe", amount = 0 } },
            new object[] { new { name = "Gửi xe", amount = -1 } },
            new object[] { new { name = "Gửi xe", amount = 1_000_000_001 } },
            Enumerable.Repeat(new { name = "Gửi xe", amount = 1 }, 21).ToArray(),
        ];
        foreach (var fees in bad) Assert.NotEmpty(await Bill(c, room, fees).ErrorOf(HttpStatusCode.BadRequest));
        var month = await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal(0, month.GetProperty("invoices").GetArrayLength());
    }
}
