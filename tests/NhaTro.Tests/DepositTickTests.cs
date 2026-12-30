using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;
using static NhaTro.Tests.PaymentTests;

namespace NhaTro.Tests;

/// <summary>The owner ticks which debts a deposit pays.</summary>
public class DepositTickTests
{
    private static string Ago(int days) => DateTime.Now.AddDays(-days).ToString("yyyy-MM-dd");
    private static string M(int monthsAgo) => DateTime.Now.AddMonths(-monthsAgo).ToString("yyyy-MM");

    private static async Task<int> Room(HttpClient c, string name = "P101") => await c.AddRoom(Api.Room(name, rent: 1_000_000, tenant: null));

    private static async Task<int> Person(HttpClient c, string name, int room, string? movedOn = null) =>
        (await c.AddTenant(Api.Tenant(name, roomId: room, movedOn: movedOn))).GetProperty("id").GetInt32();

    private static Task<JsonElement> Leave(HttpClient c, int id, string name, string movedOn) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = (int?)null, movedOn }).Ok(HttpStatusCode.OK);

    private static Task<JsonElement> Return(HttpClient c, int id, string name, int room, string movedOn) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = room, movedOn, isMain = true }).Ok(HttpStatusCode.OK);

    private static Task<JsonElement> Take(HttpClient c, int room, long amount = 10_000_000) =>
        c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount, receivedOn = Ago(150) }).Ok(HttpStatusCode.OK);

    private static async Task<HttpResponseMessage> Settle(HttpClient c, int room, int[]? invoiceIds, long damage = 0)
    {
        var (depositId, amount) = await DepositTests.Shown(c, room);
        var refunded = await DepositTests.Refund(c, room, amount, damage, invoiceIds ?? []);
        return await c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle", new { depositId, amount, refunded, damage, settledOn = Today, invoiceIds });
    }

    private static async Task<(long Debt, long Damage, long Refunded)> Parts(Task<HttpResponseMessage> t)
    {
        var d = await t.Ok(HttpStatusCode.OK);
        return (d.GetProperty("debtPart").GetInt64(), d.GetProperty("damagePart").GetInt64(), d.GetProperty("refunded").GetInt64());
    }

    /// <summary>"invoiceId:tenantName:own", as listed.</summary>
    private static async Task<string[]> List(HttpClient c, int room) => (await DepositTests.Listed(c, room))
        .Select(x => $"{x.GetProperty("invoiceId").GetInt32()}:{x.GetProperty("tenantName").GetString()}:{x.GetProperty("own").GetBoolean()}").ToArray();

    private static async Task Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await new NpgsqlCommand(sql, conn).ExecuteNonQueryAsync();
    }

    [Fact]
    public async Task Another_persons_debt_is_paid_only_when_ticked()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var before = await Person(c, "Bình", room, Ago(200));
        var theirs = await Invoice(c, room, M(3));
        await Leave(c, before, "Bình", Ago(70));
        var holder = await Person(c, "An", room, Ago(65));
        await Take(c, room);
        var mine = await Invoice(c, room, M(1));

        var listed = await DepositTests.Listed(c, room);
        Assert.Equal(["invoiceId", "month", "tenantName", "tenantId", "owed", "own"], listed[0].EnumerateObject().Select(p => p.Name));
        Assert.Equal((M(3), before, 1_000_000L), (listed[0].GetProperty("month").GetString(), listed[0].GetProperty("tenantId").GetInt32(), listed[0].GetProperty("owed").GetInt64()));
        Assert.Equal(holder, listed[1].GetProperty("tenantId").GetInt32());
        Assert.Equal([$"{theirs}:Bình:False", $"{mine}:An:True"], await List(c, room));

        var d = await Settle(c, room, [mine]).Ok(HttpStatusCode.OK);
        Assert.Equal(1_000_000, d.GetProperty("debtPart").GetInt64());
        Assert.Equal(0, (await Get(c, M(3), theirs)).GetProperty("paid").GetInt64());

        // Undone, then ticked: now it is paid, and undoing gives everything back again.
        var id = d.GetProperty("id").GetInt32();
        await c.PostAsync($"/api/deposits/{id}/reopen", null).Ok(HttpStatusCode.OK);
        Assert.Equal((2_000_000L, 100L, 7_999_900L), await Parts(Settle(c, room, [mine, theirs], 100)));
        await c.PostAsync($"/api/deposits/{id}/reopen", null).Ok(HttpStatusCode.OK);
        Assert.Equal([$"{theirs}:Bình:False", $"{mine}:An:True"], await List(c, room));
        await AssertBooks(app);
    }

    [Fact]
    public async Task Nothing_ticked_refunds_all_but_the_damage_and_ticked_ones_are_paid_oldest_first()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        await Person(c, "An", room, Ago(200));
        var first = await Invoice(c, room, M(2));
        var second = await Invoice(c, room, M(1));
        await Take(c, room, 1_500_000);
        var d = await Settle(c, room, [], 200_000).Ok(HttpStatusCode.OK);
        Assert.Equal((0L, 1_300_000L), (d.GetProperty("debtPart").GetInt64(), d.GetProperty("refunded").GetInt64()));
        await c.PostAsync($"/api/deposits/{d.GetProperty("id").GetInt32()}/reopen", null).Ok(HttpStatusCode.OK);

        Assert.Equal((1_300_000L, 200_000L, 0L), await Parts(Settle(c, room, [second, first, second], 200_000))); // twice listed, once paid
        Assert.Equal((1_000_000L, 300_000L), ((await Get(c, M(2), first)).GetProperty("paid").GetInt64(), (await Get(c, M(1), second)).GetProperty("paid").GetInt64()));
        await AssertBooks(app);
    }

    [Fact]
    public async Task A_missing_list_is_400_and_an_id_that_cannot_be_paid_is_409_with_nothing_saved()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        await Person(c, "An", room, Ago(200));
        var paid = await Invoice(c, room, M(2));
        var mine = await Invoice(c, room, M(1));
        await Collect(c, room, 1_000_000).Ok(HttpStatusCode.Created);
        var other = await Room(c, "P2");
        await Person(c, "Chi", other, Ago(200));
        var elsewhere = await Invoice(c, other, M(1));
        await c.GetAsync($"/api/rooms/{room}/deposit/debts").ErrorOf(HttpStatusCode.Conflict);
        await c.GetAsync("/api/rooms/999/deposit/debts").ErrorOf(HttpStatusCode.NotFound);
        await Take(c, room);

        await Settle(c, room, null).ErrorOf(HttpStatusCode.BadRequest);
        foreach (var bad in new[] { new[] { mine, paid }, new[] { mine, elsewhere }, new[] { mine, 999 } })
            Assert.Equal("Dữ liệu vừa thay đổi. Hãy thử lại.", await Settle(c, room, bad).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal([$"{mine}:An:True"], await List(c, room));
        await AssertBooks(app);
    }

    [Fact]
    public async Task The_form_must_name_the_deposit_and_amount_it_showed()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var an = await Person(c, "An", room, Ago(200));
        var taken = await Take(c, room, 3_000_000);
        var id = taken.GetProperty("id").GetInt32();
        Assert.Equal(an, taken.GetProperty("tenantId").GetInt32());
        Task<HttpResponseMessage> Send(object body) => c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle", body);
        int[] none = [];
        await Send(new { depositId = id, amount = 3_000_000, damage = 0, settledOn = Today, invoiceIds = none }).ErrorOf(HttpStatusCode.BadRequest); // no refund
        await Send(new { amount = 3_000_000, refunded = 3_000_000, damage = 0, settledOn = Today, invoiceIds = none }).ErrorOf(HttpStatusCode.BadRequest);
        await Send(new { depositId = id, refunded = 3_000_000, damage = 0, settledOn = Today, invoiceIds = none }).ErrorOf(HttpStatusCode.BadRequest);
        foreach (var (depositId, amount) in new[] { (id + 1, 3_000_000), (id, 2_000_000) })
            Assert.Equal("Dữ liệu vừa thay đổi. Hãy thử lại.",
                await Send(new { depositId, amount, refunded = 3_000_000, damage = 0, settledOn = Today, invoiceIds = none }).ErrorOf(HttpStatusCode.Conflict));
        var settled = await Send(new { depositId = id, amount = 3_000_000, refunded = 3_000_000, damage = 0, settledOn = Today, invoiceIds = none }).Ok(HttpStatusCode.OK);
        Assert.Equal(an, settled.GetProperty("tenantId").GetInt32());
        await c.DeleteAsync($"/api/tenants/{an}").Ok(HttpStatusCode.NoContent);
        var all = await c.GetAsync($"/api/rooms/{room}/deposits").Ok(HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, all[0].GetProperty("tenantId").ValueKind);
    }

    private const string Moved = "Số tiền vừa thay đổi. Hãy xem lại rồi tất toán.";

    [Fact]
    public async Task A_collection_between_looking_and_settling_is_refused()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        await Person(c, "An", room, Ago(200));
        var id = await Invoice(c, room, M(1));
        await Take(c, room, 3_000_000);
        var (depositId, amount) = await DepositTests.Shown(c, room);
        await Collect(c, room, 400_000).Ok(HttpStatusCode.Created);
        var body = new { depositId, amount, refunded = 2_000_000, damage = 0, settledOn = Today, invoiceIds = new[] { id } };
        Assert.Equal(Moved, await c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle", body).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(400_000, (await Get(c, M(1), id)).GetProperty("paid").GetInt64());
        Assert.Equal((depositId, amount), await DepositTests.Shown(c, room));
    }

    [Fact]
    public async Task A_repair_joining_the_closing_bill_in_between_is_refused()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        await Person(c, "An", room, Ago(200));
        await Invoice(c, room, M(1));
        await Take(c, room);
        var (depositId, amount) = await DepositTests.Shown(c, room);
        var deposit = new { depositId, amount, refunded = amount - DepositTests.ClosingTotal, damage = 0, invoiceIds = Array.Empty<int>(), includeClosing = true };
        await c.PostAsJsonAsync("/api/incidents", new { roomId = room, title = "Vòi", cost = 50_000, reportedOn = Today }).Ok(HttpStatusCode.Created);
        var move = c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = Today, bill = new { newElectric = 100, newWater = 10 }, deposit });
        Assert.Equal(Moved, await move.ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal("An", (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK))[0].GetProperty("tenantName").GetString());
        Assert.Empty((await c.GetAsync($"/api/invoices?month={M(0)}").Ok(HttpStatusCode.OK)).GetProperty("invoices").EnumerateArray()); // no closing bill left behind
    }

    [Fact]
    public async Task A_debt_says_whether_any_of_it_was_already_paid()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        await Person(c, "An", room, Ago(200));
        await Invoice(c, room, M(2));
        await Invoice(c, room, M(1));
        async Task<bool> Partly() => (await c.GetAsync("/api/debts").Ok(HttpStatusCode.OK))[0].GetProperty("partlyPaid").GetBoolean();
        Assert.False(await Partly());
        await Collect(c, room, 1).Ok(HttpStatusCode.Created);
        Assert.True(await Partly());
        await Collect(c, room, 999_999).Ok(HttpStatusCode.Created); // the older month is done: what is left is untouched
        Assert.False(await Partly());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_move_out_says_whether_the_closing_invoice_is_paid_too(bool include)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var an = await Person(c, "An", room, Ago(200));
        var old = await Invoice(c, room, M(1));
        await Take(c, room);
        var bill = new { newElectric = 100, newWater = 10 };
        var (depositId, amount) = await DepositTests.Shown(c, room);
        var refunded = amount - 1_000_000 - (include ? DepositTests.ClosingTotal : 0);
        Task<HttpResponseMessage> ByRoom(object deposit) => c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = Today, bill, deposit });
        Task<HttpResponseMessage> ByPerson(object deposit) => c.PutAsJsonAsync($"/api/tenants/{an}", new { name = "An", roomId = (int?)null, movedOn = Today, bill, deposit });
        foreach (var move in new[] { ByRoom, ByPerson })
        {
            await move(new { depositId, amount, refunded, damage = 0, includeClosing = include }).ErrorOf(HttpStatusCode.BadRequest);
            await move(new { depositId, amount, refunded, damage = 0, invoiceIds = new[] { old } }).ErrorOf(HttpStatusCode.BadRequest);
            await move(new { amount, refunded, damage = 0, invoiceIds = new[] { old }, includeClosing = include }).ErrorOf(HttpStatusCode.BadRequest);
            await move(new { depositId, refunded, damage = 0, invoiceIds = new[] { old }, includeClosing = include }).ErrorOf(HttpStatusCode.BadRequest);
            await move(new { depositId, amount, refunded, damage = 0, invoiceIds = new[] { 999 }, includeClosing = include }).ErrorOf(HttpStatusCode.Conflict);
            await move(new { depositId, amount = amount - 1, refunded, damage = 0, invoiceIds = new[] { old }, includeClosing = include }).ErrorOf(HttpStatusCode.Conflict);
        }
        Func<object, Task<HttpResponseMessage>> one = include ? ByRoom : ByPerson;
        var res = await one(new { depositId, amount, refunded, damage = 0, invoiceIds = new[] { old }, includeClosing = include }).Ok(HttpStatusCode.OK);
        var closing = await Get(c, M(0), res.GetProperty("closingInvoiceId").GetInt32());
        var total = closing.GetProperty("total").GetInt64();
        Assert.Equal(1_000_000 + (include ? total : 0), res.GetProperty("deposit").GetProperty("debtPart").GetInt64());
        Assert.Equal(include ? total : 0, closing.GetProperty("paid").GetInt64());
        await AssertBooks(app);
    }

    [Fact]
    public async Task A_holder_who_left_and_came_back_owns_all_of_their_invoices()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var an = await Person(c, "An", room, Ago(200));
        var a = await Invoice(c, room, M(3));
        await Leave(c, an, "An", Ago(70));
        await Return(c, an, "An", room, Ago(40));
        await Take(c, room);
        var b = await Invoice(c, room, M(1));
        Assert.Equal([$"{a}:An:True", $"{b}:An:True"], await List(c, room));
    }

    [Fact]
    public async Task Another_person_of_the_same_name_is_not_own()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var before = await Person(c, "An", room, Ago(200));
        var a = await Invoice(c, room, M(3));
        await Leave(c, before, "An", Ago(70));
        await Person(c, "An", room, Ago(65));
        await Take(c, room);
        var b = await Invoice(c, room, M(1));
        Assert.Equal([$"{a}:An:False", $"{b}:An:True"], await List(c, room));
        // With no person on the bills, two of the name leave it in doubt.
        await Sql(app, "UPDATE invoices SET \"TenantId\" = NULL");
        Assert.Equal([$"{a}:An:False", $"{b}:An:False"], await List(c, room));
    }

    [Theory]
    [InlineData(false)] // none on the bill
    [InlineData(true)]  // the holder's record is deleted: none anywhere
    public async Task Without_a_recorded_person_a_name_nobody_else_had_is_own(bool deleted)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var before = await Person(c, "Bình", room, Ago(200));
        var a = await Invoice(c, room, M(3));
        await Leave(c, before, "Bình", Ago(70));
        var an = await Person(c, "An", room, Ago(65));
        await Take(c, room);
        var b = await Invoice(c, room, M(1));
        if (deleted) await c.DeleteAsync($"/api/tenants/{an}").Ok(HttpStatusCode.NoContent);
        else await Sql(app, "UPDATE invoices SET \"TenantId\" = NULL");
        Assert.Equal([$"{a}:Bình:False", $"{b}:An:True"], await List(c, room));
    }
}
