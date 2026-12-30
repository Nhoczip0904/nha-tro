using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using NhaTro.Features;
using Npgsql;

namespace NhaTro.Tests;

/// <summary>Lines are to the đồng; the total is rounded once, to 1,000, and the difference is kept on the invoice.</summary>
public class RoundingTests
{
    private static async Task<HttpClient> Prices(TestApp app, long e = 3_500, long w = 20_000)
    {
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = e, waterPrice = w }).Ok(HttpStatusCode.OK);
        return c;
    }

    private static long Long(JsonElement e, string name) => e.GetProperty(name).GetInt64();

    private static async Task<JsonElement> Get(HttpClient c, string month = "2026-12") =>
        (await c.GetAsync($"/api/invoices?month={month}").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];

    private static async Task Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        await cmd.ExecuteNonQueryAsync();
    }

    [Fact]
    public async Task Seven_days_of_31_are_rounded_once_at_the_total()
    {
        using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(rent: 2_500_000));

        var inv = await c.PostAsJsonAsync("/api/invoices", new
        {
            roomId = room, month = "2026-12", days = 7, newElectric = 140, newWater = 18,
            monthlyFees = new[] { new { name = "Phí", amount = 100_000 } },
        }).Ok(HttpStatusCode.Created);

        Assert.Equal((564_516, 22_581, -97, 887_000),
            (Long(inv, "rent"), Long(inv.GetProperty("fees")[0], "amount"), Long(inv, "rounding"), Long(inv, "total")));
        Assert.Equal((-97L, 887_000L), (Long(await Get(c), "rounding"), Long(await Get(c), "total")));
        var debt = (await c.GetAsync("/api/debts").Ok(HttpStatusCode.OK))[0];
        Assert.Equal(887_000, Long(debt, "total"));
        var stats = await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal(887_000, Long(stats, "outstanding"));
    }

    /// <summary>The slip the tenant holds shows the fee and the rounding line, so it is out of date even when the total is the same.</summary>
    [Fact]
    public async Task Lines_that_change_inside_the_rounding_clear_the_sent_mark()
    {
        using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(rent: 2_500_000));
        var inv = await c.PostAsJsonAsync("/api/invoices", new
        {
            roomId = room, month = "2026-12", days = 7, newElectric = 140, newWater = 18,
            monthlyFees = new[] { new { name = "Phí", amount = 100_000 } },
        }).Ok(HttpStatusCode.Created);
        var id = inv.GetProperty("id").GetInt32();
        await c.PostAsJsonAsync($"/api/invoices/{id}/sent", new { sent = true }).Ok(HttpStatusCode.OK);

        Task<JsonElement> Edit(string name, int amount) => c.PutAsJsonAsync($"/api/invoices/{id}",
            new { newElectric = 140, newWater = 18, fees = new[] { new { name, amount } } }).Ok(HttpStatusCode.OK);
        Assert.NotEqual(JsonValueKind.Null, (await Edit("Phí chung", 22_581)).GetProperty("sentAt").ValueKind);
        var edited = await Edit("Phí chung", 22_900);
        Assert.Equal(887_000, Long(edited, "total"));
        Assert.Equal(JsonValueKind.Null, edited.GetProperty("sentAt").ValueKind);
    }

    [Theory]
    [InlineData(2_000_000, 2_004_000, 500)]  // 500 goes up
    [InlineData(1_999_499, 2_003_000, 1)]
    [InlineData(1_996_500, 2_000_000, 0)]    // a new invoice stores 0, not null
    public async Task A_full_month_is_rounded_too(long rent, long total, long rounding)
    {
        using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(rent: rent));

        var inv = await c.Bill(room, "2026-12", 101, 10).Ok(HttpStatusCode.Created); // 1 kWh = 3,500

        Assert.Equal((rent, total, rounding), (Long(inv, "rent"), Long(inv, "total"), Long(inv, "rounding")));
    }

    [Fact]
    public async Task Editing_a_new_invoice_rounds_again()
    {
        using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var id = (await c.Bill(room, "2026-12", 101, 10).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

        var inv = await c.PutAsJsonAsync($"/api/invoices/{id}", new { newElectric = 102, newWater = 10, fees = new[] { new { name = "Rác", amount = 1_700 } } }).Ok(HttpStatusCode.OK);

        Assert.Equal((2_009_000, 300), (Long(inv, "total"), Long(inv, "rounding"))); // 2,008,700
    }

    [Fact]
    public async Task An_invoice_from_before_the_rule_is_never_rounded()
    {
        using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var id = (await c.Bill(room, "2026-12", 101, 10).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        await Sql(app, "UPDATE invoices SET \"Rounding\" = NULL, \"Total\" = 2003500");

        var seen = await Get(c);
        Assert.Equal((2_003_500L, JsonValueKind.Null), (Long(seen, "total"), seen.GetProperty("rounding").ValueKind));
        var edited = await c.PutAsJsonAsync($"/api/invoices/{id}", new { newElectric = 101, newWater = 10, fees = new[] { new { name = "Rác", amount = 1_200 } } }).Ok(HttpStatusCode.OK);
        Assert.Equal((2_004_700L, JsonValueKind.Null), (Long(edited, "total"), edited.GetProperty("rounding").ValueKind));
        var paid = await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        Assert.Equal((2_004_700, 2_004_700), (Long(paid, "total"), Long(paid, "paid")));
    }

    [Fact]
    public async Task The_excel_preview_shows_the_total_the_import_saves()
    {
        const string xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom(Api.Room(rent: 2_000_000));
        using var wb = new ClosedXML.Excel.XLWorkbook(new MemoryStream(await c.GetByteArrayAsync("/api/invoices/template?month=2026-12")));
        var ws = wb.Worksheet("Hóa đơn");
        ws.Cell(3, 4).Value = 101; // new electricity
        ws.Cell(3, 6).Value = 10;  // new water
        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        using var file = new ByteArrayContent(ms.ToArray());
        file.Headers.ContentType = new MediaTypeHeaderValue(xlsx);

        var row = (await c.PostAsync("/api/invoices/import/preview?month=2026-12", file).Ok(HttpStatusCode.OK)).GetProperty("rows")[0];
        Assert.Equal((2_004_000, 500), (Long(row, "total"), Long(row, "rounding")));
        var done = await c.PostAsJsonAsync("/api/invoices/import", new { month = "2026-12", rows = new[] { row } }).Ok(HttpStatusCode.Created);
        Assert.Equal(2_004_000, Long(done, "total"));
        Assert.Equal(500, Long(await Get(c), "rounding"));
    }

    [Fact]
    public async Task A_move_out_invoice_is_rounded()
    {
        using var app = await TestApp.StartAsync(new FixedClock("2026-12-25"));
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(rent: 2_500_000));
        var day = DateTime.Now; // the move-out date rules go by the machine's day
        var month = $"{day:yyyy-MM}";

        var res = await c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = $"{day:yyyy-MM-dd}", bill = new { newElectric = 101, newWater = 10 } }).Ok(HttpStatusCode.OK);

        var inv = await Get(c, month);
        var sum = Billing.Prorate(2_500_000, day.Day, DateTime.DaysInMonth(day.Year, day.Month)) + 3_500;
        Assert.Equal(res.GetProperty("closingInvoiceId").GetInt32(), inv.GetProperty("id").GetInt32());
        Assert.Equal((Billing.RoundTotal(sum), Billing.RoundTotal(sum) - sum), (Long(inv, "total"), Long(inv, "rounding")));
    }
}
