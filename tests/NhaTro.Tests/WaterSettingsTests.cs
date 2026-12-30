using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;

namespace NhaTro.Tests;

/// <summary>The way water is billed, of a branch and of a room, and the meter number asked for on the way back to it.</summary>
public class WaterSettingsTests
{
    private const string Month = "2026-11", Next = "2026-12";

    private static object Prices(string? mode = null, long water = 15_000, object[]? starts = null) =>
        new { electricPrice = 3_500, waterPrice = water, waterMode = mode, waterStarts = starts };

    private static object Start(int roomId, int? reading) => new { roomId, reading };

    private static Task<JsonElement> Save(HttpClient c, object body, int branch = 1) =>
        c.PutAsJsonAsync($"/api/settings?branchId={branch}", body).Ok(HttpStatusCode.OK);

    private static object Room(string name, string? mode = null, long? price = null, int? start = null, long rent = 2_000_000) =>
        new { name, floor = 1, monthlyRent = rent, initialElectric = 100, initialWater = 10, isActive = true, waterMode = mode, waterPrice = price, waterStart = start };

    private static async Task<JsonElement> Listed(HttpClient c, int id) =>
        (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().Single(r => r.GetProperty("id").GetInt32() == id);

    private static async Task<object?> Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        return await cmd.ExecuteScalarAsync() is var v && v is DBNull ? null : v;
    }

    private static async Task<int?> StoredStart(TestApp app, int room) =>
        (int?)await Sql(app, $"""SELECT "WaterStart" FROM rooms WHERE "Id" = {room}""");

    // A meter bill turned into one that no meter counts, without switching the branch.
    private static string OffMeterSql(int room, string month) =>
        $"""UPDATE invoices SET "WaterMode" = 'room', "NewWater" = "OldWater" WHERE "RoomId" = {room} AND "Month" = '{month}-01'""";

    private static async Task<int> BilledRoom(HttpClient c, string name, bool offMeter, TestApp app, string? own = null, long? price = null, int branch = 1)
    {
        var id = await c.AddRoom(new { name, floor = 1, monthlyRent = 2_000_000, tenantName = name, initialElectric = 100, initialWater = 10, isActive = true, waterMode = own, waterPrice = price }, branch);
        var metered = own is null or "meter";
        await c.PostAsJsonAsync("/api/invoices", new { roomId = id, month = Next, newElectric = 110, newWater = metered ? 12 : (int?)null }).Ok(HttpStatusCode.Created);
        if (offMeter && metered) await Sql(app, OffMeterSql(id, Next));
        return id;
    }

