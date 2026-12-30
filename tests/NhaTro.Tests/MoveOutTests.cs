using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace NhaTro.Tests;

/// <summary>"Trả cả phòng": POST /api/rooms/{id}/move-out, and the rules for one person leaving a room that still has people.</summary>
public class MoveOutTests
{
    private static Task<HttpResponseMessage> MoveOut(HttpClient c, int room, string? movedOn, object? bill = null) =>
        c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn, bill });

    private static async Task<JsonElement> Invoices(HttpClient c, string m) =>
        (await c.GetAsync($"/api/invoices?month={m}").Ok(HttpStatusCode.OK)).GetProperty("invoices");

    private static async Task<JsonElement> Stays(HttpClient c, int room) =>
        (await c.GetAsync($"/api/rooms/{room}/history").Ok(HttpStatusCode.OK)).GetProperty("stays");

    private static async Task<(HttpClient C, int Room, int An, int Binh, int Chi)> Three(TestApp app, string movedIn = "2026-12-01")
    {
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await MoveOutBillTests.Person(c, "An", room, true, movedIn);
        var binh = await MoveOutBillTests.Person(c, "Bình", room, null, movedIn);
        var chi = await MoveOutBillTests.Person(c, "Chi", room, null, movedIn);
        return (c, room, an, binh, chi);
    }

    private static async Task<JsonElement> TenantOf(HttpClient c, int id) =>
        (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK)).EnumerateArray().Single(t => t.GetProperty("id").GetInt32() == id);

    [Fact]
    public async Task Whole_room_with_bill_makes_one_invoice_closes_all_stays_and_empties_the_room()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, an, _, _) = await Three(app);
        var res = await MoveOut(c, room, "2026-12-15", MoveOutBillTests.Bill(130, 15)).Ok(HttpStatusCode.OK);
        Assert.True(res.GetProperty("closingInvoiceId").GetInt32() > 0);
        Assert.False(res.TryGetProperty("tenants", out _)); // they would carry ID numbers
        Assert.All((await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK)).EnumerateArray(), t =>
        {
            Assert.Equal(JsonValueKind.Null, t.GetProperty("roomId").ValueKind);
            Assert.False(t.GetProperty("isMain").GetBoolean());
        });
        var inv = Assert.Single((await Invoices(c, "2026-12")).EnumerateArray());
        Assert.True(inv.GetProperty("closing").GetBoolean());
        Assert.Equal("An", inv.GetProperty("tenantName").GetString());
        Assert.Equal("2026-12-15", inv.GetProperty("toDate").GetString());
        var stays = (await Stays(c, room)).EnumerateArray().ToList();
        Assert.Equal(3, stays.Count);
        Assert.All(stays, s =>
        {
            Assert.False(s.GetProperty("isOpen").GetBoolean());
            Assert.Equal("2026-12-15", s.GetProperty("movedOut").GetString());
        });
        Assert.Equal(JsonValueKind.Null, (await TenantOf(c, an)).GetProperty("roomId").ValueKind);
        var rooms = await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK);
        Assert.Equal(0, rooms[0].GetProperty("tenants").GetArrayLength());
    }

    [Fact]
    public async Task Whole_room_without_bill_makes_no_invoice()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, _, _, _) = await Three(app);
        var res = await MoveOut(c, room, "2026-12-15").Ok(HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, res.GetProperty("closingInvoiceId").ValueKind);
        Assert.Equal(0, (await Invoices(c, "2026-12")).GetArrayLength());
        Assert.All((await Stays(c, room)).EnumerateArray(), s => Assert.False(s.GetProperty("isOpen").GetBoolean()));
    }

    [Fact]
    public async Task Empty_room_is_400_and_missing_room_is_404()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        Assert.Equal("Phòng này không có ai đang ở.", await MoveOut(c, room, "2026-12-15").ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Không tìm thấy phòng.", await MoveOut(c, room + 99, "2026-12-15").ErrorOf(HttpStatusCode.NotFound));
    }

    [Fact]
    public async Task Date_before_anyones_move_in_is_400_naming_the_person_and_nothing_changes()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await MoveOutBillTests.Person(c, "An", room, true, "2026-12-01");
        await MoveOutBillTests.Person(c, "Bình", room, null, "2026-12-10");
        var error = await MoveOut(c, room, "2026-12-05", MoveOutBillTests.Bill(130, 15)).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Contains("10/12/2026", error);
        Assert.Contains("Bình", error);
        Assert.Equal(2, (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK))[0].GetProperty("tenants").GetArrayLength());
        Assert.Equal(0, (await Invoices(c, "2026-12")).GetArrayLength());
        Assert.Equal("Ngày không được ở tương lai.", await MoveOut(c, room, "2999-01-01").ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Vui lòng chọn ngày trả phòng.", await MoveOut(c, room, null).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Không tìm thấy phòng.", await MoveOut(c, room + 99, null).ErrorOf(HttpStatusCode.NotFound));
    }

    [Fact]
    public async Task Signed_out_is_401()
    {
        await using var app = await TestApp.StartAsync();
        var r = await app.CreateClient().PostAsJsonAsync("/api/rooms/1/move-out", new { movedOn = "2026-12-15" });
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
    }

    [Fact]
    public async Task Inactive_room_with_bill_is_400_without_bill_is_ok()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, _, _, _) = await Three(app);
        await c.PutAsJsonAsync($"/api/rooms/{room}", Api.Room(tenant: null, active: false)).Ok(HttpStatusCode.OK);
        Assert.Equal("Phòng đã ngừng cho thuê, không lập được hóa đơn trả phòng.", await MoveOut(c, room, "2026-12-15", MoveOutBillTests.Bill(130, 15)).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(3, (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK))[0].GetProperty("tenants").GetArrayLength());
        await MoveOut(c, room, "2026-12-15").Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Month_already_billed_keeps_the_409_and_the_room_stays_occupied()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, _, _, _) = await Three(app);
        await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created);
        await MoveOut(c, room, "2026-12-15", MoveOutBillTests.Bill(130, 15)).ErrorOf(HttpStatusCode.Conflict);
        Assert.Equal(3, (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK))[0].GetProperty("tenants").GetArrayLength());
        Assert.Equal(1, (await Invoices(c, "2026-12")).GetArrayLength());
        Assert.All((await Stays(c, room)).EnumerateArray(), s => Assert.True(s.GetProperty("isOpen").GetBoolean()));
    }

    [Fact]
    public async Task Bad_reading_rolls_everything_back()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, _, _, _) = await Three(app);
        await MoveOut(c, room, "2026-12-15", MoveOutBillTests.Bill(99, 15)).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal(3, (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK))[0].GetProperty("tenants").GetArrayLength());
        Assert.Equal(0, (await Invoices(c, "2026-12")).GetArrayLength());
    }

    [Fact]
    public async Task Two_parallel_move_outs_make_one_invoice()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, _, _, _) = await Three(app);
        var results = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => MoveOut(c, room, "2026-12-15", MoveOutBillTests.Bill(130, 15))));
        Assert.Single(results, r => r.StatusCode == HttpStatusCode.OK);
        var failed = Assert.Single(results, r => r.StatusCode == HttpStatusCode.BadRequest);
        Assert.Equal("Phòng này không có ai đang ở.", (await failed.Json()).GetProperty("error").GetString());
        Assert.Equal(1, (await Invoices(c, "2026-12")).GetArrayLength());
    }

    [Fact]
    public async Task Main_leaving_with_others_staying_cannot_bill()
    {
        await using var app = await TestApp.StartAsync();
        var (c, _, an, _, _) = await Three(app);
        var error = await MoveOutBillTests.Leave(c, an, "An", null, "2026-12-15", MoveOutBillTests.Bill(130, 15)).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal("Phòng còn người ở, hóa đơn tháng này lập vào cuối tháng.", error);
    }

    [Fact]
    public async Task Moving_to_another_room_with_bill_while_others_stay_is_400()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, an, _, _) = await Three(app);
        var other = await c.AddRoom(Api.Room("P102", tenant: null));
        var error = await MoveOutBillTests.Leave(c, an, "An", other, "2026-12-15", MoveOutBillTests.Bill(130, 15)).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal("Phòng còn người ở, hóa đơn tháng này lập vào cuối tháng.", error);
        Assert.Equal(room, (await TenantOf(c, an)).GetProperty("roomId").GetInt32());
        Assert.Equal(0, (await Invoices(c, "2026-12")).GetArrayLength());
    }

    private static Task<HttpResponseMessage> LeaveWithNext(HttpClient c, int id, string name, int? nextMainId) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = (int?)null, movedOn = "2026-12-15", nextMainId });

    [Fact]
    public async Task Main_leaving_without_bill_hands_the_name_to_the_chosen_person()
    {
        await using var app = await TestApp.StartAsync();
        var (c, _, an, binh, chi) = await Three(app);
        await LeaveWithNext(c, an, "An", chi).Ok(HttpStatusCode.OK);
        Assert.True((await TenantOf(c, chi)).GetProperty("isMain").GetBoolean());
        Assert.False((await TenantOf(c, binh)).GetProperty("isMain").GetBoolean());
    }

    [Fact]
    public async Task Main_leaving_without_next_main_keeps_the_old_rule()
    {
        await using var app = await TestApp.StartAsync();
        var (c, _, an, binh, chi) = await Three(app);
        await LeaveWithNext(c, an, "An", null).Ok(HttpStatusCode.OK);
        Assert.True((await TenantOf(c, binh)).GetProperty("isMain").GetBoolean());
        Assert.False((await TenantOf(c, chi)).GetProperty("isMain").GetBoolean());
    }

    [Fact]
    public async Task Next_main_from_another_room_or_the_leaver_is_400()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, an, binh, _) = await Three(app);
        var other = await c.AddRoom(Api.Room("P102", tenant: null));
        var stranger = await MoveOutBillTests.Person(c, "Dũng", other, true);
        Assert.Equal("Người đứng tên mới phải đang ở phòng này.", await LeaveWithNext(c, an, "An", stranger).ErrorOf(HttpStatusCode.BadRequest));
        await LeaveWithNext(c, an, "An", an).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal(room, (await TenantOf(c, an)).GetProperty("roomId").GetInt32());
        Assert.True((await TenantOf(c, an)).GetProperty("isMain").GetBoolean());
        Assert.False((await TenantOf(c, binh)).GetProperty("isMain").GetBoolean());
    }

    [Fact]
    public async Task Last_person_out_after_the_others_left_can_bill()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, an, binh, chi) = await Three(app);
        await LeaveWithNext(c, an, "An", null).Ok(HttpStatusCode.OK);
        await LeaveWithNext(c, binh, "Bình", null).Ok(HttpStatusCode.OK);
        // Chi is now the last one (and main). Billing works for the last person out.
        var saved = await MoveOutBillTests.Leave(c, chi, "Chi", null, "2026-12-15", MoveOutBillTests.Bill(130, 15)).Ok(HttpStatusCode.OK);
        Assert.True(saved.GetProperty("closingInvoiceId").GetInt32() > 0);
        Assert.Equal(1, (await Invoices(c, "2026-12")).GetArrayLength());
    }

    [Fact]
    public async Task Month_invoice_after_the_main_changed_mid_month_covers_the_whole_month_for_the_new_main()
    {
        await using var app = await TestApp.StartAsync();
        var (c, room, an, _, chi) = await Three(app);
        await LeaveWithNext(c, an, "An", chi).Ok(HttpStatusCode.OK);
        var inv = await c.Bill(room, "2026-12", 150, 20).Ok(HttpStatusCode.Created);
        Assert.Equal("Chi", inv.GetProperty("tenantName").GetString());
        Assert.Equal(31, inv.GetProperty("days").GetInt32());
        Assert.Equal(2_000_000, inv.GetProperty("rent").GetInt64());
        Assert.False(inv.GetProperty("closing").GetBoolean());
        Assert.Equal(JsonValueKind.Null, inv.GetProperty("fromDate").ValueKind);
    }

    [Fact]
    public async Task Month_invoice_covers_the_whole_month_when_occupancy_never_stopped_though_the_first_person_left()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await MoveOutBillTests.Person(c, "An", room, true, "2026-12-01");
        await MoveOutBillTests.Person(c, "Bình", room, null, "2026-12-10");
        await LeaveWithNext(c, an, "An", null).Ok(HttpStatusCode.OK); // 12-15, no bill
        var inv = await c.Bill(room, "2026-12", 150, 20).Ok(HttpStatusCode.Created);
        Assert.Equal(31, inv.GetProperty("days").GetInt32());
        Assert.Equal(2_000_000, inv.GetProperty("rent").GetInt64());
    }

    [Fact]
    public async Task Room_really_empty_between_occupants_bills_from_the_newcomer()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await MoveOutBillTests.Person(c, "An", room, true, "2026-12-01");
        await MoveOut(c, room, "2026-12-05").Ok(HttpStatusCode.OK);
        await MoveOutBillTests.Person(c, "Bình", room, true, "2026-12-10");
        var inv = await c.Bill(room, "2026-12", 150, 20).Ok(HttpStatusCode.Created);
        Assert.Equal("2026-12-10", inv.GetProperty("fromDate").GetString());
        Assert.Equal(22, inv.GetProperty("days").GetInt32());
    }

    [Fact]
    public async Task Overlapping_stays_chain_back_to_the_first_move_in()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await MoveOutBillTests.Person(c, "An", room, true, "2026-12-01");
        await MoveOutBillTests.Person(c, "Bình", room, null, "2026-12-10");
        await c.PutAsJsonAsync($"/api/tenants/{an}", new { name = "An", roomId = (int?)null, movedOn = "2026-12-12" }).Ok(HttpStatusCode.OK);
        var inv = await c.Bill(room, "2026-12", 150, 20).Ok(HttpStatusCode.Created);
        Assert.Equal(31, inv.GetProperty("days").GetInt32());
    }

    [Fact]
    public async Task Legacy_stay_without_move_in_date_that_left_keeps_the_month_whole()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var legacy = await MoveOutBillTests.Person(c, "An", room, true, null);
        await MoveOutBillTests.Person(c, "Bình", room, null, "2026-12-10");
        await LeaveWithNext(c, legacy, "An", null).Ok(HttpStatusCode.OK);
        Assert.Equal(31, (await c.Bill(room, "2026-12", 150, 20).Ok(HttpStatusCode.Created)).GetProperty("days").GetInt32());
    }

    [Fact]
    public async Task Leaving_with_others_staying_needs_a_date_the_last_one_out_does_not()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await MoveOutBillTests.Person(c, "An", room, true, "2026-12-01");
        var binh = await MoveOutBillTests.Person(c, "Bình", room, null, "2026-12-10");
        var error = await c.PutAsJsonAsync($"/api/tenants/{an}", new { name = "An", roomId = (int?)null }).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal("Vui lòng chọn ngày trả phòng.", error);
        Assert.Equal(room, (await TenantOf(c, an)).GetProperty("roomId").GetInt32());
        await LeaveWithNext(c, an, "An", null).Ok(HttpStatusCode.OK); // dated
        await c.PutAsJsonAsync($"/api/tenants/{binh}", new { name = "Bình", roomId = (int?)null }).Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Room_emptied_long_ago_by_an_undated_leaver_bills_the_newcomer_from_own_move_in()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await MoveOutBillTests.Person(c, "An", room, true, "2026-10-01");
        await c.PutAsJsonAsync($"/api/tenants/{an}", new { name = "An", roomId = (int?)null }).Ok(HttpStatusCode.OK); // last one out, undated
        await MoveOutBillTests.Person(c, "Bình", room, true, "2026-12-10");
        var inv = await c.Bill(room, "2026-12", 150, 20).Ok(HttpStatusCode.Created);
        Assert.Equal(22, inv.GetProperty("days").GetInt32());
    }
}

