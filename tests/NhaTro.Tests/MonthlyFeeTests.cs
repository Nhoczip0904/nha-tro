using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using NhaTro.Data;

namespace NhaTro.Tests;

/// <summary>Monthly charges the landlord defines once; each room can turn one off or have its own amount.</summary>
public class MonthlyFeeTests
{
    private static async Task<int> AddFee(HttpClient c, string name, long amount) =>
        (await c.PostAsJsonAsync("/api/fees", new { name, amount }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

    private static object Room(string name, object? fees, int floor = 1) => new
    {
        name, floor, monthlyRent = 2_000_000, tenantName = "An", phone = "", initialElectric = 100, initialWater = 10, isActive = true, fees,
    };

    private static string[] Fees(JsonElement x) => x.GetProperty("fees").EnumerateArray()
        .Select(f => $"{f.GetProperty("name").GetString()}={f.GetProperty("amount").GetInt64()}").ToArray();

    private static async Task<JsonElement> RoomById(HttpClient c, int id) =>
        (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().Single(r => r.GetProperty("id").GetInt32() == id);

    [Fact]
    public async Task A_new_fee_is_on_for_every_room_and_a_new_room_gets_every_fee()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var before = await c.AddRoom(Api.Room("A"));
        await AddFee(c, " Wifi ", 100_000);
        var after = await c.AddRoom(Api.Room("B"));
        Assert.Equal(["Wifi=100000"], Fees(await RoomById(c, before)));
        Assert.Equal(["Wifi=100000"], Fees(await RoomById(c, after)));
        var list = await c.GetAsync("/api/fees").Ok(HttpStatusCode.OK);
        Assert.Equal(2, list[0].GetProperty("roomCount").GetInt32());
    }

    [Fact]
    public async Task Room_can_turn_a_fee_off_or_set_its_own_amount_and_the_invoice_follows()
    {
        await using var app = await TestApp.StartAsync(new FixedClock("2027-12-15"));
        var c = await app.OwnerClientAsync();
        var wifi = await AddFee(c, "Wifi", 100_000);
        var bike = await AddFee(c, "Gửi xe", 120_000);
        var washer = await AddFee(c, "Máy giặt", 50_000);
        var id = await c.AddRoom(Room("A", new object[] { new { feeId = bike, amount = 240_000 }, new { feeId = wifi }, new { feeId = washer, on = false } }));
        Assert.Equal(["Wifi=100000", "Gửi xe=240000"], Fees(await RoomById(c, id)));

        var pending = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("pending")[0];
        Assert.Equal(["Wifi=100000", "Gửi xe=240000"], Fees(pending));

        var invoice = await c.PostAsJsonAsync("/api/invoices", new
        {
            roomId = id, month = "2026-12", newElectric = 100, newWater = 10, fees = new[] { new { name = "Sửa khóa", amount = 1_000 } },
        }).Ok(HttpStatusCode.Created);
        Assert.Equal(["Wifi=100000", "Gửi xe=240000", "Sửa khóa=1000"], Fees(invoice));
        Assert.Equal(2_341_000, invoice.GetProperty("total").GetInt64());

        // monthly fees come back next month, the one-off does not
        var next = await c.Bill(id, "2027-01", 100, 10).Ok(HttpStatusCode.Created);
        Assert.Equal(["Wifi=100000", "Gửi xe=240000"], Fees(next));
    }

    [Fact]
    public async Task Monthly_fees_can_be_changed_for_one_invoice_without_touching_the_room()
    {
        await using var app = await TestApp.StartAsync(new FixedClock("2027-12-15"));
        var c = await app.OwnerClientAsync();
        await AddFee(c, "Wifi", 100_000);
        await AddFee(c, "Gửi xe", 120_000);
        var id = await c.AddRoom(Room("A", null));
        Task<HttpResponseMessage> Bill(string month, object? monthlyFees) => c.PostAsJsonAsync("/api/invoices", new
        {
            roomId = id, month, newElectric = 100, newWater = 10, monthlyFees, fees = new[] { new { name = "Sửa khóa", amount = 1_000 } },
        });

        await Bill("2026-12", new[] { new { name = "Wifi", amount = 0 } }).ErrorOf(HttpStatusCode.BadRequest);
        var changed = await Bill("2026-12", new[] { new { name = "Wifi", amount = 70_000 } }).Ok(HttpStatusCode.Created);
        Assert.Equal(["Wifi=70000", "Sửa khóa=1000"], Fees(changed));
        Assert.Equal(2_071_000, changed.GetProperty("total").GetInt64());
        Assert.Equal(["Sửa khóa=1000"], Fees(await Bill("2027-01", Array.Empty<object>()).Ok(HttpStatusCode.Created)));

        Assert.Equal(["Wifi=100000", "Gửi xe=120000"], Fees(await RoomById(c, id)));
        Assert.Equal(["Wifi=100000", "Gửi xe=120000", "Sửa khóa=1000"], Fees(await Bill("2027-02", null).Ok(HttpStatusCode.Created)));
    }

    [Fact]
    public async Task Changing_a_fee_moves_rooms_on_the_default_only_and_never_old_invoices()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var wifi = await AddFee(c, "Wifi", 100_000);
        var standard = await c.AddRoom(Room("A", null));
        var own = await c.AddRoom(Room("B", new[] { new { feeId = wifi, amount = 70_000 } }));
        await c.Bill(standard, "2026-12", 100, 10).Ok(HttpStatusCode.Created);

        await c.PutAsJsonAsync($"/api/fees/{wifi}", new { name = "Internet", amount = 110_000 }).Ok(HttpStatusCode.OK);
        Assert.Equal(["Internet=110000"], Fees(await RoomById(c, standard)));
        Assert.Equal(["Internet=70000"], Fees(await RoomById(c, own)));

        await c.DeleteAsync($"/api/fees/{wifi}").Ok(HttpStatusCode.NoContent);
        Assert.Empty(Fees(await RoomById(c, own)));
        var invoice = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal(["Wifi=100000"], Fees(invoice));
        Assert.Equal(2_100_000, invoice.GetProperty("total").GetInt64());
    }

    [Fact]
    public async Task Room_update_changes_only_the_fees_it_names()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var wifi = await AddFee(c, "Wifi", 100_000);
        var id = await c.AddRoom(Room("A", new[] { new { feeId = wifi, amount = 70_000 } }));
        await c.PutAsJsonAsync($"/api/rooms/{id}", Room("A", null)).Ok(HttpStatusCode.OK);
        Assert.Equal(["Wifi=70000"], Fees(await RoomById(c, id)));
        var bike = await AddFee(c, "Gửi xe", 120_000);
        await AddFee(c, "Rác", 30_000); // added elsewhere after the form was opened: must stay on
        var put = await c.PutAsJsonAsync($"/api/rooms/{id}",
            Room("A", new object[] { new { feeId = wifi, on = true, amount = (long?)null }, new { feeId = bike, on = false } })).Ok(HttpStatusCode.OK);
        Assert.Equal(["Wifi=100000", "Rác=30000"], Fees(put));
        put = await c.PutAsJsonAsync($"/api/rooms/{id}",
            Room("A", new object[] { new { feeId = wifi, on = true, amount = 80_000 }, new { feeId = bike, on = true, amount = 240_000 } })).Ok(HttpStatusCode.OK);
        Assert.Equal(["Wifi=80000", "Gửi xe=240000", "Rác=30000"], Fees(put));
    }

