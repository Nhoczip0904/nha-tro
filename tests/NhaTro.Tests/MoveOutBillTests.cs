using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using NhaTro.Features;

namespace NhaTro.Tests;

/// <summary>Move-out with a closing invoice, saved in the same transaction as the move. Dates are fixed and in the past.</summary>
[CollectionDefinition("culture", DisableParallelization = true)]
public class CultureCollection;

public class MoveOutBillTests
{
    internal static async Task<HttpClient> Prices(TestApp app)
    {
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 3_500, waterPrice = 15_000 }).Ok(HttpStatusCode.OK);
        return c;
    }

    internal static async Task<int> Person(HttpClient c, string name, int? room, bool? main = null, string? movedOn = null) =>
        (await c.PostAsJsonAsync("/api/tenants", new { name, roomId = room, isMain = main, movedOn }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

    internal static Task<HttpResponseMessage> Leave(HttpClient c, int id, string name, int? room, string movedOn, object? bill) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = room, movedOn, bill });

    internal static object Bill(int e, int w, object? fees = null) => new { newElectric = e, newWater = w, fees };

    private static async Task<JsonElement> Invoices(HttpClient c, string m) =>
        (await c.GetAsync($"/api/invoices?month={m}").Ok(HttpStatusCode.OK)).GetProperty("invoices");

    private static async Task<JsonElement> Tenant(HttpClient c, int id) =>
        (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK)).EnumerateArray().Single(t => t.GetProperty("id").GetInt32() == id);

    private static async Task<JsonElement> Stay(HttpClient c, int room) =>
        (await c.GetAsync($"/api/rooms/{room}/history").Ok(HttpStatusCode.OK)).GetProperty("stays")[0];

    private static async Task AssertUnchanged(HttpClient c, int id, int room, string month = "2026-12")
    {
        Assert.Equal(room, (await Tenant(c, id)).GetProperty("roomId").GetInt32());
        Assert.Equal(0, (await Invoices(c, month)).GetArrayLength());
    }

    // Rule changed (Trả cả phòng): a mid-month invoice only when the room ends up empty, so main + bill while a roommate stays is 400.
    [Fact]
    public async Task Main_leaves_with_bill_while_roommate_stays_is_400_and_nothing_changes()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true);
        await Person(c, "Bình", room);
        var error = await Leave(c, an, "An", null, "2026-12-15", Bill(130, 15)).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal("Phòng còn người ở, hóa đơn tháng này lập vào cuối tháng.", error);
        await AssertUnchanged(c, an, room);
    }

    [Fact]
    public async Task Main_leaves_alone_room_becomes_vacant_and_stay_closes()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true);
        await Leave(c, an, "An", null, "2026-12-15", Bill(110, 11)).Ok(HttpStatusCode.OK);

        Assert.Equal(1, (await Invoices(c, "2026-12")).GetArrayLength());
        var pending = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("pending");
        Assert.Equal(0, pending.GetArrayLength());
        var stays = await c.GetAsync($"/api/rooms/{room}/history").Ok(HttpStatusCode.OK);
        Assert.Contains("2026-12-15", stays.GetRawText());
    }

    [Fact]
    public async Task Reading_below_old_is_400_and_nothing_changes()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true);
        await Leave(c, an, "An", null, "2026-12-15", Bill(99, 11)).ErrorOf(HttpStatusCode.BadRequest);
        await AssertUnchanged(c, an, room);
    }

    [Fact]
    public async Task Month_with_regular_invoice_is_409_and_person_stays()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true);
        await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
        await Leave(c, an, "An", null, "2026-12-15", Bill(130, 15)).ErrorOf(HttpStatusCode.Conflict);
        Assert.Equal(room, (await Tenant(c, an)).GetProperty("roomId").GetInt32());
        Assert.Equal(1, (await Invoices(c, "2026-12")).GetArrayLength());
    }

    [Fact]
    public async Task Earlier_unbilled_month_is_409_naming_it()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true);
        await c.Bill(room, "2026-09", 120, 12).Ok(HttpStatusCode.Created);
        var error = await Leave(c, an, "An", null, "2026-12-15", Bill(130, 15)).ErrorOf(HttpStatusCode.Conflict);
        Assert.Contains("10/2026", error);
        Assert.Equal(room, (await Tenant(c, an)).GetProperty("roomId").GetInt32());
        Assert.Equal(0, (await Invoices(c, "2026-12")).GetArrayLength());
    }

    [Fact]
    public async Task Non_main_with_bill_is_400()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await Person(c, "An", room, true);
        var binh = await Person(c, "Bình", room);
        Assert.Contains("còn người ở", await Leave(c, binh, "Bình", null, "2026-12-15", Bill(130, 15)).ErrorOf(HttpStatusCode.BadRequest));
        await AssertUnchanged(c, binh, room);
    }

    [Fact]
    public async Task Move_to_another_room_bills_the_old_room()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var old = await c.AddRoom(Api.Room("P101", tenant: null));
        var other = await c.AddRoom(Api.Room("P102", tenant: null));
        var an = await Person(c, "An", old, true);
        await Leave(c, an, "An", other, "2026-12-15", Bill(130, 15)).Ok(HttpStatusCode.OK);
        Assert.Equal(other, (await Tenant(c, an)).GetProperty("roomId").GetInt32());
        var inv = Assert.Single((await Invoices(c, "2026-12")).EnumerateArray());
        Assert.Equal(old, inv.GetProperty("roomId").GetInt32());
        Assert.True(inv.GetProperty("closing").GetBoolean());
    }

    [Fact]
    public async Task Mid_month_move_in_without_invoices_bills_from_the_move_in_day()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true, "2026-12-05");
        await Leave(c, an, "An", null, "2026-12-15", Bill(110, 11)).Ok(HttpStatusCode.OK);
        var inv = Assert.Single((await Invoices(c, "2026-12")).EnumerateArray());
        Assert.Equal("2026-12-05", inv.GetProperty("fromDate").GetString());
        Assert.Equal("2026-12-15", inv.GetProperty("toDate").GetString());
        Assert.Equal(11, inv.GetProperty("days").GetInt32());
    }

    [Fact]
    public async Task Omitted_date_uses_today_for_invoice_and_stay()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true);
        var today = DateOnly.FromDateTime(DateTime.Now);
        await c.PutAsJsonAsync($"/api/tenants/{an}", new { name = "An", roomId = (int?)null, bill = Bill(110, 11) }).Ok(HttpStatusCode.OK);
        var inv = Assert.Single((await Invoices(c, $"{today:yyyy-MM}")).EnumerateArray());
        Assert.Equal(today.ToString("yyyy-MM-dd"), inv.GetProperty("toDate").GetString());
        Assert.Equal(today.ToString("yyyy-MM-dd"), (await Stay(c, room)).GetProperty("movedOut").GetString());
    }

    [Fact]
    public async Task Later_month_invoice_is_409_and_stay_stays_open()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true);
        await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
        await Leave(c, an, "An", null, "2026-11-20", Bill(130, 15)).ErrorOf(HttpStatusCode.Conflict);
        Assert.Equal(room, (await Tenant(c, an)).GetProperty("roomId").GetInt32());
        Assert.True((await Stay(c, room)).GetProperty("isOpen").GetBoolean());
    }

    [Fact]
    public async Task Bad_reading_leaves_stay_open()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true);
        await Leave(c, an, "An", null, "2026-12-15", Bill(99, 11)).ErrorOf(HttpStatusCode.BadRequest);
        Assert.True((await Stay(c, room)).GetProperty("isOpen").GetBoolean());
    }

    [Fact]
    public async Task Bill_on_inactive_room_is_400()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room, true);
        await c.PutAsJsonAsync($"/api/rooms/{room}", Api.Room(tenant: null, active: false)).Ok(HttpStatusCode.OK);
        await Leave(c, an, "An", null, "2026-12-15", Bill(130, 15)).ErrorOf(HttpStatusCode.BadRequest);
        await AssertUnchanged(c, an, room);
    }
}

/// <summary>Changes the process-wide default culture, so it runs with no other test beside it.</summary>
[Collection("culture")]
public class MoveOutCultureTests
{
    [Fact]
    public async Task Error_messages_use_slash_month_in_any_culture()
    {
        var old = System.Globalization.CultureInfo.DefaultThreadCurrentCulture;
        System.Globalization.CultureInfo.DefaultThreadCurrentCulture = new System.Globalization.CultureInfo("de-DE");
        try
        {
            await using var app = await TestApp.StartAsync();
            var c = await MoveOutBillTests.Prices(app);
            var room = await c.AddRoom(Api.Room(tenant: null));
            var an = await MoveOutBillTests.Person(c, "An", room, true);
            await c.Bill(room, "2026-09", 120, 12).Ok(HttpStatusCode.Created);
            Assert.Contains("10/2026", await MoveOutBillTests.Leave(c, an, "An", null, "2026-12-15", MoveOutBillTests.Bill(130, 15)).ErrorOf(HttpStatusCode.Conflict));
        }
        finally { System.Globalization.CultureInfo.DefaultThreadCurrentCulture = old; }
    }
}