    [Theory]
    [InlineData("meter", 15_000)]
    [InlineData("person", 60_000)]
    [InlineData("room", 100_000)]
    [InlineData("none", 0)]
    public async Task A_branch_saves_every_way_and_an_old_page_keeps_it(string mode, long price)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        foreach (var answer in new[] { await Save(c, Prices(mode, price)), await c.GetAsync("/api/settings").Ok(HttpStatusCode.OK) })
        {
            Assert.Equal(mode, answer.GetProperty("waterMode").GetString());
            Assert.Equal(price, answer.GetProperty("waterPrice").GetInt64());
        }
        var old = await Save(c, new { electricPrice = 4_000, waterPrice = price });
        Assert.Equal(mode, old.GetProperty("waterMode").GetString());
    }

    [Theory]
    [InlineData("""{"electricPrice":1,"waterPrice":1,"waterMode":"gia"}""")]
    [InlineData("""{"electricPrice":1,"waterPrice":1,"waterMode":""}""")]
    [InlineData("""{"electricPrice":1,"waterPrice":-1,"waterMode":"person"}""")]
    [InlineData("""{"electricPrice":1,"waterPrice":1,"waterMode":"none"}""")]
    [InlineData("""{"electricPrice":1,"waterPrice":1,"waterStarts":[null]}""")]
    [InlineData("""{"electricPrice":1,"waterPrice":1,"waterStarts":[{"reading":1}]}""")]
    [InlineData("""{"electricPrice":1,"waterPrice":1,"waterStarts":[{"roomId":1,"reading":-1}]}""")]
    [InlineData("""{"electricPrice":1,"waterPrice":1,"waterStarts":[{"roomId":1}]}""")]
    public async Task A_bad_way_price_or_start_is_400_and_nothing_is_saved(string body)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PutAsync("/api/settings", new StringContent(body, System.Text.Encoding.UTF8, "application/json")).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal(0, (await c.GetAsync("/api/settings").Ok(HttpStatusCode.OK)).GetProperty("electricPrice").GetInt64());
    }

    [Fact]
    public async Task An_old_page_cannot_put_a_price_on_water_that_is_not_charged()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await Save(c, Prices("none", 0));
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 3_500, waterPrice = 15_000 }).ErrorOf(HttpStatusCode.BadRequest);
    }

    [Theory]
    [InlineData("meter", 20_000)]
    [InlineData("person", 60_000)]
    [InlineData("room", 100_000)]
    [InlineData("none", 0)]
    public async Task A_room_saves_its_own_way_and_an_old_page_keeps_it(string mode, long price)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        // Posted with a start: ignored, the room has no bills.
        var made = await c.PostAsJsonAsync("/api/rooms", Room("A", mode, price, start: 55)).Ok(HttpStatusCode.Created);
        var id = made.GetProperty("id").GetInt32();
        Assert.Null(await StoredStart(app, id));
        Assert.False(made.GetProperty("needsWaterStart").GetBoolean());

        await c.PutAsJsonAsync($"/api/rooms/{id}", Api.Room("A", rent: 3_000_000)).Ok(HttpStatusCode.OK); // names no water at all
        var room = await Listed(c, id);
        Assert.Equal(mode, room.GetProperty("waterMode").GetString());
        Assert.Equal(price, room.GetProperty("waterPrice").GetInt64());

        var back = await c.PutAsJsonAsync($"/api/rooms/{id}", Room("A")).Ok(HttpStatusCode.OK); // as the branch
        Assert.Equal(JsonValueKind.Null, back.GetProperty("waterMode").ValueKind);
        Assert.Equal(JsonValueKind.Null, back.GetProperty("waterPrice").ValueKind);
    }

    [Theory]
    [InlineData("gia", 1L, null)]
    [InlineData("person", -1L, null)]
    [InlineData("person", 1_000_000_001L, null)]
    [InlineData("person", null, null)]
    [InlineData("none", 1L, null)]
    [InlineData(null, 1L, null)]
    [InlineData("meter", 1L, -1)]
    public async Task A_bad_water_setting_of_a_room_is_400(string? mode, long? price, int? start)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PostAsJsonAsync("/api/rooms", Room("A", mode, price, start)).ErrorOf(HttpStatusCode.BadRequest);
        var id = await c.AddRoom(Api.Room("B"));
        await c.PutAsJsonAsync($"/api/rooms/{id}", Room("B", mode, price, start)).ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Back_to_the_meter_needs_a_start_for_every_room_that_follows_the_branch()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = await BilledRoom(c, "B", offMeter: true, app);
        var a = await BilledRoom(c, "A", offMeter: true, app);
        var metered = await BilledRoom(c, "C", offMeter: false, app);
        var empty = await c.AddRoom(Api.Room("D"));
        var own = await BilledRoom(c, "E", offMeter: true, app, own: "person", price: 50_000);
        // Its newest bill is by the meter again, an older one is not.
        var again = await BilledRoom(c, "F", offMeter: false, app);
        await Sql(app, $"""UPDATE invoices SET "Month" = '{Month}-01' WHERE "RoomId" = {again} AND "Month" = '{Next}-01'""");
        await Sql(app, OffMeterSql(again, Month));
        await c.Bill(again, Next, 120, 14).Ok(HttpStatusCode.Created);
        await Save(c, Prices("person", 60_000));
        Assert.True((await Listed(c, a)).GetProperty("needsWaterStart").GetBoolean());
        Assert.False((await Listed(c, metered)).GetProperty("needsWaterStart").GetBoolean());
        Assert.False((await Listed(c, empty)).GetProperty("needsWaterStart").GetBoolean());
        Assert.False((await Listed(c, again)).GetProperty("needsWaterStart").GetBoolean());

        foreach (var starts in new[] { null, new[] { Start(b, 30) } })
        {
            var r = await c.PutAsJsonAsync("/api/settings", Prices("meter", starts: starts));
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            var answer = await r.Json();
            Assert.False(string.IsNullOrWhiteSpace(answer.GetProperty("error").GetString()));
            Assert.Equal([(a, "A"), (b, "B")], answer.GetProperty("needStart").EnumerateArray()
                .Select(x => (x.GetProperty("roomId").GetInt32(), x.GetProperty("roomName").GetString()!)));
        }
        // A start for a room that needs none refuses the whole save.
        foreach (var extra in new[] { metered, empty, own, 999_999, a })
            await c.PutAsJsonAsync("/api/settings", Prices("meter", starts: [Start(a, 20), Start(b, 30), Start(extra, 5)])).ErrorOf(HttpStatusCode.BadRequest);
        var kept = await c.GetAsync("/api/settings").Ok(HttpStatusCode.OK);
        Assert.Equal("person", kept.GetProperty("waterMode").GetString());
        Assert.Null(await StoredStart(app, a));
        Assert.Null(await StoredStart(app, b));

        var version = (await Listed(c, a)).GetProperty("version").GetUInt32();
        await Save(c, Prices("meter", starts: [Start(a, 20), Start(b, 30)]));
        Assert.Equal(20, await StoredStart(app, a));
        Assert.Equal(30, await StoredStart(app, b));
        Assert.Null(await StoredStart(app, metered));
        Assert.NotEqual(version, (await Listed(c, a)).GetProperty("version").GetUInt32());

        // Already by the meter: saving prices asks for nothing and keeps the starts; a start now is refused.
        await Save(c, Prices("meter", 16_000));
        await c.PutAsJsonAsync("/api/settings", Prices("meter", starts: [Start(a, 99)])).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal(20, await StoredStart(app, a));

        Assert.Null(await StoredStart(app, own)); // a room with its own way is never touched
        // Leaving keeps the starts, yet the way back asks again: the newest bill decides, never a stored start.
        await Save(c, Prices("room", 100_000));
        Assert.Equal(20, await StoredStart(app, a));
        Assert.Equal(30, await StoredStart(app, b));
        await c.PutAsJsonAsync("/api/settings", Prices("meter")).ErrorOf(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task A_start_survives_a_trip_off_the_meter_that_no_bill_saw()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var id = await c.AddRoom(Api.Room("A"));
        await c.Bill(id, Month, 110, 12).Ok(HttpStatusCode.Created);
        await Sql(app, OffMeterSql(id, Month));
        await Save(c, Prices("person", 60_000));
        await Save(c, Prices("meter", starts: [Start(id, 40)]));
        var bill = (await c.Bill(id, Next, 120, 45).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

        await Save(c, Prices("person", 60_000));
        await Save(c, Prices("meter")); // the newest bill is by the meter: nothing is asked
        Assert.True((await c.DeleteAsync($"/api/invoices/{bill}")).IsSuccessStatusCode);
        Assert.Equal(40, await StoredStart(app, id));
        Assert.True((await Listed(c, id)).GetProperty("needsWaterStart").GetBoolean());
    }

    [Fact]
    public async Task A_room_going_back_to_the_meter_needs_a_start()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var id = await BilledRoom(c, "A", offMeter: true, app, own: "room", price: 100_000);

        await c.PutAsJsonAsync($"/api/rooms/{id}", Room("A", rent: 3_000_000)).ErrorOf(HttpStatusCode.Conflict); // the branch: by the meter
        await c.PutAsJsonAsync($"/api/rooms/{id}", Room("A", "meter", 20_000)).ErrorOf(HttpStatusCode.Conflict);
        Assert.Equal("room", (await Listed(c, id)).GetProperty("waterMode").GetString());
        Assert.Equal(2_000_000, (await Listed(c, id)).GetProperty("monthlyRent").GetInt64());

        await c.PutAsJsonAsync($"/api/rooms/{id}", Room("A", start: 40)).Ok(HttpStatusCode.OK);
        Assert.Equal(40, await StoredStart(app, id));
        // Still by the meter: kept when none is sent, by an old page too, and replaced by a new one.
        await c.PutAsJsonAsync($"/api/rooms/{id}", Room("A", "meter", 20_000)).Ok(HttpStatusCode.OK);
        await c.PutAsJsonAsync($"/api/rooms/{id}", Api.Room("A")).Ok(HttpStatusCode.OK);
        Assert.Equal(40, await StoredStart(app, id));
        var version = (await Listed(c, id)).GetProperty("version").GetUInt32();
        var changed = await c.PutAsJsonAsync($"/api/rooms/{id}", Room("A", "meter", 20_000, start: 45)).Ok(HttpStatusCode.OK);
        Assert.Equal(45, await StoredStart(app, id));
        Assert.NotEqual(version, changed.GetProperty("version").GetUInt32());

        // Off the meter: a start is not taken and the stored one stays, but the way back still asks.
        await c.PutAsJsonAsync($"/api/rooms/{id}", Room("A", "person", 50_000, start: 50)).Ok(HttpStatusCode.OK);
        Assert.Equal(45, await StoredStart(app, id));
        await c.PutAsJsonAsync($"/api/rooms/{id}", Room("A", "meter", 20_000)).ErrorOf(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task The_branchs_way_counts_for_a_room_without_its_own_and_a_metered_room_takes_no_start()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var off = await BilledRoom(c, "A", offMeter: true, app);
        var on = await BilledRoom(c, "B", offMeter: false, app);
        await Save(c, Prices("person", 60_000));
        await c.PutAsJsonAsync($"/api/rooms/{off}", Room("A", rent: 3_000_000, start: 5)).Ok(HttpStatusCode.OK);
        Assert.Null(await StoredStart(app, off)); // still per person
        await c.PutAsJsonAsync($"/api/rooms/{off}", Room("A", "meter", 20_000)).ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync($"/api/rooms/{on}", Room("B", "meter", 20_000, start: 77)).Ok(HttpStatusCode.OK);
        Assert.Null(await StoredStart(app, on)); // goes on from its last bill
    }

    [Fact]
    public async Task Another_branch_and_another_owner_are_out_of_reach()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var mine = await BilledRoom(c, "A", offMeter: true, app);
        await c.PostAsJsonAsync("/api/branches", new { name = "Nhà B" }).Ok(HttpStatusCode.Created);
        var there = await BilledRoom(c, "B", offMeter: true, app, branch: 2);
        await Save(c, Prices("person", 60_000));
        await Save(c, Prices("person", 60_000), branch: 2);
        await c.PutAsJsonAsync("/api/settings", Prices("meter", starts: [Start(mine, 20), Start(there, 30)])).ErrorOf(HttpStatusCode.BadRequest);

        var (other, _, branch) = await app.SecondOwnerAsync();
        await other.PutAsJsonAsync("/api/settings?branchId=1", Prices("meter", starts: [Start(mine, 20)])).ErrorOf(HttpStatusCode.BadRequest);
        await Save(other, Prices("person", 1_000), branch);
        await other.PutAsJsonAsync($"/api/settings?branchId={branch}", Prices("meter", starts: [Start(mine, 20)])).ErrorOf(HttpStatusCode.BadRequest);
        await other.PutAsJsonAsync($"/api/rooms/{mine}", Room("A", "meter", 1, start: 20)).ErrorOf(HttpStatusCode.NotFound);

        Assert.Null(await StoredStart(app, mine));
        Assert.Null(await StoredStart(app, there));
        Assert.Equal("person", (await c.GetAsync("/api/settings").Ok(HttpStatusCode.OK)).GetProperty("waterMode").GetString());
    }

    [Fact]
    public async Task A_bill_made_at_the_same_moment_is_seen()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var id = await BilledRoom(c, "A", offMeter: false, app);
        await Save(c, Prices("person", 60_000));

        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var tx = await conn.BeginTransactionAsync();
        // As making an invoice does: the room first, then the bill.
        await using (var cmd = new NpgsqlCommand($"""SELECT 1 FROM rooms WHERE "Id" = {id} FOR UPDATE; {OffMeterSql(id, Next)}""", conn, tx))
            await cmd.ExecuteNonQueryAsync();
        var save = c.PutAsJsonAsync("/api/settings", Prices("meter"));
        for (var i = 0; i < 200 && !save.IsCompleted && (long)(await Sql(app,
            "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"))! == 0; i++)
            await Task.Delay(50);
        Assert.False(save.IsCompleted);
        await tx.CommitAsync();
        await save.ErrorOf(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task The_sql_commands_do_not_grow_with_the_rooms()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PostAsJsonAsync("/api/branches", new { name = "Nhà B" }).Ok(HttpStatusCode.Created);
        var few = new[] { await BilledRoom(c, "A", offMeter: true, app) };
        var many = new List<int>();
        foreach (var name in new[] { "B", "C", "D", "E", "F", "G" }) many.Add(await BilledRoom(c, name, offMeter: true, app, branch: 2));

        using var sql = new SqlCounter(new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!);
        async Task<int[]> Count(int branch, IEnumerable<int> rooms)
        {
            var seen = new List<int>();
            async Task Measure(Func<Task> call)
            {
                var before = sql.Count;
                await call();
                seen.Add(sql.Count - before);
            }
            await Measure(() => Save(c, Prices("person", 60_000), branch));
            await Measure(() => c.PutAsJsonAsync($"/api/settings?branchId={branch}", Prices("meter")).ErrorOf(HttpStatusCode.Conflict));
            await Measure(() => Save(c, Prices("meter", starts: [.. rooms.Select(r => Start(r, 20))]), branch));
            await Measure(() => Save(c, Prices("room", 100_000), branch));
            await Measure(() => c.GetAsync($"/api/rooms?branchId={branch}").Ok(HttpStatusCode.OK));
            return [.. seen];
        }
        var one = await Count(1, few);
        Assert.All(one, n => Assert.True(n > 0));
        Assert.Equal(one, await Count(2, many));
    }

    /// <summary>Counts the commands EF Core runs against one test's database.</summary>
    private sealed class SqlCounter : IObserver<DiagnosticListener>, IObserver<KeyValuePair<string, object?>>, IDisposable
    {
        private readonly string _database;
        private readonly List<IDisposable> _subscriptions = [];
        private int _count;

        public SqlCounter(string database)
        {
            _database = database;
            _subscriptions.Add(DiagnosticListener.AllListeners.Subscribe(this));
        }

        public int Count => _count;

        public void OnNext(DiagnosticListener l)
        {
            if (l.Name == "Microsoft.EntityFrameworkCore") lock (_subscriptions) _subscriptions.Add(l.Subscribe(this));
        }

        public void OnNext(KeyValuePair<string, object?> e)
        {
            if (e.Value is CommandExecutedEventData d && d.Command.Connection?.Database == _database) Interlocked.Increment(ref _count);
        }

        public void OnCompleted() { }
        public void OnError(Exception error) { }

        public void Dispose()
        {
            lock (_subscriptions) foreach (var s in _subscriptions) s.Dispose();
        }
    }
}
