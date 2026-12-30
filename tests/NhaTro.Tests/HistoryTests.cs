using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using NhaTro.Data;

namespace NhaTro.Tests;

public class HistoryTests
{
    private static DateOnly Today => DateOnly.FromDateTime(DateTime.Now);
    private static string D(DateOnly d) => d.ToString("yyyy-MM-dd");

    private static object Body(string name, int? room, string? movedOn = null, bool? main = null) =>
        new { name, roomId = room, movedOn, isMain = main };

    private static async Task<int> Add(HttpClient c, string name, int? room = null, string? movedOn = null, bool? main = null) =>
        (await c.PostAsJsonAsync("/api/tenants", Body(name, room, movedOn, main)).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

    private static Task<HttpResponseMessage> Move(HttpClient c, int id, string name, int? room, string? movedOn = null, bool? main = null) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", Body(name, room, movedOn, main));

    private static async Task<int> NewRoom(HttpClient c, string name) => await c.AddRoom(Api.Room(name, tenant: null));

    private static Task<JsonElement> History(HttpClient c, int room, string query = "") =>
        c.GetAsync($"/api/rooms/{room}/history{query}").Ok(HttpStatusCode.OK);

    /// <summary>The room's stays as "name|in|out|open", in the order the API returns them.</summary>
    private static async Task<string[]> Stays(HttpClient c, int room) =>
        (await History(c, room)).GetProperty("stays").EnumerateArray().Select(Line).ToArray();

    private static string Line(JsonElement s) => string.Join('|', s.GetProperty("tenantName").GetString(),
        s.GetProperty("movedIn").ValueKind == JsonValueKind.Null ? "?" : s.GetProperty("movedIn").GetString(),
        s.GetProperty("movedOut").ValueKind == JsonValueKind.Null ? "?" : s.GetProperty("movedOut").GetString(),
        s.GetProperty("isOpen").GetBoolean() ? "open" : "closed");

    private static async Task<List<object?[]>> Query(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        await using var r = await cmd.ExecuteReaderAsync();
        var rows = new List<object?[]>();
        while (await r.ReadAsync())
        {
            var row = new object?[r.FieldCount];
            r.GetValues(row!);
            rows.Add(row.Select(v => v is DBNull ? null : v).ToArray());
        }
        return rows;
    }

    private static async Task<long> Scalar(TestApp app, string sql) => Convert.ToInt64((await Query(app, sql))[0][0]);

    /// <summary>A person has a room exactly when they have one open stay, and it is for that room.</summary>
    private static async Task AssertInvariant(TestApp app)
    {
        Assert.Equal(0, await Scalar(app, """
            SELECT count(*) FROM tenants t WHERE (t."RoomId" IS NOT NULL) <>
              EXISTS (SELECT 1 FROM stays s WHERE s."TenantId" = t."Id" AND s."IsOpen" AND s."RoomId" = t."RoomId")
            """));
        Assert.Equal(await Scalar(app, """SELECT count(*) FROM tenants WHERE "RoomId" IS NOT NULL"""),
            await Scalar(app, """SELECT count(*) FROM stays WHERE "IsOpen" """));
    }

    private static void NoServerError(IEnumerable<HttpResponseMessage> rs) =>
        Assert.All(rs, r => Assert.True((int)r.StatusCode < 500, $"{(int)r.StatusCode} {r.RequestMessage?.Method} {r.RequestMessage?.RequestUri}"));

    // ---- writing stays

    [Fact]
    public async Task Adding_a_person_to_a_room_opens_a_stay_with_the_given_date_or_unknown()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await NewRoom(c, "A");
        await Add(c, "An", room, "2026-03-05");
        await Add(c, "Bình", room); // movedOn left out
        await Add(c, "Free"); // no room: no stay
        Assert.Equal(["An|2026-03-05|?|open", "Bình|?|?|open"], (await Stays(c, room)).Order().ToArray());
        Assert.Equal(2, await Scalar(app, "SELECT count(*) FROM stays"));
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Tenant_stays_list_open_first_then_newest_with_room_and_branch_and_no_cccd()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var b = await NewRoom(c, "B");
        var an = (await c.AddTenant(Api.Tenant("An", idNumber: "012345678901", roomId: a, movedOn: "2026-01-01"))).GetProperty("id").GetInt32();
        (await Move(c, an, "An", b, "2026-02-01")).EnsureSuccessStatusCode();
        (await Move(c, an, "An", null, "2026-03-01")).EnsureSuccessStatusCode();
        (await Move(c, an, "An", a, "2026-04-01")).EnsureSuccessStatusCode();
        var rows = (await c.GetAsync($"/api/tenants/{an}/stays").Ok(HttpStatusCode.OK)).EnumerateArray().ToList();
        Assert.Equal(["open|A|2026-04-01|?", "closed|B|2026-02-01|2026-03-01", "closed|A|2026-01-01|2026-02-01"],
            rows.Select(r => string.Join('|', r.GetProperty("isOpen").GetBoolean() ? "open" : "closed", r.GetProperty("roomName").GetString(),
                r.GetProperty("movedIn").GetString(), r.GetProperty("movedOut").GetString() ?? "?")));
        Assert.All(rows, r => { Assert.Equal("Nhà chính", r.GetProperty("branchName").GetString()); Assert.Equal(1, r.GetProperty("branchId").GetInt32()); });
        Assert.DoesNotContain("012345678901", await c.GetStringAsync($"/api/tenants/{an}/stays"));
        Assert.DoesNotContain("idNumber", await c.GetStringAsync($"/api/tenants/{an}/stays"), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("cccd", await c.GetStringAsync($"/api/tenants/{an}/stays"), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Tenant_stays_of_unknown_tenant_is_404()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync("/api/tenants/999/stays")).StatusCode);
    }

