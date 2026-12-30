using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ClosedXML.Excel;
using Npgsql;
using static NhaTro.Tests.PaymentTests;

namespace NhaTro.Tests;

public class IncidentTests
{
    private static string Ago(int days) => DateTime.Now.AddDays(-days).ToString("yyyy-MM-dd");
    private static string ThisMonth => $"{DateTime.Now:yyyy-MM}";
    private static string Ahead(int months) => $"{DateTime.Now.AddMonths(months):yyyy-MM}";

    private static Task<HttpResponseMessage> Report(HttpClient c, int room, string title = "Vòi nước", long? cost = 50_000,
        string? reportedOn = null, bool? chargeTenant = null, string? fixedOn = null) =>
        c.PostAsJsonAsync("/api/incidents", new { roomId = room, title, cost, reportedOn = reportedOn ?? Today, chargeTenant, fixedOn });

    private static async Task<int> Add(HttpClient c, int room, string title = "Vòi nước", long cost = 50_000, string? reportedOn = null, bool? chargeTenant = null) =>
        (await Report(c, room, title, cost, reportedOn, chargeTenant).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

    private static Task<HttpResponseMessage> Edit(HttpClient c, int id, string title = "Vòi nước", long? cost = 50_000,
        string? reportedOn = null, bool? chargeTenant = true, string? fixedOn = null) =>
        c.PutAsJsonAsync($"/api/incidents/{id}", new { title, cost, reportedOn = reportedOn ?? Today, chargeTenant, fixedOn });

    private static async Task<List<JsonElement>> List(HttpClient c, string query = "") =>
        (await c.GetAsync("/api/incidents" + query).Ok(HttpStatusCode.OK)).EnumerateArray().ToList();

    private static async Task<int?> InvoiceOf(HttpClient c, int id) =>
        (await List(c)).Single(i => i.GetProperty("id").GetInt32() == id).GetProperty("invoiceId") is { ValueKind: JsonValueKind.Number } v ? v.GetInt32() : null;

    private static string[] Fees(JsonElement invoice) => invoice.GetProperty("fees").EnumerateArray()
        .Select(f => $"{f.GetProperty("name").GetString()}={f.GetProperty("amount").GetInt64()}").ToArray();

    private static Task<HttpResponseMessage> Create(HttpClient c, int room, string month, int[]? incidentIds = null) =>
        c.PostAsJsonAsync("/api/invoices", new { roomId = room, month, newElectric = 100, newWater = 10, incidentIds });

    private static async Task<JsonElement> Created(HttpClient c, int room, string month, int[]? incidentIds = null) =>
        await Create(c, room, month, incidentIds).Ok(HttpStatusCode.Created);

    private static Task<HttpResponseMessage> EditFees(HttpClient c, int invoice, params (string name, long amount, int? incidentId)[] fees) =>
        c.PutAsJsonAsync($"/api/invoices/{invoice}", new { newElectric = 100, newWater = 10, fees = fees.Select(f => new { f.name, f.amount, f.incidentId }) });

    private static async Task<int> Person(HttpClient c, string name, int room, string? movedOn) =>
        (await c.AddTenant(Api.Tenant(name, roomId: room, movedOn: movedOn))).GetProperty("id").GetInt32();

    private static Task<HttpResponseMessage> Leave(HttpClient c, int tenant, string name, string movedOn, object? bill = null) =>
        c.PutAsJsonAsync($"/api/tenants/{tenant}", new { name, roomId = (int?)null, movedOn, bill });

    private static async Task<int> Empty(HttpClient c, string name = "P101") => await c.AddRoom(Api.Room(name, rent: 1_000_000, tenant: null));

    private static async Task<int> Rented(HttpClient c, string name = "P101")
    {
        var room = await Empty(c, name);
        await Person(c, "An", room, Ago(200));
        return room;
    }

    private static async Task<List<JsonElement>> PendingIncidents(HttpClient c, string month) =>
        (await c.GetAsync($"/api/invoices?month={month}").Ok(HttpStatusCode.OK)).GetProperty("pending")[0].GetProperty("incidents").EnumerateArray().ToList();

    [Fact]
    public async Task Report_list_change_and_delete()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var two = (await c.PostAsJsonAsync("/api/branches", new { name = "B" }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var a = await Rented(c, "A");
        var b = await c.AddRoom(Api.Room("B1", tenant: null), two);

        var made = await Report(c, a, "  Vòi nước ", reportedOn: Ago(3)).Ok(HttpStatusCode.Created);
        Assert.Equal(["id", "roomId", "roomName", "branchId", "title", "reportedOn", "fixedOn", "cost", "chargeTenant", "invoiceId", "invoiceMonth"],
            made.EnumerateObject().Select(p => p.Name));
        Assert.Equal(("Vòi nước", "A", 1, true), (made.GetProperty("title").GetString(), made.GetProperty("roomName").GetString(),
            made.GetProperty("branchId").GetInt32(), made.GetProperty("chargeTenant").GetBoolean()));
        var id = made.GetProperty("id").GetInt32();
        var other = await Add(c, b, "Bóng đèn", 0);

        var fixedOne = await Edit(c, id, "Vòi sen", 60_000, Ago(3), false, Ago(1)).Ok(HttpStatusCode.OK);
        Assert.Equal(("Vòi sen", 60_000L, false, Ago(1)), (fixedOne.GetProperty("title").GetString(), fixedOne.GetProperty("cost").GetInt64(),
            fixedOne.GetProperty("chargeTenant").GetBoolean(), fixedOne.GetProperty("fixedOn").GetString()));

        Assert.Equal([other, id], (await List(c)).Select(i => i.GetProperty("id").GetInt32())); // open ones first
        Assert.Equal([other], (await List(c, "?open=true")).Select(i => i.GetProperty("id").GetInt32()));
        Assert.Equal([id], (await List(c, "?open=false")).Select(i => i.GetProperty("id").GetInt32()));
        Assert.Equal([other], (await List(c, $"?branchId={two}")).Select(i => i.GetProperty("id").GetInt32()));

        await c.DeleteAsync($"/api/incidents/{id}").Ok(HttpStatusCode.NoContent);
        await c.DeleteAsync($"/api/incidents/{id}").ErrorOf(HttpStatusCode.NotFound);
        await Edit(c, id).ErrorOf(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Bad_incidents_are_refused()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Rented(c);
        var tomorrow = DateTime.Now.AddDays(1).ToString("yyyy-MM-dd");
        foreach (var r in new[]
        {
            Report(c, room, "  "), Report(c, room, new string('a', 101)), Report(c, room, cost: null), Report(c, room, cost: -1),
            Report(c, room, cost: 1_000_000_001), Report(c, room, reportedOn: tomorrow), Report(c, room, reportedOn: "1999-12-31"),
            Report(c, room, fixedOn: tomorrow), Report(c, room, reportedOn: Ago(1), fixedOn: Ago(2)),
            c.PostAsJsonAsync("/api/incidents", new { roomId = room, title = "x", cost = 1 }), c.PostAsJsonAsync("/api/incidents", new { title = "x", cost = 1, reportedOn = Today }),
            c.PostAsJsonAsync("/api/incidents", (object?)null),
        }) Assert.False(string.IsNullOrWhiteSpace(await r.ErrorOf(HttpStatusCode.BadRequest)));
        await Report(c, 999).ErrorOf(HttpStatusCode.NotFound);
        Assert.Empty(await List(c));
    }

    [Fact]
    public async Task The_next_invoice_bills_each_chargeable_repair_once_and_deleting_it_frees_them()
    {
        var (app, c) = await Start(new FixedClock("2027-12-15"));
        await using var _ = app;
        var room = await Rented(c);
        var tap = await Add(c, room);
        var lamp = await Add(c, room, "Bóng đèn", 20_000);
        var mine = await Add(c, room, "Chủ chịu", 30_000, chargeTenant: false);
        var free = await Add(c, room, "Miễn phí", 0);

        var pending = await PendingIncidents(c, ThisMonth);
        Assert.Equal([tap, lamp], pending.Select(i => i.GetProperty("id").GetInt32()));
        Assert.Equal(["id", "title", "cost", "reportedOn"], pending[0].EnumerateObject().Select(p => p.Name));

        var inv = await Created(c, room, ThisMonth);
        var id = inv.GetProperty("id").GetInt32();
        Assert.Equal(["Vòi nước=50000", "Bóng đèn=20000"], Fees(inv));
        Assert.Equal(1_070_000, inv.GetProperty("total").GetInt64());
        Assert.Equal((id, id, (int?)null, (int?)null), (await InvoiceOf(c, tap), await InvoiceOf(c, lamp), await InvoiceOf(c, mine), await InvoiceOf(c, free)));
        Assert.Equal(ThisMonth, (await List(c)).Single(i => i.GetProperty("id").GetInt32() == tap).GetProperty("invoiceMonth").GetString());
        var next = await Created(c, room, Ahead(1));
        Assert.Empty(Fees(next));

        await c.DeleteAsync($"/api/invoices/{next.GetProperty("id").GetInt32()}").Ok(HttpStatusCode.NoContent);
        await c.DeleteAsync($"/api/invoices/{id}").Ok(HttpStatusCode.NoContent);
        Assert.Equal(((int?)null, (int?)null), (await InvoiceOf(c, tap), await InvoiceOf(c, lamp)));
        Assert.Equal(["Vòi nước=50000", "Bóng đèn=20000"], Fees(await Created(c, room, ThisMonth)));
    }

    [Fact]
    public async Task Only_the_listed_repairs_are_billed_and_an_unbillable_id_is_refused()
    {
        var (app, c) = await Start(new FixedClock("2027-12-15"));
        await using var _ = app;
        var room = await Rented(c);
        var tap = await Add(c, room);
        var lamp = await Add(c, room, "Bóng đèn", 20_000);
        var landlords = await Add(c, room, "Chủ chịu", 30_000, chargeTenant: false);
        foreach (var bad in new[] { new[] { landlords }, new[] { tap, 999 } })
            Assert.Equal("Dữ liệu vừa thay đổi. Hãy thử lại.", await Create(c, room, ThisMonth, bad).ErrorOf(HttpStatusCode.Conflict));
        Assert.Empty(Fees(await Created(c, room, ThisMonth, [])));
        var next = await Created(c, room, Ahead(1), [lamp, lamp]);
        Assert.Equal(["Bóng đèn=20000"], Fees(next));
        Assert.Equal((null, next.GetProperty("id").GetInt32()), (await InvoiceOf(c, tap), await InvoiceOf(c, lamp)));
    }

    [Fact]
    public async Task A_billed_repair_locks_its_money_but_can_still_be_marked_fixed()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Rented(c);
        var tap = await Add(c, room);
        await Created(c, room, ThisMonth);
        foreach (var r in new[] { Edit(c, tap, "Khác"), Edit(c, tap, cost: 1), Edit(c, tap, chargeTenant: false) })
            Assert.False(string.IsNullOrWhiteSpace(await r.ErrorOf(HttpStatusCode.Conflict)));
        await c.DeleteAsync($"/api/incidents/{tap}").ErrorOf(HttpStatusCode.Conflict);
        var done = await Edit(c, tap, chargeTenant: null, fixedOn: Today).Ok(HttpStatusCode.OK);
        Assert.Equal((Today, true), (done.GetProperty("fixedOn").GetString(), done.GetProperty("chargeTenant").GetBoolean()));
    }

    [Fact]
    public async Task Editing_the_invoice_keeps_the_link_while_the_fee_is_there_and_frees_it_when_it_is_gone()
    {
        var (app, c) = await Start(new FixedClock("2027-12-15"));
        await using var _ = app;
        var room = await Rented(c);
        var one = await Add(c, room);
        var two = await Add(c, room); // the same title and cost
        var inv = (await Created(c, room, ThisMonth)).GetProperty("id").GetInt32();

        await EditFees(c, inv, ("Vòi nước", 50_000, one), ("Vòi nước", 50_000, two), ("Khác", 1_000, null)).Ok(HttpStatusCode.OK);
        await c.PutAsJsonAsync($"/api/invoices/{inv}", new { newElectric = 100, newWater = 10 }).Ok(HttpStatusCode.OK); // fees left out
        Assert.Equal((inv, inv), (await InvoiceOf(c, one), await InvoiceOf(c, two)));

        await EditFees(c, inv, ("Vòi nước", 50_000, one), ("Giảm giá", 30_000, two)).Ok(HttpStatusCode.OK); // renamed or discounted is still a charge
        Assert.Equal((inv, inv), (await InvoiceOf(c, one), await InvoiceOf(c, two)));

        await EditFees(c, inv, ("Vòi nước", 50_000, one)).Ok(HttpStatusCode.OK);
        Assert.Equal((inv, (int?)null), (await InvoiceOf(c, one), await InvoiceOf(c, two)));
        Assert.Equal(["Vòi nước=50000"], Fees(await Created(c, room, Ahead(1))));
    }

    [Fact]
    public async Task The_billed_repair_is_part_of_what_is_owed()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Rented(c);
        var tap = await Add(c, room);
        var inv = (await Created(c, room, ThisMonth)).GetProperty("id").GetInt32();
        await Collect(c, room, 1_050_000).Ok(HttpStatusCode.Created);
        await EditFees(c, inv).ErrorOf(HttpStatusCode.Conflict);
        Assert.Equal(inv, await InvoiceOf(c, tap));
        await AssertBooks(app);
    }

    [Theory]
    [InlineData(100, 60, 30)]  // reported while the room was empty
    [InlineData(60, 60, 60)]   // reported on the day one left and the other came
    [InlineData(61, 60, 60)]   // the day before a next-day handover
    public async Task A_new_tenant_never_pays_for_a_repair_from_before_them(int reported, int left, int came)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Empty(c);
        var an = await Person(c, "An", room, Ago(200));
        var old = await Add(c, room, reportedOn: Ago(reported));
        await Leave(c, an, "An", Ago(left)).Ok(HttpStatusCode.OK);
        await Person(c, "Chi", room, Ago(came));
        var mine = await Add(c, room, "Bóng đèn", 20_000);
        Assert.Equal([mine], (await PendingIncidents(c, ThisMonth)).Select(i => i.GetProperty("id").GetInt32()));
        var held = (await c.GetAsync($"/api/invoices?month={ThisMonth}").Ok(HttpStatusCode.OK)).GetProperty("pending")[0].GetProperty("heldIncidents");
        Assert.Equal(old, held.EnumerateArray().Single().GetProperty("id").GetInt32()); // listed, for the owner to choose
        Assert.Equal(["Bóng đèn=20000"], Fees(await Created(c, room, ThisMonth)));
    }

