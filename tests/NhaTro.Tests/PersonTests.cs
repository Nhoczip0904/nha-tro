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

/// <summary>Each invoice knows whose it is: debts and names follow the person, not the name.</summary>
public class PersonTests
{
    private static string Ago(int days) => DateTime.Now.AddDays(-days).ToString("yyyy-MM-dd");
    private static string M(int monthsAgo) => DateTime.Now.AddMonths(-monthsAgo).ToString("yyyy-MM");

    private static async Task<int> Person(HttpClient c, string name, int room, string? movedOn = null, bool? isMain = null) =>
        (await c.AddTenant(Api.Tenant(name, roomId: room, movedOn: movedOn, isMain: isMain))).GetProperty("id").GetInt32();

    private static Task<HttpResponseMessage> MakeMain(HttpClient c, int id, string name, int room) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = room, isMain = true });

    private static Task<HttpResponseMessage> Rename(HttpClient c, int id, string name, int room) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = room });

    private static Task<HttpResponseMessage> Leave(HttpClient c, int id, string name, string movedOn, object? deposit = null) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = (int?)null, movedOn, deposit });

    private static async Task<int> Room(HttpClient c, string name = "P101") => await c.AddRoom(Api.Room(name, rent: 1_000_000, tenant: null));

    private static async Task<JsonElement> Bill(HttpClient c, int room, string month) =>
        await c.Bill(room, month, 100, 10).Ok(HttpStatusCode.Created);

    private static int Id(JsonElement e) => e.GetProperty("id").GetInt32();
    private static long Total(JsonElement e) => e.GetProperty("total").GetInt64();
    private static int? TenantId(JsonElement e) => e.GetProperty("tenantId") is { ValueKind: JsonValueKind.Number } v ? v.GetInt32() : null;

    private static async Task<int> Take(HttpClient c, int room, string receivedOn, long amount = 50_000_000) =>
        Id(await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount, receivedOn }).Ok(HttpStatusCode.OK));

    private static async Task<HttpResponseMessage> Settle(HttpClient c, int room)
    {
        var (depositId, amount) = await DepositTests.Shown(c, room);
        var invoiceIds = await DepositTests.Own(c, room);
        var refunded = await DepositTests.Refund(c, room, amount, 0, invoiceIds);
        return await c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle",
            new { depositId, amount, refunded, damage = 0, settledOn = Today, invoiceIds });
    }

    private static async Task<long> Settled(HttpClient c, int room) =>
        (await Settle(c, room).Ok(HttpStatusCode.OK)).GetProperty("debtPart").GetInt64();

    private static async Task<List<JsonElement>> Debts(HttpClient c) =>
        (await c.GetAsync("/api/debts").Ok(HttpStatusCode.OK)).EnumerateArray().ToList();

    /// <summary>"name#tenantId=total", sorted.</summary>
    private static async Task<string[]> Owing(HttpClient c) => (await Debts(c))
        .Select(d => $"{d.GetProperty("tenantName").GetString()}#{TenantId(d)}={d.GetProperty("total").GetInt64()}").Order(StringComparer.Ordinal).ToArray();

    private static string[] Rows(params (string Name, int? Id, long Total)[] rows) =>
        rows.Select(r => $"{r.Name}#{r.Id}={r.Total}").Order(StringComparer.Ordinal).ToArray();

    private static async Task Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await new NpgsqlCommand(sql, conn).ExecuteNonQueryAsync();
    }

    [Fact]
    public async Task Every_way_of_making_an_invoice_records_whose_it_is()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var a = await Room(c, "A");
        var an = await Person(c, "An", a, Ago(100));
        var made = await Bill(c, a, M(2));
        Assert.Equal(an, TenantId(made));
        var closed = await c.PostAsJsonAsync($"/api/rooms/{a}/move-out", new { movedOn = Ago(0), bill = new { newElectric = 100, newWater = 10 } });
        // The month before the move-out month must be billed first.
        Assert.Equal(HttpStatusCode.Conflict, closed.StatusCode);
        await Bill(c, a, M(1));
        var res = await c.PostAsJsonAsync($"/api/rooms/{a}/move-out", new { movedOn = Ago(0), bill = new { newElectric = 100, newWater = 10 } }).Ok(HttpStatusCode.OK);
        Assert.Equal(an, TenantId(await Get(c, M(0), res.GetProperty("closingInvoiceId").GetInt32())));

        var b = await Room(c, "B");
        var chi = await Person(c, "Chi", b, Ago(100));
        await Bill(c, b, M(1));
        var left = await c.PutAsJsonAsync($"/api/tenants/{chi}", new { name = "Chi", roomId = (int?)null, bill = new { newElectric = 100, newWater = 10 } }).Ok(HttpStatusCode.OK);
        Assert.Equal(chi, TenantId(await Get(c, M(0), left.GetProperty("closingInvoiceId").GetInt32())));

        var d = await Room(c, "D");
        var dung = await Person(c, "Dũng", d, Ago(100));
        var row = new { roomId = d, oldElectric = 100, oldWater = 10, newElectric = 100, newWater = 10, fees = Array.Empty<object>(), total = 1_000_000 };
        await c.PostAsJsonAsync("/api/invoices/import", new { month = M(0), rows = new[] { row } }).Ok(HttpStatusCode.Created);
        var imported = (await c.GetAsync($"/api/invoices?month={M(0)}").Ok(HttpStatusCode.OK)).GetProperty("invoices").EnumerateArray()
            .Single(i => i.GetProperty("roomId").GetInt32() == d);
        Assert.Equal(dung, TenantId(imported));
    }

    [Fact]
    public async Task Upgrade_fills_in_the_person_only_when_exactly_one_fits_and_changes_nothing_else()
    {
        await using var app = await TestApp.StartAsync();
        _ = app.Services;
        await using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("DepositState");
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO rooms ("Name", "Floor", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive", "BranchId")
            VALUES ('A', 1, 1000, 0, 0, true, 1);
            INSERT INTO tenants ("Id", "Name", "RoomId", "IsMain") OVERRIDING SYSTEM VALUE VALUES
                (101, 'An', NULL, false), (102, 'An', NULL, false), (103, 'Chi', NULL, false), (104, 'Dũng', NULL, false), (105, 'Dũng', NULL, false), (106, 'Em', NULL, false);
            INSERT INTO stays ("RoomId", "TenantId", "TenantName", "MovedIn", "MovedOut", "IsOpen")
            SELECT r."Id", v.t, v.n, v.i::date, v.o::date, false FROM rooms r, (VALUES
                (101, 'An', '2025-01-01', '2025-03-31'), (102, 'An', '2025-04-01', '2025-08-31'), (103, 'Chi', NULL, NULL),
                (104, 'Dũng', '2025-01-01', '2025-12-31'), (105, 'Dũng', '2025-06-01', '2025-12-31'),
                (106, 'Em', '2025-09-10', '2025-09-20'), (106, 'Em', '2025-10-01', '2025-10-31'), (NULL::int, 'Gia', '2025-01-01', '2025-12-31')) AS v(t, n, i, o);
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total", "Paid", "PaidAt", "Closing")
            SELECT r."Id", v.m::date, v.n, 1000, 0, 0, 0, 0, 0, 0, 1000, v.p, v.at::timestamptz, false FROM rooms r, (VALUES
                ('2025-02-01', 'An', 1000, '2025-02-05 00:00+00'), ('2025-05-01', 'An', 400, NULL), ('2025-03-01', 'Chi', 0, NULL),
                ('2025-07-01', 'Dũng', 0, NULL), ('2025-09-01', 'Em', 0, NULL), ('2025-11-01', 'Gia', 0, NULL), ('2025-12-01', 'Không ai', 0, NULL)) AS v(m, n, p, at);
            """);
        const string Rows = """
            SELECT string_agg(concat_ws('|', "Month", "TenantName", "Total", "Paid", "PaidAt"), ';' ORDER BY "Month") AS "Value" FROM invoices
            """;
        var before = await db.Database.SqlQueryRaw<string>(Rows).SingleAsync();

        await migrator.MigrateAsync();

        Assert.Equal(before, await db.Database.SqlQueryRaw<string>(Rows).SingleAsync());
        // By month: An (1st), Chi, An (2nd), two Dũng at once, Em's two stays, Gia's record is gone, no stay at all.
        Assert.Equal("101,103,102,-,106,-,-", await db.Database.SqlQueryRaw<string>(
            """SELECT string_agg(coalesce("TenantId"::text, '-'), ',' ORDER BY "Month") AS "Value" FROM invoices""").SingleAsync());
        await migrator.MigrateAsync("DepositState");
        Assert.Equal(before, await db.Database.SqlQueryRaw<string>(Rows).SingleAsync());
        await migrator.MigrateAsync();
    }

    [Fact]
    public async Task Two_people_of_one_name_in_a_room_stay_apart()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var first = await Person(c, "An", room, Ago(100));
        var second = await Person(c, "An", room, Ago(100));
        var a = await Bill(c, room, M(2));
        await MakeMain(c, second, "An", room).Ok(HttpStatusCode.OK);
        var b = await Bill(c, room, M(1));

        Assert.Equal(Rows(("An", first, Total(a)), ("An", second, Total(b))), await Owing(c));
        Assert.Empty((await Get(c, M(1), Id(b))).GetProperty("oldDebt").EnumerateArray());
        await Collect(c, room, 1).ErrorOf(HttpStatusCode.Conflict);

        var batch = Guid.NewGuid();
        Task<HttpResponseMessage> Pay() => c.PostAsJsonAsync($"/api/rooms/{room}/payments",
            new { tenantName = "An", tenantId = second, amount = 1_000, paidOn = Today, method = "cash", batchId = batch });
        await Pay().Ok(HttpStatusCode.Created);
        await Pay().Ok(HttpStatusCode.OK);
        Assert.Equal(Rows(("An", first, Total(a)), ("An", second, Total(b) - 1_000)), await Owing(c));

        // Renaming one never touches the other.
        await Rename(c, first, "An Lớn", room).Ok(HttpStatusCode.OK);
        await Rename(c, second, "An Nhỏ", room).Ok(HttpStatusCode.OK);
        Assert.Equal(Rows(("An Lớn", first, Total(a)), ("An Nhỏ", second, Total(b) - 1_000)), await Owing(c));
        await AssertBooks(app);
    }

    [Theory]
    [InlineData("unpay")]
    [InlineData("raise")]
    [InlineData("batch")]
    [InlineData("reopen")]
    public async Task An_invoice_owed_again_takes_the_name_the_person_has_now(string how)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var an = await Person(c, "An", room, Ago(100));
        var old = await Bill(c, room, M(2));
        var deposit = await Take(c, room, Ago(100));
        Guid batch = default;
        if (how == "reopen") await Settled(c, room);
        else batch = (await Collect(c, room, Total(old)).Ok(HttpStatusCode.Created)).GetProperty("batchId").GetGuid();
        await Rename(c, an, "Ân", room).Ok(HttpStatusCode.OK);
        var later = await Bill(c, room, M(1));
        Assert.Equal("An", (await Get(c, M(2), Id(old))).GetProperty("tenantName").GetString()); // paid: as printed

        await (how switch
        {
            "unpay" => c.PostAsync($"/api/invoices/{Id(old)}/unpay", null).Ok(HttpStatusCode.OK),
            "batch" => c.DeleteAsync($"/api/payments/{batch}").Ok(HttpStatusCode.NoContent),
            "reopen" => c.PostAsync($"/api/deposits/{deposit}/reopen", null).Ok(HttpStatusCode.OK),
            _ => c.PutAsJsonAsync($"/api/invoices/{Id(old)}", new { newElectric = 100, newWater = 10, fees = new[] { new { name = "x", amount = 5_000 } } }).Ok(HttpStatusCode.OK),
        });

        var now = await Get(c, M(2), Id(old));
        Assert.Equal("Ân", now.GetProperty("tenantName").GetString());
        var owed = Total(now) - now.GetProperty("paid").GetInt64() + Total(later);
        Assert.Equal(Rows(("Ân", an, owed)), await Owing(c));
        // Reopened by the rows above or never settled: the one open deposit pays both.
        if (how == "reopen")
            Assert.Equal("Ân", (await c.GetAsync($"/api/rooms/{room}/deposits").Ok(HttpStatusCode.OK))[0].GetProperty("tenantName").GetString());
        Assert.Equal(owed, await Settled(c, room));
        await AssertBooks(app);
    }
}