    [Fact]
    public async Task Leaving_and_coming_back_gives_two_stays_newest_first()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await NewRoom(c, "A");
        var an = await Add(c, "An", room, "2026-01-01");
        (await Move(c, an, "An", null, "2026-02-01")).EnsureSuccessStatusCode();
        Assert.Equal(["An|2026-01-01|2026-02-01|closed"], await Stays(c, room));
        (await Move(c, an, "An", room, "2026-03-01")).EnsureSuccessStatusCode();
        Assert.Equal(["An|2026-03-01|?|open", "An|2026-01-01|2026-02-01|closed"], await Stays(c, room));
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Moving_from_one_room_to_another_closes_and_opens_on_one_date()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var b = await NewRoom(c, "B");
        var an = await Add(c, "An", a, "2026-01-01");
        (await Move(c, an, "An", b, "2026-04-10")).EnsureSuccessStatusCode();
        Assert.Equal(["An|2026-01-01|2026-04-10|closed"], await Stays(c, a));
        Assert.Equal(["An|2026-04-10|?|open"], await Stays(c, b));
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Missing_date_when_the_room_changes_is_stored_as_unknown()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var b = await NewRoom(c, "B");
        var an = await Add(c, "An", a, "2026-01-01");
        (await Move(c, an, "An", b)).EnsureSuccessStatusCode();
        Assert.Equal(["An|2026-01-01|?|closed"], await Stays(c, a));
        Assert.Equal(["An|?|?|open"], await Stays(c, b));
    }

    [Fact]
    public async Task Saving_a_person_without_a_room_change_leaves_stays_alone_and_ignores_movedOn()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var an = await Add(c, "An", a, "2026-01-01");
        var free = await Add(c, "Free");
        var before = await Query(app, """SELECT * FROM stays ORDER BY "Id" """);
        (await Move(c, an, "An", a, "2999-01-01")).EnsureSuccessStatusCode(); // future date, not validated: nothing moves
        (await Move(c, an, "An", a, "1900-01-01")).EnsureSuccessStatusCode();
        (await Move(c, free, "Free 2", null, "2999-01-01")).EnsureSuccessStatusCode();
        Assert.Equal(before.Select(r => string.Join(',', r)), (await Query(app, """SELECT * FROM stays ORDER BY "Id" """)).Select(r => string.Join(',', r)));
    }

    [Fact]
    public async Task Bad_dates_are_400_when_the_room_changes_and_nothing_is_written()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var b = await NewRoom(c, "B");
        var an = await Add(c, "An", a, "2026-02-10");
        var future = D(Today.AddDays(1));
        Assert.Equal("Ngày không được ở tương lai.", await Move(c, an, "An", b, future).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Ngày không hợp lệ.", await Move(c, an, "An", b, "1999-12-31").ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Ngày trả phòng không được trước ngày nhận phòng (10/02/2026).",
            await Move(c, an, "An", b, "2026-02-09").ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Ngày không được ở tương lai.", await c.PostAsJsonAsync("/api/tenants", Body("X", a, future)).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Ngày không hợp lệ.", await c.PostAsJsonAsync("/api/tenants", Body("X", a, "1999-12-31")).ErrorOf(HttpStatusCode.BadRequest));
        (await Move(c, an, "An", b, "2026-02-10")).EnsureSuccessStatusCode(); // same day as moving in is fine
        (await Move(c, an, "An", null, D(Today))).EnsureSuccessStatusCode(); // today is fine
        (await Move(c, an, "An", a, "2000-01-01")).EnsureSuccessStatusCode();
        Assert.Equal(1, await Scalar(app, """SELECT count(*) FROM tenants"""));
        Assert.Equal(3, await Scalar(app, "SELECT count(*) FROM stays")); // leaving opens none
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Rename_changes_the_name_on_every_stay_of_that_person_only()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var b = await NewRoom(c, "B");
        var an = await Add(c, "An", a, "2026-01-01");
        await Add(c, "Bình", a, "2026-01-01");
        (await Move(c, an, "An", b, "2026-02-01")).EnsureSuccessStatusCode();
        (await Move(c, an, "An Mới", b)).EnsureSuccessStatusCode();
        Assert.Equal(["Bình|2026-01-01|?|open", "An Mới|2026-01-01|2026-02-01|closed"], await Stays(c, a));
        Assert.Equal(["An Mới|2026-02-01|?|open"], await Stays(c, b));
    }

    [Fact]
    public async Task Deleting_a_person_keeps_the_name_and_closes_the_open_stay_today()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var an = await Add(c, "An", a, "2026-01-01");
        var old = await Add(c, "Cũ", a, "2026-01-01");
        (await Move(c, old, "Cũ", null, "2026-02-01")).EnsureSuccessStatusCode();
        await c.DeleteAsync($"/api/tenants/{an}").Ok(HttpStatusCode.NoContent);
        await c.DeleteAsync($"/api/tenants/{old}").Ok(HttpStatusCode.NoContent);
        var stays = (await History(c, a)).GetProperty("stays").EnumerateArray().ToList();
        Assert.Equal(2, stays.Count);
        Assert.All(stays, s =>
        {
            Assert.Equal(JsonValueKind.Null, s.GetProperty("tenantId").ValueKind);
            Assert.False(s.GetProperty("isOpen").GetBoolean());
        });
        Assert.Equal(["An|2026-01-01|" + D(Today) + "|closed", "Cũ|2026-01-01|2026-02-01|closed"], stays.Select(Line));
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Deleting_a_room_deletes_its_stays_and_leaves_other_rooms_alone()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var b = await NewRoom(c, "B");
        var an = await Add(c, "An", a, "2026-01-01");
        await Add(c, "Bình", b, "2026-01-01");
        (await Move(c, an, "An", null, "2026-02-01")).EnsureSuccessStatusCode();
        await c.DeleteAsync($"/api/rooms/{a}").Ok(HttpStatusCode.NoContent);
        Assert.Equal(["Bình|2026-01-01|?|open"], await Stays(c, b));
        Assert.Equal(1, await Scalar(app, "SELECT count(*) FROM stays"));
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Room_with_people_and_no_invoices_deletes_and_their_open_stays_go_with_it()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        await Add(c, "An", a, "2026-01-01");
        await c.DeleteAsync($"/api/rooms/{a}").Ok(HttpStatusCode.NoContent);
        Assert.Equal(0, await Scalar(app, "SELECT count(*) FROM stays"));
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Main_takeover_does_not_touch_other_stays()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        await Add(c, "An", a, "2026-01-01");
        var binh = await Add(c, "Bình", a, "2026-02-02");
        await Add(c, "Cúc", a, "2026-03-03");
        var before = await Query(app, """SELECT * FROM stays ORDER BY "Id" """);
        (await Move(c, binh, "Bình", a, null, true)).EnsureSuccessStatusCode();
        Assert.Equal(before.Select(r => string.Join(',', r)), (await Query(app, """SELECT * FROM stays ORDER BY "Id" """)).Select(r => string.Join(',', r)));
    }

    // ---- editing a stay

    private static Task<HttpResponseMessage> Edit(HttpClient c, int id, string? movedIn, string? movedOut, bool? isOpen = null) =>
        c.PutAsJsonAsync($"/api/stays/{id}", new { movedIn, movedOut, isOpen });

    private static async Task<int> StayId(TestApp app, string name, bool open) =>
        (int)await Scalar(app, $"""SELECT "Id" FROM stays WHERE "TenantName" = '{name}' AND "IsOpen" = {open} ORDER BY "Id" DESC LIMIT 1""");

    [Fact]
    public async Task Editing_a_stay_changes_its_dates_and_returns_the_dto()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var an = await Add(c, "An", a, "2026-01-01");
        (await Move(c, an, "An", null, "2026-02-01")).EnsureSuccessStatusCode();
        var closed = await StayId(app, "An", false);
        var dto = await Edit(c, closed, "2026-01-05", "2026-02-03").Ok(HttpStatusCode.OK);
        Assert.Equal(closed, dto.GetProperty("id").GetInt32());
        Assert.Equal("An|2026-01-05|2026-02-03|closed", Line(dto));
        Assert.Equal(an, dto.GetProperty("tenantId").GetInt32());
        Assert.Equal("An|?|?|closed", Line(await Edit(c, closed, null, null).Ok(HttpStatusCode.OK))); // dates can go back to unknown
        (await Move(c, an, "An", a, "2026-03-01")).EnsureSuccessStatusCode();
        var open = await StayId(app, "An", true);
        var o = await Edit(c, open, "2026-03-02", null).Ok(HttpStatusCode.OK);
        Assert.Equal("An|2026-03-02|?|open", Line(o));
        Assert.Equal(an, o.GetProperty("tenantId").GetInt32());
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Editing_a_stay_rejects_bad_input()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var an = await Add(c, "An", a, "2026-01-01");
        var open = await StayId(app, "An", true);
        Assert.Equal("Không tìm thấy lượt ở này.", await Edit(c, 99999, null, null).ErrorOf(HttpStatusCode.NotFound));
        Assert.Equal("Người này đang ở. Hãy dùng Trả phòng để ghi ngày trả.", await Edit(c, open, "2026-01-01", "2026-02-01").ErrorOf(HttpStatusCode.BadRequest));
        (await Move(c, an, "An", null, "2026-02-01")).EnsureSuccessStatusCode();
        var closed = await StayId(app, "An", false);
        var future = D(Today.AddDays(1));
        Assert.Equal("Ngày không được ở tương lai.", await Edit(c, closed, future, null).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Ngày không được ở tương lai.", await Edit(c, closed, null, future).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Ngày không hợp lệ.", await Edit(c, closed, "1999-12-31", null).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Ngày không hợp lệ.", await Edit(c, closed, null, "1999-12-31").ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Ngày trả phòng không được trước ngày nhận phòng.", await Edit(c, closed, "2026-02-02", "2026-02-01").ErrorOf(HttpStatusCode.BadRequest));
        (await Edit(c, closed, "2026-02-01", "2026-02-01")).EnsureSuccessStatusCode();
        await c.PutAsync($"/api/stays/{closed}", new StringContent("null", System.Text.Encoding.UTF8, "application/json")).ErrorOf(HttpStatusCode.BadRequest);
        await c.PutAsync($"/api/stays/{closed}", new StringContent("""{"movedIn":"nope"}""", System.Text.Encoding.UTF8, "application/json")).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal("An|2026-02-01|2026-02-01|closed", (await Stays(c, a))[0]);
    }

    [Fact]
    public async Task Editing_a_stay_racing_with_moving_out_never_gives_a_server_error()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        for (var i = 0; i < 6; i++)
        {
            var p = await Add(c, $"P{i}", a, "2026-01-01");
            var open = await StayId(app, $"P{i}", true);
            var rs = await Task.WhenAll(
                Edit(c, open, "2026-01-02", null), Move(c, p, $"P{i}", null, "2026-02-01"),
                Edit(c, open, "2026-01-03", "2026-01-04"), Edit(c, open, "2026-01-02", null));
            NoServerError(rs);
        }
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Editing_a_stay_waits_for_the_room_lock_then_sees_the_move_out()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        await Add(c, "An", a, "2026-01-01");
        var open = await StayId(app, "An", true);

        // Another session holds the room while the edit arrives, then moves the person out and lets go.
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var tx = await conn.BeginTransactionAsync();
        await new NpgsqlCommand($"""SELECT 1 FROM rooms WHERE "Id" = {a} FOR UPDATE""", conn, tx).ExecuteScalarAsync();
        var edit = Edit(c, open, "2026-03-01", null, isOpen: true); // the form was opened while the person lived there
        await Task.Delay(1500);
        Assert.False(edit.IsCompleted, "the edit must wait for the room lock");
        await new NpgsqlCommand($"""UPDATE stays SET "IsOpen" = false, "MovedOut" = '2026-02-01' WHERE "Id" = {open}""", conn, tx).ExecuteNonQueryAsync();
        await new NpgsqlCommand($"""UPDATE tenants SET "RoomId" = NULL, "IsMain" = false""", conn, tx).ExecuteNonQueryAsync();
        await tx.CommitAsync();

        Assert.Equal("Người này vừa trả phòng. Hãy tải lại trang.", await edit.ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(["An|2026-01-01|2026-02-01|closed"], await Stays(c, a)); // the move-out date survived
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Edit_with_is_open_matching_the_stay_works_and_a_closed_stay_rejects_open_true()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var an = await Add(c, "An", a, "2026-01-01");
        var open = await StayId(app, "An", true);
        Assert.Equal("An|2026-01-02|?|open", Line(await Edit(c, open, "2026-01-02", null, true).Ok(HttpStatusCode.OK)));
        await Edit(c, open, "2026-01-02", null, false).ErrorOf(HttpStatusCode.Conflict);
        (await Move(c, an, "An", null, "2026-02-01")).EnsureSuccessStatusCode();
        var closed = await StayId(app, "An", false);
        await Edit(c, closed, null, null, true).ErrorOf(HttpStatusCode.Conflict);
        await Edit(c, closed, null, null, false).Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Renaming_and_moving_in_one_request_renames_every_stay_and_opens_the_new_one_with_the_new_name()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var b = await NewRoom(c, "B");
        var an = await Add(c, "An", a, "2026-01-01");
        (await Move(c, an, "An Mới", b, "2026-02-01")).EnsureSuccessStatusCode();
        Assert.Equal(["An Mới|2026-01-01|2026-02-01|closed"], await Stays(c, a));
        Assert.Equal(["An Mới|2026-02-01|?|open"], await Stays(c, b));
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Deleting_a_room_racing_with_a_move_into_it_never_gives_a_server_error()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var home = await NewRoom(c, "Home");
        for (var i = 0; i < 6; i++)
        {
            var target = await NewRoom(c, $"T{i}");
            var p = await Add(c, $"P{i}", home, "2026-01-01");
            var q = await Add(c, $"Q{i}");
            var rs = await Task.WhenAll(
                c.DeleteAsync($"/api/rooms/{target}"), Move(c, p, $"P{i}", target, "2026-02-01"),
                c.PostAsJsonAsync("/api/tenants", Body($"N{i}", target, "2026-02-01")), Move(c, q, $"Q{i}", target, "2026-02-01"));
            NoServerError(rs);
            await AssertInvariant(app);
        }
    }

    [Fact]
    public async Task Concurrent_moves_of_one_person_to_two_rooms_leave_one_open_stay_that_matches()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var b = await NewRoom(c, "B");
        var d = await NewRoom(c, "D");
        for (var i = 0; i < 5; i++)
        {
            var p = await Add(c, $"P{i}", i % 2 == 0 ? a : null, "2026-01-01");
            var rs = await Task.WhenAll(
                Move(c, p, $"P{i}", b, "2026-02-01"), Move(c, p, $"P{i}", d, "2026-02-01"),
                Move(c, p, $"P{i}", null, "2026-02-01"), Move(c, p, $"P{i}", a, "2026-02-01"));
            NoServerError(rs);
            Assert.Contains(rs, r => r.StatusCode == HttpStatusCode.OK); // the others may find their form outdated
        }
        Assert.Equal(0, await Scalar(app, """SELECT count(*) FROM (SELECT "TenantId" FROM stays WHERE "IsOpen" GROUP BY 1 HAVING count(*) > 1) x"""));
        await AssertInvariant(app);
    }

    [Fact]
    public async Task Concurrent_creates_and_deletes_keep_the_invariant()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var b = await NewRoom(c, "B");
        var ids = new List<int>();
        for (var i = 0; i < 4; i++) ids.Add(await Add(c, $"P{i}", a, "2026-01-01"));
        var rs = await Task.WhenAll(ids.Select(id => c.DeleteAsync($"/api/tenants/{id}"))
            .Concat(ids.Select(id => Move(c, id, "X", b, "2026-02-01")))
            .Concat([c.PostAsJsonAsync("/api/tenants", Body("N", a, "2026-02-01"))]));
        NoServerError(rs);
        await AssertInvariant(app);
    }

    // ---- database

    [Fact]
    public async Task Database_enforces_the_stay_rules_itself()
    {
        await using var app = await TestApp.StartAsync();
        await using (var db = Db(app)) await db.Database.MigrateAsync();
        await Query(app, """INSERT INTO rooms ("Name", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive", "Floor", "BranchId") VALUES ('A', 1, 0, 0, true, 1, 1)""");
        await Query(app, """INSERT INTO tenants ("Name", "RoomId", "IsMain") SELECT 't', "Id", true FROM rooms""");
        Task Sql(string s) => Query(app, s);
        var ins = """INSERT INTO stays ("RoomId", "TenantId", "TenantName", "MovedIn", "MovedOut", "IsOpen") SELECT r."Id", t."Id", 't', """;
        var from = """ FROM rooms r, tenants t""";
        await Sql(ins + "NULL, NULL, true" + from);
        await Assert.ThrowsAnyAsync<Exception>(() => Sql(ins + "NULL, NULL, true" + from)); // second open stay for one person
        await Assert.ThrowsAnyAsync<Exception>(() => Sql(ins + "NULL, '2026-01-01', true" + from)); // open with an end date
        await Assert.ThrowsAnyAsync<Exception>(() => Sql("""INSERT INTO stays ("RoomId", "TenantId", "TenantName", "IsOpen") SELECT "Id", NULL, 't', true FROM rooms""")); // open without a person
        await Assert.ThrowsAnyAsync<Exception>(() => Sql(ins + "'2026-02-01', '2026-01-01', false" + from)); // out before in
        await Sql(ins + "'2026-01-01', '2026-01-01', false" + from);
        await Sql(ins + "'2026-01-01', NULL, false" + from);
        await Sql(ins + "NULL, '2026-01-01', false" + from);
        await Assert.ThrowsAnyAsync<Exception>(() => Sql("""INSERT INTO stays ("RoomId", "TenantName", "IsOpen") VALUES (99999, 't', false)""")); // no such room
        await Sql("""UPDATE stays SET "IsOpen" = false, "MovedOut" = '2026-05-01' WHERE "IsOpen" """);
        await Sql("""DELETE FROM tenants""");
        Assert.Equal(4, await Scalar(app, """SELECT count(*) FROM stays WHERE "TenantId" IS NULL"""));
        await Sql("""DELETE FROM rooms""");
        Assert.Equal(0, await Scalar(app, "SELECT count(*) FROM stays"));
    }

    private static AppDb Db(TestApp app) => new(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options);

    private const string Seed = """
        INSERT INTO rooms ("Name", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive", "Floor") VALUES
          ('A', 1000, 0, 0, true, 1), ('B', 1000, 0, 0, true, 1), ('C', 1000, 0, 0, true, 1);
        INSERT INTO tenants ("Name", "Phone", "IdNumber", "RoomId", "IsMain")
        SELECT 'An', '0901', '001099000001', "Id", true FROM rooms WHERE "Name" = 'A';
        INSERT INTO tenants ("Name", "Phone", "RoomId", "IsMain")
        SELECT 'Bình', '0902', "Id", false FROM rooms WHERE "Name" = 'A';
        INSERT INTO tenants ("Name", "Phone", "RoomId", "IsMain")
        SELECT 'Cúc', '0903', "Id", true FROM rooms WHERE "Name" = 'B';
        INSERT INTO tenants ("Name", "Phone", "RoomId", "IsMain") VALUES ('Free', '0904', NULL, false);
        INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
            "OldWater", "NewWater", "WaterPrice", "Total")
        SELECT "Id", '2026-11-01', 'An', 1000, 0, 10, 100, 0, 1, 200, 2200 FROM rooms WHERE "Name" = 'A';
        INSERT INTO invoice_fees ("InvoiceId", "Name", "Amount") SELECT "Id", 'Sửa khóa', 7 FROM invoices;
        """;

    private static string Dump(List<object?[]> rows) => string.Join(';', rows.Select(r => string.Join(',', r)));

    [Fact]
    public async Task Upgrade_gives_every_person_in_a_room_an_open_stay_and_changes_nothing_else_and_Down_drops_it()
    {
        await using var app = await TestApp.StartAsync();
        string rooms, tenants, invoices, fees;
        await using (var db = Db(app))
        {
            await db.GetService<IMigrator>().MigrateAsync("Tenants");
            await db.Database.ExecuteSqlRawAsync(Seed);
        }
        // Without OwnerId, added later.
        const string TenantsQ = "SELECT \"Id\", \"Name\", \"Phone\", \"IdNumber\", \"RoomId\", \"IsMain\" FROM tenants ORDER BY \"Id\"";
        // Without BranchId: the Branches migration adds it, and this test is about stays.
        const string RoomsQ = "SELECT \"Id\", \"Name\", \"MonthlyRent\", \"InitialElectric\", \"InitialWater\", \"IsActive\", \"Floor\" FROM rooms ORDER BY \"Id\"";
        // Without IncidentId, added later.
        const string FeesQ = "SELECT \"Id\", \"InvoiceId\", \"Name\", \"Amount\" FROM invoice_fees ORDER BY \"Id\"";
        rooms = Dump(await Query(app, RoomsQ));
        tenants = Dump(await Query(app, TenantsQ));
        invoices = Dump(await Query(app, "SELECT \"Id\", \"RoomId\", \"Month\", \"TenantName\", \"Rent\", \"OldElectric\", \"NewElectric\", \"ElectricPrice\", \"OldWater\", \"NewWater\", \"WaterPrice\", \"Total\", \"PaidAt\" FROM invoices ORDER BY \"Id\""));
        fees = Dump(await Query(app, FeesQ));

        await using (var db = Db(app)) await db.Database.MigrateAsync();

        Assert.Equal(rooms, Dump(await Query(app, RoomsQ)));
        Assert.Equal(tenants, Dump(await Query(app, TenantsQ)));
        Assert.Equal(invoices, Dump(await Query(app, "SELECT \"Id\", \"RoomId\", \"Month\", \"TenantName\", \"Rent\", \"OldElectric\", \"NewElectric\", \"ElectricPrice\", \"OldWater\", \"NewWater\", \"WaterPrice\", \"Total\", \"PaidAt\" FROM invoices ORDER BY \"Id\"")));
        Assert.Equal(fees, Dump(await Query(app, FeesQ)));
        var stays = await Query(app, """
            SELECT s."TenantName", s."MovedIn", s."MovedOut", s."IsOpen", r."Name", t."Name"
            FROM stays s JOIN rooms r ON r."Id" = s."RoomId" JOIN tenants t ON t."Id" = s."TenantId" ORDER BY s."TenantId"
            """);
        Assert.Equal(3, stays.Count);
        Assert.All(stays, s => Assert.True(s[1] is null && s[2] is null && (bool)s[3]!));
        Assert.Equal(["An|A", "Bình|A", "Cúc|B"], stays.Select(s => $"{s[0]}|{s[4]}"));
        Assert.All(stays, s => Assert.Equal(s[0], s[5]));
        await AssertInvariant(app);

        var c = await app.OwnerClientAsync();
        var a = (int)await Scalar(app, """SELECT "Id" FROM rooms WHERE "Name" = 'A'""");
        var h = await History(c, a);
        Assert.Equal(["An|?|?|open", "Bình|?|?|open"], h.GetProperty("stays").EnumerateArray().Select(Line).Order().ToArray());
        Assert.Equal(1, h.GetProperty("invoices").GetArrayLength());

        await using (var db = Db(app)) await db.GetService<IMigrator>().MigrateAsync("Tenants");
        Assert.Equal(0, await Scalar(app, "SELECT count(*) FROM pg_class WHERE relname = 'stays'"));
        Assert.Equal(tenants, Dump(await Query(app, TenantsQ)));
        Assert.Equal(invoices, Dump(await Query(app, "SELECT \"Id\", \"RoomId\", \"Month\", \"TenantName\", \"Rent\", \"OldElectric\", \"NewElectric\", \"ElectricPrice\", \"OldWater\", \"NewWater\", \"WaterPrice\", \"Total\", \"PaidAt\" FROM invoices ORDER BY \"Id\"")));
        Assert.Equal(rooms, Dump(await Query(app, RoomsQ)));
    }

    // ---- history endpoint

    private async Task<(TestApp app, HttpClient c, int room)> WithInvoices()
    {
        var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 3500, waterPrice = 15000 });
        var room = await c.AddRoom(Api.Room("P1", e: 0, w: 0));
        await c.Bill(room, "2025-11", 10, 1).Ok(HttpStatusCode.Created);
        await c.Bill(room, "2026-01", 20, 2).Ok(HttpStatusCode.Created);
        await c.Bill(room, "2026-02", 30, 3).Ok(HttpStatusCode.Created);
        return (app, c, room);
    }

    [Fact]
    public async Task History_returns_the_year_oldest_first_with_first_and_last_year()
    {
        var (app, c, room) = await WithInvoices();
        await using var _app = app;
        var h = await History(c, room);
        Assert.Equal(room, h.GetProperty("roomId").GetInt32());
        Assert.Equal("P1", h.GetProperty("roomName").GetString());
        Assert.Equal(2026, h.GetProperty("year").GetInt32());
        Assert.Equal(2025, h.GetProperty("firstYear").GetInt32());
        Assert.Equal(2026, h.GetProperty("lastYear").GetInt32());
        Assert.Equal(["2026-01", "2026-02"], h.GetProperty("invoices").EnumerateArray().Select(i => i.GetProperty("month").GetString()));
        var i0 = h.GetProperty("invoices")[0];
        foreach (var k in new[] { "id", "roomName", "tenantName", "rent", "oldElectric", "newElectric", "fees", "total", "paidAt", "isLatest", "canDelete" })
            Assert.True(i0.TryGetProperty(k, out _), k);
        var h25 = await History(c, room, "?year=2025");
        Assert.Equal(2025, h25.GetProperty("year").GetInt32());
        Assert.Equal(["2025-11"], h25.GetProperty("invoices").EnumerateArray().Select(i => i.GetProperty("month").GetString()));
        Assert.Equal(0, (await History(c, room, "?year=2030")).GetProperty("invoices").GetArrayLength());
    }

    [Fact]
    public async Task History_of_a_room_without_invoices_has_null_years_and_uses_the_current_year()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await NewRoom(c, "A");
        var h = await History(c, room);
        Assert.Equal(JsonValueKind.Null, h.GetProperty("firstYear").ValueKind);
        Assert.Equal(JsonValueKind.Null, h.GetProperty("lastYear").ValueKind);
        Assert.Equal(DateTime.Now.Year, h.GetProperty("year").GetInt32());
        Assert.Equal(0, h.GetProperty("invoices").GetArrayLength());
        Assert.Equal(0, h.GetProperty("stays").GetArrayLength());
    }

    [Theory]
    [InlineData("1999")]
    [InlineData("2101")]
    [InlineData("abc")]
    [InlineData("")]
    [InlineData("2026.5")]
    [InlineData("99999999999")]
    public async Task History_rejects_a_bad_year(string year)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await NewRoom(c, "A");
        Assert.Equal("Năm không hợp lệ.", await c.GetAsync($"/api/rooms/{room}/history?year={year}").ErrorOf(HttpStatusCode.BadRequest));
        await c.GetAsync($"/api/rooms/{room}/history?year=2000").Ok(HttpStatusCode.OK);
        await c.GetAsync($"/api/rooms/{room}/history?year=2100").Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task History_of_an_unknown_room_is_404()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        Assert.Equal("Không tìm thấy phòng.", await c.GetAsync("/api/rooms/999/history").ErrorOf(HttpStatusCode.NotFound));
    }

    [Fact]
    public async Task History_needs_sign_in()
    {
        await using var app = await TestApp.StartAsync();
        var anon = app.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/rooms/1/history")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PutAsJsonAsync("/api/stays/1", new { movedIn = (string?)null, movedOut = (string?)null })).StatusCode);
    }

    [Fact]
    public async Task History_stays_are_open_first_then_newest_first_with_unknown_last()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var a = await NewRoom(c, "A");
        var o = await NewRoom(c, "O");
        // Closed stays, created in an order that is not the display order.
        var p1 = await Add(c, "S1", a, "2026-01-01"); await Move(c, p1, "S1", o, "2026-02-01");
        var p2 = await Add(c, "S2", a, "2026-03-01"); await Move(c, p2, "S2", o, "2026-05-01");
        var p3 = await Add(c, "S3", a, "2026-04-01"); await Move(c, p3, "S3", o, "2026-05-01");
        var p4 = await Add(c, "S4", a); await Move(c, p4, "S4", o); // both unknown
        var p5 = await Add(c, "S5", a, "2026-06-01"); await Move(c, p5, "S5", o); // out unknown, in known
        var p6 = await Add(c, "S6", a, "2026-01-01"); await Move(c, p6, "S6", o, "2026-02-01"); // ties with S1 on dates: newer Id first
        await Add(c, "Now1", a, "2026-07-01");
        await Add(c, "Now2", a);
        Assert.Equal(["Now1", "Now2", "S3", "S2", "S6", "S1", "S5", "S4"],
            (await Stays(c, a)).Select(s => s.Split('|')[0]));
    }

    [Fact]
    public async Task History_has_no_id_numbers()
    {
        var (app, c, room) = await WithInvoices();
        await using var _app = app;
        await c.AddTenant(Api.Tenant("An", "0901000000", "001099000001", room));
        var raw = await (await c.GetAsync($"/api/rooms/{room}/history")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("idNumber", raw, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("001099000001", raw);
        var put = (await Edit(c, 1, null, null).Ok(HttpStatusCode.OK)).ToString();
        Assert.DoesNotContain("idNumber", put, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task History_command_count_does_not_grow_with_invoices_or_stays()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room("P1", e: 0, w: 0));
        var other = await NewRoom(c, "Q");
        var db = new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!;
        using var counter = new SqlCounter(db);

        async Task<int> Count()
        {
            counter.Count = 0;
            await History(c, room, "?year=2026");
            return counter.Count;
        }

        for (var m = 1; m <= 2; m++) await c.Bill(room, $"2026-{m:00}", m * 10, m).Ok(HttpStatusCode.Created);
        var p = await Add(c, "Z", room, "2026-01-01");
        var small = await Count();
        for (var m = 3; m <= 12; m++) await c.Bill(room, $"2026-{m:00}", m * 10, m).Ok(HttpStatusCode.Created);
        for (var i = 0; i < 6; i++)
        {
            (await Move(c, p, "Z", other, $"2026-04-{i + 1:00}")).EnsureSuccessStatusCode();
            (await Move(c, p, "Z", room, $"2026-04-{i + 1:00}")).EnsureSuccessStatusCode();
        }
        Assert.Equal(8, (await History(c, room)).GetProperty("stays").GetArrayLength()); // 6 round trips grew the list
        var big = await Count();
        Assert.True(small > 0);
        Assert.Equal(small, big);
        Assert.Equal(12, (await History(c, room, "?year=2026")).GetProperty("invoices").GetArrayLength());
    }
}
