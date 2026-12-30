using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;

namespace NhaTro.Tests;

/// <summary>FEAT-01: the electricity charged to the rooms of a branch and month, next to the power company's bill. It only warns.</summary>
public class PowerBillTests
{
    private const string Month = "2026-12", Url = "/api/power-bill?branchId=1&month=2026-12";
    private const string Stale = "Dữ liệu đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.";

    private static async Task<(TestApp App, HttpClient C)> Start()
    {
        var app = await TestApp.StartAsync(new FixedClock("2026-12-25"));
        var c = await app.OwnerClientAsync();
        await Price(c, 3_000);
        return (app, c);
    }

    private static Task<JsonElement> Price(HttpClient c, long electric, int branch = 1) =>
        c.PutAsJsonAsync($"/api/settings?branchId={branch}", new { electricPrice = electric, waterPrice = 15_000 }).Ok(HttpStatusCode.OK);

    private static object Form(long? amount, uint? version = null, int? kwh = 170, string month = Month, int branchId = 1) =>
        new { branchId, month, kwh, amount, version };

    private static Task<HttpResponseMessage> Put(HttpClient c, object body) => c.PutAsJsonAsync("/api/power-bill", body);
    private static Task<JsonElement> Get(HttpClient c, string url = Url) => c.GetFromJsonAsync<JsonElement>(url);

    private static long? L(JsonElement e, string name) => e.GetProperty(name) is { ValueKind: JsonValueKind.Number } v ? v.GetInt64() : null;

    /// <summary>A room billed for December with 100 -> newElectric.</summary>
    private static async Task<int> Billed(HttpClient c, string name, int newElectric, int branch = 1)
    {
        var room = await c.AddRoom(Api.Room(name), branch);
        await c.Bill(room, Month, newElectric, 12).Ok(HttpStatusCode.Created);
        return room;
    }

    [Theory]
    [InlineData(500_000, 40_000)]
    [InlineData(540_000, 0)]
    [InlineData(600_000, 0)]
    public async Task Warns_by_how_much_the_rooms_pay_more_than_the_power_bill(long amount, long over)
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Billed(c, "P1", 200);
        await Billed(c, "P2", 180); // 100 + 80 kWh at 3.000

