using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using static NhaTro.Tests.PaymentTests;

namespace NhaTro.Tests;

/// <summary>Correcting a tenant's name carries it to their invoices that are not fully paid.</summary>
public class RenameTests
{
    private static async Task<int> Person(HttpClient c, string name, int? room, string? movedOn = null, string? phone = null) =>
        (await c.AddTenant(Api.Tenant(name, phone, roomId: room, movedOn: movedOn))).GetProperty("id").GetInt32();

    private static Task<HttpResponseMessage> Put(HttpClient c, int tenant, string name, int? room, string? movedOn = null, string? phone = null) =>
        c.PutAsJsonAsync($"/api/tenants/{tenant}", new { name, phone, roomId = room, movedOn });

    private static async Task<int> Room(HttpClient c, string name = "P101") => await c.AddRoom(Api.Room(name, rent: 1_000_000, tenant: null));

    private static async Task<string> Name(HttpClient c, string month, int id) => (await Get(c, month, id)).GetProperty("tenantName").GetString()!;

    private static async Task<string[]> Debts(HttpClient c) => (await c.GetAsync("/api/debts").Ok(HttpStatusCode.OK)).EnumerateArray()
        .Select(d => $"{d.GetProperty("roomName").GetString()}|{d.GetProperty("tenantName").GetString()}={d.GetProperty("total").GetInt64()}").Order().ToArray();

    [Fact]
    public async Task Unpaid_and_partly_paid_invoices_follow_the_name_paid_ones_keep_it()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var an = await Person(c, "An", room, phone: "0901000000");
        var oct = await Invoice(c, room, "2026-10");
        var nov = await Invoice(c, room, "2026-11");
        var dec = await Invoice(c, room, "2026-12");
        await Collect(c, room, 1_400_000).Ok(HttpStatusCode.Created); // October paid, November partly

        await Put(c, an, "An Nguyễn", room, phone: "0901000000").Ok(HttpStatusCode.OK);

        Assert.Equal("An", await Name(c, "2026-10", oct));
        Assert.Equal(("An Nguyễn", "An Nguyễn"), (await Name(c, "2026-11", nov), await Name(c, "2026-12", dec)));
        Assert.Equal(["P101|An Nguyễn=1600000"], await Debts(c));
        var last = await Get(c, "2026-12", dec);
        Assert.Equal("2026-11", Assert.Single(last.GetProperty("oldDebt").EnumerateArray()).GetProperty("month").GetString());
        Assert.Equal("0901000000", last.GetProperty("phone").GetString());
        await Collect(c, room, 1_600_000, "An Nguyễn").Ok(HttpStatusCode.Created);
        await AssertBooks(app);
    }

    [Fact]
    public async Task Debt_left_in_rooms_already_moved_out_of_follows_too()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var first = await Room(c, "A");
        var second = await Room(c, "B");
        var an = await Person(c, "An", first);
        var left = await Invoice(c, first, "2026-10");
        await Put(c, an, "An", second).Ok(HttpStatusCode.OK); // undated: the old stay counts as covering
        var now = await Invoice(c, second, "2026-11");
        await Put(c, an, "An", null).Ok(HttpStatusCode.OK);

        await Put(c, an, "Ân", null).Ok(HttpStatusCode.OK);
        Assert.Equal(("Ân", "Ân"), (await Name(c, "2026-10", left), await Name(c, "2026-11", now)));
    }

    [Fact]
    public async Task A_rename_in_the_same_request_as_a_room_change_reaches_the_old_room_only_for_their_own_debt()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var from = await Room(c, "A");
        var to = await Room(c, "B");
        // Someone else called An lived in B before and left it owing.
        static string Ago(int days) => DateTime.Now.AddDays(-days).ToString("yyyy-MM-dd");
        string before = $"{DateTime.Now.AddMonths(-4):yyyy-MM}", last = $"{DateTime.Now.AddMonths(-1):yyyy-MM}";
        var other = await Person(c, "An", to, Ago(160));
        var theirs = await Invoice(c, to, before);
        await Put(c, other, "An", null, Ago(80)).Ok(HttpStatusCode.OK);
        var an = await Person(c, "An", from, Ago(70));
        var mine = await Invoice(c, from, last);

        var res = await c.PutAsJsonAsync($"/api/tenants/{an}", new
        {
            name = "Ân", roomId = to, movedOn = DateTime.Now.ToString("yyyy-MM-dd"), bill = new { newElectric = 100, newWater = 10 },
        }).Ok(HttpStatusCode.OK);

        Assert.Equal("Ân", await Name(c, last, mine));
        Assert.Equal("Ân", await Name(c, $"{DateTime.Now:yyyy-MM}", res.GetProperty("closingInvoiceId").GetInt32()));
        Assert.Equal("An", await Name(c, before, theirs));
    }

    [Fact]
    public async Task Another_person_with_the_same_name_is_never_touched()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var shared = await Room(c, "A");
        var elsewhere = await Room(c, "B");
        var mine = await Person(c, "An", shared, "2026-01-01");
        await Person(c, "An", shared, "2026-03-01"); // a roommate of the same name from March
        await Person(c, "An", elsewhere);
        var feb = await Invoice(c, shared, "2026-02"); // only mine was there
        var mar = await Invoice(c, shared, "2026-03"); // either of the two
        var b = await Invoice(c, elsewhere, "2026-03");

        // Rows from before invoices recorded the person: only the name and the dates to go by.
        await using (var conn = new Npgsql.NpgsqlConnection(app.ConnectionString))
        {
            await conn.OpenAsync();
            await new Npgsql.NpgsqlCommand("UPDATE invoices SET \"TenantId\" = NULL", conn).ExecuteNonQueryAsync();
        }
        await Put(c, mine, "Ân", shared).Ok(HttpStatusCode.OK);
        Assert.Equal(("Ân", "An", "An"), (await Name(c, "2026-02", feb), await Name(c, "2026-03", mar), await Name(c, "2026-03", b)));
    }

    [Fact]
    public async Task The_open_deposit_follows_the_name_and_a_settled_one_keeps_it()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var an = await Person(c, "An", room);
        Task<HttpResponseMessage> Take() => c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 500_000, receivedOn = "2026-01-01" });
        await Take().Ok(HttpStatusCode.OK);
        await c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle", new { damage = 0, settledOn = "2026-01-02", invoiceIds = Array.Empty<int>(), amount = 500_000, refunded = 500_000,
            depositId = (await DepositTests.Shown(c, room)).Id }).Ok(HttpStatusCode.OK);
        await Take().Ok(HttpStatusCode.OK);

        await Put(c, an, "Ân", room).Ok(HttpStatusCode.OK);
        var all = await c.GetAsync($"/api/rooms/{room}/deposits").Ok(HttpStatusCode.OK);
        Assert.Equal(["Ân", "An"], all.EnumerateArray().Select(d => d.GetProperty("tenantName").GetString()));
    }
}
