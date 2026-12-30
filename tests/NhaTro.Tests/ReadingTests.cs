using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;

namespace NhaTro.Tests;

/// <summary>Meter readings and one-off fees saved before billing. Dates are fixed and in the past.</summary>
public class ReadingTests
{
    private const string M = "2026-12";

    private static object Fee(string name = "Gửi xe", long amount = 100_000) => new { name, amount };

    private record Typed(int roomId, int? newElectric, int? newWater, object[] fees, long version, int? tenantId = null);

    private static Typed Row(int roomId, int? e = 1355, int? w = 91, long version = 0, params object[] fees) =>
        new(roomId, e, w, fees, version);

    /// <summary>A <see cref="Typed"/> row that names no tenant is sent with the room's main one, as a page just loaded would.</summary>
    private static async Task<HttpResponseMessage> Put(HttpClient c, string month, params object[] rows)
    {
        var mains = (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK)).EnumerateArray()
            .Where(t => t.GetProperty("isMain").GetBoolean() && t.GetProperty("roomId").ValueKind == JsonValueKind.Number)
            .ToDictionary(t => t.GetProperty("roomId").GetInt32(), t => t.GetProperty("id").GetInt32());
        var sent = rows.Select(r => r is Typed { tenantId: null } x && mains.TryGetValue(x.roomId, out var id) ? x with { tenantId = id } : r).ToArray();
        return await c.PutAsJsonAsync("/api/readings", new { branchId = 1, month, rows = sent });
    }

    private static async Task<List<(int Room, string Status, long Version)>> Save(HttpClient c, params object[] rows) =>
        Results(await Put(c, M, rows).Ok(HttpStatusCode.OK));

    private static List<(int, string, long)> Results(JsonElement body) => body.GetProperty("rows").EnumerateArray()
        .Select(r => (r.GetProperty("roomId").GetInt32(), r.GetProperty("status").GetString()!, r.GetProperty("version").GetInt64())).ToList();

    private static Task<JsonElement> Month(HttpClient c, string month = M) => c.GetAsync($"/api/invoices?month={month}").Ok(HttpStatusCode.OK);

    private static async Task<JsonElement> Saved(HttpClient c, int room, string month = M) =>
        (await Month(c, month)).GetProperty("pending").EnumerateArray().Single(p => p.GetProperty("roomId").GetInt32() == room).GetProperty("saved");

    private static (int?, int?, string, long) Read(JsonElement saved)
    {
        static int? Int(JsonElement e) => e.ValueKind == JsonValueKind.Null ? null : e.GetInt32();
        return (Int(saved.GetProperty("newElectric")), Int(saved.GetProperty("newWater")),
            string.Join(";", saved.GetProperty("fees").EnumerateArray().Select(f => $"{f.GetProperty("name").GetString()}={f.GetProperty("amount").GetInt64()}")),
            saved.GetProperty("version").GetInt64());
    }

    /// <summary>Saves one row that must be accepted and returns its version, which only the server can read anything into.</summary>
    private static async Task<long> Kept(HttpClient c, object row)
    {
        var (_, status, version) = Assert.Single(await Save(c, row));
        Assert.Equal("saved", status);
        return version;
    }

    private static async Task Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await new NpgsqlCommand(sql, conn).ExecuteNonQueryAsync();
    }

    private static async Task<long> Stored(TestApp app)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        return (long)(await new NpgsqlCommand("SELECT count(*) FROM readings", conn).ExecuteScalarAsync())!;
    }

    private static async Task<(TestApp App, HttpClient C, int Room)> Start(TimeProvider? clock = null)
    {
        var app = await TestApp.StartAsync(clock);
        var c = await MoveOutBillTests.Prices(app);
        return (app, c, await c.AddRoom(Api.Room(e: 1300, w: 80)));
    }

    [Fact]
    public async Task Save_keeps_readings_and_fees_without_making_an_invoice()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        Assert.Equal(JsonValueKind.Null, (await Saved(c, room)).ValueKind);

        var v = await Kept(c, Row(room, fees: Fee("  Gửi xe  ")));

        Assert.NotEqual(0, v);
        Assert.Equal((1355, 91, "Gửi xe=100000", v), Read(await Saved(c, room)));
        var month = await Month(c);
        Assert.Empty(month.GetProperty("invoices").EnumerateArray());
        var pending = month.GetProperty("pending")[0];
        Assert.Equal((1300, 80), (pending.GetProperty("oldElectric").GetInt32(), pending.GetProperty("oldWater").GetInt32()));
    }

    [Fact]
    public async Task Version_changes_only_when_the_content_does()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var first = await Kept(c, Row(room, fees: Fee()));
        Assert.Equal(first, await Kept(c, Row(room, version: first, fees: Fee())));
        var second = await Kept(c, Row(room, version: first, fees: [Fee(), Fee("Rác", 20_000)]));
        Assert.NotEqual(first, second);
        Assert.Equal((1355, 91, "Gửi xe=100000;Rác=20000", second), Read(await Saved(c, room)));
        var third = await Kept(c, Row(room, e: 1360, version: second));
        Assert.NotEqual(second, third);
        Assert.Equal((1360, 91, "", third), Read(await Saved(c, room)));
    }

    [Fact]
    public async Task A_retry_after_a_lost_reply_is_saved_not_a_conflict()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var v = await Kept(c, Row(room, fees: Fee()));
        Assert.Equal(v, await Kept(c, Row(room, fees: Fee()))); // still version 0: the reply never came
        var changed = await Kept(c, Row(room, e: 1360, version: v, fees: Fee()));
        Assert.Equal(changed, await Kept(c, Row(room, e: 1360, version: v, fees: Fee())));
        Assert.Equal(0, await Kept(c, Row(room, null, null, changed)));
        Assert.Equal(0, await Kept(c, Row(room, null, null, changed)));
    }

    [Fact]
    public async Task A_page_from_before_the_row_was_billed_and_saved_again_gets_a_conflict()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var old = await Kept(c, Row(room));
        var invoice = (await c.Bill(room, M, 1355, 91).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        await c.DeleteAsync($"/api/invoices/{invoice}").Ok(HttpStatusCode.NoContent);
        var now = await Kept(c, Row(room, fees: Fee()));

        Assert.Equal([(room, "conflict", now)], await Save(c, Row(room, e: 1356, version: old)));
        Assert.Equal((1355, 91, "Gửi xe=100000", now), Read(await Saved(c, room)));
    }

    [Fact]
    public async Task Save_accepts_one_meter_only()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var v = await Kept(c, Row(room, w: null));
        Assert.Equal((1355, null, "", v), Read(await Saved(c, room)));
    }

    [Fact]
    public async Task Save_accepts_a_reading_below_the_old_one()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var v = await Kept(c, Row(room, e: 5, w: 0));
        Assert.Equal((5, 0, "", v), Read(await Saved(c, room)));
    }

    [Fact]
    public async Task Stale_version_changes_nothing_and_other_rooms_still_save()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var other = await c.AddRoom(Api.Room("P102", e: 0, w: 0));
        var v = await Kept(c, Row(room, fees: Fee()));

        var results = await Save(c, Row(room, e: 9999), Row(other, e: 7, w: 8));

        Assert.Equal((room, "conflict", v), results[0]);
        Assert.Equal((other, "saved"), (results[1].Room, results[1].Status));
        Assert.Equal((1355, 91, "Gửi xe=100000", v), Read(await Saved(c, room)));
        Assert.Equal((7, 8, "", results[1].Version), Read(await Saved(c, other)));
    }

    [Fact]
    public async Task A_room_already_billed_answers_billed()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var other = await c.AddRoom(Api.Room("P102", e: 0, w: 0));
        await c.Bill(room, M, 1355, 91).Ok(HttpStatusCode.Created);

        var results = await Save(c, Row(room), Row(other));
        Assert.Equal((room, "billed", 0L), results[0]);
        Assert.Equal((other, "saved"), (results[1].Room, results[1].Status));
        // An earlier month than the invoice is closed too.
        Assert.Equal([(room, "billed", 0)], Results(await Put(c, "2026-11", Row(room)).Ok(HttpStatusCode.OK)));
        Assert.Equal(1, await Stored(app));
    }

    [Fact]
    public async Task A_room_that_is_gone_answers_gone_and_the_others_still_save()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var branch = (await c.PostAsJsonAsync("/api/branches", new { name = "Nhà hai" }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        var far = await c.AddRoom(Api.Room("B1"), branch);
        var empty = await c.AddRoom(Api.Room("P102", tenant: null));
        var closed = await c.AddRoom(Api.Room("P103"));
        var before = await Kept(c, Row(closed));
        await Sql(app, $"""UPDATE rooms SET "IsActive" = false WHERE "Id" = {closed}""");

        var results = await Save(c, Row(far), Row(empty), Row(closed, null, null, before), Row(9999), Row(room));

        Assert.Equal([(far, "gone", 0L), (empty, "gone", 0L), (closed, "gone", 0L), (9999, "gone", 0L)], results[..4]);
        Assert.Equal((room, "saved"), (results[4].Room, results[4].Status));
        Assert.Equal(2, await Stored(app)); // the closed room's row is left as it was
        await c.PutAsJsonAsync("/api/readings", new { month = M, rows = new[] { Row(room) } }).ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Repeated_room_is_400()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        await Put(c, M, Row(room), Row(room)).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal(0, await Stored(app));
    }

    [Fact]
    public async Task Bad_reading_or_fee_is_400_and_saves_nothing()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var other = await c.AddRoom(Api.Room("P102"));
        object[] bad =
        [
            Row(other, e: -1), Row(other, w: -1), Row(other, e: 100_000_000), Row(other, w: 100_000_000),
            Row(other, fees: Fee(" ")), Row(other, fees: Fee(amount: 0)), Row(other, fees: Fee(amount: 999)),
            Row(other, fees: Enumerable.Range(0, 21).Select(i => Fee($"Phí {i}")).ToArray()),
            new { roomId = other, newElectric = 1, newWater = 1 }, // no version
        ];
        foreach (var row in bad) await Put(c, M, Row(room), row).ErrorOf(HttpStatusCode.BadRequest);
        foreach (var (row, text) in new[]
        {
            (Row(other, fees: Fee(amount: 999)), "Phòng P102: Khoản phát sinh 1: số tiền phải từ 1.000 đến 1.000.000.000."),
            (Row(other, e: -1), "Phòng P102: chỉ số mới phải từ 0 đến 99.999.999."),
        })
        {
            var r = await Put(c, M, Row(room), row);
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            var body = await r.Json();
            Assert.Equal((text, other), (body.GetProperty("error").GetString(), body.GetProperty("roomId").GetInt32()));
        }
        await Put(c, "12/2026", Row(room)).ErrorOf(HttpStatusCode.BadRequest);
        await Put(c, M).ErrorOf(HttpStatusCode.BadRequest);
        await Put(c, M, Enumerable.Range(1, 501).Select(i => Row(i)).ToArray()).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal(0, await Stored(app));
        await Kept(c, Row(other, fees: Fee(amount: 1_000)));
    }

    [Fact]
    public async Task Empty_row_removes_the_saved_reading()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var v = await Kept(c, Row(room, fees: Fee()));
        Assert.Equal(0, await Kept(c, Row(room, null, null, v)));
        Assert.Equal(JsonValueKind.Null, (await Saved(c, room)).ValueKind);
        Assert.Equal(0, await Stored(app));
        Assert.Equal(0, await Kept(c, Row(room, null, null)));
    }

    [Theory]
    [InlineData("invoice")]
    [InlineData("import")]
    [InlineData("move-out")]
    [InlineData("tenant leaves")]
    public async Task Creating_an_invoice_removes_the_saved_reading(string how)
    {
        var (app, c, room) = await Start(new FixedClock("2027-12-15"));
        await using var scope = app;
        foreach (var month in new[] { "2026-11", M, "2027-01" }) await Put(c, month, Row(room)).Ok(HttpStatusCode.OK);
        var bill = new { newElectric = 1355, newWater = 91 };

        if (how == "invoice") await c.Bill(room, M, 1355, 91).Ok(HttpStatusCode.Created);
        else if (how == "import")
            await c.PostAsJsonAsync("/api/invoices/import", new { month = M, rows = new[] { ImportRow(room, 2_358_000) } })
                .Ok(HttpStatusCode.Created);
        else if (how == "move-out")
            await c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = "2026-12-15", bill }).Ok(HttpStatusCode.OK);
        else
        {
            var id = (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK))[0].GetProperty("id").GetInt32();
            await MoveOutBillTests.Leave(c, id, "An", null, "2026-12-15", bill).Ok(HttpStatusCode.OK);
        }

        Assert.Equal(1, await Stored(app)); // only the later month is left
    }

    [Fact]
    public async Task Import_of_several_rooms_removes_their_readings_in_one_delete()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        using var counter = new SqlCounter(new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!) { Prefix = "DELETE FROM readings" };
        var rooms = new List<int> { room };
        using var selects = new SqlCounter(new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!) { Prefix = "SELECT" };
        var read = new List<int>();

        async Task Import(string month, int upTo)
        {
            while (rooms.Count < upTo) rooms.Add(await c.AddRoom(Api.Room($"R{rooms.Count}", e: 1300, w: 80)));
            var fresh = month == M ? rooms : rooms.Skip(2).ToList();
            foreach (var id in fresh) await Put(c, month, Row(id)).Ok(HttpStatusCode.OK);
            counter.Count = 0;
            selects.Count = 0;
            await c.PostAsJsonAsync("/api/invoices/import", new { month, rows = fresh.Select(id => ImportRow(id, 2_358_000)) })
                .Ok(HttpStatusCode.Created);
            Assert.Equal(1, counter.Count);
            read.Add(selects.Count);
            Assert.Equal(0, await Stored(app));
        }

        await Import(M, 2);
        await Import("2026-11", 7); // the five new rooms only
        Assert.Equal(read[0], read[1]);
    }

    private static object ImportRow(int roomId, long total) =>
        new { roomId, oldElectric = 1300, oldWater = 80, newElectric = 1355, newWater = 91, fees = Array.Empty<object>(), total };

    [Fact]
    public async Task Refused_import_keeps_the_saved_readings()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var v = await Kept(c, Row(room, fees: Fee()));
        await c.PostAsJsonAsync("/api/invoices/import", new { month = M, rows = new[] { ImportRow(room, 1) } }).ErrorOf(HttpStatusCode.Conflict);
        // Refused by the deposit step, after the invoice was added: the whole move-out rolls back, readings included.
        var error = await c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new
        {
            movedOn = "2026-12-15", bill = new { newElectric = 1355, newWater = 91 }, deposit = new { },
        }).ErrorOf(HttpStatusCode.Conflict);
        Assert.Equal("Phòng không có tiền cọc chưa tất toán.", error);
        Assert.Equal((1355, 91, "Gửi xe=100000", v), Read(await Saved(c, room)));
    }

    [Fact]
    public async Task New_main_tenant_does_not_see_the_old_ones_reading()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var old = await Kept(c, Row(room, fees: Fee()));
        var an = (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK))[0].GetProperty("id").GetInt32();
        await c.PutAsJsonAsync($"/api/tenants/{an}", Api.Tenant("An", "0901000000")).Ok(HttpStatusCode.OK); // leaves
        await c.AddTenant(Api.Tenant("Bình", "0902000000", roomId: room));

        Assert.Equal(JsonValueKind.Null, (await Saved(c, room)).ValueKind);
        Assert.Equal([(room, "conflict", 0L)], await Save(c, Row(room, e: 1, version: old)));
        var now = await Kept(c, Row(room, e: 1400));
        Assert.NotEqual(old, now);
        Assert.Equal((1400, 91, "", now), Read(await Saved(c, room)));
        Assert.Equal([(room, "conflict", now)], await Save(c, Row(room, version: old)));
    }

    private static async Task<int> TenantOf(HttpClient c, int room) =>
        (await Month(c)).GetProperty("pending").EnumerateArray().Single(p => p.GetProperty("roomId").GetInt32() == room).GetProperty("tenantId").GetInt32();

    [Fact]
    public async Task A_row_for_another_tenant_is_gone_and_stores_nothing()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var other = await c.AddRoom(Api.Room("P102"));
        var an = await TenantOf(c, room);
        await c.PutAsJsonAsync($"/api/tenants/{an}", Api.Tenant("An", "0901000000")).Ok(HttpStatusCode.OK); // leaves
        await c.AddTenant(Api.Tenant("Bình", "0902000000", roomId: room));
        var binh = await TenantOf(c, room);
        Assert.NotEqual(an, binh);

        var results = await Save(c, Row(room) with { tenantId = an }, Row(other));
        Assert.Equal((room, "gone", 0L), results[0]);
        Assert.Equal((other, "saved"), (results[1].Room, results[1].Status));
        // No tenantId at all.
        Assert.Equal([(room, "gone", 0L)], await Save(c, new { roomId = room, newElectric = 1355, newWater = 91, version = 0 }));
        Assert.Equal(1, await Stored(app));

        var v = await Kept(c, Row(room) with { tenantId = binh });
        // Even exactly what is stored is not "already saved" for someone else.
        Assert.Equal([(room, "gone", 0L)], await Save(c, Row(room, version: v) with { tenantId = an }));
        Assert.Equal((1355, 91, "", v), Read(await Saved(c, room)));
    }

    [Fact]
    public async Task Import_for_a_tenant_who_is_gone_bills_nothing()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var other = await c.AddRoom(Api.Room("P102", e: 1300, w: 80));
        var (an, neighbour) = (await TenantOf(c, room), await TenantOf(c, other));
        await c.PutAsJsonAsync($"/api/tenants/{an}", Api.Tenant("An", "0901000000")).Ok(HttpStatusCode.OK); // leaves
        await c.AddTenant(Api.Tenant("Bình", "0902000000", roomId: room));
        object Line(int id, int tenantId) => new
        {
            roomId = id, tenantId, oldElectric = 1300, oldWater = 80, newElectric = 1355, newWater = 91, fees = Array.Empty<object>(),
            total = 2_358_000,
        };

        var r = await c.PostAsJsonAsync("/api/invoices/import", new { month = M, rows = new[] { Line(other, neighbour), Line(room, an) } });
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        var body = await r.Json();
        Assert.Equal(("Phòng P101 đã đổi khách. Hãy xem lại rồi lập.", room), (body.GetProperty("error").GetString(), body.GetProperty("roomId").GetInt32()));
        Assert.Empty((await Month(c)).GetProperty("invoices").EnumerateArray());

        var binh = await TenantOf(c, room);
        await c.PostAsJsonAsync("/api/invoices/import", new { month = M, rows = new[] { Line(other, neighbour), Line(room, binh) } }).Ok(HttpStatusCode.Created);
    }

    /// <summary>Bills the room through either way in, saying what the page saw; null leaves a field out.</summary>
    private static Task<HttpResponseMessage> BillSeen(HttpClient c, string how, int room, long? readingVersion, int? tenantId = null)
    {
        var line = new Dictionary<string, object?>
        {
            ["roomId"] = room, ["newElectric"] = 1355, ["newWater"] = 91, ["fees"] = Array.Empty<object>(),
        };
        if (readingVersion is not null) line["readingVersion"] = readingVersion;
        if (tenantId is not null) line["tenantId"] = tenantId;
        if (how == "invoice")
        {
            line["month"] = M;
            return c.PostAsJsonAsync("/api/invoices", line);
        }
        (line["oldElectric"], line["oldWater"], line["total"]) = (1300, 80, 2_358_000);
        return c.PostAsJsonAsync("/api/invoices/import", new { month = M, rows = new[] { line } });
    }

    private static async Task Refused(Task<HttpResponseMessage> sent, int room, string text)
    {
        var r = await sent;
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        var body = await r.Json();
        Assert.Equal((text, room), (body.GetProperty("error").GetString(), body.GetProperty("roomId").GetInt32()));
    }

    private const string NewerText = "Số phòng P101 vừa được sửa ở máy khác. Hãy xem lại rồi lập.";

    [Theory]
    [InlineData("invoice")]
    [InlineData("import")]
    public async Task Billing_from_an_older_reading_is_refused_and_keeps_the_newer_one(string how)
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var seen = await Kept(c, Row(room));
        var now = await Kept(c, Row(room, e: 1360, version: seen, fees: Fee())); // another phone

        await Refused(BillSeen(c, how, room, seen), room, NewerText);
        await Refused(BillSeen(c, how, room, 0), room, NewerText); // saw nothing saved
        Assert.Empty((await Month(c)).GetProperty("invoices").EnumerateArray());
        Assert.Equal((1360, 91, "Gửi xe=100000", now), Read(await Saved(c, room)));

        await BillSeen(c, how, room, now).Ok(HttpStatusCode.Created);
        Assert.Equal(0, await Stored(app));
    }

    [Theory]
    [InlineData("invoice", 0L)]
    [InlineData("import", 0L)]
    [InlineData("invoice", null)]
    [InlineData("import", null)]
    public async Task Billing_with_nothing_newer_goes_through(string how, long? seen)
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        if (seen is null) await Kept(c, Row(room)); // left out: not checked
        await BillSeen(c, how, room, seen).Ok(HttpStatusCode.Created);
        Assert.Equal(0, await Stored(app));
    }

    [Theory]
    [InlineData("invoice")]
    [InlineData("import")]
    public async Task Billing_after_the_tenant_changed_is_refused_and_the_old_ones_reading_counts_as_none(string how)
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var an = await TenantOf(c, room);
        var old = await Kept(c, Row(room));
        await c.PutAsJsonAsync($"/api/tenants/{an}", Api.Tenant("An", "0901000000")).Ok(HttpStatusCode.OK); // leaves
        await c.AddTenant(Api.Tenant("Bình", "0902000000", roomId: room));
        var binh = await TenantOf(c, room);

        await Refused(BillSeen(c, how, room, old, an), room, "Phòng P101 đã đổi khách. Hãy xem lại rồi lập.");
        Assert.Empty((await Month(c)).GetProperty("invoices").EnumerateArray());
        await BillSeen(c, how, room, 0, binh).Ok(HttpStatusCode.Created);
    }

    [Fact]
    public async Task Deleting_the_person_or_the_room_deletes_the_reading()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var other = await c.AddRoom(Api.Room("P102"));
        await Save(c, Row(room), Row(other));
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await new NpgsqlCommand($"""DELETE FROM stays WHERE "RoomId" = {room}; DELETE FROM tenants WHERE "RoomId" = {room}""", conn).ExecuteNonQueryAsync();
        Assert.Equal(1, await Stored(app));
        await new NpgsqlCommand($"""DELETE FROM stays WHERE "RoomId" = {other}; DELETE FROM tenants WHERE "RoomId" = {other}""", conn).ExecuteNonQueryAsync();
        await new NpgsqlCommand($"""DELETE FROM rooms WHERE "Id" = {other}""", conn).ExecuteNonQueryAsync();
        Assert.Equal(0, await Stored(app));
    }

    [Fact]
    public async Task Two_saves_at_once_give_one_saved_and_one_conflict()
    {
        var (app, c, room) = await Start();
        await using var scope = app;
        var results = await Task.WhenAll(Save(c, Row(room, e: 1)), Save(c, Row(room, e: 2)));
        Assert.Equal(["conflict", "saved"], results.Select(r => r.Single().Status).Order());
        Assert.NotEqual(0, results[0].Single().Version);
        Assert.Equal(results[0].Single().Version, results[1].Single().Version); // the loser is told the winner's
    }

    [Fact]
    public async Task Query_count_does_not_grow_with_rooms()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var db = new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!;
        using var counter = new SqlCounter(db);
        var rooms = new List<int>();
        var versions = new Dictionary<int, long>();

        async Task<(int Put, int Get)> Count(int upTo)
        {
            while (rooms.Count < upTo) rooms.Add(await c.AddRoom(Api.Room($"R{rooms.Count:00}")));
            var rows = rooms.Select(id => Row(id, e: 200 + upTo, version: versions.GetValueOrDefault(id), fees: Fee())).ToArray();
            counter.Count = 0;
            var saved = await Save(c, rows);
            var put = counter.Count;
            foreach (var (room, status, version) in saved) { Assert.Equal("saved", status); versions[room] = version; }
            counter.Count = 0;
            await Month(c);
            return (put, counter.Count);
        }

        var small = await Count(2);
        var large = await Count(12);
        Assert.True(small.Put > 0 && small.Get > 0);
        Assert.Equal(small, large);
    }

    [Fact]
    public async Task Needs_login()
    {
        await using var app = await TestApp.StartAsync();
        var r = await app.CreateClient().PutAsJsonAsync("/api/readings", new { branchId = 1, month = M, rows = new[] { Row(1) } });
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
    }
}