        var saved = await Put(c, Form(amount)).Ok(HttpStatusCode.OK);
        var now = await Get(c);
        Assert.Equal(saved.ToString(), now.ToString());
        Assert.Equal((170L, amount, 180L, 540_000L, over),
            (L(now, "kwh"), L(now, "amount"), L(now, "billedKwh"), L(now, "billedAmount"), L(now, "over")));
        Assert.NotNull(L(now, "version"));
    }

    [Fact]
    public async Task With_no_power_bill_there_is_nothing_to_warn_and_billing_goes_on()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var empty = await Get(c);
        Assert.Equal((0L, 0L), (L(empty, "billedKwh"), L(empty, "billedAmount")));
        await Billed(c, "P1", 200);
        var now = await Get(c);
        Assert.All(new[] { "kwh", "amount", "version", "over" }, p => Assert.Null(L(now, p)));
        Assert.Equal(300_000, L(now, "billedAmount"));
        // Entered and already exceeded: still only a warning.
        await Put(c, Form(1)).Ok(HttpStatusCode.OK);
        await Billed(c, "P2", 200);
    }

    [Fact]
    public async Task Counts_each_invoices_own_price_and_closing_ones_of_that_branch_and_month_only()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Billed(c, "P1", 200); // 100 kWh at 3.000
        await Price(c, 4_000);
        await Billed(c, "P2", 150); // 50 kWh at 4.000
        // A move-out in the same month: its closing invoice, 10 kWh at 4.000.
        var room = await c.AddRoom(Api.Room("P4"));
        await c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = "2026-12-20", bill = new { newElectric = 110, newWater = 12 } })
            .Ok(HttpStatusCode.OK);
        var other = (await c.PostAsJsonAsync("/api/branches", new { name = "Nhà 2" }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        await Price(c, 9_000, other);
        await Billed(c, "Q1", 300, other);
        var next = await c.AddRoom(Api.Room("P3"));
        await c.Bill(next, "2026-11", 500, 12).Ok(HttpStatusCode.Created);

        var now = await Get(c);
        Assert.Equal((160L, 100 * 3_000 + 50 * 4_000 + 10 * 4_000L), (L(now, "billedKwh"), L(now, "billedAmount")));
        await Put(c, Form(1_000, branchId: other)).Ok(HttpStatusCode.OK);
        Assert.Null(L(await Get(c), "amount")); // the other branch's bill is not this one's
    }

    [Fact]
    public async Task An_old_version_or_a_bill_somebody_else_entered_is_refused_as_stale()
    {
        var (app, c) = await Start();
        await using var _ = app;
        async Task Refused(object body)
        {
            var r = await (await Put(c, body)).Json();
            Assert.Equal((Stale, "stale"), (r.GetProperty("error").GetString(), r.GetProperty("code").GetString()));
        }

        var first = (await Put(c, Form(500_000)).Ok(HttpStatusCode.OK)).GetProperty("version").GetUInt32();
        await Refused(Form(600_000)); // entered meanwhile
        var second = (await Put(c, Form(510_000, first)).Ok(HttpStatusCode.OK)).GetProperty("version").GetUInt32();
        await Refused(Form(600_000, first));
        Assert.Equal(510_000, L(await Get(c), "amount"));

        Assert.Equal("stale", (await (await c.DeleteAsync($"{Url}&version={first}")).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("code").GetString());
        await c.DeleteAsync(Url).Ok(HttpStatusCode.BadRequest); // a page from before versions
        Assert.Equal(510_000, L(await Get(c), "amount"));
        await c.DeleteAsync($"{Url}&version={second}").Ok(HttpStatusCode.NoContent);
        await Refused(Form(600_000, second)); // deleted meanwhile
        Assert.Null(L(await Get(c), "amount"));
        await c.DeleteAsync($"{Url}&version={second}").Ok(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Of_two_first_entries_at_the_same_time_exactly_one_wins()
    {
        var (app, c) = await Start();
        await using var _ = app;
        for (var month = 1; month <= 3; month++)
        {
            var body = Form(1_000, month: $"2026-0{month}");
            var pair = await Task.WhenAll(Put(c, body), Put(c, body));
            Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], pair.Select(x => x.StatusCode).Order());
        }
    }

    [Fact]
    public async Task Refuses_bad_input_and_a_future_month()
    {
        var (app, c) = await Start();
        await using var _ = app;
        foreach (var body in new[] { Form(null), Form(-1), Form(1_000_000_001), Form(1, kwh: null), Form(1, kwh: -1), Form(1, kwh: 100_000_000) })
            Assert.Matches("^Số (kWh|tiền) phải từ 0 đến ", await Put(c, body).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Contains("Tháng không hợp lệ", await Put(c, Form(1, month: "12/2026")).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Contains("Chưa đến tháng 01/2027", await Put(c, Form(1, month: "2027-01")).ErrorOf(HttpStatusCode.BadRequest));
        await c.GetAsync("/api/power-bill?month=2026-12").ErrorOf(HttpStatusCode.BadRequest);
        await c.GetAsync("/api/power-bill?branchId=999&month=2026-12").ErrorOf(HttpStatusCode.NotFound);
        await c.GetAsync("/api/power-bill?branchId=1").ErrorOf(HttpStatusCode.BadRequest);
        await Put(c, Form(0, kwh: 0)).Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_branch_with_only_a_power_bill_can_be_deleted_with_it()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var id = (await c.PostAsJsonAsync("/api/branches", new { name = "Nhà 2" }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        await Put(c, Form(1_000, branchId: id)).Ok(HttpStatusCode.OK);
        await c.DeleteAsync($"/api/branches/{id}").Ok(HttpStatusCode.NoContent);
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        Assert.Equal(0L, await new NpgsqlCommand("SELECT count(*) FROM power_bills", conn).ExecuteScalarAsync());
    }

    [Fact]
    public async Task Command_count_does_not_grow_with_rooms()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Put(c, Form(1_000)).Ok(HttpStatusCode.OK);
        using var counter = new SqlCounter(new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!);
        async Task<int> Count()
        {
            counter.Count = 0;
            await Get(c);
            return counter.Count;
        }

        await Billed(c, "P1", 200);
        var small = await Count();
        for (var i = 2; i <= 8; i++) await Billed(c, $"P{i}", 200);
        Assert.Equal(4, small); // the sign-in check reads the account; then the branch, the bill and one sum
        Assert.Equal(small, await Count());
    }
}
