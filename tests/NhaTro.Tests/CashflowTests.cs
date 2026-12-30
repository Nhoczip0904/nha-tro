using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NhaTro.Data;

namespace NhaTro.Tests;

/// <summary>GET /api/cashflow: money in against money out, per branch and month.</summary>
public class CashflowTests
{
    private const string Month = "2026-12";

    private static async Task<(TestApp App, HttpClient C)> Start()
    {
        var app = await TestApp.StartAsync(new FixedClock("2026-12-25"));
        var c = await app.OwnerClientAsync();
        await Price(c, 3_000);
        return (app, c);
    }

    private static Task<JsonElement> Price(HttpClient c, long electric, int branch = 1) =>
        c.PutAsJsonAsync($"/api/settings?branchId={branch}", new { electricPrice = electric, waterPrice = 15_000 }).Ok(HttpStatusCode.OK);

    private static Task<JsonElement> Get(HttpClient c, string month = Month, int? branch = null) =>
        c.GetAsync($"/api/cashflow?month={month}" + (branch is null ? "" : $"&branchId={branch}")).Ok(HttpStatusCode.OK);

    private static long L(JsonElement e, string name) => e.GetProperty(name).GetInt64();
    private static string? S(JsonElement e, string name) => e.GetProperty(name).GetString();
    private static int? I(JsonElement e, string name) => e.GetProperty(name) is { ValueKind: JsonValueKind.Number } v ? v.GetInt32() : null;
    private static bool B(JsonElement e, string name) => e.GetProperty(name).GetBoolean();
    private static List<JsonElement> A(JsonElement e, string name) => e.GetProperty(name).EnumerateArray().ToList();

    private static (long Collected, long Spent, long Profit) Money(JsonElement e) => (L(e, "collected"), L(e, "spent"), L(e, "profit"));
    private static (string, long)[] Items(JsonElement e) => A(e, "items").Select(x => (S(x, "name")!, L(x, "amount"))).ToArray();
    private static JsonElement At(JsonElement e, string month) => A(e, "series").Single(p => S(p, "month") == month);