    [Fact]
    public async Task A_newcomer_without_a_move_in_date_is_not_charged_for_what_happened_before_the_last_one_left()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Empty(c);
        var an = await Person(c, "An", room, Ago(200));
        await Add(c, room, reportedOn: Ago(90));
        await Leave(c, an, "An", Ago(60)).Ok(HttpStatusCode.OK);
        await Person(c, "Chi", room, null);
        await Add(c, room, "Bóng đèn", 20_000);
        // Even the later one: after someone else, an undated newcomer is never charged by itself.
        Assert.Empty(Fees(await Created(c, room, ThisMonth)));
    }

    [Fact]
    public async Task Both_move_out_paths_bill_repairs_up_to_the_move_out_day()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Rented(c);
        var day = DateTime.Now.ToString("yyyy-MM-dd");
        var tap = await Add(c, room);
        var lamp = await Add(c, room, "Bóng đèn", 20_000);
        var res = await c.PostAsJsonAsync($"/api/rooms/{room}/move-out",
            new { movedOn = day, bill = new { newElectric = 100, newWater = 10, incidentIds = new[] { lamp } } }).Ok(HttpStatusCode.OK);
        var closing = await Get(c, ThisMonth, res.GetProperty("closingInvoiceId").GetInt32());
        Assert.Equal(["Bóng đèn=20000"], Fees(closing));
        Assert.Equal((null, closing.GetProperty("id").GetInt32()), (await InvoiceOf(c, tap), await InvoiceOf(c, lamp)));

        var other = await Empty(c, "P2");
        var chi = await Person(c, "Chi", other, Ago(200));
        var mine = await Add(c, other, reportedOn: Ago(1));
        var after = await Add(c, other, "Sau khi đi", 10_000);
        await Leave(c, chi, "Chi", Ago(1), new { newElectric = 100, newWater = 10, incidentIds = new[] { after } }).ErrorOf(HttpStatusCode.Conflict);
        var left = await Leave(c, chi, "Chi", Ago(1), new { newElectric = 100, newWater = 10 }).Ok(HttpStatusCode.OK);
        Assert.Equal((left.GetProperty("closingInvoiceId").GetInt32(), null), ((int)(await InvoiceOf(c, mine))!, await InvoiceOf(c, after)));
    }

    // ---- Excel ----

    private const string Xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    private static async Task<JsonElement> Preview(HttpClient c)
    {
        using var wb = new XLWorkbook(new MemoryStream(await c.GetByteArrayAsync($"/api/invoices/template?month={ThisMonth}")));
        var ws = wb.Worksheet("Hóa đơn");
        ws.Cell(3, 4).Value = 100;
        ws.Cell(3, 6).Value = 10;
        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        var content = new ByteArrayContent(ms.ToArray());
        content.Headers.ContentType = new(Xlsx);
        return await c.PostAsync($"/api/invoices/import/preview?month={ThisMonth}", content).Ok(HttpStatusCode.OK);
    }

    private static Task<HttpResponseMessage> Import(HttpClient c, JsonElement row) => c.PostAsJsonAsync("/api/invoices/import", new
    {
        month = ThisMonth,
        rows = new[] { new { roomId = row.GetProperty("roomId").GetInt32(), oldElectric = 100, oldWater = 10, newElectric = 100, newWater = 10,
            fees = Array.Empty<object>(), total = row.GetProperty("total").GetInt64() } },
    });

    [Fact]
    public async Task The_excel_preview_shows_the_total_that_import_saves()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Rented(c);
        var tap = await Add(c, room);
        var row = (await Preview(c)).GetProperty("rows")[0];
        Assert.Equal(1_050_000, row.GetProperty("total").GetInt64());
        Assert.Equal(tap, row.GetProperty("incidents")[0].GetProperty("id").GetInt32());

        await Add(c, room, "Bóng đèn", 20_000);
        await Import(c, row).ErrorOf(HttpStatusCode.Conflict);
        Assert.Null(await InvoiceOf(c, tap));

        await Import(c, (await Preview(c)).GetProperty("rows")[0]).Ok(HttpStatusCode.Created);
        var saved = (await c.GetAsync($"/api/invoices?month={ThisMonth}").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal(1_070_000, saved.GetProperty("total").GetInt64());
        Assert.Equal(saved.GetProperty("id").GetInt32(), await InvoiceOf(c, tap));
    }

    [Fact]
    public async Task The_excel_preview_lists_what_is_withheld()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Empty(c);
        var old = await Add(c, room, reportedOn: Ago(40));
        await Person(c, "An", room, Ago(30));
        var row = (await Preview(c)).GetProperty("rows")[0];
        Assert.Empty(row.GetProperty("incidents").EnumerateArray());
        Assert.Equal(old, row.GetProperty("heldIncidents")[0].GetProperty("id").GetInt32());
    }

    [Fact]
    public async Task A_cost_change_racing_the_invoice_never_leaves_them_apart()
    {
        var (app, c) = await Start();
        await using var _ = app;
        for (var round = 0; round < 4; round++)
        {
            var room = await Rented(c, $"R{round}");
            var tap = await Add(c, room);
            var rs = await Task.WhenAll(Create(c, room, ThisMonth), Edit(c, tap, cost: 70_000));
            var inv = await rs[0].Json();
            Assert.Equal(HttpStatusCode.Created, rs[0].StatusCode);
            var cost = (await List(c)).Single(i => i.GetProperty("id").GetInt32() == tap).GetProperty("cost").GetInt64();
            Assert.Equal([$"Vòi nước={cost}"], Fees(inv));
            Assert.Equal(cost == 70_000 ? HttpStatusCode.OK : HttpStatusCode.Conflict, rs[1].StatusCode);
        }
    }

    [Fact]
    public async Task Command_count_of_the_invoice_list_and_repairs_does_not_grow()
    {
        var (app, c) = await Start();
        await using var _ = app;
        using var counter = new SqlCounter(new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!);
        async Task Seed(int from, int to)
        {
            for (var i = from; i < to; i++) await Add(c, await Rented(c, $"A{i}"));
        }
        async Task<(int, int)> Count()
        {
            counter.Count = 0;
            await c.GetAsync($"/api/invoices?month={ThisMonth}").Ok(HttpStatusCode.OK);
            var list = counter.Count;
            counter.Count = 0;
            await List(c);
            return (list, counter.Count);
        }
        await Seed(0, 2);
        var small = await Count();
        await Seed(2, 10);
        Assert.Equal(2, small.Item2); // the sign-in check reads the account, then the list
        Assert.Equal(small, await Count());
    }
}
