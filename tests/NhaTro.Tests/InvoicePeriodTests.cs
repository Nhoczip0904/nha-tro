using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using NhaTro.Features;
using Npgsql;

namespace NhaTro.Tests;

/// <summary>Move-out invoices and the days a regular invoice bills. Move-out has no endpoint yet, so the closing invoice is inserted directly.</summary>
public class InvoicePeriodTests
{
    private static async Task<HttpClient> Prices(TestApp app)
    {
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 3_500, waterPrice = 15_000 }).Ok(HttpStatusCode.OK);
        return c;
    }

    private static Task<JsonElement> Month(HttpClient c, string m) => c.GetAsync($"/api/invoices?month={m}").Ok(HttpStatusCode.OK);

    /// <summary>A move-out invoice of 2026-12 from the 1st to <paramref name="to"/>, rent already prorated.</summary>
    internal static async Task<int> InsertClosing(TestApp app, int room, string to, long rent, int newE, int newW, string month = "2026-12")
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand("""
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total", "Closing", "FromDate", "ToDate", "TenantId")
            VALUES (@r, @m::date, 'An', @rent, 100, @e, 3500, 10, @w, 15000, @rent + (@e - 100) * 3500 + (@w - 10) * 15000,
                true, @m::date, @to::date, (SELECT "Id" FROM tenants WHERE "RoomId" = @r AND "IsMain")) RETURNING "Id"
            """, conn);
        cmd.Parameters.AddWithValue("r", room);
        cmd.Parameters.AddWithValue("m", month + "-01");
        cmd.Parameters.AddWithValue("rent", rent);
        cmd.Parameters.AddWithValue("e", newE);
        cmd.Parameters.AddWithValue("w", newW);
        cmd.Parameters.AddWithValue("to", to);
        return (int)(await cmd.ExecuteScalarAsync())!;
    }

    private static Task<HttpResponseMessage> Move(HttpClient c, int room, string movedOn) =>
        c.PostAsJsonAsync("/api/tenants", new { name = "Bình", roomId = room, movedOn });

    private static (int, int, int)? Previous(JsonElement e) => e.GetProperty("previous") is { ValueKind: JsonValueKind.Object } p
        ? (p.GetProperty("electric").GetInt32(), p.GetProperty("water").GetInt32(), p.GetProperty("days").GetInt32()) : null;

    [Fact]
    public async Task Bills_and_rooms_to_bill_carry_the_usage_of_the_invoice_before()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(); // readings start at 100 and 10

        Assert.Null(Previous((await Month(c, "2026-11")).GetProperty("pending")[0]));
        Assert.Null(Previous(await c.Bill(room, "2026-11", 195, 14).Ok(HttpStatusCode.Created)));
        Assert.Equal((95, 4, 30), Previous((await Month(c, "2026-12")).GetProperty("pending")[0]));
        Assert.Null(Previous((await Month(c, "2027-01")).GetProperty("pending")[0])); // November is not last month: the readings span two

        Assert.Equal((95, 4, 30), Previous(await c.Bill(room, "2026-12", 300, 20).Ok(HttpStatusCode.Created)));
        Assert.Equal((95, 4, 30), Previous((await Month(c, "2026-12")).GetProperty("invoices")[0]));
        Assert.Null(Previous((await Month(c, "2026-11")).GetProperty("invoices")[0]));
    }

    [Fact]
    public async Task A_move_out_bill_of_the_same_month_is_the_invoice_before_with_its_own_days()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        await InsertClosing(app, room, "2026-12-15", 1_000_000, 130, 15);

        Assert.Equal((30, 5, 15), Previous((await Month(c, "2026-12")).GetProperty("pending")[0]));
        Assert.Equal((30, 5, 15), Previous(await c.Bill(room, "2026-12", 150, 17).Ok(HttpStatusCode.Created)));
    }

    [Fact]
    public async Task Regular_invoice_after_a_move_out_continues_readings_and_bills_the_rest_of_the_month()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        await InsertClosing(app, room, "2026-12-15", Billing.Prorate(2_000_000, 15, 31), 130, 15);

        var pending = (await Month(c, "2026-12")).GetProperty("pending");
        Assert.Equal(1, pending.GetArrayLength()); // a closing invoice alone does not settle the month
        Assert.Equal(130, pending[0].GetProperty("oldElectric").GetInt32());
        Assert.Equal(16, pending[0].GetProperty("days").GetInt32());
        Assert.Equal(31, pending[0].GetProperty("monthDays").GetInt32());
        Assert.Equal(2_000_000, pending[0].GetProperty("monthlyRent").GetInt64());

        var inv = await c.Bill(room, "2026-12", 150, 17).Ok(HttpStatusCode.Created);
        Assert.Equal(130, inv.GetProperty("oldElectric").GetInt32());
        Assert.Equal(15, inv.GetProperty("oldWater").GetInt32());
        Assert.Equal("2026-12-16", inv.GetProperty("fromDate").GetString());
        Assert.Equal("2026-12-31", inv.GetProperty("toDate").GetString());
        Assert.Equal(16, inv.GetProperty("days").GetInt32());
        Assert.Equal(31, inv.GetProperty("monthDays").GetInt32());
        Assert.False(inv.GetProperty("closing").GetBoolean());
        Assert.Equal(Billing.Prorate(2_000_000, 16, 31), inv.GetProperty("rent").GetInt64());

        var list = (await Month(c, "2026-12")).GetProperty("invoices");
        Assert.Equal(2, list.GetArrayLength());
        Assert.True(list[0].GetProperty("closing").GetBoolean());
        Assert.Equal(15, list[0].GetProperty("days").GetInt32());
        Assert.Equal("2026-12-15", list[0].GetProperty("toDate").GetString());
        // Here the rounded halves add up to the full month; with other rents rounding can leave a difference of up to 1,000.
        Assert.Equal(2_000_000, list.EnumerateArray().Sum(i => i.GetProperty("rent").GetInt64()));
        Assert.Equal(0, (await Month(c, "2026-12")).GetProperty("pending").GetArrayLength());
        await c.Bill(room, "2026-12", 160, 18).ErrorOf(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task Monthly_fees_are_prorated_and_zero_lines_dropped()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await Move(c, room, "2026-12-10").Ok(HttpStatusCode.Created);
        var inv = (await c.PostAsJsonAsync("/api/invoices", new
        {
            roomId = room, month = "2026-12", newElectric = 100, newWater = 10, days = 10,
            monthlyFees = new[] { new { name = "Mạng", amount = 100_000 }, new { name = "Nhỏ", amount = 1 } },
            fees = new[] { new { name = "Sửa", amount = 50_000 } },
        }).Ok(HttpStatusCode.Created));
        var fees = inv.GetProperty("fees").EnumerateArray().Select(f => $"{f.GetProperty("name").GetString()}={f.GetProperty("amount").GetInt64()}");
        Assert.Equal([$"Mạng={Billing.Prorate(100_000, 10, 31)}", "Sửa=50000"], fees); // 1 * 10/31 rounds to 0 đồng, so that line is left out
    }

    [Fact]
    public async Task Tenant_moved_in_mid_month_into_a_vacant_room_bills_from_that_day()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await Move(c, room, "2026-12-10").Ok(HttpStatusCode.Created);
        var inv = await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
        Assert.Equal("2026-12-10", inv.GetProperty("fromDate").GetString());
        Assert.Equal("2026-12-31", inv.GetProperty("toDate").GetString());
        Assert.Equal(22, inv.GetProperty("days").GetInt32());
        Assert.Equal(Billing.Prorate(2_000_000, 22, 31), inv.GetProperty("rent").GetInt64());
    }

    [Fact]
    public async Task New_main_joining_an_occupied_room_mid_month_does_not_shorten_the_month()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await MoveOutBillTests.Person(c, "An", room, true, "2025-03-01");
        await MoveOutBillTests.Person(c, "Bình", room, true, "2026-12-10"); // An stays as a roommate
        var pending = (await Month(c, "2026-12")).GetProperty("pending");
        Assert.Equal(31, pending[0].GetProperty("days").GetInt32());
        var inv = await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
        Assert.Equal(31, inv.GetProperty("days").GetInt32());
        Assert.Equal(2_000_000, inv.GetProperty("rent").GetInt64());
    }

    [Fact]
    public async Task A_roommate_without_a_move_in_date_makes_it_a_whole_month()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await MoveOutBillTests.Person(c, "An", room, true); // no date
        await MoveOutBillTests.Person(c, "Bình", room, true, "2026-12-10");
        Assert.Equal(31, (await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created)).GetProperty("days").GetInt32());
    }

    [Fact]
    public async Task Closing_of_a_leaving_main_starts_on_the_1st_when_a_roommate_lived_there_earlier()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await MoveOutBillTests.Person(c, "Bình", room, false, "2026-11-20");
        await MoveOutBillTests.Person(c, "An", room, true, "2026-12-05");
        // Rule changed: a bill is only made when the room ends up empty, so the whole room leaves.
        await c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = "2026-12-15", bill = MoveOutBillTests.Bill(130, 15) }).Ok(HttpStatusCode.OK);
        var inv = (await Month(c, "2026-12")).GetProperty("invoices")[0];
        Assert.True(inv.GetProperty("closing").GetBoolean());
        Assert.Equal("2026-12-01", inv.GetProperty("fromDate").GetString());
        Assert.Equal(15, inv.GetProperty("days").GetInt32());
    }

    [Fact]
    public async Task Whole_month_has_no_dates()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var inv = await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
        Assert.Equal(JsonValueKind.Null, inv.GetProperty("fromDate").ValueKind);
        Assert.Equal(JsonValueKind.Null, inv.GetProperty("toDate").ValueKind);
        Assert.Equal(31, inv.GetProperty("days").GetInt32());
        Assert.Equal(2_000_000, inv.GetProperty("rent").GetInt64());
    }

    [Fact]
    public async Task Days_override_ends_at_month_end_and_must_be_in_range()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await Move(c, room, "2026-12-10").Ok(HttpStatusCode.Created); // 22 days left

        Task<HttpResponseMessage> Bill(int days) => c.PostAsJsonAsync("/api/invoices",
            new { roomId = room, month = "2026-12", newElectric = 120, newWater = 12, days });
        await Bill(0).ErrorOf(HttpStatusCode.BadRequest);
        await Bill(-3).ErrorOf(HttpStatusCode.BadRequest);
        await Bill(23).ErrorOf(HttpStatusCode.BadRequest);
        var inv = await Bill(15).Ok(HttpStatusCode.Created);
        Assert.Equal("2026-12-17", inv.GetProperty("fromDate").GetString());
        Assert.Equal("2026-12-31", inv.GetProperty("toDate").GetString());
        Assert.Equal(15, inv.GetProperty("days").GetInt32());
        Assert.Equal(Billing.Prorate(2_000_000, 15, 31), inv.GetProperty("rent").GetInt64());
    }

    [Fact]
    public async Task Days_override_on_a_full_month_can_shorten_it_and_full_value_keeps_no_dates()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var inv = await c.PostAsJsonAsync("/api/invoices", new { roomId = room, month = "2026-12", newElectric = 120, newWater = 12, days = 31 })
            .Ok(HttpStatusCode.Created);
        Assert.Equal(JsonValueKind.Null, inv.GetProperty("fromDate").ValueKind);
        await c.PostAsJsonAsync("/api/invoices", new { roomId = room, month = "2027-01", newElectric = 130, newWater = 13, days = 32 })
            .ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Pending_excludes_rooms_with_a_regular_invoice_or_a_later_invoice()
    {
        await using var app = await TestApp.StartAsync(new FixedClock("2027-12-15"));
        var c = await Prices(app);
        var closingOnly = await c.AddRoom(Api.Room("A"));
        var regular = await c.AddRoom(Api.Room("B"));
        var later = await c.AddRoom(Api.Room("C"));
        await InsertClosing(app, closingOnly, "2026-12-15", 968_000, 130, 15);
        await c.Bill(regular, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
        await c.Bill(later, "2027-01", 120, 12).Ok(HttpStatusCode.Created);
        var names = (await Month(c, "2026-12")).GetProperty("pending").EnumerateArray().Select(x => x.GetProperty("roomName").GetString());
        Assert.Equal(["A"], names);
    }

    [Fact]
    public async Task Room_whose_move_out_invoice_ends_on_the_last_day_is_not_pending_and_not_in_the_template()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        await InsertClosing(app, room, "2026-12-31", 2_000_000, 130, 15);
        Assert.Equal(0, (await Month(c, "2026-12")).GetProperty("pending").GetArrayLength());
        await c.GetAsync("/api/invoices/template?month=2026-12").ErrorOf(HttpStatusCode.Conflict); // no room to bill
        await c.Bill(room, "2026-12", 150, 17).ErrorOf(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task Database_rejects_a_closing_invoice_without_ToDate()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand($"""
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total", "Closing")
            VALUES ({room}, '2026-12-01', 'An', 1, 1, 1, 1, 1, 1, 1, 1, true)
            """, conn);
        await Assert.ThrowsAsync<PostgresException>(() => cmd.ExecuteNonQueryAsync());
    }

    [Fact]
    public async Task Latest_invoice_is_by_month_then_creation_order()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        var closing = await InsertClosing(app, room, "2026-12-15", 968_000, 130, 15);
        var regular = (await c.Bill(room, "2026-12", 150, 17).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

        var list = (await Month(c, "2026-12")).GetProperty("invoices").EnumerateArray().ToList();
        Assert.Equal([closing, regular], list.Select(i => i.GetProperty("id").GetInt32())); // room name, then Id
        Assert.Equal([false, true], list.Select(i => i.GetProperty("isLatest").GetBoolean()));
        Assert.Equal([false, true], list.Select(i => i.GetProperty("canDelete").GetBoolean()));
        await c.DeleteAsync($"/api/invoices/{closing}").ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync($"/api/invoices/{closing}", new { newElectric = 131, newWater = 15 }).ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync($"/api/invoices/{regular}", new { newElectric = 151, newWater = 17 }).Ok(HttpStatusCode.OK);
        await c.DeleteAsync($"/api/invoices/{regular}").Ok(HttpStatusCode.NoContent);
        await c.DeleteAsync($"/api/invoices/{closing}").Ok(HttpStatusCode.NoContent); // now the latest
    }

    [Fact]
    public async Task A_later_month_blocks_a_regular_invoice_for_the_closing_month()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom();
        await InsertClosing(app, room, "2026-11-15", 1_000_000, 130, 15, "2026-11");
        await c.Bill(room, "2026-12", 150, 17).Ok(HttpStatusCode.Created);
        await c.Bill(room, "2026-11", 160, 18).ErrorOf(HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task Listing_command_count_does_not_grow_with_rooms_that_have_closings_and_move_ins()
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
        async Task AddRooms(int from, int to)
        {
            for (var i = from; i < to; i++)
            {
                var a = await c.AddRoom(Api.Room($"A{i:00}"));
                await InsertClosing(app, a, "2026-12-15", 968_000, 130, 15);
                var b = await c.AddRoom(Api.Room($"B{i:00}", tenant: null));
                await Move(c, b, "2026-12-10").Ok(HttpStatusCode.Created);
                var d = await c.AddRoom(Api.Room($"C{i:00}"));
                await c.Bill(d, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
            }
        }

        await AddRooms(0, 2);
        var small = await CountList();
        await AddRooms(2, 10);
        Assert.True(small > 0);
        Assert.Equal(small, await CountList());
    }
}