    /// <summary>The POST endpoint has tests of its own: rows go straight into the database here.</summary>
    private static async Task<int> Spend(TestApp app, long amount, string on, string kind = "rent", int? branch = 1,
        bool repeats = false, string? until = null, string? note = null)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        db.OwnerId = 1;
        var e = new Expense
        {
            BranchId = branch, Kind = kind, Amount = amount, SpentOn = DateOnly.Parse(on), Repeats = repeats,
            Until = until is null ? null : DateOnly.Parse(until), Note = note,
        };
        db.Expenses.Add(e);
        await db.SaveChangesAsync();
        return e.Id;
    }

    private static async Task<int> Repair(HttpClient c, int room, long cost, string reportedOn, string? fixedOn = null, bool chargeTenant = false,
        string title = "Sửa ống nước") =>
        (await c.PostAsJsonAsync("/api/incidents", new { roomId = room, title, reportedOn, fixedOn, cost, chargeTenant }).Ok(HttpStatusCode.Created))
        .GetProperty("id").GetInt32();

    private static Task<JsonElement> PowerBill(HttpClient c, long amount, int branch = 1, string month = Month) =>
        c.PutAsJsonAsync("/api/power-bill", new { branchId = branch, month, kwh = amount == 0 ? 0 : 100, amount, version = (uint?)null }).Ok(HttpStatusCode.OK);

    private static async Task<int> NewBranch(HttpClient c, string name) =>
        (await c.PostAsJsonAsync("/api/branches", new { name }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

    [Fact]
    public async Task The_four_costs_of_a_month_add_up_and_a_loss_is_negative()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room("P102"));
        var total = L(await c.Bill(room, Month, 200, 10).Ok(HttpStatusCode.Created), "total");
        var rent = await Spend(app, 5_000_000, "2026-10-05", repeats: true);
        var broom = await Spend(app, 30_000, "2026-12-10", "other", note: "Chổi");
        await Spend(app, 30_000, "2026-12-11", "internet");
        await Spend(app, 999, "2026-11-10", "wage"); // another month
        var repair = await Repair(c, room, 200_000, "2026-11-28", "2026-12-02");
        await PowerBill(c, 400_000);

        var now = await Get(c, branch: 1);
        Assert.Equal(Month, S(now, "month"));
        Assert.Equal((0L, 5_660_000L, -5_660_000L), Money(now));
        Assert.Equal((0L, total), (L(now, "depositKept"), L(now, "outstanding")));
        Assert.False(B(now, "powerMissing"));
        Assert.Equal(JsonValueKind.Null, now.GetProperty("branches").ValueKind);
        Assert.Equal(new[] { ("Thuê nhà", 5_000_000L), ("Tiền điện", 400_000L), ("Sửa ống nước (P102)", 200_000L), ("Chổi", 30_000L), ("Internet", 30_000L) },
            Items(now));

        var items = A(now, "items");
        var shape = items.Select(x => (S(x, "source"), I(x, "id"), I(x, "roomId"), I(x, "branchId"), S(x, "kind"), S(x, "date"), B(x, "repeats"), S(x, "note"))).ToList();
        Assert.Equal(("expense", rent, null, 1, "rent", "2026-12-05", true, null), shape[0]);
        Assert.Equal(("power", null, null, 1, null, null, false, null), shape[1]);
        Assert.Equal(("repair", repair, room, 1, null, "2026-12-02", false, null), shape[2]);
        Assert.Equal(("expense", broom, null, 1, "other", "2026-12-10", false, "Chổi"), shape[3]);
        Assert.All(new[] { items[1], items[2] }, x => Assert.Equal(JsonValueKind.Null, x.GetProperty("version").ValueKind));
        Assert.True(items[0].GetProperty("version").GetUInt32() > 0);

        var series = A(now, "series");
        Assert.Equal(Enumerable.Range(1, 12).Select(n => $"2026-{n:00}"), series.Select(p => S(p, "month")));
        Assert.Equal((0L, 0L, 0L), Money(At(now, "2026-09")));
        Assert.Equal((0L, 5_000_000L, -5_000_000L), Money(At(now, "2026-10")));
        Assert.Equal((0L, 5_000_999L, -5_000_999L), Money(At(now, "2026-11")));
        Assert.Equal((0L, 5_660_000L, -5_660_000L), Money(At(now, Month)));
    }

    [Fact]
    public async Task A_repair_the_tenant_pays_is_a_cost_and_income_once_billed_and_paid()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        await Repair(c, room, 150_000, "2026-12-01", "2026-12-02", chargeTenant: true);
        Assert.Equal((0L, 150_000L, -150_000L), Money(await Get(c)));

        var total = L(await c.Bill(room, Month, 100, 10).Ok(HttpStatusCode.Created), "total");
        Assert.Equal(2_150_000, total);
        await c.PostAsJsonAsync($"/api/rooms/{room}/payments", new { tenantName = "An", amount = 2_000_000, paidOn = "2026-12-20", method = "cash" })
            .Ok(HttpStatusCode.Created);

        var now = await Get(c);
        Assert.Equal((2_000_000L, 150_000L, 1_850_000L), Money(now));
        Assert.Equal(150_000, L(now, "outstanding"));
    }

    [Fact]
    public async Task A_repair_counts_in_the_month_it_was_fixed_else_reported()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        await Repair(c, room, 100_000, "2026-10-20", title: "Khóa");
        await Repair(c, room, 70_000, "2026-10-20", "2026-11-03", title: "Đèn");
        await Repair(c, room, 0, "2026-10-20", title: "Không tốn");
        await Repair(c, room, 5_000, "2025-12-31", title: "Năm ngoái");

        var october = await Get(c, "2026-10", 1);
        Assert.Equal([("Khóa (P101)", 100_000L)], Items(october));
        Assert.Equal("2026-10-20", S(A(october, "items")[0], "date"));
        var november = await Get(c, "2026-11", 1);
        Assert.Equal([("Đèn (P101)", 70_000L)], Items(november));
        Assert.Equal("2026-11-03", S(A(november, "items")[0], "date"));
        Assert.Equal((100_000L, 70_000L), (L(At(november, "2026-10"), "spent"), L(At(november, "2026-11"), "spent")));
        Assert.Equal(5_000, L(At(november, "2025-12"), "spent"));
        Assert.Equal(170_000, A(await Get(c), "series").Sum(p => L(p, "spent")));
    }

    [Fact]
    public async Task Only_the_part_of_a_deposit_kept_for_damage_counts()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        var deposit = (await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 1_000_000, receivedOn = "2026-11-01" })
            .Ok(HttpStatusCode.OK)).GetProperty("id").GetInt32();
        Task<JsonElement> Settle(long damage) => c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle",
                new { depositId = deposit, amount = 1_000_000, refunded = 1_000_000 - damage, damage, settledOn = "2026-12-15", invoiceIds = Array.Empty<int>() })
            .Ok(HttpStatusCode.OK);
        Task<JsonElement> Reopen() => c.PostAsync($"/api/deposits/{deposit}/reopen", null).Ok(HttpStatusCode.OK);

        var held = await Get(c);
        Assert.Equal((0L, 0L, 0L), (L(held, "collected"), L(held, "depositKept"), L(held, "outstanding")));

        await Settle(0); // all of it handed back
        Assert.Equal(0, L(await Get(c), "collected"));
        await Reopen();

        await Settle(300_000);
        foreach (var branch in new int?[] { null, 1 })
        {
            var kept = await Get(c, branch: branch);
            Assert.Equal((300_000L, 0L, 300_000L), Money(kept));
            Assert.Equal(300_000, L(kept, "depositKept"));
            Assert.Equal(300_000, L(At(kept, Month), "collected"));
            Assert.Equal(0, L(At(kept, "2026-11"), "collected"));
        }
        Assert.Equal(300_000, L(A(await Get(c), "branches")[0], "collected"));
        // Another month shows it in the series only.
        var january = await Get(c, "2027-01");
        Assert.Equal((0L, 0L), (L(january, "depositKept"), L(january, "collected")));
        Assert.Equal(300_000, L(At(january, Month), "collected"));

        await Reopen();
        var reopened = await Get(c);
        Assert.Equal((0L, 0L), (L(reopened, "depositKept"), L(reopened, "collected")));
    }

    [Fact]
    public async Task Branches_come_in_order_and_a_shared_expense_counts_only_in_the_total()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var second = await NewBranch(c, "B");
        var empty = await NewBranch(c, "C");
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            db.OwnerId = 1;
            await db.Branches.Where(b => b.Id == second).ExecuteUpdateAsync(u => u.SetProperty(b => b.Position, -1));
        }
        await Spend(app, 100_000, "2026-12-01");
        await Spend(app, 200_000, "2026-12-01", "water", second);
        var shared = await Spend(app, 1_000_000, "2026-12-03", "wage", branch: null);
        await Spend(app, 7_000, "2026-11-03", "wage", branch: null);
        var room = await c.AddRoom();
        await c.Bill(room, Month, 100, 10).Ok(HttpStatusCode.Created);
        await c.PostAsJsonAsync($"/api/rooms/{room}/payments", new { tenantName = "An", amount = 500_000, paidOn = "2026-12-20", method = "cash" })
            .Ok(HttpStatusCode.Created);

        var all = await Get(c);
        Assert.Equal((500_000L, 1_300_000L, -800_000L), Money(all));
        Assert.Equal(1_500_000, L(all, "outstanding"));
        Assert.Equal((500_000L, 1_300_000L, -800_000L), Money(At(all, Month)));
        Assert.Equal(7_000, L(At(all, "2026-11"), "spent"));
        var item = Assert.Single(A(all, "items"));
        Assert.Equal((shared, null, "Lương", 1_000_000L), (I(item, "id"), I(item, "branchId"), S(item, "name"), L(item, "amount")));

        var branches = A(all, "branches");
        Assert.Equal([second, 1, empty], branches.Select(b => b.GetProperty("id").GetInt32()));
        Assert.Equal("B", S(branches[0], "name"));
        Assert.Equal((0L, 200_000L, -200_000L), Money(branches[0]));
        Assert.Equal((500_000L, 100_000L, 400_000L), Money(branches[1]));
        Assert.Equal((0L, 0L, 0L), Money(branches[2]));
        Assert.All(branches, b => Assert.False(B(b, "powerMissing")));

        var one = await Get(c, branch: 1);
        Assert.Equal((500_000L, 100_000L, 400_000L), Money(one));
        Assert.Equal([("Thuê nhà", 100_000L)], Items(one));
        Assert.Equal(0, L(At(one, "2026-11"), "spent"));
        var none = await Get(c, branch: empty);
        Assert.Equal((0L, 0L, 0L), Money(none));
        Assert.Empty(A(none, "items"));
        Assert.Equal(12, A(none, "series").Count);
    }

    private static async Task<int> TakeDeposit(HttpClient c, int room) =>
        (await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 1_000_000, receivedOn = "2026-11-01" }).Ok(HttpStatusCode.OK))
        .GetProperty("id").GetInt32();

    private static Task<JsonElement> Settle(HttpClient c, int room, int deposit, long damage, long refunded, params int[] invoiceIds) =>
        c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle",
            new { depositId = deposit, amount = 1_000_000, refunded, damage, settledOn = "2026-12-15", invoiceIds }).Ok(HttpStatusCode.OK);

    private static Task<JsonElement> Pay(HttpClient c, int room, long amount, string tenant = "An") =>
        c.PostAsJsonAsync($"/api/rooms/{room}/payments", new { tenantName = tenant, amount, paidOn = "2026-12-20", method = "cash" })
            .Ok(HttpStatusCode.Created);

    [Fact]
    public async Task Each_branch_gets_its_own_money_and_costs_only()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var second = await NewBranch(c, "B");
        await Price(c, 3_000, second);
        async Task Fill(int branch, string name, long rent, long paid, long damage, long power, long repair, long typed)
        {
            var room = await c.AddRoom(Api.Room(name, rent), branch);
            await c.Bill(room, Month, 100, 10).Ok(HttpStatusCode.Created);
            await Pay(c, room, paid);
            await Settle(c, room, await TakeDeposit(c, room), damage, 1_000_000 - damage);
            await PowerBill(c, power, branch);
            await Repair(c, room, repair, "2026-12-01");
            await Spend(app, typed, "2026-12-01", branch: branch);
        }
        await Fill(1, "P1", 2_000_000, 1_100_000, 300_000, 400_000, 50_000, 10_000);
        await Fill(second, "P2", 3_000_000, 2_200_000, 70_000, 600_000, 90_000, 20_000);

        foreach (var (branch, money, kept, owed, items) in new[]
                 {
                     (1, (1_400_000L, 460_000L, 940_000L), 300_000L, 900_000L,
                         new[] { ("Tiền điện", 400_000L), ("Sửa ống nước (P1)", 50_000L), ("Thuê nhà", 10_000L) }),
                     (second, (2_270_000L, 710_000L, 1_560_000L), 70_000L, 800_000L,
                         new[] { ("Tiền điện", 600_000L), ("Sửa ống nước (P2)", 90_000L), ("Thuê nhà", 20_000L) }),
                 })
        {
            var one = await Get(c, branch: branch);
            Assert.Equal(money, Money(one));
            Assert.Equal((kept, owed), (L(one, "depositKept"), L(one, "outstanding")));
            Assert.Equal(items, Items(one));
            Assert.Equal(money, Money(At(one, Month)));
        }

        var all = await Get(c);
        Assert.Equal((3_670_000L, 1_170_000L, 2_500_000L), Money(all));
        Assert.Equal((370_000L, 1_700_000L), (L(all, "depositKept"), L(all, "outstanding")));
        Assert.Equal([(1_400_000L, 460_000L, 940_000L), (2_270_000L, 710_000L, 1_560_000L)], A(all, "branches").Select(Money));
    }

    [Fact]
    public async Task A_deposit_that_pays_a_debt_counts_it_in_the_invoices_month()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 500_000));
        var invoice = (await c.Bill(room, "2026-11", 100, 10).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var deposit = await TakeDeposit(c, room);
        async Task<(long, long, long)> Of(string month)
        {
            var x = await Get(c, month, 1);
            Assert.Equal(L(x, "collected"), L(At(x, month), "collected"));
            return (L(x, "collected"), L(x, "depositKept"), L(x, "outstanding"));
        }
        Assert.Equal((0L, 0L, 500_000L), await Of("2026-11"));

        await Settle(c, room, deposit, 300_000, 200_000, invoice);
        Assert.Equal((500_000L, 0L, 0L), await Of("2026-11"));
        Assert.Equal((300_000L, 300_000L, 0L), await Of(Month));

        await c.PostAsync($"/api/deposits/{deposit}/reopen", null).Ok(HttpStatusCode.OK);
        Assert.Equal((0L, 0L, 500_000L), await Of("2026-11"));
        Assert.Equal((0L, 0L, 0L), await Of(Month));
    }

    [Fact]
    public async Task A_room_no_longer_in_use_keeps_its_money_and_repairs()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        await c.Bill(room, Month, 100, 10).Ok(HttpStatusCode.Created);
        await Pay(c, room, 500_000);
        await Repair(c, room, 80_000, "2026-12-01");
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            db.OwnerId = 1;
            Assert.Equal(1, await db.Rooms.Where(r => r.Id == room).ExecuteUpdateAsync(u => u.SetProperty(r => r.IsActive, false)));
        }

        var now = await Get(c, branch: 1);
        Assert.Equal((500_000L, 80_000L, 420_000L), Money(now));
        Assert.Equal([("Sửa ống nước (P101)", 80_000L)], Items(now));
        Assert.Equal((500_000L, 80_000L, 420_000L), Money(A(await Get(c), "branches")[0]));
    }

    [Fact]
    public async Task Repeating_ones_stop_at_until_and_never_reach_a_future_month()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Spend(app, 100, "2026-03-05", repeats: true, until: "2026-05-01");
        await Spend(app, 1_000, "2025-01-31", "internet", repeats: true);
        await Spend(app, 50, "2025-01-31", "water", repeats: true, until: "2026-02-01"); // over before the window

        var later = await Get(c, "2027-02");
        Assert.Equal(new long[] { 1_100, 1_100, 1_100, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 1_000, 0, 0 },
            A(later, "series").Select(p => L(p, "spent")));
        Assert.Equal("2026-03", S(A(later, "series")[0], "month"));
        Assert.Equal(0, L(later, "spent"));
        Assert.Empty(A(later, "items"));
    }

    [Fact]
    public async Task The_31st_falls_on_the_last_day_of_a_shorter_month()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Spend(app, 1_000, "2026-01-31", repeats: true);
        Assert.Equal("2026-02-28", S(A(await Get(c, "2026-02", 1), "items")[0], "date"));
        Assert.Equal("2026-04-30", S(A(await Get(c, "2026-04", 1), "items")[0], "date"));
        Assert.Equal("2026-01-31", S(A(await Get(c, "2026-01", 1), "items")[0], "date"));
    }

    [Fact]
    public async Task Reminds_of_a_power_bill_only_where_electricity_was_charged()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var second = await NewBranch(c, "B");
        await Price(c, 0, second);
        var free = await c.AddRoom(Api.Room("B1"), second);
        await c.Bill(free, Month, 200, 10).Ok(HttpStatusCode.Created); // used, but not charged for
        var idle = await c.AddRoom(Api.Room("P100", tenant: "Bình"));
        await c.Bill(idle, Month, 100, 12).Ok(HttpStatusCode.Created); // charged for, but none used
        Assert.False(B(await Get(c), "powerMissing"));

        var room = await c.AddRoom();
        await c.Bill(room, Month, 200, 10).Ok(HttpStatusCode.Created);
        var all = await Get(c);
        Assert.True(B(all, "powerMissing"));
        Assert.Equal([true, false], A(all, "branches").Select(b => B(b, "powerMissing")));
        Assert.True(B(await Get(c, branch: 1), "powerMissing"));
        Assert.False(B(await Get(c, branch: second), "powerMissing"));
        Assert.False(B(await Get(c, "2026-11"), "powerMissing"));
        Assert.False(B(all, "powerMissingBefore"));
        Assert.True(B(await Get(c, "2027-01"), "powerMissingBefore")); // the month after is compared with this one
        Assert.False(B(await Get(c, "2027-01", second), "powerMissingBefore"));

        await PowerBill(c, 0); // entered, even as nothing
        var entered = await Get(c, branch: 1);
        Assert.False(B(entered, "powerMissing"));
        Assert.Equal([("Tiền điện", 0L)], Items(entered));
        Assert.False(B(await Get(c), "powerMissing"));
        Assert.False(B(await Get(c, "2027-01"), "powerMissingBefore"));
    }

    [Fact]
    public async Task Each_owner_sees_their_own_money_only()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        await c.Bill(room, Month, 200, 10).Ok(HttpStatusCode.Created);
        await Spend(app, 100_000, "2026-12-01", repeats: true);
        await Spend(app, 1_000_000, "2026-12-01", "wage", branch: null);
        await Repair(c, room, 100_000, "2026-12-01");
        await PowerBill(c, 400_000);
        var (b, _, branchB) = await app.SecondOwnerAsync();

        var theirs = await Get(b);
        Assert.Equal((0L, 0L, 0L), Money(theirs));
        Assert.Equal(0, L(theirs, "outstanding"));
        Assert.False(B(theirs, "powerMissing"));
        Assert.Empty(A(theirs, "items"));
        Assert.Equal([branchB], A(theirs, "branches").Select(x => x.GetProperty("id").GetInt32()));
        Assert.All(A(theirs, "series"), p => Assert.Equal((0L, 0L, 0L), Money(p)));
        Assert.Equal("Không tìm thấy chi nhánh.", await b.GetAsync($"/api/cashflow?month={Month}&branchId=1").ErrorOf(HttpStatusCode.NotFound));
    }

    [Theory]
    [InlineData("", HttpStatusCode.BadRequest)]
    [InlineData("?month=2026-13", HttpStatusCode.BadRequest)]
    [InlineData("?month=12-2026", HttpStatusCode.BadRequest)]
    [InlineData("?month=2026-12&branchId=999", HttpStatusCode.NotFound)]
    public async Task Refuses_a_bad_month_and_an_unknown_branch(string query, HttpStatusCode code)
    {
        var (app, c) = await Start();
        await using var _ = app;
        await c.GetAsync("/api/cashflow" + query).ErrorOf(code);
    }

    private sealed class Commands : ILoggerProvider, ILogger
    {
        public int Count;
        public ILogger CreateLogger(string category) => category == "Microsoft.EntityFrameworkCore.Database.Command" ? this : Microsoft.Extensions.Logging.Abstractions.NullLogger.Instance;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => level >= LogLevel.Information;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? e, Func<TState, Exception?, string> format) =>
            Interlocked.Increment(ref Count);
        public void Dispose() { }
    }

    [Fact]
    public async Task Takes_the_same_number_of_commands_however_much_there_is()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var commands = new Commands();
        await using var host = app.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(commands)));
        var counted = host.CreateClient();
        await counted.PostAsJsonAsync("/api/auth/login", new { username = "chutro", password = "matkhau-123" }).Ok(HttpStatusCode.NoContent);

        async Task<(int All, int One)> Measure()
        {
            commands.Count = 0;
            await Get(counted);
            var all = commands.Count;
            commands.Count = 0;
            await Get(counted, branch: 1);
            return (all, commands.Count);
        }

        async Task Fill(string name, int branch)
        {
            var room = await c.AddRoom(Api.Room(name, tenant: name), branch);
            await c.Bill(room, Month, 200, 10).Ok(HttpStatusCode.Created);
            await Repair(c, room, 1_000, "2026-12-01");
            await Repair(c, room, 1_000, "2026-10-01");
            await Spend(app, 1_000, "2026-12-01", branch: branch, repeats: true);
            await Spend(app, 1_000, "2026-12-01", branch: null);
        }

        await Fill("P1", 1);
        var few = await Measure();
        for (var n = 2; n <= 4; n++)
        {
            var branch = await NewBranch(c, $"Nhà {n}");
            await Price(c, 3_000, branch);
            await Fill($"P{n}", branch);
            await PowerBill(c, 1_000, branch);
            await Fill($"Q{n}", 1);
        }
        Assert.True(few.All > 0 && few.One > 0);
        Assert.Equal(few, await Measure());
    }

    [Fact]
    public async Task The_only_branch_left_carries_the_shared_expenses()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var two = await NewBranch(c, "Nhà 2");
        await Spend(app, 6_000, "2026-11-25", "wage", null, repeats: true);
        Assert.Equal(0, Money(await Get(c, branch: 1)).Spent);
        await c.DeleteAsync($"/api/branches/{two}").Ok(HttpStatusCode.NoContent);
        var one = await Get(c, branch: 1);
        Assert.Equal((0, 6_000, -6_000), Money(one));
        Assert.Equal([("Lương", 6_000L)], Items(one));
        Assert.Null(I(Assert.Single(A(one, "items")), "branchId")); // still shared, should a second branch come back
        Assert.Equal(6_000, L(At(one, "2026-11"), "spent"));
    }
}
