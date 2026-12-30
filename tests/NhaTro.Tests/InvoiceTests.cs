using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;

namespace NhaTro.Tests;

public class InvoiceTests
{
    private static async Task<HttpClient> Prices(TestApp app, long e = 3_500, long w = 15_000, long fee = 100_000)
    {
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = e, waterPrice = w }).Ok(HttpStatusCode.OK);
        if (fee > 0) await c.PostAsJsonAsync("/api/fees", new { name = "Phí dịch vụ", amount = fee }).Ok(HttpStatusCode.Created); // id 1
        return c;
    }

    private static Task<JsonElement> Month(HttpClient c, string m) => c.GetAsync($"/api/invoices?month={m}").Ok(HttpStatusCode.OK);

    [Fact]
    public async Task Create_copies_values_and_computes_total()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var inv = await c.Bill(room, "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        Assert.Equal("2026-12", inv.GetProperty("month").GetString());
        Assert.Equal("P101", inv.GetProperty("roomName").GetString());
        Assert.Equal("An", inv.GetProperty("tenantName").GetString());
        Assert.Equal("0901000000", inv.GetProperty("phone").GetString());
        Assert.Equal(100, inv.GetProperty("oldElectric").GetInt32());
        Assert.Equal(10, inv.GetProperty("oldWater").GetInt32());
        Assert.Equal(3_500, inv.GetProperty("electricPrice").GetInt64());
        Assert.Equal(2_000_000 + 30 * 3_500 + 5 * 15_000 + 100_000, inv.GetProperty("total").GetInt64());
        Assert.Equal(JsonValueKind.Null, inv.GetProperty("paidAt").ValueKind);
        Assert.True(inv.GetProperty("canDelete").GetBoolean());
    }

    [Fact]
    public async Task Price_change_leaves_old_invoice_alone_and_next_month_takes_previous_readings()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        await c.Bill(room, "2026-11", 130, 15).Ok(HttpStatusCode.Created);
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 5_000, waterPrice = 20_000 }).Ok(HttpStatusCode.OK);
        await c.DeleteAsync("/api/fees/1").Ok(HttpStatusCode.NoContent);
        await c.PutAsJsonAsync($"/api/rooms/{room}", Api.Room(rent: 3_000_000)).Ok(HttpStatusCode.OK);
        var tenantId = (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK))[0].GetProperty("id").GetInt32();
        await c.PutAsJsonAsync($"/api/tenants/{tenantId}", Api.Tenant("An", "0901000000")).Ok(HttpStatusCode.OK); // leaves
        await c.AddTenant(Api.Tenant("Bình", "0902000000", roomId: room));

        var nov = (await Month(c, "2026-11")).GetProperty("invoices")[0];
        Assert.Equal(3_500, nov.GetProperty("electricPrice").GetInt64());
        Assert.Equal("An", nov.GetProperty("tenantName").GetString());
        Assert.Equal(2_000_000, nov.GetProperty("rent").GetInt64());
        // Someone else is main now: the phone on An's invoice is still An's.
        Assert.Equal("0901000000", nov.GetProperty("phone").GetString());

        var dec = await c.Bill(room, "2026-12", 150, 16).Ok(HttpStatusCode.Created);
        Assert.Equal(130, dec.GetProperty("oldElectric").GetInt32());
        Assert.Equal(15, dec.GetProperty("oldWater").GetInt32());
        Assert.Equal(3_000_000 + 20 * 5_000 + 1 * 20_000, dec.GetProperty("total").GetInt64());
        Assert.False((await Month(c, "2026-11")).GetProperty("invoices")[0].GetProperty("canDelete").GetBoolean());
    }

    [Fact]
    public async Task Skipped_months_are_allowed_but_not_going_back()
    {
        await using var app = await TestApp.StartAsync(new FixedClock("2027-12-15"));
        var c = await Prices(app);
        var room = await c.AddRoom();
        await c.Bill(room, "2026-12", 110, 11).Ok(HttpStatusCode.Created);
        await c.Bill(room, "2027-03", 120, 12).Ok(HttpStatusCode.Created);
        await c.Bill(room, "2027-03", 130, 13).ErrorOf(HttpStatusCode.Conflict); // duplicate
        await c.Bill(room, "2027-01", 130, 13).ErrorOf(HttpStatusCode.Conflict); // not after latest
        var pending = (await Month(c, "2027-01")).GetProperty("pending");
        Assert.Equal(0, pending.GetArrayLength()); // a later invoice exists
    }

    [Fact]
    public async Task Create_conflicts_inactive_and_vacant_rooms_and_readings_below_old()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var off = await c.AddRoom(Api.Room("off", active: false));
        var empty = await c.AddRoom(Api.Room("empty", tenant: null));
        var ok = await c.AddRoom(Api.Room("ok"));
        await c.Bill(off, "2026-12", 110, 11).ErrorOf(HttpStatusCode.Conflict);
        await c.Bill(empty, "2026-12", 110, 11).ErrorOf(HttpStatusCode.Conflict);
        await c.Bill(ok, "2026-12", 99, 11).ErrorOf(HttpStatusCode.BadRequest);
        await c.Bill(ok, "2026-12", 110, 9).ErrorOf(HttpStatusCode.BadRequest);
        await c.Bill(12345, "2026-12", 110, 11).ErrorOf(HttpStatusCode.NotFound);
        await c.Bill(ok, "2026-12", 100, 10).Ok(HttpStatusCode.Created); // equal readings are fine
    }

    [Theory]
    [InlineData("""{"roomId":1,"newElectric":1,"newWater":1}""")]
    [InlineData("""{"roomId":1,"month":null,"newElectric":1,"newWater":1}""")]
    [InlineData("""{"roomId":1,"month":"2026-13","newElectric":1,"newWater":1}""")]
    [InlineData("""{"roomId":1,"month":"2026-12-01","newElectric":1,"newWater":1}""")]
    [InlineData("""{"month":"2026-12","newElectric":1,"newWater":1}""")]
    [InlineData("""{"roomId":1,"month":"2026-12","newWater":1}""")]
    [InlineData("""{"roomId":1,"month":"2026-12","newElectric":100000000,"newWater":1}""")]
    [InlineData("""{"roomId":1,"month":"2026-12","newElectric":1,"newWater":-1}""")]
    [InlineData("null")]
    [InlineData("{}")]
    public async Task Invalid_create_body_is_400(string body)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.AddRoom();
        var r = await c.PostAsync("/api/invoices", new StringContent(body, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.False(string.IsNullOrWhiteSpace((await r.Json()).GetProperty("error").GetString()));
    }

    [Theory]
    [InlineData("")]
    [InlineData("?month=")]
    [InlineData("?month=abc")]
    [InlineData("?month=2026-1")]
    [InlineData("?month=2026-12-01")]
    public async Task Bad_or_missing_month_is_400_on_list(string query)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.GetAsync("/api/invoices" + query).ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Pending_lists_only_active_rooms_with_tenant_without_invoice_and_orders_by_name()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom(Api.Room("off", active: false));
        await c.AddRoom(Api.Room("empty", tenant: null));
        var b = await c.AddRoom(Api.Room("B", e: 50, w: 5));
        var a = await c.AddRoom(Api.Room("A"));
        var billed = await c.AddRoom(Api.Room("C", e: 7, w: 8));
        await c.Bill(billed, "2026-12", 10, 10).Ok(HttpStatusCode.Created);
        await c.Bill(a, "2026-11", 120, 12).Ok(HttpStatusCode.Created);

        var res = await Month(c, "2026-12");
        Assert.Equal(["C"], res.GetProperty("invoices").EnumerateArray().Select(x => x.GetProperty("roomName").GetString()));
        var pending = res.GetProperty("pending").EnumerateArray().ToList();
        Assert.Equal(["A", "B"], pending.Select(x => x.GetProperty("roomName").GetString()));
        Assert.Equal(120, pending[0].GetProperty("oldElectric").GetInt32()); // latest invoice
        Assert.Equal(50, pending[1].GetProperty("oldElectric").GetInt32());  // initial reading
        Assert.Equal(5, pending[1].GetProperty("oldWater").GetInt32());
        Assert.Equal(2_000_000, pending[1].GetProperty("monthlyRent").GetInt64());
        Assert.Equal(b, pending[1].GetProperty("roomId").GetInt32());
        // A is billed for 2026-11, so it is not pending that month.
        var nov = (await Month(c, "2026-11")).GetProperty("pending").EnumerateArray().Select(x => x.GetProperty("roomName").GetString());
        Assert.DoesNotContain("A", nov);
    }

    [Fact]
    public async Task Edit_uses_copied_prices_keeps_the_money_paid_and_locks_readings_once_the_next_month_exists()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var first = (await c.Bill(room, "2026-11", 110, 11).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var second = (await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 9_999, waterPrice = 9_999 }).Ok(HttpStatusCode.OK);
        await c.PutAsJsonAsync("/api/fees/1", new { name = "Phí dịch vụ", amount = 9_999 }).Ok(HttpStatusCode.OK);

        // December starts from November's readings, so those are locked; November's fees are not
        await c.PutAsJsonAsync($"/api/invoices/{first}", new { newElectric = 115, newWater = 11 }).ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync($"/api/invoices/{first}", new { newElectric = 110, newWater = 12 }).ErrorOf(HttpStatusCode.Conflict);
        var old = await c.PutAsJsonAsync($"/api/invoices/{first}", new { newElectric = 110, newWater = 11, fees = new[] { new { name = "Rác", amount = 20_000 } } }).Ok(HttpStatusCode.OK);
        Assert.Equal(2_000_000 + 10 * 3_500 + 1 * 15_000 + 20_000, old.GetProperty("total").GetInt64());
        Assert.False(old.GetProperty("isLatest").GetBoolean());
        await c.PutAsJsonAsync($"/api/invoices/{second}", new { newElectric = 109, newWater = 12 }).ErrorOf(HttpStatusCode.BadRequest);
        await c.PutAsJsonAsync($"/api/invoices/{second}", new { newElectric = 110 }).ErrorOf(HttpStatusCode.BadRequest);
        var edited = await c.PutAsJsonAsync($"/api/invoices/{second}", new { newElectric = 130, newWater = 13 }).Ok(HttpStatusCode.OK);
        Assert.Equal(110, edited.GetProperty("oldElectric").GetInt32());
        Assert.Equal(2_000_000 + 20 * 3_500 + 2 * 15_000 + 100_000, edited.GetProperty("total").GetInt64());

        await c.PostAsync($"/api/invoices/{second}/pay", null).Ok(HttpStatusCode.OK);
        var paid = await c.PutAsJsonAsync($"/api/invoices/{second}", new { newElectric = 140, newWater = 13 }).Ok(HttpStatusCode.OK);
        Assert.Equal(2_000_000 + 30 * 3_500 + 2 * 15_000 + 100_000, paid.GetProperty("total").GetInt64());
        Assert.Equal(JsonValueKind.Null, paid.GetProperty("paidAt").ValueKind); // the correction added money: partly paid now
        Assert.Equal(2_000_000 + 20 * 3_500 + 2 * 15_000 + 100_000, paid.GetProperty("paid").GetInt64());
        Assert.True(paid.GetProperty("isLatest").GetBoolean());
        await c.DeleteAsync($"/api/invoices/{second}").ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync("/api/invoices/9999", new { newElectric = 1, newWater = 1 }).ErrorOf(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Delete_latest_unpaid_only_and_frees_the_month()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var first = (await c.Bill(room, "2026-11", 110, 11).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var second = (await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        await c.DeleteAsync($"/api/invoices/{first}").ErrorOf(HttpStatusCode.Conflict);
        await c.DeleteAsync($"/api/invoices/{second}").Ok(HttpStatusCode.NoContent);
        await c.DeleteAsync($"/api/invoices/{second}").ErrorOf(HttpStatusCode.NotFound);
        Assert.True((await Month(c, "2026-11")).GetProperty("invoices")[0].GetProperty("canDelete").GetBoolean());
        await c.Bill(room, "2026-12", 125, 12).Ok(HttpStatusCode.Created);
    }

    [Fact]
    public async Task Pay_is_idempotent_keeps_first_time_and_unpay_clears()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var id = (await c.Bill(room, "2026-12", 110, 11).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var before = DateTime.UtcNow;
        var p1 = await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        var t1 = p1.GetProperty("paidAt").GetDateTime();
        Assert.Equal(DateTimeKind.Utc, t1.Kind);
        Assert.InRange(t1, before.AddSeconds(-5), DateTime.UtcNow.AddSeconds(5));
        Assert.False(p1.GetProperty("canDelete").GetBoolean());
        await Task.Delay(50);
        var p2 = await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        Assert.Equal(t1, p2.GetProperty("paidAt").GetDateTime());
        var u = await c.PostAsync($"/api/invoices/{id}/unpay", null).Ok(HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, u.GetProperty("paidAt").ValueKind);
        Assert.True(u.GetProperty("canDelete").GetBoolean());
        await c.PostAsync($"/api/invoices/{id}/unpay", null).Ok(HttpStatusCode.OK);
        await c.PostAsync("/api/invoices/9999/pay", null).ErrorOf(HttpStatusCode.NotFound);
        await c.PostAsync("/api/invoices/9999/unpay", null).ErrorOf(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Two_parallel_creates_for_one_room_give_one_201_and_one_409()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        for (var round = 0; round < 3; round++)
        {
            var month = $"2026-{round + 1:00}";
            var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => c.Bill(room, month, 200 + round, 20 + round)));
            Assert.Equal([HttpStatusCode.Created, HttpStatusCode.Conflict], results.Select(r => r.StatusCode).Order());
        }
    }

    [Fact]
    public async Task Edit_racing_create_never_500_and_readings_stay_consistent()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var id = (await c.Bill(room, "2026-11", 110, 11).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var edit = c.PutAsJsonAsync($"/api/invoices/{id}", new { newElectric = 150, newWater = 15 });
        var create = c.Bill(room, "2026-12", 120, 12);
        var rs = await Task.WhenAll(edit, create);
        Assert.All(rs, r => Assert.NotEqual(HttpStatusCode.InternalServerError, r.StatusCode));
        var invoices = (await Month(c, "2026-11")).GetProperty("invoices")[0];
        var dec = (await Month(c, "2026-12")).GetProperty("invoices");
        if (dec.GetArrayLength() == 1) // create won: it must start from the readings in force then
            Assert.Equal(invoices.GetProperty("newElectric").GetInt32(), dec[0].GetProperty("oldElectric").GetInt32());
        else // the edit raised the readings first, so 120 is now below the old reading
            Assert.Equal(HttpStatusCode.BadRequest, rs[1].StatusCode);
    }

    [Fact]
    public async Task Huge_values_cannot_overflow_the_total()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, 1_000_000_000, 1_000_000_000, 1_000_000_000);
        var room = await c.AddRoom(Api.Room(rent: 1_000_000_000, e: 0, w: 0));
        var inv = await c.Bill(room, "2026-12", 99_999_999, 99_999_999).Ok(HttpStatusCode.Created);
        Assert.Equal(2_000_000_000L + 2L * 99_999_999 * 1_000_000_000, inv.GetProperty("total").GetInt64());
    }

    [Fact]
    public async Task Listing_command_count_does_not_grow_with_rooms()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var db = new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!;
        using var counter = new SqlCounter(db);

        async Task<int> CountList()
        {
            counter.Count = 0;
            await Month(c, "2026-12");
            return counter.Count;
        }

        for (var i = 0; i < 2; i++)
        {
            var id = await c.AddRoom(Api.Room($"A{i}"));
            await c.Bill(id, "2026-11", 110, 11).Ok(HttpStatusCode.Created);
            await c.Bill(id, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
            await c.AddRoom(Api.Room($"B{i}"));
        }
        var small = await CountList();
        for (var i = 2; i < 12; i++)
        {
            var id = await c.AddRoom(Api.Room($"A{i}"));
            await c.Bill(id, "2026-11", 110, 11).Ok(HttpStatusCode.Created);
            await c.Bill(id, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
            await c.AddRoom(Api.Room($"B{i}"));
        }
        Assert.True(small > 0);
        Assert.Equal(small, await CountList());
    }

    private static Task<HttpResponseMessage> Send(HttpClient c, int id, bool sent) =>
        c.PostAsJsonAsync($"/api/invoices/{id}/sent", new { sent });

    private static async Task<(HttpClient C, int Id)> Billed(TestApp app)
    {
        var c = await Prices(app);
        var inv = await c.Bill(await c.AddRoom(), "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        return (c, inv.GetProperty("id").GetInt32());
    }

    private static string? SentAt(JsonElement inv) => inv.GetProperty("sentAt").GetString();

    private static async Task<string?> Listed(HttpClient c) => SentAt((await Month(c, "2026-12")).GetProperty("invoices")[0]);

    [Fact]
    public async Task Sent_is_remembered_and_can_be_undone()
    {
        await using var app = await TestApp.StartAsync();
        var (c, id) = await Billed(app);
        Assert.Null(await Listed(c));
        var before = DateTime.UtcNow.AddSeconds(-1);
        var sent = await Send(c, id, true).Ok(HttpStatusCode.OK);
        var at = sent.GetProperty("sentAt").GetDateTime();
        Assert.Equal(DateTimeKind.Utc, at.Kind);
        Assert.InRange(at, before, DateTime.UtcNow.AddSeconds(1));
        Assert.Equal(SentAt(sent), await Listed(c));
        Assert.Null(SentAt(await Send(c, id, false).Ok(HttpStatusCode.OK)));
        Assert.Null(await Listed(c));

        await Send(c, 9999, true).ErrorOf(HttpStatusCode.NotFound);
        foreach (var body in new[] { "{}", """{"sent":null}""", "null" })
            await c.PostAsync($"/api/invoices/{id}/sent", new StringContent(body, System.Text.Encoding.UTF8, "application/json"))
                .ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Send(app.CreateClient(), id, true)).StatusCode);
        Assert.Null(await Listed(c));
    }

    [Fact]
    public async Task Marking_with_an_amount_that_is_no_longer_due_is_refused()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        async Task<int> Bill(string month, int e, int w) =>
            (await c.Bill(room, month, e, w).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var older = await Bill("2026-11", 110, 11);
        var id = await Bill("2026-12", 130, 15);
        // What the slip asks for: the rest of this invoice plus the older debt.
        async Task<long> Due()
        {
            var i = (await Month(c, "2026-12")).GetProperty("invoices")[0];
            return i.GetProperty("total").GetInt64() - i.GetProperty("paid").GetInt64()
                + i.GetProperty("oldDebt").EnumerateArray().Sum(o => o.GetProperty("owed").GetInt64());
        }
        Task<HttpResponseMessage> Mark(bool sent, long due) => c.PostAsJsonAsync($"/api/invoices/{id}/sent", new { sent, due });
        async Task Refused(long due)
        {
            Assert.Equal("Số tiền vừa thay đổi. Hãy xem lại phiếu rồi gửi.", await Mark(true, due).ErrorOf(HttpStatusCode.Conflict));
            Assert.Null(await Listed(c));
        }

        var shown = await Due();
        await c.PostAsync($"/api/invoices/{older}/pay", null).Ok(HttpStatusCode.OK);
        await Refused(shown); // the older debt was paid
        shown = await Due();
        Assert.NotNull(SentAt(await Mark(true, shown).Ok(HttpStatusCode.OK)));
        Assert.Null(SentAt(await Mark(false, shown - 1).Ok(HttpStatusCode.OK))); // ignored when undoing

        await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        await Refused(shown); // this invoice was paid

        await c.PostAsync($"/api/invoices/{id}/unpay", null).Ok(HttpStatusCode.OK);
        await c.PostAsync($"/api/invoices/{older}/unpay", null).Ok(HttpStatusCode.OK);
        Assert.NotNull(SentAt(await Mark(true, await Due()).Ok(HttpStatusCode.OK))); // old debt counts
    }

    [Fact]
    public async Task Marking_twice_keeps_the_first_time()
    {
        await using var app = await TestApp.StartAsync();
        var (c, id) = await Billed(app);
        var first = SentAt(await Send(c, id, true).Ok(HttpStatusCode.OK));
        Assert.NotNull(first);
        Assert.Equal(first, SentAt(await Send(c, id, true).Ok(HttpStatusCode.OK)));
    }

    [Fact]
    public async Task An_edit_that_changes_the_total_clears_sent()
    {
        await using var app = await TestApp.StartAsync();
        var (c, id) = await Billed(app);
        await Send(c, id, true).Ok(HttpStatusCode.OK);
        var edited = await c.PutAsJsonAsync($"/api/invoices/{id}", new { newElectric = 131, newWater = 15 }).Ok(HttpStatusCode.OK);
        Assert.Null(SentAt(edited));
        Assert.Null(await Listed(c));
    }

    [Fact]
    public async Task An_edit_with_the_same_total_keeps_sent()
    {
        await using var app = await TestApp.StartAsync();
        var (c, id) = await Billed(app);
        var at = SentAt(await Send(c, id, true).Ok(HttpStatusCode.OK));
        var edited = await c.PutAsJsonAsync($"/api/invoices/{id}",
            new { newElectric = 130, newWater = 15, fees = new[] { new { name = "Phí đổi tên", amount = 100_000 } } }).Ok(HttpStatusCode.OK);
        Assert.NotNull(at);
        Assert.Equal(at, SentAt(edited));
    }

    [Fact]
    public async Task Payment_keeps_sent()
    {
        await using var app = await TestApp.StartAsync();
        var (c, id) = await Billed(app);
        var at = SentAt(await Send(c, id, true).Ok(HttpStatusCode.OK));
        Assert.NotNull(at);
        Assert.Equal(at, SentAt(await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK)));
        Assert.Equal(at, SentAt(await c.PostAsync($"/api/invoices/{id}/unpay", null).Ok(HttpStatusCode.OK)));

        // A paid invoice can be marked too.
        await Send(c, id, false).Ok(HttpStatusCode.OK);
        await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        Assert.NotNull(SentAt(await Send(c, id, true).Ok(HttpStatusCode.OK)));
    }
}