public class OccupiedSinceRoomsTests
{
    [Fact]
    public async Task Stays_in_other_rooms_are_ignored()
    {
        await using var app = await TestApp.StartAsync();
        var c = await MoveOutBillTests.Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        var other = await c.AddRoom(Api.Room("P102", tenant: null));
        await MoveOutBillTests.Person(c, "Dũng", other, true, "2026-12-01");
        await MoveOutBillTests.Person(c, "An", room, true, "2026-12-10");
        var inv = await c.Bill(room, "2026-12", 150, 20).Ok(HttpStatusCode.Created);
        Assert.Equal("2026-12-10", inv.GetProperty("fromDate").GetString());
    }
}

public class OccupiedSinceTests
{
    private static DateOnly D(int day) => new(2026, 12, day);
    private static (bool, DateOnly?, DateOnly?) Open(int inn) => (true, D(inn), null);
    private static (bool, DateOnly?, DateOnly?) Done(int inn, int? outt) => (false, D(inn), outt is null ? null : D(outt.Value));

    [Fact]
    public void Adjacent_stay_chains() =>
        Assert.Equal(D(1), NhaTro.Features.InvoicesEndpoints.OccupiedSince([Open(10), Done(1, 9)]));

    [Fact]
    public void Gap_of_a_day_does_not_chain() =>
        Assert.Equal(D(10), NhaTro.Features.InvoicesEndpoints.OccupiedSince([Open(10), Done(1, 8)]));

