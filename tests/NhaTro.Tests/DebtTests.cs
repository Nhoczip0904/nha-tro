using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;
using static NhaTro.Tests.PaymentTests;

namespace NhaTro.Tests;

public class DebtTests
{
    private static async Task<List<JsonElement>> Debts(HttpClient c, string query = "") =>
        (await c.GetAsync("/api/debts" + query).Ok(HttpStatusCode.OK)).EnumerateArray().ToList();

    private static string Line(JsonElement d) => $"{d.GetProperty("roomName").GetString()}|{d.GetProperty("tenantName").GetString()}|{d.GetProperty("total").GetInt64()}|"
        + string.Join(",", d.GetProperty("months").EnumerateArray().Select(m => $"{m.GetProperty("month").GetString()}={m.GetProperty("owed").GetInt64()}"));

    private static string[] OldDebt(JsonElement invoice) => invoice.GetProperty("oldDebt").EnumerateArray()
        .Select(m => $"{m.GetProperty("month").GetString()}={m.GetProperty("owed").GetInt64()}").ToArray();

    [Fact]
    public async Task One_row_per_room_and_name_oldest_month_first_then_largest_total()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var a = await c.AddRoom(Api.Room("A", rent: 1_000_000, phone: "0901000000"));
        var b = await c.AddRoom(Api.Room("B", rent: 2_000_000, phone: "0902000000"));
        var d = await c.AddRoom(Api.Room("D", rent: 3_000_000, phone: "0903000000"));
        var free = await c.AddRoom(Api.Room("Free", rent: 0));
        var first = await Invoice(c, a, "2026-10");
        await Invoice(c, a, "2026-11");
        await Invoice(c, b, "2026-11");
        await Invoice(c, d, "2026-11");
        await Invoice(c, free, "2026-09"); // nothing owed
        await Collect(c, a, 400_000).Ok(HttpStatusCode.Created);

        var debts = await Debts(c);
        Assert.Equal(["A|An|1600000|2026-10=600000,2026-11=1000000", "D|An|3000000|2026-11=3000000", "B|An|2000000|2026-11=2000000"], debts.Select(Line));
        Assert.Equal((a, 1, "0901000000"), (debts[0].GetProperty("roomId").GetInt32(), debts[0].GetProperty("branchId").GetInt32(), debts[0].GetProperty("phone").GetString()));
        Assert.Equal(first, debts[0].GetProperty("months")[0].GetProperty("invoiceId").GetInt32());
        foreach (var row in debts)
            Assert.Equal(["roomId", "roomName", "branchId", "tenantName", "tenantId", "phone", "total", "months", "partlyPaid"], row.EnumerateObject().Select(p => p.Name));