    [Fact]
    public async Task Bad_fees_are_refused()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var wifi = await AddFee(c, "Wifi", 100_000);
        var bike = await AddFee(c, "Gửi xe", 1);
        await c.PostAsJsonAsync("/api/fees", new { name = "Wifi", amount = 1 }).ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync($"/api/fees/{bike}", new { name = "Wifi", amount = 1 }).ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync("/api/fees/999", new { name = "X", amount = 1 }).ErrorOf(HttpStatusCode.NotFound);
        await c.DeleteAsync("/api/fees/999").ErrorOf(HttpStatusCode.NotFound);
        object?[] badFees = [null, new { name = " ", amount = 1 }, new { name = "X" }, new { name = "X", amount = 0 },
            new { name = "X", amount = 1_000_000_001 }, new { name = new string('a', 101), amount = 1 }];
        foreach (var f in badFees) await c.PostAsJsonAsync("/api/fees", f).ErrorOf(HttpStatusCode.BadRequest);
        object?[] badRoomFees = [new object?[] { null }, new object[] { new { amount = 1 } }, new object[] { new { feeId = 999 } },
            new object[] { new { feeId = wifi, amount = 0 } }, new object[] { new { feeId = wifi }, new { feeId = wifi } }];
        foreach (var f in badRoomFees) await c.PostAsJsonAsync("/api/rooms", Room("A", f)).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal(0, (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).GetArrayLength());
    }

    [Fact]
    public async Task At_most_20_monthly_fees_and_an_invoice_holding_them_plus_20_extras_can_still_be_edited()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        for (var i = 0; i < 20; i++) await AddFee(c, $"F{i}", 1);
        await c.PostAsJsonAsync("/api/fees", new { name = "F20", amount = 1 }).ErrorOf(HttpStatusCode.Conflict);
        var extra = Enumerable.Range(0, 20).Select(i => new { name = $"E{i}", amount = 1 });
        var inv = await c.PostAsJsonAsync("/api/invoices",
            new { roomId = await c.AddRoom(), month = "2026-12", newElectric = 100, newWater = 10, fees = extra }).Ok(HttpStatusCode.Created);
        var fees = Fees(inv).Select(f => new { name = f.Split('=')[0], amount = 1 });
        await c.PutAsJsonAsync($"/api/invoices/{inv.GetProperty("id").GetInt32()}", new { newElectric = 101, newWater = 10, fees }).Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Upgrade_without_a_service_fee_adds_no_monthly_fee()
    {
        await using var app = await TestApp.StartAsync();
        await using (var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options))
            await db.GetService<IMigrator>().MigrateAsync("InvoiceFees");
        var c = await app.OwnerClientAsync();
        Assert.Equal(0, (await c.GetAsync("/api/fees").Ok(HttpStatusCode.OK)).GetArrayLength());
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(21)]
    public async Task Floor_must_be_0_to_20(int floor)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PostAsJsonAsync("/api/rooms", Room("A", null, floor)).ErrorOf(HttpStatusCode.BadRequest);
        var id = await c.AddRoom(Room("A", null, 20));
        Assert.Equal(20, (await RoomById(c, id)).GetProperty("floor").GetInt32());
    }

    [Fact]
    public async Task Upgrade_keeps_data_and_turns_the_old_service_fee_into_a_monthly_fee()
    {
        await using var app = await TestApp.StartAsync();
        await using (var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options))
        {
            await db.GetService<IMigrator>().MigrateAsync("InvoiceFees");
            await db.Database.ExecuteSqlRawAsync("""
                UPDATE settings SET "ElectricPrice" = 3500, "WaterPrice" = 18000, "ServiceFee" = 90000;
                INSERT INTO rooms ("Name", "MonthlyRent", "TenantName", "InitialElectric", "InitialWater", "IsActive")
                SELECT n, 2000000, 'An', 0, 0, true FROM unnest(ARRAY['01', 'P203', 'P1203', 'P9901', 'Bếp', 'X99999999999999']) n;
                INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                    "OldWater", "NewWater", "WaterPrice", "ServiceFee", "Total")
                SELECT "Id", '2026-11-01', 'An', 2000000, 0, 0, 3500, 0, 0, 18000, 80000, 2085000 FROM rooms WHERE "Name" = '01';
                INSERT INTO invoice_fees ("InvoiceId", "Name", "Amount") SELECT "Id", 'Sửa khóa', 5000 FROM invoices;
                """);
        }
        var c = await app.OwnerClientAsync(); // starting the app runs the new migration
        var rooms = (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().ToList();
        Assert.Equal(6, rooms.Count);
        Assert.All(rooms, r => Assert.Equal(["Phí dịch vụ=90000"], Fees(r)));
        int Floor(string name) => rooms.Single(r => r.GetProperty("name").GetString() == name).GetProperty("floor").GetInt32();
        Assert.Equal([0, 2, 12, 0, 0, 0], new[] { "01", "P203", "P1203", "P9901", "Bếp", "X99999999999999" }.Select(Floor));
        var old = (await c.GetAsync("/api/invoices?month=2026-11").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal(["Sửa khóa=5000", "Phí dịch vụ=80000"], Fees(old));
        Assert.Equal(2_085_000, old.GetProperty("total").GetInt64());
        Assert.Equal(3500, (await c.GetAsync("/api/settings").Ok(HttpStatusCode.OK)).GetProperty("electricPrice").GetInt64());
    }
}
