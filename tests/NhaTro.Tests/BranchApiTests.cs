using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ClosedXML.Excel;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using NhaTro.Data;

namespace NhaTro.Tests;

/// <summary>Task 2: every price, fee and bank account an invoice uses is the room's own branch's.</summary>
public class BranchApiTests
{
    private const string Xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    /// <summary>Branch 1: 3.500 / 15.000, Wifi 100.000, bank A. Branch 2: 4.000 / 20.000, Wifi 50.000, bank B. Both have a room "101" with a tenant.</summary>
    private static async Task<(TestApp App, HttpClient C, int R1, int R2)> Two(TimeProvider? clock = null)
    {
        var app = await TestApp.StartAsync(clock);
        var c = await app.OwnerClientAsync();
        var b2 = (await c.PostAsJsonAsync("/api/branches", new { name = "Nhà B", address = "2 Lê Lợi" }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        Assert.Equal(2, b2);
        await c.PutAsJsonAsync("/api/settings?branchId=1", new { electricPrice = 3_500, waterPrice = 15_000 }).Ok(HttpStatusCode.OK);
        await c.PutAsJsonAsync("/api/settings?branchId=2", new { electricPrice = 4_000, waterPrice = 20_000 }).Ok(HttpStatusCode.OK);
        await c.PostAsJsonAsync("/api/fees?branchId=1", new { name = "Wifi", amount = 100_000 }).Ok(HttpStatusCode.Created);
        await c.PostAsJsonAsync("/api/fees?branchId=2", new { name = "Wifi", amount = 50_000 }).Ok(HttpStatusCode.Created);
        await c.PutAsJsonAsync("/api/settings/bank?branchId=1", new { bankBin = "970436", accountNo = "111111", accountName = "NHA A" }).Ok(HttpStatusCode.OK);
        await c.PutAsJsonAsync("/api/settings/bank?branchId=2", new { bankBin = "970415", accountNo = "222222", accountName = "NHA B" }).Ok(HttpStatusCode.OK);
        var r1 = await c.AddRoom(Api.Room("101"), 1);
        var r2 = await c.AddRoom(Api.Room("101", tenant: "Bảo"), 2);
        return (app, c, r1, r2);
    }

    private static long Long(JsonElement e, string name) => e.GetProperty(name).GetInt64();

    // ---- money: the room's own branch ----

    [Fact]
    public async Task Stats_series_split_each_month_by_branch_in_branch_order()
    {
        var (app, c, r1, r2) = await Two();
        await using var _ = app;
        var paid = (await c.Bill(r1, "2026-12", 110, 11).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        await c.Bill(r2, "2026-12", 120, 13).Ok(HttpStatusCode.Created);
        await c.PostAsync($"/api/invoices/{paid}/pay", null).Ok(HttpStatusCode.OK);

        var dec = (await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("series").EnumerateArray().Last();
        var parts = dec.GetProperty("branches").EnumerateArray().ToList();
        Assert.Equal([1, 2], parts.Select(p => p.GetProperty("id").GetInt32()));
        Assert.Equal(Long(dec, "collected"), Long(parts[0], "collected"));
        Assert.Equal(0, Long(parts[0], "outstanding"));
        Assert.Equal(Long(dec, "outstanding"), Long(parts[1], "outstanding"));
        Assert.Equal(Long(dec, "electricUsage"), Long(parts[0], "electricUsage") + Long(parts[1], "electricUsage"));
        Assert.Equal(Long(dec, "waterUsage"), Long(parts[0], "waterUsage") + Long(parts[1], "waterUsage"));
        Assert.True(Long(parts[1], "electricUsage") > Long(parts[0], "electricUsage"));

        // a month without invoices: every branch at zero
        var first = (await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("series").EnumerateArray().First();
        Assert.All(first.GetProperty("branches").EnumerateArray(), p => Assert.Equal(0, Long(p, "collected")));
    }

    [Fact]
    public async Task Same_readings_in_two_branches_give_different_totals_prices_fees_and_bank()
    {
        var (app, c, r1, r2) = await Two();
        await using var _ = app;
        var a = await c.Bill(r1, "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        var b = await c.Bill(r2, "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        Assert.Equal(2_000_000 + 30 * 3_500 + 5 * 15_000 + 100_000, Long(a, "total"));
        Assert.Equal(2_000_000 + 30 * 4_000 + 5 * 20_000 + 50_000, Long(b, "total"));
        Assert.Equal((3_500, 15_000), (Long(a, "electricPrice"), Long(a, "waterPrice")));
        Assert.Equal((4_000, 20_000), (Long(b, "electricPrice"), Long(b, "waterPrice")));
        Assert.Equal(1, a.GetProperty("branchId").GetInt32());
        Assert.Equal(2, b.GetProperty("branchId").GetInt32());
        Assert.Equal("111111", (await c.GetAsync("/api/settings/bank?branchId=1").Ok(HttpStatusCode.OK)).GetProperty("accountNo").GetString());
        Assert.Equal("222222", (await c.GetAsync("/api/settings/bank?branchId=2").Ok(HttpStatusCode.OK)).GetProperty("accountNo").GetString());
        Assert.Equal(4_000, Long(await c.GetAsync("/api/settings?branchId=2").Ok(HttpStatusCode.OK), "electricPrice"));
    }

    [Fact]
    public async Task Pending_list_shows_each_rooms_branch_fees_and_branch_id()
    {
        var (app, c, _, _) = await Two();
        await using var _a = app;
        var pending = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("pending").EnumerateArray().ToList();
        Assert.Equal([100_000, 50_000], pending.OrderBy(p => p.GetProperty("branchId").GetInt32()).Select(p => p.GetProperty("fees")[0].GetProperty("amount").GetInt64()));
        var only2 = (await c.GetAsync("/api/invoices?month=2026-12&branchId=2").Ok(HttpStatusCode.OK)).GetProperty("pending");
        Assert.Equal(2, Assert.Single(only2.EnumerateArray()).GetProperty("branchId").GetInt32());
    }

    [Fact]
    public async Task Edit_keeps_the_invoices_own_prices_and_fee_changes_in_one_branch_do_not_reach_the_other()
    {
        var (app, c, r1, r2) = await Two();
        await using var _ = app;
        var b = await c.Bill(r2, "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        await c.PutAsJsonAsync("/api/settings?branchId=1", new { electricPrice = 9_000, waterPrice = 9_000 }).Ok(HttpStatusCode.OK);
        var edited = await c.PutAsJsonAsync($"/api/invoices/{b.GetProperty("id").GetInt32()}", new { newElectric = 140, newWater = 16 }).Ok(HttpStatusCode.OK);
        Assert.Equal(2_000_000 + 40 * 4_000 + 6 * 20_000 + 50_000, Long(edited, "total"));
        var a = await c.Bill(r1, "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        Assert.Equal(9_000, Long(a, "electricPrice"));
    }

    [Fact]
    public async Task Closing_bills_use_the_rooms_branch_via_tenant_put_and_move_out()
    {
        var (app, c, r1, r2) = await Two();
        await using var _ = app;
        var tenant1 = (await c.GetAsync("/api/tenants?branchId=1").Ok(HttpStatusCode.OK)).EnumerateArray().Single();
        await MoveOutBillTests.Leave(c, tenant1.GetProperty("id").GetInt32(), "An", null, "2026-12-15", MoveOutBillTests.Bill(130, 15)).Ok(HttpStatusCode.OK);
        var res = await c.PostAsJsonAsync($"/api/rooms/{r2}/move-out", new { movedOn = "2026-12-15", bill = MoveOutBillTests.Bill(130, 15) }).Ok(HttpStatusCode.OK);
        var list = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices").EnumerateArray().ToList();
        var a = list.Single(i => i.GetProperty("roomId").GetInt32() == r1);
        var b = list.Single(i => i.GetProperty("roomId").GetInt32() == r2);
        Assert.Equal(res.GetProperty("closingInvoiceId").GetInt32(), b.GetProperty("id").GetInt32());
        Assert.Equal((3_500, 15_000), (Long(a, "electricPrice"), Long(a, "waterPrice")));
        Assert.Equal((4_000, 20_000), (Long(b, "electricPrice"), Long(b, "waterPrice")));
        Assert.Equal(Billing(100_000), a.GetProperty("fees")[0].GetProperty("amount").GetInt64());
        Assert.Equal(Billing(50_000), b.GetProperty("fees")[0].GetProperty("amount").GetInt64());
        Assert.NotEqual(Long(a, "total"), Long(b, "total"));
    }

    private static long Billing(long monthly) => NhaTro.Features.Billing.Prorate(monthly, 15, 31);

    // ---- same names in two branches ----

    [Fact]
    public async Task Same_room_name_and_fee_name_in_two_branches_across_create_and_edit()
    {
        var (app, c, r1, r2) = await Two();
        await using var _ = app;
        Assert.NotEqual(r1, r2);
        await c.PostAsJsonAsync("/api/rooms?branchId=2", Api.Room("101")).ErrorOf(HttpStatusCode.Conflict);
        var extra = await c.AddRoom(Api.Room("102", tenant: null), 2);
        await c.PutAsJsonAsync($"/api/rooms/{extra}", Api.Room("101", tenant: null)).ErrorOf(HttpStatusCode.Conflict);
        await c.AddRoom(Api.Room("102", tenant: null), 1); // "102" exists in branch 2 only
        await c.PostAsJsonAsync("/api/fees?branchId=2", new { name = "Wifi", amount = 1 }).ErrorOf(HttpStatusCode.Conflict);
        var f1 = (await c.GetAsync("/api/fees?branchId=1").Ok(HttpStatusCode.OK)).EnumerateArray().Single();
        await c.PutAsJsonAsync($"/api/fees/{f1.GetProperty("id").GetInt32()}", new { name = "Wifi", amount = 120_000 }).Ok(HttpStatusCode.OK);
        Assert.Equal(50_000, Long((await c.GetAsync("/api/fees?branchId=2").Ok(HttpStatusCode.OK)).EnumerateArray().Single(), "amount"));
        // Rooms made later in each branch start with that branch's own fee only.
        var rooms = (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().ToList();
        Assert.All(rooms, r => Assert.Equal(r.GetProperty("branchId").GetInt32() == 1 ? 120_000 : 50_000, r.GetProperty("fees")[0].GetProperty("amount").GetInt64()));
    }

    // ---- fee of another branch on a room ----

    [Fact]
    public async Task Room_cannot_switch_on_another_branchs_fee()
    {
        var (app, c, r1, _) = await Two();
        await using var _a = app;
        var feeB = (await c.GetAsync("/api/fees?branchId=2").Ok(HttpStatusCode.OK)).EnumerateArray().Single().GetProperty("id").GetInt32();
        var put = Api.Room("101");
        var body = JsonSerializer.SerializeToElement(put);
        var withFee = new Dictionary<string, object?> { ["fees"] = new[] { new { feeId = feeB, on = true, amount = (long?)null } } };
        foreach (var p in body.EnumerateObject()) withFee[p.Name] = p.Value;
        Assert.Equal("Loại phí không thuộc chi nhánh của phòng.", await c.PutAsJsonAsync($"/api/rooms/{r1}", withFee).ErrorOf(HttpStatusCode.BadRequest));
        withFee["name"] = "NEW";
        await c.PostAsJsonAsync("/api/rooms?branchId=1", withFee).ErrorOf(HttpStatusCode.BadRequest);
        // Switching it off (a no-op for this room) is fine; so is a fee of its own branch.
        var feeA = (await c.GetAsync("/api/fees?branchId=1").Ok(HttpStatusCode.OK)).EnumerateArray().Single().GetProperty("id").GetInt32();
        withFee["fees"] = new[] { new { feeId = feeA, on = true, amount = (long?)70_000 } };
        await c.PutAsJsonAsync($"/api/rooms/{r1}", withFee).Ok(HttpStatusCode.OK);
    }

    // ---- branchId required ----

    [Fact]
    public async Task Endpoints_that_need_a_branch_say_choose_one()
    {
        var (app, _, _, _) = await Two();
        await using var _a = app;
        var c = app.CreateClient(); // plain client: no default branch added for us
        await c.PostAsJsonAsync("/api/auth/login", new { username = "chutro", password = "matkhau-123" }).Ok(HttpStatusCode.NoContent);
        var calls = new (string Method, string Url)[]
        {
            ("GET", "/api/settings"), ("PUT", "/api/settings"), ("GET", "/api/settings/bank"), ("PUT", "/api/settings/bank"),
            ("GET", "/api/fees"), ("POST", "/api/fees"), ("POST", "/api/rooms"),
            ("GET", "/api/invoices/template?month=2026-12"), ("POST", "/api/invoices/import/preview?month=2026-12"), ("POST", "/api/invoices/import"),
        };
        foreach (var (method, url) in calls)
            foreach (var suffix in new[] { "", url.Contains('?') ? "&branchId=999" : "?branchId=999" })
            {
                var req = new HttpRequestMessage(new HttpMethod(method), url + suffix) { Content = JsonContent.Create(url == "/api/settings" ? (object)new { electricPrice = 1, waterPrice = 1 } : new { }) };
                var r = await c.SendAsync(req);
                Assert.True(HttpStatusCode.BadRequest == r.StatusCode, $"{method} {url}{suffix} -> {(int)r.StatusCode}");
                Assert.Equal("Chọn chi nhánh.", (await r.Json()).GetProperty("error").GetString());
            }
    }

    // ---- filters and stats ----

    [Fact]
    public async Task Lists_filter_by_branch_and_carry_branch_id()
    {
        var (app, c, r1, r2) = await Two();
        await using var _ = app;
        await c.Bill(r1, "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        await c.Bill(r2, "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        async Task<List<JsonElement>> L(string url) => (await c.GetAsync(url).Ok(HttpStatusCode.OK)).EnumerateArray().ToList();
        Assert.Equal([r2], (await L("/api/rooms?branchId=2")).Select(r => r.GetProperty("id").GetInt32()));
        Assert.Equal(2, (await L("/api/rooms")).Count);
        Assert.Equal([1, 2], (await L("/api/rooms")).Select(r => r.GetProperty("branchId").GetInt32()).Order());
        Assert.Equal(["Bảo"], (await L("/api/tenants?branchId=2")).Select(t => t.GetProperty("name").GetString()));
        Assert.Equal([1, 2], (await L("/api/tenants")).Select(t => t.GetProperty("branchId").GetInt32()).Order());
        var inv = await c.GetAsync("/api/invoices?month=2026-12&branchId=1").Ok(HttpStatusCode.OK);
        Assert.Equal([r1], inv.GetProperty("invoices").EnumerateArray().Select(i => i.GetProperty("roomId").GetInt32()));
        Assert.Equal(2, (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices").GetArrayLength());
    }

    [Fact]
    public async Task Moved_out_tenants_show_in_every_branch_last_and_the_all_list_follows_branch_position()
    {
        var (app, c, _, _) = await Two();
        await using var _a = app;
        await MoveOutBillTests.Person(c, "Cũ", null);
        async Task<List<string?>> Names(string q) =>
            (await c.GetAsync("/api/tenants" + q).Ok(HttpStatusCode.OK)).EnumerateArray().Select(t => t.GetProperty("name").GetString()).ToList();
        Assert.Equal(["Bảo", "Cũ"], await Names("?branchId=2"));
        Assert.Equal(["Cũ"], (await Names("?branchId=1")).Where(n => n == "Cũ"));
        // Branch 2 moved before branch 1: the "all" list follows Position, not Id.
        var one = (await Names("?branchId=1")).First(n => n != "Cũ");
        await c.PutAsJsonAsync("/api/branches/order", new[] { 2, 1 }).Ok(HttpStatusCode.NoContent);
        var all = await Names("");
        Assert.Equal(["Bảo", one, "Cũ"], all);
    }

    [Fact]
    public async Task Pending_carries_the_rooms_prices_and_the_template_name_has_the_branch()
    {
        var (app, c, _, _) = await Two();
        await using var _a = app;
        var p = (await c.GetAsync("/api/invoices?month=2026-12&branchId=2").Ok(HttpStatusCode.OK)).GetProperty("pending")[0];
        Assert.Equal((4_000, 20_000), (Long(p, "electricPrice"), Long(p, "waterPrice")));
        var r = await c.GetAsync("/api/invoices/template?month=2026-12&branchId=2");
        Assert.Equal("hoa-don-2026-12-cn2.xlsx", r.Content.Headers.ContentDisposition!.FileNameStar ?? r.Content.Headers.ContentDisposition.FileName);
    }

    [Fact]
    public async Task Stats_all_equals_the_branches_added_and_branch_cards_match()
    {
        var (app, c, r1, r2) = await Two();
        await using var _ = app;
        var extra = await c.AddRoom(Api.Room("102", tenant: null), 2); // vacant, active
        Assert.True(extra > 0);
        var i1 = await c.Bill(r1, "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        await c.Bill(r2, "2026-12", 140, 15).Ok(HttpStatusCode.Created);
        await c.PostAsync($"/api/invoices/{i1.GetProperty("id").GetInt32()}/pay", null).Ok(HttpStatusCode.OK);
        var all = await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK);
        var s1 = await c.GetAsync("/api/stats?month=2026-12&branchId=1").Ok(HttpStatusCode.OK);
        var s2 = await c.GetAsync("/api/stats?month=2026-12&branchId=2").Ok(HttpStatusCode.OK);
        foreach (var k in new[] { "due", "collected", "outstanding", "totalRooms", "vacantRooms" })
            Assert.Equal(all.GetProperty(k).GetInt64(), s1.GetProperty(k).GetInt64() + s2.GetProperty(k).GetInt64());
        Assert.Equal(3, all.GetProperty("totalRooms").GetInt32());
        Assert.Equal(1, s2.GetProperty("vacantRooms").GetInt32());
        for (var n = 0; n < 12; n++)
            Assert.Equal(all.GetProperty("series")[n].GetProperty("collected").GetInt64() + 0,
                s1.GetProperty("series")[n].GetProperty("collected").GetInt64() + s2.GetProperty("series")[n].GetProperty("collected").GetInt64());

        var cards = (await c.GetAsync("/api/stats/branches?month=2026-12").Ok(HttpStatusCode.OK)).EnumerateArray().ToList();
        Assert.Equal([1, 2], cards.Select(x => x.GetProperty("id").GetInt32()));
        Assert.Equal(["Nhà chính", "Nhà B"], cards.Select(x => x.GetProperty("name").GetString()));
        Assert.Equal([1, 2], cards.Select(x => x.GetProperty("rooms").GetInt32()));
        Assert.Equal([0, 1], cards.Select(x => x.GetProperty("vacant").GetInt32()));
        Assert.Equal(s1.GetProperty("collected").GetInt64(), Long(cards[0], "paid"));
        Assert.Equal(s2.GetProperty("outstanding").GetInt64(), Long(cards[1], "owed"));
        Assert.Equal(0, cards[0].GetProperty("pending").GetInt32());
        Assert.Equal(0, cards[1].GetProperty("pending").GetInt32()); // 101 billed, 102 has nobody
        await c.GetAsync("/api/stats/branches").ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal(1, (await c.GetAsync("/api/stats/branches?month=2027-01").Ok(HttpStatusCode.OK)).EnumerateArray().First().GetProperty("pending").GetInt32());
    }

    // ---- Excel ----

    private static byte[] Fill(byte[] file)
    {
        using var wb = new XLWorkbook(new MemoryStream(file));
        var ws = wb.Worksheet("Hóa đơn");
        for (var r = 3; ws.Cell(r, 1).GetString() != ""; r++) { ws.Cell(r, 4).Value = 200; ws.Cell(r, 6).Value = 20; }
        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    private static Task<HttpResponseMessage> Post(HttpClient c, string url, byte[] bytes)
    {
        var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = new("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        return c.PostAsync(url, content);
    }

    private static object Body(JsonElement preview, string month = "2026-12") => new
    {
        month,
        rows = preview.GetProperty("rows").EnumerateArray().Where(r => r.GetProperty("status").GetString() == "ok").Select(r => new
        {
            roomId = r.GetProperty("roomId").GetInt32(), oldElectric = r.GetProperty("oldElectric").GetInt32(), oldWater = r.GetProperty("oldWater").GetInt32(),
            newElectric = r.GetProperty("newElectric").GetInt32(), newWater = r.GetProperty("newWater").GetInt32(),
            fees = Array.Empty<object>(), total = r.GetProperty("total").GetInt64(),
        }).ToArray(),
    };

    [Fact]
    public async Task Excel_in_branch_b_uses_b_prices_and_never_touches_the_a_room_with_the_same_name()
    {
        var (app, c, r1, r2) = await Two();
        await using var _ = app;
        var template = await c.GetAsync("/api/invoices/template?month=2026-12&branchId=2").Ok2();
        var file = Fill(template);
        var preview = await Post(c, "/api/invoices/import/preview?month=2026-12&branchId=2", file).Ok(HttpStatusCode.OK);
        var row = Assert.Single(preview.GetProperty("rows").EnumerateArray());
        Assert.Equal(r2, row.GetProperty("roomId").GetInt32());
        Assert.Equal(2_000_000 + 100 * 4_000 + 10 * 20_000 + 50_000, row.GetProperty("total").GetInt64());
        await c.PostAsJsonAsync("/api/invoices/import?branchId=2", Body(preview)).Ok(HttpStatusCode.Created);
        var list = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices").EnumerateArray().ToList();
        Assert.Equal([r2], list.Select(i => i.GetProperty("roomId").GetInt32()));
        Assert.Equal(1, (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("pending").GetArrayLength()); // A's 101 still waits

        // Branch A's room id in a branch B file is not found, and the same file for A bills A's own prices.
        var aFile = Fill(await c.GetAsync("/api/invoices/template?month=2026-12&branchId=1").Ok2());
        var wrong = await Post(c, "/api/invoices/import/preview?month=2026-12&branchId=2", aFile).Ok(HttpStatusCode.OK);
        Assert.Equal("error", wrong.GetProperty("rows")[0].GetProperty("status").GetString());
        var ok = await Post(c, "/api/invoices/import/preview?month=2026-12&branchId=1", aFile).Ok(HttpStatusCode.OK);
        Assert.Equal(2_000_000 + 100 * 3_500 + 10 * 15_000 + 100_000, ok.GetProperty("rows")[0].GetProperty("total").GetInt64());
        var body = Body(ok);
        await c.PostAsJsonAsync("/api/invoices/import?branchId=2", body).ErrorOf(HttpStatusCode.BadRequest);
        await c.PostAsJsonAsync("/api/invoices/import?branchId=1", body).Ok(HttpStatusCode.Created);
        Assert.Equal(2, (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices").GetArrayLength());
        Assert.NotEqual(r1, r2);
    }

    [Fact]
    public async Task Excel_template_for_a_branch_lists_only_its_rooms()
    {
        var (app, c, _, _) = await Two();
        await using var _a = app;
        await c.AddRoom(Api.Room("201", tenant: "Chi"), 2);
        using var wb = new XLWorkbook(new MemoryStream(await c.GetAsync("/api/invoices/template?month=2026-12&branchId=2").Ok2()));
        Assert.Equal(["101", "201"], wb.Worksheet("Hóa đơn").RowsUsed().Where(r => r.RowNumber() >= 3).Select(r => r.Cell(1).GetString()));
    }

    [Fact]
    public async Task Import_commands_do_not_grow_with_rooms_when_several_branches_exist()
    {
        var (app, c, _, _) = await Two(new FixedClock("2027-12-15"));
        await using var _a = app;
        var db = new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!;
        using var counter = new SqlCounter(db);

        async Task<int> Run(string month, int rooms, string prefix)
        {
            for (var i = 0; i < rooms; i++) await c.AddRoom(Api.Room($"{prefix}{i:00}", tenant: $"T{prefix}{i}"), 2);
            var file = Fill(await c.GetAsync($"/api/invoices/template?month={month}&branchId=2").Ok2());
            var body = Body(await Post(c, $"/api/invoices/import/preview?month={month}&branchId=2", file).Ok(HttpStatusCode.OK), month);
            counter.Count = 0;
            var resp = await c.PostAsJsonAsync($"/api/invoices/import?branchId=2", body);
            Assert.True(resp.StatusCode == HttpStatusCode.Created, await resp.Content.ReadAsStringAsync());
            return counter.Count;
        }

        var small = await Run("2026-12", 1, "S");
        var large = await Run("2027-01", 12, "L");
        Assert.True(small > 0);
        Assert.Equal(small, large);
    }
}

internal static class BranchApiExt
{
    public static async Task<byte[]> Ok2(this Task<HttpResponseMessage> t)
    {
        var r = await t;
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await r.Content.ReadAsByteArrayAsync();
    }
}
