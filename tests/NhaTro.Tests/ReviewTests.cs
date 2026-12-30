using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using ClosedXML.Excel;
using Npgsql;
using static NhaTro.Tests.PaymentTests;

namespace NhaTro.Tests;

/// <summary>Cases found by review: repairs that must not be charged or lost, debts without a person, locks.</summary>
public class ReviewTests
{
    private static string Ago(int days) => DateTime.Now.AddDays(-days).ToString("yyyy-MM-dd");
    private static string M(int monthsAgo) => DateTime.Now.AddMonths(-monthsAgo).ToString("yyyy-MM");

    private static async Task<int> Room(HttpClient c, string name = "P101") => await c.AddRoom(Api.Room(name, rent: 1_000_000, tenant: null));

    private static async Task<int> Person(HttpClient c, string name, int room, string? movedOn = null) =>
        (await c.AddTenant(Api.Tenant(name, roomId: room, movedOn: movedOn))).GetProperty("id").GetInt32();

    private static Task<JsonElement> Leave(HttpClient c, int id, string name, string? movedOn) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = (int?)null, movedOn }).Ok(HttpStatusCode.OK);

    private static async Task<int> Repair(HttpClient c, int room, string reportedOn, string title = "Vòi nước", long cost = 50_000) =>
        (await c.PostAsJsonAsync("/api/incidents", new { roomId = room, title, cost, reportedOn }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

    private static async Task<JsonElement> Bill(HttpClient c, int room, string month, int[]? incidentIds = null) =>
        await c.PostAsJsonAsync("/api/invoices", new { roomId = room, month, newElectric = 100, newWater = 10, incidentIds }).Ok(HttpStatusCode.Created);

    private static async Task<JsonElement> Pending(HttpClient c, string month) =>
        (await c.GetAsync($"/api/invoices?month={month}").Ok(HttpStatusCode.OK)).GetProperty("pending")[0];

    private static int[] Ids(JsonElement pending, string list) => pending.GetProperty(list).EnumerateArray().Select(i => i.GetProperty("id").GetInt32()).ToArray();

    private static string[] Fees(JsonElement invoice) => invoice.GetProperty("fees").EnumerateArray()
        .Select(f => $"{f.GetProperty("name").GetString()}={f.GetProperty("amount").GetInt64()}").ToArray();

    private static int Id(JsonElement e) => e.GetProperty("id").GetInt32();

    /// <summary>The repair is not billed by itself, is listed with a reason, and the owner can still bill it.</summary>
    private static async Task Held(HttpClient c, int room, int repair, string reason)
    {
        var pending = await Pending(c, M(0));
        Assert.DoesNotContain(repair, Ids(pending, "incidents"));
        var held = pending.GetProperty("heldIncidents").EnumerateArray().Single(i => i.GetProperty("id").GetInt32() == repair);
        Assert.Equal(["id", "title", "cost", "reportedOn", "reason"], held.EnumerateObject().Select(p => p.Name));
        Assert.Equal(reason, held.GetProperty("reason").GetString());
        var invoice = await Bill(c, room, M(0));
        Assert.Empty(Fees(invoice));
        await c.DeleteAsync($"/api/invoices/{Id(invoice)}").Ok(HttpStatusCode.NoContent);
        Assert.Equal(["Vòi nước=50000"], Fees(await Bill(c, room, M(0), [repair])));
    }

    private const string Undated = "Người đứng tên chưa có ngày nhận phòng, không chắc là của họ.";
    private const string Before = "Ghi nhận trước ngày người đứng tên nhận phòng.";
    private const string SameDay = "Ghi nhận đúng ngày nhận phòng, có thể còn là của người trước.";

    private static Task<JsonElement> MoveBack(HttpClient c, int id, string name, int room, string? movedOn) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = room, movedOn, isMain = true }).Ok(HttpStatusCode.OK);

    private static async Task<(TestApp App, HttpClient C, int Room)> Empty()
    {
        var (app, c) = await Start();
        return (app, c, await Room(c));
    }

    [Fact]
    public async Task An_undated_stay_and_a_return_the_same_day_answers_at_once()
    {
        var (app, c, room) = await Empty();
        await using var _ = app;
        var an = await Person(c, "An", room);
        var repair = await Repair(c, room, Ago(40));
        await Leave(c, an, "An", Ago(30));
        await MoveBack(c, an, "An", room, Ago(30));
        await Pending(c, M(0)).WaitAsync(TimeSpan.FromSeconds(30)); // it used to loop for ever
        await Held(c, room, repair, Before);
    }

    [Fact]
    public async Task A_tenant_back_with_no_date_is_not_charged_by_itself()
    {
        var (app, c, room) = await Empty();
        await using var _ = app;
        var an = await Person(c, "An", room, Ago(200));
        await Person(c, "Bình", room, Ago(200));
        var repair = await Repair(c, room, Ago(30));
        await Leave(c, an, "An", Ago(20));
        await MoveBack(c, an, "An", room, null);
        await Held(c, room, repair, Undated);
    }

    [Fact]
    public async Task A_new_main_tenant_beside_old_roommates_is_not_charged_for_before_them()
    {
        var (app, c, room) = await Empty();
        await using var _ = app;
        await Person(c, "An", room, Ago(200));
        await Person(c, "Bình", room, Ago(200));
        var repair = await Repair(c, room, Ago(30));
        var chi = await Person(c, "Chi", room, Ago(10));
        await MoveBack(c, chi, "Chi", room, null); // same room: only makes Chi the main tenant
        await Held(c, room, repair, Before);
    }

    [Theory]
    [InlineData(null)] // the one before left with no date
    [InlineData(10)]   // or on that very day
    public async Task The_handover_day_is_not_charged_by_itself(int? leftDaysAgo)
    {
        var (app, c, room) = await Empty();
        await using var _ = app;
        var an = await Person(c, "An", room, Ago(200));
        await Leave(c, an, "An", leftDaysAgo is { } d ? Ago(d) : null);
        await Person(c, "Chi", room, Ago(10));
        await Held(c, room, await Repair(c, room, Ago(10)), SameDay);
    }

    [Fact]
    public async Task A_repair_reported_while_the_room_was_empty_is_not_charged_by_itself()
    {
        var (app, c, room) = await Empty();
        await using var _ = app;
        var an = await Person(c, "An", room, Ago(200));
        await Leave(c, an, "An", Ago(60));
        var repair = await Repair(c, room, Ago(30));
        await Person(c, "Chi", room, Ago(10));
        await Held(c, room, repair, Before);
    }

    [Fact]
    public async Task An_undated_tenant_who_was_always_alone_is_charged_by_itself()
    {
        var (app, c, room) = await Empty();
        await using var _ = app;
        await Person(c, "An", room);
        var repair = await Repair(c, room, Ago(400));
        Assert.Equal([repair], Ids(await Pending(c, M(0)), "incidents"));
        Assert.Empty(Ids(await Pending(c, M(0)), "heldIncidents"));
    }

    [Theory]
    [InlineData(null)] // the one before left with no date
    [InlineData(60)]   // left before the report: the room may have stood empty
    [InlineData(20)]   // left after it
    public async Task An_undated_newcomer_after_someone_else_is_never_charged_by_itself(int? leftDaysAgo)
    {
        var (app, c, room) = await Empty();
        await using var _ = app;
        var an = await Person(c, "An", room, Ago(200));
        var repair = await Repair(c, room, Ago(30));
        await Leave(c, an, "An", leftDaysAgo is { } d ? Ago(d) : null);
        await Person(c, "Chi", room);
        await Held(c, room, repair, Undated);
    }

    [Fact]
    public async Task A_report_on_the_move_in_day_with_nobody_leaving_that_day_is_billed()
    {
        var (app, c, room) = await Empty();
        await using var _ = app;
        var an = await Person(c, "An", room, Ago(200));
        await Leave(c, an, "An", Ago(60));
        await Person(c, "Chi", room, Ago(10));
        var repair = await Repair(c, room, Ago(10));
        Assert.Equal([repair], Ids(await Pending(c, M(0)), "incidents"));
    }

    // ---- the fee line knows its repair ----

    private static Task<HttpResponseMessage> EditFees(HttpClient c, int invoice, params object[] fees) =>
        c.PutAsJsonAsync($"/api/invoices/{invoice}", new { newElectric = 100, newWater = 10, fees });

    private static async Task<(TestApp App, HttpClient C, int Room, int Repair, int Invoice)> Billed()
    {
        var (app, c) = await Start();
        var room = await Room(c);
        await Person(c, "An", room, Ago(200));
        var repair = await Repair(c, room, Ago(1));
        var invoice = await Bill(c, room, M(0));
        Assert.Equal(repair, invoice.GetProperty("fees")[0].GetProperty("incidentId").GetInt32());
        return (app, c, room, repair, Id(invoice));
    }

    private static async Task<int?> InvoiceOf(HttpClient c) =>
        (await c.GetAsync("/api/incidents").Ok(HttpStatusCode.OK))[0].GetProperty("invoiceId") is { ValueKind: JsonValueKind.Number } v ? v.GetInt32() : null;

    [Fact]
    public async Task A_renamed_or_split_repair_fee_stays_charged_and_is_freed_when_removed()
    {
        var (app, c, _, repair, invoice) = await Billed();
        await using var __ = app;
        var split = await EditFees(c, invoice, new { name = "Thay vòi", amount = 30_000, incidentId = (int?)repair },
            new { name = "Công thợ", amount = 20_000, incidentId = (int?)repair }).Ok(HttpStatusCode.OK);
        Assert.Equal([repair, repair], split.GetProperty("fees").EnumerateArray().Select(f => f.GetProperty("incidentId").GetInt32()));
        Assert.Equal(invoice, await InvoiceOf(c));
        await EditFees(c, invoice, new { name = "Công thợ", amount = 20_000, incidentId = (int?)repair }).Ok(HttpStatusCode.OK);
        Assert.Equal(invoice, await InvoiceOf(c));
        await EditFees(c, invoice, new { name = "Công thợ", amount = 20_000, incidentId = (int?)null }).Ok(HttpStatusCode.OK);
        Assert.Null(await InvoiceOf(c));
    }

    [Fact]
    public async Task A_repair_id_of_another_invoice_is_refused()
    {
        var (app, c, _, repair, invoice) = await Billed();
        await using var __ = app;
        await EditFees(c, invoice, new { name = "X", amount = 1_000, incidentId = (int?)(repair + 99) }).ErrorOf(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task A_page_that_sends_no_ids_is_told_to_reload()
    {
        var (app, c, _, repair, invoice) = await Billed();
        await using var __ = app;
        foreach (var fees in new[] { new object[] { new { name = "Vòi nước", amount = 50_000 } }, [new { name = "Vòi nước", amount = 50_000, incidentId = (int?)repair }, new { name = "X", amount = 1_000 }] })
            Assert.Equal("Trang đang dùng bản cũ. Hãy tải lại trang.", await EditFees(c, invoice, fees).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(invoice, await InvoiceOf(c));
        var saved = await EditFees(c, invoice, new { name = "X", amount = 1_000, incidentId = (int?)null }).Ok(HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, saved.GetProperty("fees")[0].GetProperty("incidentId").ValueKind); // always there
        Assert.Null(await InvoiceOf(c));
        await EditFees(c, invoice, new { name = "Y", amount = 1_000 }).Ok(HttpStatusCode.OK); // no repair on it any more: no key needed
    }

    [Fact]
    public async Task A_nul_character_in_a_fee_name_or_damage_note_is_refused()
    {
        var (app, c, room) = await Empty();
        await using var _ = app;
        await Person(c, "An", room, Ago(200));
        var bad = new[] { new { name = "a\0b", amount = 1_000 } };
        await c.PostAsJsonAsync("/api/invoices", new { roomId = room, month = M(0), newElectric = 100, newWater = 10, fees = bad }).ErrorOf(HttpStatusCode.BadRequest);
        await c.PostAsJsonAsync("/api/invoices/import?branchId=1", new { month = M(0), rows = new[] { new { roomId = room, oldElectric = 100, oldWater = 10, newElectric = 100, newWater = 10, fees = bad, total = 1 } } })
            .ErrorOf(HttpStatusCode.BadRequest);
        var deposit = Id(await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 1_000, receivedOn = Ago(1) }).Ok(HttpStatusCode.OK));
        await c.PostAsJsonAsync($"/api/rooms/{room}/deposit/settle", new { depositId = deposit, amount = 1_000, refunded = 1_000, damage = 0, damageNote = "a\0b", settledOn = Today, invoiceIds = Array.Empty<int>() })
            .ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task A_repair_title_with_a_nul_character_is_refused()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        await c.PostAsJsonAsync("/api/incidents", new { roomId = room, title = "a\0b", cost = 1, reportedOn = Ago(0) }).ErrorOf(HttpStatusCode.BadRequest);
        var id = await Repair(c, room, Ago(0));
        await c.PutAsJsonAsync($"/api/incidents/{id}", new { title = "a\0b", cost = 1, reportedOn = Ago(0) }).ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task A_debt_with_no_person_can_be_collected_beside_a_namesake()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var first = await Person(c, "An", room, Ago(200));
        var old = Id(await Bill(c, room, M(1)));
        await using (var conn = new NpgsqlConnection(app.ConnectionString))
        {
            await conn.OpenAsync();
            await new NpgsqlCommand("""UPDATE invoices SET "TenantId" = NULL""", conn).ExecuteNonQueryAsync();
        }
        await Leave(c, first, "An", Ago(10));
        await Person(c, "An", room, Ago(9));
        var now = Id(await Bill(c, room, M(0)));
        Task<HttpResponseMessage> Pay(object? extra) => c.PostAsJsonAsync($"/api/rooms/{room}/payments", extra);
        await Pay(new { tenantName = "An", amount = 1_000, paidOn = Today, method = "cash" }).ErrorOf(HttpStatusCode.Conflict);
        var batch = Guid.NewGuid();
        var body = new { tenantName = "An", amount = 1_000_000, paidOn = Today, method = "cash", noPerson = true, batchId = batch };
        var made = await Pay(body).Ok(HttpStatusCode.Created);
        Assert.Equal([old], made.GetProperty("invoices").EnumerateArray().Select(Id));
        await Pay(body).Ok(HttpStatusCode.OK); // the same request again records nothing twice
        Assert.Equal(0, (await Get(c, M(0), now)).GetProperty("paid").GetInt64());
        await Pay(new { tenantName = "An", amount = 1, paidOn = Today, method = "cash", noPerson = true, tenantId = first }).ErrorOf(HttpStatusCode.BadRequest);
        await AssertBooks(app);
    }

    [Fact]
    public async Task Deleting_a_person_waits_for_the_lock_of_a_room_they_left()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var old = await Room(c, "A");
        var new_ = await Room(c, "B");
        var an = await Person(c, "An", old, Ago(200));
        await c.PutAsJsonAsync($"/api/tenants/{an}", new { name = "An", roomId = new_, movedOn = Ago(30) }).Ok(HttpStatusCode.OK);

        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var tx = await conn.BeginTransactionAsync();
        await new NpgsqlCommand($"""SELECT 1 FROM rooms WHERE "Id" = {old} FOR UPDATE""", conn, tx).ExecuteScalarAsync();
        var delete = c.DeleteAsync($"/api/tenants/{an}");
        await Task.Delay(1500);
        Assert.False(delete.IsCompleted, "the delete must wait for the old room's lock");
        await tx.CommitAsync();
        await delete.Ok(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task A_mistyped_deposit_can_be_corrected_after_the_holder_has_left()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await Room(c);
        var an = await Person(c, "An", room, Ago(200));
        await Person(c, "Bình", room, Ago(200));
        var id = Id(await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 5_000, receivedOn = Ago(100) }).Ok(HttpStatusCode.OK));
        await Leave(c, an, "An", Ago(1));
        var fixed_ = await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 500_000, receivedOn = Ago(100), depositId = id }).Ok(HttpStatusCode.OK);
        Assert.Equal((id, "An", 500_000L), (Id(fixed_), fixed_.GetProperty("tenantName").GetString(), fixed_.GetProperty("amount").GetInt64()));
        // Without the id it is a new deposit, and the old one is still there.
        await c.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 1, receivedOn = Ago(1) }).ErrorOf(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task The_excel_template_says_that_repairs_are_added_by_themselves()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Person(c, "An", await Room(c), Ago(200));
        using var wb = new XLWorkbook(new MemoryStream(await c.GetByteArrayAsync($"/api/invoices/template?month={M(0)}")));
        Assert.Contains("Khoản chưa chắc hiện ở bảng xem trước", wb.Worksheet("Hóa đơn").Cell(1, 1).GetString());
    }
}