    [Fact]
    public void Multi_hop_chain_reaches_the_first() =>
        Assert.Equal(D(1), NhaTro.Features.InvoicesEndpoints.OccupiedSince([Open(20), Done(10, 21), Done(1, 12)]));

    [Fact]
    public void Chain_order_in_the_input_does_not_matter() =>
        Assert.Equal(D(1), NhaTro.Features.InvoicesEndpoints.OccupiedSince([Done(1, 12), Done(10, 21), Open(20)]));

    [Fact]
    public void No_open_stay_is_null() =>
        Assert.Null(NhaTro.Features.InvoicesEndpoints.OccupiedSince([Done(1, 12)]));

    [Fact]
    public void Open_stay_without_a_date_is_null() =>
        Assert.Null(NhaTro.Features.InvoicesEndpoints.OccupiedSince([(true, null, null)]));

    [Fact]
    public void Chained_closed_stay_without_a_date_is_null() =>
        Assert.Null(NhaTro.Features.InvoicesEndpoints.OccupiedSince([Open(10), (false, null, D(15))]));

    [Fact]
    public void Closed_stay_without_move_out_date_does_not_chain() =>
        Assert.Equal(D(10), NhaTro.Features.InvoicesEndpoints.OccupiedSince([Open(10), Done(1, null)]));
}