/// <summary>Counts EF commands on one database through EF's own diagnostics, so production code stays untouched.</summary>
internal sealed class SqlCounter : IObserver<DiagnosticListener>, IObserver<KeyValuePair<string, object?>>, IDisposable
{
    private readonly string _database;
    private readonly List<IDisposable> _subs = [];
    private int _count;

    public SqlCounter(string database)
    {
        _database = database;
        _subs.Add(DiagnosticListener.AllListeners.Subscribe(this));
    }

    /// <summary>When set, only commands whose text starts with it are counted.</summary>
    public string? Prefix { get; set; }

    public int Count { get => Volatile.Read(ref _count); set => Volatile.Write(ref _count, value); }

    public void OnNext(DiagnosticListener l)
    {
        if (l.Name == "Microsoft.EntityFrameworkCore") _subs.Add(l.Subscribe(this));
    }

    public void OnNext(KeyValuePair<string, object?> e)
    {
        if (e.Value is CommandExecutedEventData d && d.Command.Connection?.Database == _database
            && (Prefix is null || d.Command.CommandText.TrimStart().StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)))
            Interlocked.Increment(ref _count);
    }

    public void OnCompleted() { }
    public void OnError(Exception error) { }
    public void Dispose() => _subs.ForEach(s => s.Dispose());
}
