using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;

namespace NhaTro.Tests;

/// <summary>Invoices for the four ways water is billed. Dates are fixed and in the past.</summary>
public class WaterBillTests
{
    private const string WayChanged = "Cách tính nước vừa đổi. Hãy tải lại trang rồi lập.";
    private const string BadPeople = "Số người phải từ 1 đến 99.";

    internal static async Task Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        await cmd.ExecuteNonQueryAsync();
    }

    // Settings and rooms are switched in the database: only the way they end up matters to a bill.
    internal static Task Branch(TestApp app, string mode, long price) =>
        Sql(app, $"""UPDATE settings SET "WaterMode" = '{mode}', "WaterPrice" = {price} WHERE "BranchId" = 1""");

    internal static Task Own(TestApp app, int room, string mode, long price) =>
        Sql(app, $"""UPDATE rooms SET "WaterMode" = '{mode}', "WaterPrice" = {price} WHERE "Id" = {room}""");

    private static Task Start(TestApp app, int room, int reading) =>
        Sql(app, $"""UPDATE rooms SET "WaterStart" = {reading} WHERE "Id" = {room}""");

    /// <summary>Electricity 3.500, rent 2.000.000, no monthly fees; one room with its main tenant and as many roommates as asked.</summary>
    private static async Task<(HttpClient C, int Room)> Setup(TestApp app, string mode, long price, int people = 1)
    {
        var c = await MoveOutBillTests.Prices(app);
        await Branch(app, mode, price);
        var room = await c.AddRoom();
        for (var i = 1; i < people; i++) await c.AddTenant(Api.Tenant($"Bạn {i}", roomId: room));
        return (c, room);
    }

    private static Task<HttpResponseMessage> Create(HttpClient c, int room, string month, int? newWater = null, int? people = null, int? days = null, int newElectric = 110) =>
        c.PostAsJsonAsync("/api/invoices", new { roomId = room, month, newElectric, newWater, waterPeople = people, days });

    private static Task<HttpResponseMessage> Edit(HttpClient c, JsonElement inv, int? newWater = null, int? people = null, uint? version = null) =>
        c.PutAsJsonAsync($"/api/invoices/{Int(inv, "id")}", new
        {
            newElectric = Int(inv, "newElectric"), newWater, waterPeople = people, version = version ?? inv.GetProperty("version").GetUInt32(),
        });

    private static Task<HttpResponseMessage> Leave(HttpClient c, int room, string movedOn, int? newWater = null, int? people = null) =>
        c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn, bill = new { newElectric = 110, newWater, waterPeople = people } });

    private static Task<JsonElement> Month(HttpClient c, string m) => c.GetAsync($"/api/invoices?month={m}").Ok(HttpStatusCode.OK);
    private static async Task<JsonElement> Only(HttpClient c, string m) => Assert.Single((await Month(c, m)).GetProperty("invoices").EnumerateArray());
    private static async Task<JsonElement> Pending(HttpClient c, string m) => Assert.Single((await Month(c, m)).GetProperty("pending").EnumerateArray());

    private static int Int(JsonElement e, string name) => e.GetProperty(name).GetInt32();
    private static long Long(JsonElement e, string name) => e.GetProperty(name).GetInt64();
    private static int? Maybe(JsonElement e, string name) => e.GetProperty(name).ValueKind == JsonValueKind.Null ? null : Int(e, name);

    /// <summary>The water fields as a bill states them.</summary>
    private static (string?, int?, long, int, int) WaterOf(JsonElement i) =>
        (i.GetProperty("waterMode").GetString(), Maybe(i, "waterPeople"), Long(i, "waterFixed"), Int(i, "oldWater"), Int(i, "newWater"));

    private const long Rent = 2_000_000, Power = 10 * 3_500; // readings 100 -> 110

    // mode, price, new water sent, people billed, water line, total of a whole month with 3 people in the room
    public static TheoryData<string, long, int?, int?, long, long> Ways => new()
    {
        { "meter", 15_000, 14, null, 0, Rent + Power + 4 * 15_000 },
        { "person", 60_000, null, 3, 180_000, Rent + Power + 180_000 },
        { "room", 100_000, null, null, 100_000, Rent + Power + 100_000 },
        { "none", 0, null, null, 0, Rent + Power },
    };

    [Theory]
    [MemberData(nameof(Ways))]
    public async Task Each_way_is_listed_billed_and_edited(string mode, long price, int? newWater, int? people, long line, long total)
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, mode, price, people: 3);

        var pending = await Pending(c, "2026-11");
        Assert.Equal((mode, 3, price, 10), (pending.GetProperty("waterMode").GetString(), Int(pending, "people"), Long(pending, "waterPrice"), Int(pending, "oldWater")));

        var inv = await Create(c, room, "2026-11", newWater).Ok(HttpStatusCode.Created);
        Assert.Equal((mode, people, line, 10, newWater ?? 10), WaterOf(inv));
        Assert.Equal((price, total), (Long(inv, "waterPrice"), Long(inv, "total")));

        var edited = await Edit(c, inv, newWater, people).Ok(HttpStatusCode.OK);
        Assert.Equal((WaterOf(inv), total), (WaterOf(edited), Long(edited, "total")));

        // The next month says what was used only when a meter counted it.
        var previous = (await Pending(c, "2026-12")).GetProperty("previous");
        Assert.Equal(mode == "meter" ? 4 : null, Maybe(previous, "water"));
        Assert.Equal(10, Int(previous, "electric"));
        var next = await Create(c, room, "2026-12", newWater, newElectric: 120).Ok(HttpStatusCode.Created);
        Assert.Equal(mode == "meter" ? 4 : null, Maybe(next.GetProperty("previous"), "water"));
    }

    [Theory]
    [MemberData(nameof(Ways))]
    public async Task Each_way_is_billed_at_move_out_with_the_people_there_before_leaving(string mode, long price, int? newWater, int? people, long line, long total)
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, mode, price, people: 3);
        await Leave(c, room, "2026-11-30", newWater).Ok(HttpStatusCode.OK);
        var inv = await Only(c, "2026-11");
        Assert.Equal((mode, people, line, 10, newWater ?? 10), WaterOf(inv));
        Assert.Equal(total, Long(inv, "total"));
    }

    // Easy to get wrong, 1: 15 of 30 days, 2 people at 60.000 pay 60.000 of water.
    [Fact]
    public async Task Half_a_month_is_half_the_price_per_person()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, "person", 60_000, people: 2);
        await Leave(c, room, "2026-11-15").Ok(HttpStatusCode.OK);
        var inv = await Only(c, "2026-11");
        Assert.Equal((2, 60_000L, 15), (Int(inv, "waterPeople"), Long(inv, "waterFixed"), Int(inv, "days")));

        // Changing the people keeps the invoice's own price and days, whatever the branch charges now.
        await Branch(app, "room", 999_000);
        var one = await Edit(c, inv, people: 1).Ok(HttpStatusCode.OK);
        Assert.Equal(("person", 1, 30_000L), (one.GetProperty("waterMode").GetString(), Int(one, "waterPeople"), Long(one, "waterFixed")));
        Assert.Equal(Long(inv, "total") - 30_000, Long(one, "total"));
    }

    [Fact]
    public async Task Move_out_through_the_person_bills_who_was_there()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, "person", 60_000);
        var an = (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK))[0].GetProperty("id").GetInt32();
        await MoveOutBillTests.Leave(c, an, "An", null, "2026-11-30", new { newElectric = 110, waterPeople = 4 }).Ok(HttpStatusCode.OK);
        var inv = await Only(c, "2026-11");
        Assert.Equal((4, 240_000L), (Int(inv, "waterPeople"), Long(inv, "waterFixed")));
    }

    [Fact]
    public async Task Part_month_by_room_and_people_given_on_create()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, "room", 100_000);
        Assert.Equal(50_000, Long(await Create(c, room, "2026-11", days: 15).Ok(HttpStatusCode.Created), "waterFixed"));
        await Branch(app, "person", 60_000);
        var inv = await Create(c, room, "2026-12", people: 5).Ok(HttpStatusCode.Created);
        Assert.Equal((5, 300_000L), (Int(inv, "waterPeople"), Long(inv, "waterFixed")));
    }

    [Theory]
    [InlineData("meter", null, null)]
    [InlineData("meter", 14, 2)]
    [InlineData("person", 14, null)]
    [InlineData("room", 10, null)]
    [InlineData("room", null, 2)]
    [InlineData("none", 10, null)]
    [InlineData("none", null, 1)]
    public async Task A_field_of_another_way_is_refused(string mode, int? newWater, int? people)
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, mode, mode == "none" ? 0 : 50_000);
        Assert.Equal(WayChanged, await Create(c, room, "2026-11", newWater, people).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(WayChanged, await Leave(c, room, "2026-11-30", newWater, people).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(0, (await Month(c, "2026-11")).GetProperty("invoices").GetArrayLength());

        var right = mode == "meter" ? 14 : (int?)null;
        var inv = await Create(c, room, "2026-11", right).Ok(HttpStatusCode.Created);
        Assert.Equal(WayChanged, await Edit(c, inv, newWater, people).ErrorOf(HttpStatusCode.BadRequest));
    }

    // Without the meter on either side the fields sent look alike, so the page names the way it showed.
    [Theory]
    [InlineData("room", "person")]
    [InlineData("room", "none")]
    [InlineData("none", "room")]
    public async Task A_page_that_showed_another_way_is_refused(string shown, string now)
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, now, now == "none" ? 0 : 60_000, people: 2);
        Task<HttpResponseMessage> Bill(string mode) =>
            c.PostAsJsonAsync("/api/invoices", new { roomId = room, month = "2026-11", newElectric = 110, waterMode = mode });
        Assert.Equal(WayChanged, await Bill(shown).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(WayChanged, await c.PostAsJsonAsync($"/api/rooms/{room}/move-out",
            new { movedOn = "2026-11-30", bill = new { newElectric = 110, waterMode = shown } }).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(0, (await Month(c, "2026-11")).GetProperty("invoices").GetArrayLength());
        await Bill(now).Ok(HttpStatusCode.Created);
    }

    [Fact]
    public async Task People_outside_1_to_99_are_refused_and_needed_on_an_edit()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, "person", 1_000);
        foreach (var bad in new[] { 0, 100, -1 })
        {
            Assert.Equal(BadPeople, await Create(c, room, "2026-11", people: bad).ErrorOf(HttpStatusCode.BadRequest));
            Assert.Equal(BadPeople, await Leave(c, room, "2026-11-30", people: bad).ErrorOf(HttpStatusCode.BadRequest));
        }
        var inv = await Create(c, room, "2026-11", people: 99).Ok(HttpStatusCode.Created);
        foreach (var bad in new[] { 0, 100 }) Assert.Equal(BadPeople, await Edit(c, inv, people: bad).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(WayChanged, await Edit(c, inv).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(99_000, Long(await Only(c, "2026-11"), "waterFixed"));
    }

    // Easy to get wrong, 5: the total never drops below what was paid.
    [Fact]
    public async Task Editing_people_keeps_the_rules_of_an_edit()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, "person", 60_000, people: 3);
        var first = await Create(c, room, "2026-11").Ok(HttpStatusCode.Created);
        await Create(c, room, "2026-12", newElectric: 120).Ok(HttpStatusCode.Created);
        var owed = Long(first, "total");
        await c.PostAsJsonAsync($"/api/rooms/{room}/payments",
            new { tenantName = "An", amount = owed - 50_000, paidOn = "2026-11-30", method = "cash" }).Ok(HttpStatusCode.Created);
        var paid = (await Month(c, "2026-11")).GetProperty("invoices")[0];
        Assert.Contains("Khách đã trả", await Edit(c, paid, people: 2).ErrorOf(HttpStatusCode.Conflict)); // 60.000 less

        var version = paid.GetProperty("version").GetUInt32();
        var due = owed - Long(paid, "paid");
        await c.PostAsJsonAsync($"/api/invoices/{Int(paid, "id")}/sent", new { sent = true, due }).Ok(HttpStatusCode.OK);
        var sent = await Only(c, "2026-11");
        var more = await Edit(c, sent, people: 4).Ok(HttpStatusCode.OK); // not the newest invoice: no month depends on it
        Assert.Equal((owed + 60_000, JsonValueKind.Null), (Long(more, "total"), more.GetProperty("sentAt").ValueKind));
        var stale = await (await Edit(c, more, people: 3, version: version)).Json();
        Assert.Equal("stale", stale.GetProperty("code").GetString());
    }

    [Fact]
    public async Task A_later_price_or_way_leaves_old_invoices_alone()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, "person", 60_000, people: 2);
        var before = await Create(c, room, "2026-11").Ok(HttpStatusCode.Created);
        await Branch(app, "person", 90_000);
        await c.AddTenant(Api.Tenant("Chi", roomId: room));
        Assert.Equal(before.GetRawText(), (await Only(c, "2026-11")).GetRawText());
        await Branch(app, "meter", 15_000);
        var after = await Only(c, "2026-11");
        Assert.Equal((WaterOf(before), Long(before, "total"), 60_000L), (WaterOf(after), Long(after, "total"), Long(after, "waterPrice")));
    }

    // Easy to get wrong, 2 and 4: meter, then a fixed sum, then the meter again.
    [Fact]
    public async Task Back_on_the_meter_starts_from_the_reading_given_even_after_deleting_the_newest()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, "meter", 15_000);
        await Create(c, room, "2026-09", 14).Ok(HttpStatusCode.Created);
        await Branch(app, "room", 100_000);
        var fixedSum = await Create(c, room, "2026-10", newElectric: 120).Ok(HttpStatusCode.Created);
        Assert.Equal((14, 14), (Int(fixedSum, "oldWater"), Int(fixedSum, "newWater")));
        await Branch(app, "meter", 15_000);
        await Start(app, room, 50);

        Assert.Equal(50, Int(await Pending(c, "2026-11"), "oldWater"));
        await Create(c, room, "2026-11", 49, newElectric: 130).ErrorOf(HttpStatusCode.BadRequest);
        var back = await Create(c, room, "2026-11", 53, newElectric: 130).Ok(HttpStatusCode.Created);
        Assert.Equal((50, 3 * 15_000L), (Int(back, "oldWater"), Long(back, "total") - Rent - Power));
        // The newest is by the meter again: the next month follows it, not the start.
        Assert.Equal(53, Int(await Pending(c, "2026-12"), "oldWater"));

        await c.DeleteAsync($"/api/invoices/{Int(back, "id")}").Ok(HttpStatusCode.NoContent);
        Assert.Equal(50, Int(await Pending(c, "2026-11"), "oldWater"));
        Assert.Equal(50, Int(await Create(c, room, "2026-11", 55, newElectric: 130).Ok(HttpStatusCode.Created), "oldWater"));
    }

    // Easy to get wrong, 3 (bills): a room's own way does not follow the branch.
    [Fact]
    public async Task A_room_with_its_own_way_beside_one_that_follows_the_branch()
    {
        await using var app = await TestApp.StartAsync();
        var (c, follows) = await Setup(app, "person", 60_000);
        var own = await c.AddRoom(Api.Room("P102", tenant: "Bình", phone: null));
        await Own(app, own, "room", 80_000);
        var pending = (await Month(c, "2026-11")).GetProperty("pending");
        Assert.Equal([("person", 60_000L), ("room", 80_000L)],
            pending.EnumerateArray().Select(p => (p.GetProperty("waterMode").GetString()!, Long(p, "waterPrice"))));
        await Branch(app, "meter", 15_000);
        Assert.Equal(80_000, Long(await Create(c, own, "2026-11").Ok(HttpStatusCode.Created), "waterFixed"));
        Assert.Equal(4 * 15_000, Long(await Create(c, follows, "2026-11", 14).Ok(HttpStatusCode.Created), "total") - Rent - Power);
    }

    [Fact]
    public async Task A_noted_water_reading_is_ignored_for_a_room_not_by_the_meter()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room) = await Setup(app, "meter", 15_000);
        var tenantId = Int(await Pending(c, "2026-11"), "tenantId");
        async Task<JsonElement> Save(int? e, int? w, long version) => Assert.Single((await c.PutAsJsonAsync("/api/readings",
                new { branchId = 1, month = "2026-11", rows = new[] { new { roomId = room, tenantId, newElectric = e, newWater = w, version } } })
            .Ok(HttpStatusCode.OK)).GetProperty("rows").EnumerateArray());

        await Save(108, 12, 0);
        await Branch(app, "room", 100_000);
        var saved = (await Pending(c, "2026-11")).GetProperty("saved");
        Assert.Equal((108, null), (Int(saved, "newElectric"), Maybe(saved, "newWater")));

        var row = await Save(110, 13, saved.GetProperty("version").GetInt64());
        Assert.Equal("saved", row.GetProperty("status").GetString());
        await Branch(app, "meter", 15_000);
        Assert.Null(Maybe((await Pending(c, "2026-11")).GetProperty("saved"), "newWater"));
    }

    [Fact]
    public async Task The_pending_list_takes_the_same_number_of_commands_however_many_rooms()
    {
        await using var app = await TestApp.StartAsync();
        var (c, _) = await Setup(app, "person", 60_000);
        using var counter = new SqlCounter(new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!);
        async Task<int> Measure()
        {
            counter.Count = 0;
            await Month(c, "2026-11");
            return counter.Count;
        }

        var one = await Measure();
        for (var i = 0; i < 8; i++) await Own(app, await c.AddRoom(Api.Room($"R{i}", tenant: $"T{i}", phone: null)), "room", 70_000);
        Assert.True(one > 0);
        Assert.Equal(one, await Measure());
    }
}
