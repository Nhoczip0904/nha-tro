using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using NhaTro.Data;
using static NhaTro.Tests.PaymentTests;

namespace NhaTro.Tests;

public class DepositTests
{
    private static string Ago(int days) => DateTime.Now.AddDays(-days).ToString("yyyy-MM-dd");
    private static string M(int monthsAgo) => DateTime.Now.AddMonths(-monthsAgo).ToString("yyyy-MM");

    private static async Task<int?> OpenId(HttpClient c, int room) =>
        (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().Where(r => r.GetProperty("id").GetInt32() == room)
            .Select(r => r.GetProperty("deposit") is { ValueKind: JsonValueKind.Object } d ? d.GetProperty("id").GetInt32() : (int?)null).FirstOrDefault();

    private static async Task<HttpResponseMessage> Put(HttpClient c, int room, long? amount, string? receivedOn) =>
        await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount, receivedOn, depositId = await OpenId(c, room) });

    private static async Task<HttpResponseMessage> Delete(HttpClient c, int room)
    {
        if (await OpenId(c, room) is not { } id) return await c.DeleteAsync($"/api/rooms/{room}/deposit");
        var open = (await c.GetAsync($"/api/rooms/{room}/deposits").Ok(HttpStatusCode.OK)).EnumerateArray().Single(d => d.GetProperty("id").GetInt32() == id);
        return await c.DeleteAsync($"/api/rooms/{room}/deposit?depositId={id}&version={open.GetProperty("version").GetUInt32()}");
    }

    /// <summary>What the settle screen lists; nothing when no deposit is open.</summary>
    internal static async Task<List<JsonElement>> Listed(HttpClient c, int room)
    {
        var r = await c.GetAsync($"/api/rooms/{room}/deposit/debts");
        return r.IsSuccessStatusCode ? (await r.Json()).EnumerateArray().ToList() : [];
    }

    /// <summary>The invoices it ticks beforehand: the holder's own.</summary>
    internal static async Task<int[]> Own(HttpClient c, int room) => (await Listed(c, room))
        .Where(x => x.GetProperty("own").GetBoolean()).Select(x => x.GetProperty("invoiceId").GetInt32()).ToArray();

    /// <summary>The open deposit as the settle form shows it; zeros when there is none.</summary>
    internal static async Task<(int Id, long Amount)> Shown(HttpClient c, int room) =>
        (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().Where(r => r.GetProperty("id").GetInt32() == room)
            .Select(r => r.GetProperty("deposit") is { ValueKind: JsonValueKind.Object } d ? (d.GetProperty("id").GetInt32(), d.GetProperty("amount").GetInt64()) : (0, 0L))
            .FirstOrDefault();

    /// <summary>A closing bill made today in a 1.000.000 room: utilities are free.</summary>
    internal static long ClosingTotal => NhaTro.Features.Billing.RoundTotal(NhaTro.Features.Billing.Prorate(1_000_000, DateTime.Now.Day, DateTime.DaysInMonth(DateTime.Now.Year, DateTime.Now.Month)));

    /// <summary>The refund the form would show.</summary>
    internal static async Task<long> Refund(HttpClient c, int room, long amount, long? damage, int[] ticked, long closing = 0)
    {
        var owed = (await Listed(c, room)).Where(x => ticked.Contains(x.GetProperty("invoiceId").GetInt32())).Sum(x => x.GetProperty("owed").GetInt64()) + closing;
        var left = amount - (damage ?? 0);
        return left - Math.Min(owed, left);
    }

    private static async Task<HttpResponseMessage> Settle(HttpClient c, int room, long? damage = 0, string? settledOn = null, string? damageNote = null)
    {
        var (depositId, amount) = await Shown(c, room);
        var invoiceIds = await Own(c, room);
        var refunded = await Refund(c, room, amount, damage, invoiceIds);
        return await c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle",
            new { depositId, amount, refunded, damage, damageNote, settledOn = settledOn ?? Today, invoiceIds });
    }

    /// <summary>A move-out's settlement as the screen sends it when nothing is changed by hand.</summary>
    private static async Task<object> Tick(HttpClient c, int room, long damage = 0, string? damageNote = null, int[]? invoiceIds = null, bool bill = false)
    {
        var (depositId, amount) = await Shown(c, room);
        var ids = invoiceIds ?? await Own(c, room);
        var refunded = await Refund(c, room, amount, damage, ids, bill ? ClosingTotal : 0);
        return new { depositId, amount, refunded, damage, damageNote, invoiceIds = ids, includeClosing = true };
    }

    private static Task<HttpResponseMessage> MoveOut(HttpClient c, int room, object? deposit, object? bill = null, string? movedOn = null) =>
        c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = movedOn ?? Today, bill, deposit });

    private static async Task<int> Person(HttpClient c, string name, int room, string? movedOn, bool? isMain = null) =>
        (await c.AddTenant(Api.Tenant(name, roomId: room, movedOn: movedOn, isMain: isMain))).GetProperty("id").GetInt32();

    /// <summary>A room rented at 1.000.000 with one person, named, who moved in on the given day.</summary>
    private static async Task<(int Room, int Tenant)> Rented(HttpClient c, string name = "An", int since = 100, string room = "P101")
    {
        var id = await c.AddRoom(Api.Room(room, rent: 1_000_000, tenant: null));
        return (id, await Person(c, name, id, Ago(since)));
    }

    private static Task<HttpResponseMessage> Leave(HttpClient c, int tenant, string name, string movedOn, object? deposit = null) =>
        c.PutAsJsonAsync($"/api/tenants/{tenant}", new { name, roomId = (int?)null, movedOn, deposit });

    private static async Task<JsonElement> Room(HttpClient c, int id) =>
        (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().Single(r => r.GetProperty("id").GetInt32() == id);

    private static async Task<List<JsonElement>> Deposits(HttpClient c, int room) =>
        (await c.GetAsync($"/api/rooms/{room}/deposits").Ok(HttpStatusCode.OK)).EnumerateArray().ToList();

    private static (long Debt, long Damage, long Refunded) Parts(JsonElement d) =>
        (d.GetProperty("debtPart").GetInt64(), d.GetProperty("damagePart").GetInt64(), d.GetProperty("refunded").GetInt64());

    private static async Task<string[]> Debts(HttpClient c) => (await c.GetAsync("/api/debts").Ok(HttpStatusCode.OK)).EnumerateArray()
        .Select(d => $"{d.GetProperty("tenantName").GetString()}={d.GetProperty("total").GetInt64()}").ToArray();

    [Fact]
    public async Task Put_creates_and_changes_the_open_deposit_and_delete_removes_it()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, _) = await Rented(c);
        Assert.Equal(JsonValueKind.Null, (await Room(c, room)).GetProperty("deposit").ValueKind);

        var made = await Put(c, room, 2_000_000, Ago(90)).Ok(HttpStatusCode.OK);
        Assert.Equal(["id", "tenantName", "tenantId", "amount", "receivedOn", "settledOn", "debtPart", "damagePart", "damageNote", "refunded", "version"],
            made.EnumerateObject().Select(p => p.Name));
        var changed = await Put(c, room, 3_000_000, Ago(80)).Ok(HttpStatusCode.OK);
        Assert.Equal(made.GetProperty("id").GetInt32(), changed.GetProperty("id").GetInt32());
        var shown = (await Room(c, room)).GetProperty("deposit");
        Assert.Equal(["id", "tenantName", "tenantId", "amount", "receivedOn"], shown.EnumerateObject().Select(p => p.Name));
        Assert.Equal(("An", 3_000_000L, Ago(80)), (shown.GetProperty("tenantName").GetString(), shown.GetProperty("amount").GetInt64(), shown.GetProperty("receivedOn").GetString()));
        Assert.Single(await Deposits(c, room));

        await c.DeleteAsync($"/api/rooms/{room}").ErrorOf(HttpStatusCode.Conflict); // money is still held
        await Delete(c, room).Ok(HttpStatusCode.NoContent);
        await Delete(c, room).ErrorOf(HttpStatusCode.NotFound);
        Assert.Empty(await Deposits(c, room));
        await c.DeleteAsync($"/api/rooms/{room}").Ok(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task Bad_deposits_are_refused()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, _) = await Rented(c);
        var tomorrow = DateTime.Now.AddDays(1).ToString("yyyy-MM-dd");
        foreach (var r in new[]
        {
            Put(c, room, null, Today), Put(c, room, 0, Today), Put(c, room, 1_000_000_001, Today), Put(c, room, 1, null),
            Put(c, room, 1, tomorrow), Put(c, room, 1, "1999-12-31"), c.PutAsJsonAsync($"/api/rooms/{room}/deposit", (object?)null),
        }) Assert.False(string.IsNullOrWhiteSpace(await r.ErrorOf(HttpStatusCode.BadRequest)));
        await Put(c, 999, 1, Today).ErrorOf(HttpStatusCode.NotFound);
        await c.GetAsync("/api/rooms/999/deposits").ErrorOf(HttpStatusCode.NotFound);
        var empty = await c.AddRoom(Api.Room("empty", tenant: null));
        await Put(c, empty, 1, Today).ErrorOf(HttpStatusCode.Conflict);
        await Settle(c, room).ErrorOf(HttpStatusCode.Conflict); // nothing to settle
        await MoveOut(c, room, new { damage = 0 }).ErrorOf(HttpStatusCode.Conflict);
        Assert.Equal("An", (await Room(c, room)).GetProperty("tenantName").GetString());

        await Put(c, room, 500_000, Ago(10)).Ok(HttpStatusCode.OK);
        foreach (var r in new[]
        {
            Settle(c, room, null), Settle(c, room, -1), Settle(c, room, 500_001), Settle(c, room, 0, Ago(11)), Settle(c, room, 0, tomorrow),
            Settle(c, room, 0, damageNote: new string('a', 201)), c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle", new { damage = 0 }),
            // The same through a move-out: nothing may change.
            MoveOut(c, room, new { damage = 500_001 }, new { newElectric = 100, newWater = 10 }), MoveOut(c, room, new { damage = 0 }, movedOn: Ago(11)),
        }) Assert.False(string.IsNullOrWhiteSpace(await r.ErrorOf(HttpStatusCode.BadRequest)));
        var shown = await Room(c, room);
        Assert.Equal(("An", false), (shown.GetProperty("tenantName").GetString(), shown.GetProperty("hasInvoices").GetBoolean()));
        Assert.Equal(JsonValueKind.Null, (await Deposits(c, room))[0].GetProperty("settledOn").ValueKind);
    }

    [Fact]
    public async Task Room_move_out_pays_old_and_closing_invoices_oldest_first_and_refunds_the_rest()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, _) = await Rented(c);
        var old = await Invoice(c, room, $"{DateTime.Now.AddMonths(-1):yyyy-MM}");
        await Put(c, room, 3_000_000, Ago(90)).Ok(HttpStatusCode.OK);

        var res = await MoveOut(c, room, await Tick(c, room, 200_000, "  Vỡ kính  ", bill: true), new { newElectric = 100, newWater = 10 }).Ok(HttpStatusCode.OK);
        var closing = await Get(c, $"{DateTime.Now:yyyy-MM}", res.GetProperty("closingInvoiceId").GetInt32());
        var debt = 1_000_000 + closing.GetProperty("total").GetInt64();
        var d = res.GetProperty("deposit");
        Assert.Equal((debt, 200_000L, 2_800_000 - debt), Parts(d));
        Assert.Equal(("Vỡ kính", Today), (d.GetProperty("damageNote").GetString(), d.GetProperty("settledOn").GetString()));

        var first = await Get(c, $"{DateTime.Now.AddMonths(-1):yyyy-MM}", old);
        var p1 = Assert.Single(first.GetProperty("payments").EnumerateArray());
        var p2 = Assert.Single(closing.GetProperty("payments").EnumerateArray());
        Assert.Equal(("deposit", Today), (p1.GetProperty("method").GetString(), p1.GetProperty("paidOn").GetString()));
        Assert.Equal(p1.GetProperty("batchId").GetGuid(), p2.GetProperty("batchId").GetGuid());
        Assert.Equal(JsonValueKind.String, closing.GetProperty("paidAt").ValueKind);
        Assert.Empty(await Debts(c));
        // The deposit is not revenue: only what it paid counts.
        var stats = await c.GetAsync($"/api/stats?month={DateTime.Now:yyyy-MM}").Ok(HttpStatusCode.OK);
        Assert.Equal(closing.GetProperty("total").GetInt64(), stats.GetProperty("collected").GetInt64());
        Assert.Equal(JsonValueKind.Null, (await Room(c, room)).GetProperty("deposit").ValueKind);
        await AssertBooks(app);
    }

    [Fact]
    public async Task A_deposit_smaller_than_the_debt_refunds_nothing_and_the_rest_stays_owed()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, _) = await Rented(c);
        await Invoice(c, room, M(2));
        await Invoice(c, room, M(1));
        await Put(c, room, 1_500_000, Ago(90)).Ok(HttpStatusCode.OK);
        var d = (await MoveOut(c, room, await Tick(c, room, 100_000)).Ok(HttpStatusCode.OK)).GetProperty("deposit");
        Assert.Equal((1_400_000L, 100_000L, 0L), Parts(d));
        Assert.Equal(["An=600000"], await Debts(c));
        await Collect(c, room, 600_000).Ok(HttpStatusCode.Created);
        await AssertBooks(app);
    }

    [Fact]
    public async Task A_move_out_may_leave_the_deposit_open_and_a_successor_never_pays_from_it()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, an) = await Rented(c);
        await Invoice(c, room, M(2));
        await Put(c, room, 5_000_000, Ago(90)).Ok(HttpStatusCode.OK);
        var left = await Leave(c, an, "An", Ago(30)).Ok(HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, left.GetProperty("deposit").ValueKind);

        await Person(c, "Chi", room, Ago(30)); // the same day
        await Invoice(c, room, M(1));
        // A second deposit is still refused; only the open one can be corrected, by its id.
        await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 1_000_000, receivedOn = Ago(20) }).ErrorOf(HttpStatusCode.Conflict);
        var d = await Settle(c, room, 0, Ago(1)).Ok(HttpStatusCode.OK);
        Assert.Equal((1_000_000L, 0L, 4_000_000L), Parts(d));
        Assert.Equal(Ago(1), d.GetProperty("settledOn").GetString());
        Assert.Equal(["Chi=1000000"], await Debts(c));

        await Put(c, room, 1_000_000, Ago(20)).Ok(HttpStatusCode.OK);
        Assert.Equal(["Chi", "An"], (await Deposits(c, room)).Select(x => x.GetProperty("tenantName").GetString()));
        await AssertBooks(app);
    }

    [Fact]
    public async Task The_person_who_left_on_the_day_the_deposit_was_taken_is_not_covered_by_it()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, binh) = await Rented(c, "Bình");
        await Invoice(c, room, M(2));
        await Leave(c, binh, "Bình", Ago(50)).Ok(HttpStatusCode.OK);
        await Person(c, "An", room, Ago(50));
        await Put(c, room, 5_000_000, Ago(50)).Ok(HttpStatusCode.OK);
        var d = await Settle(c, room).Ok(HttpStatusCode.OK);
        Assert.Equal((0L, 0L, 5_000_000L), Parts(d));
        Assert.Equal(["Bình=1000000"], await Debts(c));
        await AssertBooks(app);
    }

    [Theory]
    [InlineData(100)] // moved in before paying the deposit
    [InlineData(40)]  // paid it first, moved in later
    public async Task Renaming_the_holder_keeps_both_names_covered(int since)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, an) = await Rented(c, "An", since);
        await Put(c, room, 5_000_000, Ago(60)).Ok(HttpStatusCode.OK);
        string last = $"{DateTime.Now.AddMonths(-1):yyyy-MM}", now = $"{DateTime.Now:yyyy-MM}"; // both after the move-in
        var first = await Invoice(c, room, last);
        await c.PutAsJsonAsync($"/api/tenants/{an}", Api.Tenant("An Nguyễn", idNumber: "001099000001", roomId: room)).Ok(HttpStatusCode.OK);
        var second = await Invoice(c, room, now); // either may be prorated, when the holder moved in that month
        var owed = (await Get(c, last, first)).GetProperty("total").GetInt64() + (await Get(c, now, second)).GetProperty("total").GetInt64();
        var res = await MoveOut(c, room, await Tick(c, room)).Ok(HttpStatusCode.OK);
        Assert.Equal((owed, 0L, 5_000_000 - owed), Parts(res.GetProperty("deposit")));
        Assert.Empty(await Debts(c));
        Assert.DoesNotContain("001099000001", await c.GetStringAsync($"/api/rooms/{room}/deposits") + await c.GetStringAsync("/api/rooms"));
        await AssertBooks(app);
    }

    [Fact]
    public async Task The_last_person_leaving_settles_a_roommates_debt_too_and_only_the_last_one_may()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, an) = await Rented(c);
        var chi = await Person(c, "Chi", room, Ago(80));
        await Put(c, room, 5_000_000, Ago(90)).Ok(HttpStatusCode.OK);
        await Invoice(c, room, M(2)); // An's
        await c.PutAsJsonAsync($"/api/tenants/{chi}", new { name = "Chi", roomId = room, isMain = true }).Ok(HttpStatusCode.OK);
        await Invoice(c, room, M(1)); // Chi's

        var early = await Leave(c, an, "An", Today, new { damage = 0 }).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Contains("người cuối cùng", early);
        await c.PutAsJsonAsync($"/api/tenants/{chi}", new { name = "Chi", roomId = room, deposit = new { damage = 0 } }).ErrorOf(HttpStatusCode.BadRequest);
        await c.PostAsJsonAsync("/api/tenants", new { name = "Dũng", roomId = room, deposit = new { damage = 0 } }).ErrorOf(HttpStatusCode.BadRequest);
        await Leave(c, an, "An", Ago(5)).Ok(HttpStatusCode.OK);
        var res = await c.PutAsJsonAsync($"/api/tenants/{chi}", new
        {
            name = "Chi", roomId = (int?)null, movedOn = Today, bill = new { newElectric = 100, newWater = 10 },
            // The roommate's month is ticked by hand.
            deposit = await Tick(c, room, bill: true, invoiceIds: (await Listed(c, room)).Select(x => x.GetProperty("invoiceId").GetInt32()).ToArray()),
        }).Ok(HttpStatusCode.OK);
        var closing = await Get(c, $"{DateTime.Now:yyyy-MM}", res.GetProperty("closingInvoiceId").GetInt32());
        Assert.Equal(2_000_000 + closing.GetProperty("total").GetInt64(), Parts(res.GetProperty("deposit")).Debt);
        Assert.Empty(await Debts(c));
        await AssertBooks(app);
    }

    [Fact]
    public async Task Reopening_the_latest_settlement_gives_the_debt_back()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, _) = await Rented(c);
        var id = await Invoice(c, room, M(2));
        await Collect(c, room, 300_000).Ok(HttpStatusCode.Created);
        await Put(c, room, 2_000_000, Ago(90)).Ok(HttpStatusCode.OK);
        var first = (await Settle(c, room, 100_000).Ok(HttpStatusCode.OK)).GetProperty("id").GetInt32();
        Assert.Equal("Khoản này trừ từ tiền cọc nên không xóa riêng được.",
            await c.PostAsync($"/api/invoices/{id}/unpay", null).ErrorOf(HttpStatusCode.Conflict));
        await c.DeleteAsync($"/api/invoices/{id}").ErrorOf(HttpStatusCode.Conflict);

        var open = await c.PostAsync($"/api/deposits/{first}/reopen", null).Ok(HttpStatusCode.OK);
        Assert.Equal((0L, 0L, 0L), Parts(open));
        Assert.Equal((JsonValueKind.Null, JsonValueKind.Null), (open.GetProperty("settledOn").ValueKind, open.GetProperty("damageNote").ValueKind));
        var inv = await Get(c, M(2), id);
        Assert.Equal((300_000L, 1), (inv.GetProperty("paid").GetInt64(), inv.GetProperty("payments").GetArrayLength()));
        Assert.Equal(JsonValueKind.Null, inv.GetProperty("paidAt").ValueKind);
        await c.PostAsync($"/api/deposits/{first}/reopen", null).ErrorOf(HttpStatusCode.Conflict); // already open

        await Settle(c, room).Ok(HttpStatusCode.OK);
        await Put(c, room, 1_000_000, Today).Ok(HttpStatusCode.OK);
        await c.PostAsync($"/api/deposits/{first}/reopen", null).ErrorOf(HttpStatusCode.Conflict); // not the latest
        await c.PostAsync("/api/deposits/999/reopen", null).ErrorOf(HttpStatusCode.NotFound);
        await AssertBooks(app);
    }

    [Fact]
    public async Task Two_settlements_at_once_take_the_money_once()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, _) = await Rented(c);
        await Invoice(c, room, M(2));
        await Put(c, room, 5_000_000, Ago(90)).Ok(HttpStatusCode.OK);
        var rs = await Task.WhenAll(Settle(c, room), Settle(c, room));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], rs.Select(r => r.StatusCode).Order());
        Assert.Empty(await Debts(c));
        await AssertBooks(app);
    }

    [Fact]
    public async Task A_stale_form_cannot_change_create_or_delete_the_wrong_deposit()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, _) = await Rented(c);
        Task<HttpResponseMessage> Save(int? depositId) => c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 1_000, receivedOn = Today, depositId });
        const string Stale = "Dữ liệu vừa thay đổi. Hãy thử lại.";

        var first = (await Save(null).Ok(HttpStatusCode.OK)).GetProperty("id").GetInt32();
        Assert.Equal(Stale, await Save(null).ErrorOf(HttpStatusCode.Conflict)); // made meanwhile
        Assert.Equal(Stale, await Save(first + 1).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(Stale, await c.DeleteAsync($"/api/rooms/{room}/deposit").ErrorOf(HttpStatusCode.Conflict));
        await Settle(c, room).Ok(HttpStatusCode.OK);
        Assert.Equal(Stale, await Save(first).ErrorOf(HttpStatusCode.Conflict)); // settled meanwhile: not a new one
        var second = (await Save(null).Ok(HttpStatusCode.OK)).GetProperty("id").GetInt32();
        Assert.Equal(Stale, await c.DeleteAsync($"/api/rooms/{room}/deposit?depositId={first}").ErrorOf(HttpStatusCode.Conflict));

        // The same deposit, corrected since the page was opened.
        async Task<uint> Version() => (await c.GetAsync($"/api/rooms/{room}/deposits").Ok(HttpStatusCode.OK)).EnumerateArray().First().GetProperty("version").GetUInt32();
        var seen = await Version();
        await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 2_000, receivedOn = Today, depositId = second, version = seen }).Ok(HttpStatusCode.OK);
        var url = $"/api/rooms/{room}/deposit?depositId={second}";
        Assert.Equal(HttpStatusCode.BadRequest, (await c.DeleteAsync(url)).StatusCode);
        Assert.Contains("\"stale\"", await (await c.DeleteAsync($"{url}&version={seen}")).Content.ReadAsStringAsync());
        await c.DeleteAsync($"{url}&version={await Version()}").Ok(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task An_invoice_paid_from_a_deposit_is_lowered_only_after_undoing_the_settlement()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, _) = await Rented(c);
        var id = await Invoice(c, room, M(1));
        Task<HttpResponseMessage> Fees(params long[] amounts) => c.PutAsJsonAsync($"/api/invoices/{id}",
            new { newElectric = 100, newWater = 10, fees = amounts.Select(amount => new { name = "Sửa", amount }) });
        await Fees(500_000).Ok(HttpStatusCode.OK);
        await Put(c, room, 3_000_000, Ago(90)).Ok(HttpStatusCode.OK);
        await Settle(c, room).Ok(HttpStatusCode.OK);
        Assert.Equal("Hóa đơn này đã trừ vào tiền cọc. Hãy hoàn tác việc tất toán khoản cọc đó trước khi giảm hóa đơn. Nếu phòng đã có khoản cọc mới hơn: "
            + "xóa khoản mới trước (đã tất toán thì hoàn tác rồi xóa), hoàn tác khoản cũ, sửa hóa đơn, tất toán lại rồi nhập lại khoản cọc mới.",
            await Fees().ErrorOf(HttpStatusCode.Conflict));
        await Fees(600_000).Ok(HttpStatusCode.OK); // raising is fine
        await AssertBooks(app);
    }

    [Fact]
    public async Task Settling_reopening_renaming_moving_out_and_collecting_at_once_keep_the_books()
    {
        var (app, c) = await Start();
        await using var _ = app;
        for (var round = 0; round < 4; round++)
        {
            var (room, an) = await Rented(c, room: $"R{round}");
            await Invoice(c, room, M(2));
            await Invoice(c, room, M(1));
            await Put(c, room, 1_500_000, Ago(90)).Ok(HttpStatusCode.OK);
            var rs = await Task.WhenAll(Settle(c, room), Collect(c, room, 1_000_000),
                c.PutAsJsonAsync($"/api/tenants/{an}", new { name = "An Mới", roomId = room }));
            Assert.All(rs, r => Assert.True((int)r.StatusCode < 500, $"{r.StatusCode}"));
            await AssertBooks(app);
            // The collection may have changed the ticked list first, which refuses the settlement.
            if (rs[0].StatusCode == HttpStatusCode.Conflict) await Settle(c, room).Ok(HttpStatusCode.OK);

            var deposit = (await Deposits(c, room))[0].GetProperty("id").GetInt32();
            rs = await Task.WhenAll(c.PostAsync($"/api/deposits/{deposit}/reopen", null), c.PostAsync($"/api/deposits/{deposit}/reopen", null),
                Collect(c, room, 1, "An Mới"), MoveOut(c, room, null));
            Assert.All(rs, r => Assert.True((int)r.StatusCode < 500, $"{r.StatusCode}"));
            Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], rs.Take(2).Select(r => r.StatusCode).Order());
            await AssertBooks(app);

            rs = await Task.WhenAll(MoveOut(c, room, await Tick(c, room)), Settle(c, room));
            Assert.All(rs, r => Assert.True((int)r.StatusCode < 500, $"{r.StatusCode}"));
            await AssertBooks(app);
            Assert.True((await Deposits(c, room))[0].GetProperty("settledOn").ValueKind == JsonValueKind.String);
        }
    }

    [Fact]
    public async Task The_last_person_moving_to_another_room_settles_the_one_left()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, an) = await Rented(c);
        var next = await c.AddRoom(Api.Room("P2", rent: 1_000_000, tenant: null));
        await Invoice(c, room, M(1));
        await Put(c, room, 3_000_000, Ago(90)).Ok(HttpStatusCode.OK);
        var res = await c.PutAsJsonAsync($"/api/tenants/{an}", new { name = "An", roomId = next, movedOn = Today, deposit = await Tick(c, room) }).Ok(HttpStatusCode.OK);
        Assert.Equal((next, 3_000_000L - Parts(res.GetProperty("deposit")).Debt), (res.GetProperty("roomId").GetInt32(), Parts(res.GetProperty("deposit")).Refunded));
        Assert.Empty(await Debts(c));
        Assert.Equal(JsonValueKind.Null, (await Room(c, room)).GetProperty("deposit").ValueKind);
        await AssertBooks(app);
    }

    [Fact]
    public async Task Upgrading_a_database_with_rows_adds_deposits_and_changes_nothing_else()
    {
        await using var app = await TestApp.StartAsync();
        _ = app.Services;
        await using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("Payments");
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO rooms ("Name", "Floor", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive", "BranchId")
            VALUES ('A', 1, 1000, 0, 0, true, 1);
            INSERT INTO tenants ("Name", "RoomId", "IsMain") SELECT 'An', "Id", true FROM rooms;
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total", "Paid", "Closing")
            SELECT "Id", '2026-10-01', 'An', 1000, 0, 0, 0, 0, 0, 0, 1000, 0, false FROM rooms;
            """);
        const string Rows = "SELECT concat((SELECT string_agg(concat_ws('|', \"Name\"), ';') FROM rooms), (SELECT string_agg(concat_ws('|', \"Month\", \"Total\", \"Paid\", \"PaidAt\"), ';') FROM invoices)) AS \"Value\"";
        var before = await db.Database.SqlQueryRaw<string>(Rows).SingleAsync();
        await migrator.MigrateAsync();
        Assert.Equal(before, await db.Database.SqlQueryRaw<string>(Rows).SingleAsync());
        Assert.Equal(0, await db.Deposits.CountAsync());
        await migrator.MigrateAsync("Payments");
        await migrator.MigrateAsync();
    }

    [Fact]
    public async Task Database_keeps_one_open_deposit_per_room_and_settled_parts_adding_up()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (room, _) = await Rented(c);
        await Put(c, room, 1_000, Today).Ok(HttpStatusCode.OK);
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        foreach (var bad in new[]
        {
            $"INSERT INTO deposits (\"RoomId\", \"TenantName\", \"Amount\", \"ReceivedOn\", \"DebtPart\", \"DamagePart\", \"Refunded\") VALUES ({room}, 'x', 1, now(), 0, 0, 0)",
            "UPDATE deposits SET \"SettledOn\" = \"ReceivedOn\", \"Refunded\" = 999",
            "UPDATE deposits SET \"Amount\" = 0",
            "UPDATE deposits SET \"DebtPart\" = -1",
            "UPDATE deposits SET \"Refunded\" = 1", // open: nothing handed out yet
            "UPDATE deposits SET \"BatchId\" = gen_random_uuid()",
            "UPDATE deposits SET \"SettledOn\" = \"ReceivedOn\", \"Refunded\" = \"Amount\"", // settled without its batch
        })
            await Assert.ThrowsAsync<PostgresException>(() => new NpgsqlCommand(bad, conn).ExecuteNonQueryAsync());
    }
}