        await c.PostAsync($"/api/invoices/{first}/pay", null).Ok(HttpStatusCode.OK);
        Assert.Equal("A|An|1000000|2026-11=1000000", Line((await Debts(c)).Single(x => x.GetProperty("roomId").GetInt32() == a && x.GetProperty("total").GetInt64() == 1_000_000)));
    }

    [Fact]
    public async Task Two_names_in_one_room_owe_apart_and_old_debt_never_crosses()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000, phone: "0901000000"));
        await Invoice(c, room, "2026-10");
        var tenant = (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK))[0].GetProperty("id").GetInt32();
        await c.PutAsJsonAsync($"/api/tenants/{tenant}", Api.Tenant("An", "0901000000")).Ok(HttpStatusCode.OK); // leaves
        await c.AddTenant(Api.Tenant("Bình", "0905000000", "001099000001", roomId: room));
        var nov = await Invoice(c, room, "2026-11");
        var dec = await Invoice(c, room, "2026-12");

        var debts = await Debts(c);
        Assert.Equal(["P101|An|1000000|2026-10=1000000", "P101|Bình|2000000|2026-11=1000000,2026-12=1000000"], debts.Select(Line));
        // Each debt carries its own person's phone, gone or not; the ID number never appears.
        Assert.Equal(["0901000000", "0905000000"], debts.Select(x => x.GetProperty("phone").GetString()));
        var body = await c.GetStringAsync("/api/debts") + await c.GetStringAsync("/api/invoices?month=2026-12");
        Assert.DoesNotContain("001099000001", body);

        Assert.Empty(OldDebt(await Get(c, "2026-11", nov))); // An's debt is not Bình's
        Assert.Equal(["2026-11=1000000"], OldDebt(await Get(c, "2026-12", dec)));
        await Collect(c, room, 300_000, "Bình").Ok(HttpStatusCode.Created);
        Assert.Equal(["2026-11=700000"], OldDebt(await Get(c, "2026-12", dec)));
        Assert.Empty(OldDebt(await Get(c, "2026-11", nov))); // later months are not old debt
    }

    [Fact]
    public async Task Old_debt_counts_a_closing_invoice_of_the_same_month_and_the_history_carries_it()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000, e: 100, w: 10));
        await InvoicePeriodTests.InsertClosing(app, room, "2026-12-15", 500_000, 100, 10);
        await Invoice(c, room, "2026-12");
        var h = await c.GetAsync($"/api/rooms/{room}/history?year=2026").Ok(HttpStatusCode.OK);
        var invoices = h.GetProperty("invoices").EnumerateArray().OrderBy(i => i.GetProperty("id").GetInt32()).ToList();
        Assert.Empty(OldDebt(invoices[0]));
        Assert.Equal(["2026-12=500000"], OldDebt(invoices[1]));
    }

    [Fact]
    public async Task Branch_filter_keeps_only_that_branchs_rooms()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var two = (await c.PostAsJsonAsync("/api/branches", new { name = "B" }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        await Invoice(c, await c.AddRoom(Api.Room("101", rent: 1_000)), "2026-12");
        await Invoice(c, await c.AddRoom(Api.Room("201", rent: 2_000), two), "2026-12");
        Assert.Equal(["201", "101"], (await Debts(c)).Select(d => d.GetProperty("roomName").GetString()));
        Assert.Equal(["201"], (await Debts(c, $"?branchId={two}")).Select(d => d.GetProperty("roomName").GetString()));
        Assert.Empty(await Debts(c, "?branchId=999"));
    }

    [Fact]
    public async Task Stats_and_branch_cards_split_a_partly_paid_invoice()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        await Invoice(c, room, "2026-12");
        await Collect(c, room, 400_000).Ok(HttpStatusCode.Created);

        var s = await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal((1_000_000L, 400_000L, 600_000L), (s.GetProperty("due").GetInt64(), s.GetProperty("collected").GetInt64(), s.GetProperty("outstanding").GetInt64()));
        var part = s.GetProperty("series").EnumerateArray().Last().GetProperty("branches")[0];
        Assert.Equal((400_000L, 600_000L), (part.GetProperty("collected").GetInt64(), part.GetProperty("outstanding").GetInt64()));
        var card = (await c.GetAsync("/api/stats/branches?month=2026-12").Ok(HttpStatusCode.OK))[0];
        Assert.Equal((400_000L, 600_000L), (card.GetProperty("paid").GetInt64(), card.GetProperty("owed").GetInt64()));
    }

    [Fact]
    public async Task Command_count_does_not_grow_with_rooms_and_months()
    {
        var (app, c) = await Start();
        await using var _ = app;
        using var counter = new SqlCounter(new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!);

        async Task Seed(int from, int to)
        {
            for (var i = from; i < to; i++)
            {
                var room = await c.AddRoom(Api.Room($"A{i}", rent: 1_000));
                await Invoice(c, room, "2026-11");
                await Invoice(c, room, "2026-12");
                await Collect(c, room, 1_500).Ok(HttpStatusCode.Created);
            }
        }
        async Task<(int, int)> Count()
        {
            counter.Count = 0;
            await Debts(c);
            var debts = counter.Count;
            counter.Count = 0;
            await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK);
            return (debts, counter.Count);
        }

        await Seed(0, 2);
        var small = await Count();
        await Seed(2, 10);
        Assert.Equal(2, small.Item1); // the sign-in check reads the account, then the debts
        Assert.Equal(small, await Count());
    }
}
