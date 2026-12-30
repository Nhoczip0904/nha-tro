using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using NhaTro.Data;

namespace NhaTro.Tests;

public class TenantTests
{
    private static async Task<List<JsonElement>> List(HttpClient c) =>
        (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK)).EnumerateArray().ToList();

    private static int Id(JsonElement t) => t.GetProperty("id").GetInt32();

    private static async Task<int> Add(HttpClient c, string name, int? room = null, bool? main = null, string? idNumber = null) =>
        Id(await c.AddTenant(Api.Tenant(name, idNumber: idNumber, roomId: room, isMain: main)));

    private static Task<JsonElement> Put(HttpClient c, int id, object body) =>
        c.PutAsJsonAsync($"/api/tenants/{id}", body).Ok(HttpStatusCode.OK);

    private static async Task<string[]> Mains(HttpClient c) =>
        (await List(c)).Where(t => t.GetProperty("isMain").GetBoolean()).Select(t => t.GetProperty("name").GetString()!).ToArray();

    private static async Task<bool> IsMain(HttpClient c, int id) =>
        (await List(c)).Single(t => Id(t) == id).GetProperty("isMain").GetBoolean();

    // ---- validation and normalising

    [Theory]
    [InlineData("  ", null, null)]
    [InlineData("a", "1234567890123456789012", null)]
    [InlineData("a", null, "12345678")]
    [InlineData("a", null, "1234567890")]
    [InlineData("a", null, "12345678901")]
    [InlineData("a", null, "1234567890123")]
    [InlineData("a", null, "00109900000A")]
    [InlineData("a", null, "٠٠١٠٩٩٠٠٠٠٠١")] // Arabic-Indic digits are not ASCII digits
    public async Task Invalid_input_is_400(string name, string? phone, string? idNumber)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var error = await c.PostAsJsonAsync("/api/tenants", Api.Tenant(name, phone, idNumber)).ErrorOf(HttpStatusCode.BadRequest);
        Assert.False(string.IsNullOrWhiteSpace(error));
        if (idNumber is not null) Assert.Equal("CCCD phải đủ 12 số, hoặc 9 số với CMND cũ.", error);
    }

    [Fact]
    public async Task Too_long_name_and_missing_body_are_400_and_unknown_room_is_400()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PostAsJsonAsync("/api/tenants", Api.Tenant(new string('a', 101))).ErrorOf(HttpStatusCode.BadRequest);
        await c.PostAsJsonAsync("/api/tenants", Api.Tenant(new string('a', 100))).Ok(HttpStatusCode.Created);
        await c.PostAsJsonAsync("/api/tenants", new { phone = "1" }).ErrorOf(HttpStatusCode.BadRequest);
        await c.PostAsync("/api/tenants", new StringContent("null", System.Text.Encoding.UTF8, "application/json")).ErrorOf(HttpStatusCode.BadRequest);
        Assert.Equal("Phòng này không còn nữa. Hãy tải lại trang.",
            await c.PostAsJsonAsync("/api/tenants", Api.Tenant(roomId: 999)).ErrorOf(HttpStatusCode.BadRequest));
        var ok = await Add(c, "ok");
        await c.PutAsJsonAsync($"/api/tenants/{ok}", Api.Tenant(roomId: 999)).ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Values_are_trimmed_and_blanks_become_null()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var t = await c.AddTenant(Api.Tenant("  Lan  ", " 0901000000 ", "001 099.000 001"));
        Assert.Equal("Lan", t.GetProperty("name").GetString());
        Assert.Equal("0901000000", t.GetProperty("phone").GetString());
        Assert.Equal("001099000001", t.GetProperty("idNumber").GetString());
        var blank = await c.AddTenant(Api.Tenant("B", "  ", "  "));
        Assert.Equal(JsonValueKind.Null, blank.GetProperty("phone").ValueKind);
        Assert.Equal(JsonValueKind.Null, blank.GetProperty("idNumber").ValueKind);
        var old = await c.AddTenant(Api.Tenant("C", idNumber: "123456789")); // 9-digit CMND
        Assert.Equal("123456789", old.GetProperty("idNumber").GetString());
        await c.AddTenant(Api.Tenant("D")); // several without a number are fine
    }

    [Theory]
    [InlineData("abc123")]
    [InlineData("12345")]
    [InlineData("0912345678x")]
    [InlineData("0212345678")] // a fixed line has 11 digits
    [InlineData("0123456789")]
    [InlineData("09123456789")]
    [InlineData("+85912345678")]
    [InlineData("٠٩١٢٣٤٥٦٧٨")]
    public async Task A_phone_that_is_not_a_number_is_400(string phone)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        const string message = "Số điện thoại không đúng. Ví dụ: 0912345678.";
        Assert.Equal(message, await c.PostAsJsonAsync("/api/tenants", Api.Tenant("An", phone)).ErrorOf(HttpStatusCode.BadRequest));
        var id = await Add(c, "Bình");
        Assert.Equal(message, await c.PutAsJsonAsync($"/api/tenants/{id}", Api.Tenant("Bình", phone)).ErrorOf(HttpStatusCode.BadRequest));
    }

    [Theory]
    [InlineData("0912 345 678", "0912345678")]
    [InlineData("+84912345678", "0912345678")]
    [InlineData(" +84 912.345-678 ", "0912345678")]
    [InlineData("024 3825 1234", "02438251234")]
    [InlineData(" - . ", null)]
    [InlineData("", null)]
    public async Task A_phone_is_saved_normalised(string typed, string? stored)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        Assert.Equal(stored, (await c.AddTenant(Api.Tenant("An", typed))).GetProperty("phone").GetString());
    }

    [Fact]
    public async Task An_unchanged_old_phone_does_not_block_saving_or_moving_out()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        var id = await Add(c, "An", room);
        await using (var conn = new NpgsqlConnection(app.ConnectionString))
        {
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand("""UPDATE tenants SET "Phone" = '0901 (mẹ)'""", conn);
            await cmd.ExecuteNonQueryAsync();
        }
        var saved = await Put(c, id, Api.Tenant("An Văn", "0901 (mẹ)", roomId: room));
        Assert.Equal("0901 (mẹ)", saved.GetProperty("phone").GetString());
        var gone = await Put(c, id, Api.Tenant("An Văn", "0901 (mẹ)", movedOn: "2026-12-01"));
        Assert.Equal("0901 (mẹ)", gone.GetProperty("phone").GetString());
        await c.PutAsJsonAsync($"/api/tenants/{id}", Api.Tenant("An Văn", "0901 (bố)")).ErrorOf(HttpStatusCode.BadRequest);
        await c.PostAsJsonAsync("/api/tenants", Api.Tenant("Bình", "0901 (mẹ)")).ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Html_in_names_is_stored_as_text()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var t = await c.AddTenant(Api.Tenant("<script>"));
        Assert.Equal("<script>", t.GetProperty("name").GetString());
    }

    [Fact]
    public async Task Duplicate_id_number_is_409_naming_the_holder_even_when_formatted_differently()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.AddTenant(Api.Tenant("Lan", idNumber: "001099000001"));
        var other = await Add(c, "Mai");
        Assert.Equal("CCCD này đã có ở hồ sơ Lan.",
            await c.PostAsJsonAsync("/api/tenants", Api.Tenant("Hoa", idNumber: "001 099 000 001")).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal("CCCD này đã có ở hồ sơ Lan.",
            await c.PutAsJsonAsync($"/api/tenants/{other}", Api.Tenant("Mai", idNumber: "001.099.000.001")).ErrorOf(HttpStatusCode.Conflict));
        // Saving a record with its own number again is fine.
        var lan = Id((await List(c)).Single(t => t.GetProperty("name").GetString() == "Lan"));
        await Put(c, lan, Api.Tenant("Lan 2", idNumber: "001 099 000 001"));
        Assert.Equal(2, (await List(c)).Count);
    }

    [Fact]
    public async Task Concurrent_duplicate_id_numbers_give_one_201_and_the_rest_409()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(i =>
            c.PostAsJsonAsync("/api/tenants", Api.Tenant($"T{i}", idNumber: "001099000001"))));
        Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(5, results.Count(r => r.StatusCode == HttpStatusCode.Conflict));
        var winner = (await List(c)).Single().GetProperty("name").GetString();
        foreach (var r in results.Where(r => r.StatusCode == HttpStatusCode.Conflict))
            Assert.Equal($"CCCD này đã có ở hồ sơ {winner}.", (await r.Json()).GetProperty("error").GetString());
    }

    [Fact]
    public async Task Missing_tenant_is_404_and_delete_removes_it()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        Assert.Equal("Không tìm thấy người thuê.", await c.PutAsJsonAsync("/api/tenants/999", Api.Tenant()).ErrorOf(HttpStatusCode.NotFound));
        Assert.Equal("Không tìm thấy người thuê.", await c.DeleteAsync("/api/tenants/999").ErrorOf(HttpStatusCode.NotFound));
        var id = await Add(c, "An");
        await c.DeleteAsync($"/api/tenants/{id}").Ok(HttpStatusCode.NoContent);
        Assert.Empty(await List(c));
    }

    [Fact]
    public async Task List_has_room_name_and_is_ordered_by_room_then_main_then_name_with_no_room_last()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = await c.AddRoom(Api.Room("B", tenant: null));
        var a = await c.AddRoom(Api.Room("A", tenant: null));
        await Add(c, "Zed");
        await Add(c, "Bao", b);
        await Add(c, "Ann", b);
        await Add(c, "Main-A", a);
        await Add(c, "Cid", a);
        var list = await List(c);
        Assert.Equal(["Main-A", "Cid", "Bao", "Ann", "Zed"], list.Select(t => t.GetProperty("name").GetString()));
        Assert.Equal(["A", "A", "B", "B", null], list.Select(t => t.GetProperty("roomName").GetString()));
        Assert.Equal(JsonValueKind.Null, list[4].GetProperty("roomId").ValueKind);
        Assert.False(list[4].GetProperty("isMain").GetBoolean());
        Assert.True(list[0].TryGetProperty("idNumber", out _));
    }

    // ---- main tenant rule

    [Fact]
    public async Task First_tenant_in_a_room_is_main_and_asking_for_main_moves_the_role()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        var first = await Add(c, "A", room, main: false); // still main: the room had nobody
        var second = await Add(c, "B", room);
        Assert.True(await IsMain(c, first));
        Assert.False(await IsMain(c, second));
        var third = await Add(c, "C", room, main: true);
        Assert.Equal(["C"], await Mains(c));
        Assert.False(await IsMain(c, first));
        Assert.True(await IsMain(c, third));
    }

    [Fact]
    public async Task Update_without_ismain_keeps_it_and_main_without_a_room_is_false()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        var a = await Add(c, "A", room);
        var b = await Add(c, "B", room);
        await c.PutAsJsonAsync($"/api/tenants/{a}", new { name = "A2", roomId = room }).Ok(HttpStatusCode.OK); // isMain left out
        Assert.True(await IsMain(c, a));
        Assert.False(await IsMain(c, b));
        var free = await c.AddTenant(Api.Tenant("Free", isMain: true));
        Assert.False(free.GetProperty("isMain").GetBoolean());
    }

    [Fact]
    public async Task Deleting_or_moving_out_the_main_passes_it_to_the_smallest_id_left()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        var a = await Add(c, "A", room);
        var b = await Add(c, "B", room);
        var d = await Add(c, "D", room);
        await c.DeleteAsync($"/api/tenants/{a}").Ok(HttpStatusCode.NoContent);
        Assert.True(await IsMain(c, b));
        Assert.False(await IsMain(c, d));
        var moved = await Put(c, b, Api.Tenant("B", roomId: null, movedOn: "2026-12-15")); // leaves the room
        Assert.False(moved.GetProperty("isMain").GetBoolean());
        Assert.True(await IsMain(c, d));
        await c.DeleteAsync($"/api/tenants/{d}").Ok(HttpStatusCode.NoContent);
        Assert.Equal(["B"], (await List(c)).Select(t => t.GetProperty("name").GetString()));
        Assert.Empty(await Mains(c));
    }

    [Fact]
    public async Task Switching_main_off_keeps_the_only_tenant_and_otherwise_passes_to_the_smallest_other()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        var a = await Add(c, "A", room);
        await Put(c, a, Api.Tenant("A", roomId: room, isMain: false));
        Assert.True(await IsMain(c, a));
        var b = await Add(c, "B", room);
        var d = await Add(c, "D", room);
        await Put(c, a, Api.Tenant("A", roomId: room, isMain: false));
        Assert.False(await IsMain(c, a));
        Assert.True(await IsMain(c, b));
        Assert.False(await IsMain(c, d));
        Assert.Single(await Mains(c));
    }

    [Fact]
    public async Task Moving_to_another_room_is_main_only_if_asked_or_the_room_was_empty()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r1 = await c.AddRoom(Api.Room("R1", tenant: null));
        var r2 = await c.AddRoom(Api.Room("R2", tenant: null));
        var r3 = await c.AddRoom(Api.Room("R3", tenant: null));
        var a = await Add(c, "A", r1);
        var b = await Add(c, "B", r1);
        var x = await Add(c, "X", r2);
        await Put(c, b, Api.Tenant("B", roomId: r2, movedOn: "2026-12-15")); // joins a busy room
        Assert.False(await IsMain(c, b));
        Assert.True(await IsMain(c, x));
        Assert.True(await IsMain(c, a));
        await Put(c, a, Api.Tenant("A", roomId: r3, movedOn: "2026-12-15")); // into an empty room
        Assert.True(await IsMain(c, a));
        await Put(c, b, Api.Tenant("B", roomId: r3, movedOn: "2026-12-15", isMain: true)); // moves in and asks
        Assert.True(await IsMain(c, b));
        Assert.False(await IsMain(c, a));
        Assert.True(await IsMain(c, x));
        Assert.Equal(2, (await Mains(c)).Length);
    }

    [Fact]
    public async Task Concurrent_posts_into_one_empty_room_leave_exactly_one_main()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(i =>
            c.PostAsJsonAsync("/api/tenants", Api.Tenant($"T{i}", roomId: room, isMain: i % 2 == 0 ? true : null))));
        Assert.All(results, r => Assert.Equal(HttpStatusCode.Created, r.StatusCode));
        var list = await List(c);
        Assert.Equal(8, list.Count);
        Assert.Equal(1, list.Count(t => t.GetProperty("isMain").GetBoolean()));
    }

    [Fact]
    public async Task Concurrent_make_me_main_leaves_exactly_one_main()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        var ids = new List<int>();
        for (var i = 0; i < 4; i++) ids.Add(await Add(c, $"T{i}", room));
        var results = await Task.WhenAll(ids.Skip(1).Select(id =>
            c.PutAsJsonAsync($"/api/tenants/{id}", Api.Tenant("x", roomId: room, isMain: true))));
        Assert.All(results, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
        Assert.Single(await Mains(c));
    }

    [Fact]
    public async Task Concurrent_moves_between_two_rooms_do_not_deadlock_or_break_the_rule()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r1 = await c.AddRoom(Api.Room("R1", tenant: null));
        var r2 = await c.AddRoom(Api.Room("R2", tenant: null));
        var a = await Add(c, "A", r1);
        var b = await Add(c, "B", r2);
        var results = await Task.WhenAll(
            c.PutAsJsonAsync($"/api/tenants/{a}", Api.Tenant("A", roomId: r2, movedOn: "2026-12-15")),
            c.PutAsJsonAsync($"/api/tenants/{b}", Api.Tenant("B", roomId: r1, movedOn: "2026-12-15")),
            c.PutAsJsonAsync($"/api/tenants/{a}", Api.Tenant("A", roomId: r1, movedOn: "2026-12-15", isMain: true)),
            c.PutAsJsonAsync($"/api/tenants/{b}", Api.Tenant("B", roomId: r2, movedOn: "2026-12-15", isMain: true)));
        // Two edits of one person at once: the later one may find its form outdated, and nothing else may go wrong.
        foreach (var r in results.Where(r => r.StatusCode != HttpStatusCode.OK))
        {
            Assert.Equal("stale", (await r.Json()).GetProperty("code").GetString());
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        }
        for (var person = 0; person < 2; person++) // [0] and [2] are A, [1] and [3] are B
            Assert.Contains(HttpStatusCode.OK, new[] { results[person].StatusCode, results[person + 2].StatusCode });
        var list = await List(c);
        foreach (var g in list.Where(t => t.GetProperty("roomId").ValueKind != JsonValueKind.Null).GroupBy(t => t.GetProperty("roomId").GetInt32()))
            Assert.Equal(1, g.Count(t => t.GetProperty("isMain").GetBoolean()));
    }

    // ---- rooms and invoices

    [Fact]
    public async Task Room_list_shows_main_tenant_and_everyone_without_id_number()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        await c.AddTenant(Api.Tenant("Lan", "0901000000", "001099000001", room));
        await c.AddTenant(Api.Tenant("Hoa", "0902000000", "001099000002", room));
        var raw = await (await c.GetAsync("/api/rooms")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("idNumber", raw, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("001099000001", raw);
        var r = JsonDocument.Parse(raw).RootElement[0];
        Assert.Equal("Lan", r.GetProperty("tenantName").GetString());
        Assert.Equal("0901000000", r.GetProperty("phone").GetString());
        var people = r.GetProperty("tenants").EnumerateArray().ToList();
        Assert.Equal(["Lan", "Hoa"], people.Select(t => t.GetProperty("name").GetString()));
        Assert.Equal([true, false], people.Select(t => t.GetProperty("isMain").GetBoolean()));
        Assert.Equal("0902000000", people[1].GetProperty("phone").GetString());
        Assert.True(people[0].TryGetProperty("id", out _));
    }

    [Fact]
    public async Task Empty_room_has_no_tenant_name_and_an_empty_list()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.AddRoom(Api.Room(tenant: null));
        var r = (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK))[0];
        Assert.Equal(JsonValueKind.Null, r.GetProperty("tenantName").ValueKind);
        Assert.Equal(JsonValueKind.Null, r.GetProperty("phone").ValueKind);
        Assert.Equal(0, r.GetProperty("tenants").GetArrayLength());
    }

    [Fact]
    public async Task Deleting_a_room_releases_its_tenants_instead_of_deleting_them()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        await Add(c, "A", room);
        await Add(c, "B", room);
        await c.DeleteAsync($"/api/rooms/{room}").Ok(HttpStatusCode.NoContent);
        var list = await List(c);
        Assert.Equal(2, list.Count);
        Assert.All(list, t =>
        {
            Assert.Equal(JsonValueKind.Null, t.GetProperty("roomId").ValueKind);
            Assert.False(t.GetProperty("isMain").GetBoolean());
        });
    }

    [Fact]
    public async Task Room_with_invoices_still_cannot_be_deleted_and_keeps_its_tenants()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom();
        await c.Bill(room, "2026-12", 110, 12).Ok(HttpStatusCode.Created);
        await c.DeleteAsync($"/api/rooms/{room}").ErrorOf(HttpStatusCode.Conflict);
        var t = (await List(c))[0];
        Assert.Equal(room, t.GetProperty("roomId").GetInt32());
        Assert.True(t.GetProperty("isMain").GetBoolean());
    }

    [Fact]
    public async Task Invoice_uses_the_main_tenant_and_keeps_that_persons_phone_wherever_they_go()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = Id(await c.AddTenant(Api.Tenant("An", "0901000000", roomId: room)));
        var binh = Id(await c.AddTenant(Api.Tenant("Bình", "0902000000", roomId: room)));
        var inv = await c.Bill(room, "2026-11", 110, 11).Ok(HttpStatusCode.Created);
        Assert.Equal("An", inv.GetProperty("tenantName").GetString());
        Assert.Equal("0901000000", inv.GetProperty("phone").GetString());

        await Put(c, binh, Api.Tenant("Bình", "0902000000", roomId: room, isMain: true));
        var nov = (await c.GetAsync("/api/invoices?month=2026-11").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal("An", nov.GetProperty("tenantName").GetString());
        Assert.Equal("0901000000", nov.GetProperty("phone").GetString());

        await Put(c, an, Api.Tenant("An", "0999000000", movedOn: "2026-12-01")); // moved out, with a new number
        nov = (await c.GetAsync("/api/invoices?month=2026-11").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal("0999000000", nov.GetProperty("phone").GetString());
        var debt = (await c.GetAsync("/api/debts").Ok(HttpStatusCode.OK))[0];
        Assert.Equal("0999000000", debt.GetProperty("phone").GetString());

        await Put(c, an, Api.Tenant("An", "0901000000", roomId: room, isMain: true, movedOn: "2026-12-02")); // back
        nov = (await c.GetAsync("/api/invoices?month=2026-11").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal("0901000000", nov.GetProperty("phone").GetString());
        await Put(c, an, Api.Tenant("An Khác", "0901000000", roomId: room, isMain: true)); // renamed
        nov = (await c.GetAsync("/api/invoices?month=2026-11").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal("0901000000", nov.GetProperty("phone").GetString()); // an invoice still owed follows the corrected name
        Assert.Equal("An Khác", nov.GetProperty("tenantName").GetString());
    }

    [Fact]
    public async Task Invoice_and_pending_responses_do_not_contain_id_numbers()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        await c.AddTenant(Api.Tenant("An", "0901000000", "001099000001", room));
        await c.AddRoom(Api.Room("B"));
        var created = await (await c.Bill(room, "2026-11", 110, 11)).Content.ReadAsStringAsync();
        var raw = await (await c.GetAsync("/api/invoices?month=2026-11")).Content.ReadAsStringAsync();
        var pending = await (await c.GetAsync("/api/invoices?month=2026-12")).Content.ReadAsStringAsync();
        foreach (var s in new[] { created, raw, pending })
        {
            Assert.DoesNotContain("idNumber", s, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("001099000001", s);
        }
    }

    [Fact]
    public async Task Room_without_tenants_is_not_pending_cannot_be_billed_and_counts_as_vacant()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room("A", tenant: null));
        await c.Bill(room, "2026-12", 110, 11).ErrorOf(HttpStatusCode.Conflict);
        var m = await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal(0, m.GetProperty("pending").GetArrayLength());
        var s = await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal(1, s.GetProperty("vacantRooms").GetInt32());

        var t = await Add(c, "An", room);
        m = await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal("An", m.GetProperty("pending")[0].GetProperty("tenantName").GetString());
        Assert.Equal(0, (await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("vacantRooms").GetInt32());

        await c.DeleteAsync($"/api/tenants/{t}").Ok(HttpStatusCode.NoContent);
        Assert.Equal(1, (await c.GetAsync("/api/stats?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("vacantRooms").GetInt32());
    }

    [Fact]
    public async Task Tenant_endpoints_need_sign_in()
    {
        await using var app = await TestApp.StartAsync();
        var anon = app.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/tenants")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync("/api/tenants", Api.Tenant())).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PutAsJsonAsync("/api/tenants/1", Api.Tenant())).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.DeleteAsync("/api/tenants/1")).StatusCode);
    }

    [Fact]
    public async Task Tenant_and_room_list_command_counts_do_not_grow_with_rows()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var db = new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!;
        using var counter = new SqlCounter(db);

        async Task<(int tenants, int rooms)> Count()
        {
            counter.Count = 0;
            await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK);
            var t = counter.Count;
            counter.Count = 0;
            await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK);
            return (t, counter.Count);
        }

        async Task Fill(int from, int to)
        {
            for (var i = from; i < to; i++)
            {
                var room = await c.AddRoom(Api.Room($"R{i}", tenant: null));
                await Add(c, $"A{i}", room);
                await Add(c, $"B{i}", room);
                await Add(c, $"C{i}");
            }
        }

        await Fill(0, 2);
        var small = await Count();
        await Fill(2, 12);
        var big = await Count();
        Assert.True(small.tenants > 0 && small.rooms > 0);
        Assert.Equal(small, big);
    }

    // ---- migration

    private static AppDb Db(TestApp app) => new(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options);

    private static async Task Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        await cmd.ExecuteNonQueryAsync();
    }

    [Fact]
    public async Task Upgrade_turns_room_tenants_into_records_and_keeps_every_phone_and_the_invoice()
    {
        await using var app = await TestApp.StartAsync();
        await using (var db = Db(app))
        {
            await db.GetService<IMigrator>().MigrateAsync("RoomFeesAndFloor");
            await db.Database.ExecuteSqlRawAsync("""
                INSERT INTO rooms ("Name", "MonthlyRent", "TenantName", "Phone", "InitialElectric", "InitialWater", "IsActive", "Floor") VALUES
                  ('A', 1000, 'An', '0901', 0, 0, true, 1),
                  ('B', 1000, NULL, '0902', 0, 0, true, 1),
                  ('C', 1000, NULL, NULL, 0, 0, true, 1),
                  ('D', 1000, 'Dũng', NULL, 0, 0, true, 1);
                INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                    "OldWater", "NewWater", "WaterPrice", "Total")
                SELECT "Id", '2026-11-01', 'An', 1000, 0, 10, 100, 0, 1, 200, 2200 FROM rooms WHERE "Name" = 'A';
                INSERT INTO invoice_fees ("InvoiceId", "Name", "Amount") SELECT "Id", 'Sửa khóa', 7 FROM invoices;
                """);
        }
        var c = await app.OwnerClientAsync(); // starting the app runs the new migration
        var list = await List(c);
        Assert.Equal(3, list.Count);
        var an = list.Single(t => t.GetProperty("name").GetString() == "An");
        Assert.Equal("0901", an.GetProperty("phone").GetString());
        Assert.Equal(JsonValueKind.Null, an.GetProperty("idNumber").ValueKind);
        Assert.Equal("A", an.GetProperty("roomName").GetString());
        Assert.True(an.GetProperty("isMain").GetBoolean());
        var dung = list.Single(t => t.GetProperty("name").GetString() == "Dũng");
        Assert.Equal(JsonValueKind.Null, dung.GetProperty("phone").ValueKind);
        Assert.True(dung.GetProperty("isMain").GetBoolean());
        var lost = list.Single(t => t.GetProperty("name").GetString() == "Không rõ tên (phòng B)");
        Assert.Equal("0902", lost.GetProperty("phone").GetString());
        Assert.Equal(JsonValueKind.Null, lost.GetProperty("roomId").ValueKind);
        Assert.False(lost.GetProperty("isMain").GetBoolean());

        var rooms = (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().ToList();
        Assert.Equal(4, rooms.Count);
        Assert.Equal("An", rooms[0].GetProperty("tenantName").GetString());
        Assert.Equal(JsonValueKind.Null, rooms[1].GetProperty("tenantName").ValueKind);
        var inv = (await c.GetAsync("/api/invoices?month=2026-11").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal("An", inv.GetProperty("tenantName").GetString());
        Assert.Equal(2200, inv.GetProperty("total").GetInt64());
        Assert.Equal("0901", inv.GetProperty("phone").GetString());
        Assert.Equal([1000, 0, 10, 100, 0, 1, 200], new[] { "rent", "oldElectric", "newElectric", "electricPrice", "oldWater", "newWater", "waterPrice" }
            .Select(k => (int)inv.GetProperty(k).GetInt64()));
        Assert.Equal(JsonValueKind.Null, inv.GetProperty("paidAt").ValueKind);
        Assert.Equal(["Sửa khóa=7"], inv.GetProperty("fees").EnumerateArray().Select(f => $"{f.GetProperty("name").GetString()}={f.GetProperty("amount").GetInt64()}"));
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cols = new NpgsqlCommand("""SELECT count(*) FROM information_schema.columns WHERE table_name = 'rooms' AND column_name IN ('TenantName', 'Phone')""", conn);
        Assert.Equal(0L, await cols.ExecuteScalarAsync());
    }

    [Fact]
    public async Task Downgrade_copies_the_main_tenant_back_to_the_room_and_drops_the_table()
    {
        await using var app = await TestApp.StartAsync();
        await using (var db = Db(app))
        {
            await db.GetService<IMigrator>().MigrateAsync("Tenants");
            await db.Database.ExecuteSqlRawAsync("""
                INSERT INTO rooms ("Name", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive", "Floor") VALUES
                  ('A', 1000, 0, 0, true, 1), ('B', 1000, 0, 0, true, 1);
                INSERT INTO tenants ("Name", "Phone", "IdNumber", "RoomId", "IsMain")
                SELECT 'An', '0901', '001099000001', "Id", true FROM rooms WHERE "Name" = 'A';
                INSERT INTO tenants ("Name", "Phone", "RoomId", "IsMain")
                SELECT 'Bình', '0902', "Id", false FROM rooms WHERE "Name" = 'A';
                INSERT INTO tenants ("Name", "Phone", "RoomId", "IsMain") VALUES ('Free', '0903', NULL, false);
                """);
            await db.GetService<IMigrator>().MigrateAsync("RoomFeesAndFloor");
        }
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand("""SELECT "Name", "TenantName", "Phone" FROM rooms ORDER BY "Name" """, conn);
        await using var r = await cmd.ExecuteReaderAsync();
        Assert.True(await r.ReadAsync());
        Assert.Equal(("A", "An", "0901"), (r.GetString(0), r.GetString(1), r.GetString(2)));
        Assert.True(await r.ReadAsync());
        Assert.Equal(("B", true, true), (r.GetString(0), r.IsDBNull(1), r.IsDBNull(2)));
        await r.CloseAsync();
        await using var exists = new NpgsqlCommand("SELECT to_regclass('tenants') IS NULL", conn);
        Assert.True((bool)(await exists.ExecuteScalarAsync())!);
    }

    [Fact]
    public async Task Database_enforces_the_rules_itself()
    {
        await using var app = await TestApp.StartAsync();
        await using (var db = Db(app))
            await db.Database.MigrateAsync();
        await Sql(app, """INSERT INTO rooms ("Name", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive", "Floor", "BranchId") VALUES ('A', 1, 0, 0, true, 1, 1)""");
        await Assert.ThrowsAnyAsync<Exception>(() => Sql(app, """INSERT INTO tenants ("Name", "RoomId", "IsMain") VALUES ('x', NULL, true)"""));
        await Sql(app, """INSERT INTO tenants ("Name", "RoomId", "IsMain") SELECT 'm', "Id", true FROM rooms""");
        await Assert.ThrowsAnyAsync<Exception>(() => Sql(app, """INSERT INTO tenants ("Name", "RoomId", "IsMain") SELECT 'm2', "Id", true FROM rooms"""));
        await Sql(app, """INSERT INTO tenants ("Name", "RoomId", "IsMain") SELECT 'n', "Id", false FROM rooms""");
        await Assert.ThrowsAnyAsync<Exception>(() => Sql(app, "DELETE FROM rooms"));
        await Sql(app, """INSERT INTO tenants ("Name", "IdNumber", "IsMain") VALUES ('p', '001099000001', false), ('q', NULL, false), ('r', NULL, false)""");
        await Assert.ThrowsAnyAsync<Exception>(() => Sql(app, """INSERT INTO tenants ("Name", "IdNumber", "IsMain") VALUES ('s', '001099000001', false)"""));
    }

    // ---- races and review gaps

    private static void AssertNoServerError(IEnumerable<HttpResponseMessage> rs) =>
        Assert.All(rs, r => Assert.True((int)r.StatusCode < 500, $"{(int)r.StatusCode} {r.RequestMessage?.Method} {r.RequestMessage?.RequestUri}"));

    private static async Task AssertOneMainPerRoom(HttpClient c)
    {
        var list = await List(c);
        Assert.All(list.Where(t => t.GetProperty("roomId").ValueKind == JsonValueKind.Null), t => Assert.False(t.GetProperty("isMain").GetBoolean()));
        foreach (var g in list.Where(t => t.GetProperty("roomId").ValueKind != JsonValueKind.Null).GroupBy(t => t.GetProperty("roomId").GetInt32()))
            Assert.Equal(1, g.Count(t => t.GetProperty("isMain").GetBoolean()));
    }

    [Fact]
    public async Task Main_moving_into_an_occupied_room_without_ismain_is_not_main_there_and_the_old_room_gets_a_new_main()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r1 = await c.AddRoom(Api.Room("R1", tenant: null));
        var r2 = await c.AddRoom(Api.Room("R2", tenant: null));
        var a = await Add(c, "A", r1);
        var b = await Add(c, "B", r1);
        var x = await Add(c, "X", r2);
        await c.PutAsJsonAsync($"/api/tenants/{a}", new { name = "A", roomId = r2, movedOn = "2026-12-15" }).Ok(HttpStatusCode.OK); // isMain left out
        Assert.False(await IsMain(c, a));
        Assert.True(await IsMain(c, x));
        Assert.True(await IsMain(c, b));
        await AssertOneMainPerRoom(c);
    }

    [Fact]
    public async Task Parallel_moves_of_roomless_tenants_keep_one_main_per_room()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r1 = await c.AddRoom(Api.Room("R1", tenant: null));
        var r2 = await c.AddRoom(Api.Room("R2", tenant: null));
        await Add(c, "X1", r1);
        await Add(c, "X2", r2);
        for (var round = 0; round < 5; round++)
        {
            var ids = new List<int>();
            for (var i = 0; i < 4; i++) ids.Add(await Add(c, $"T{round}-{i}"));
            var results = await Task.WhenAll(ids.SelectMany((id, i) => new[]
            {
                c.PutAsJsonAsync($"/api/tenants/{id}", Api.Tenant("m", roomId: i % 2 == 0 ? r1 : r2, isMain: true)),
                c.PutAsJsonAsync($"/api/tenants/{id}", Api.Tenant("n", roomId: i % 2 == 0 ? r2 : r1, isMain: i % 3 == 0 ? true : null)),
            }));
            AssertNoServerError(results);
            // Each person's two moves: the later may find its form outdated, never both.
            foreach (var pair in results.Chunk(2)) Assert.Contains(pair, r => r.StatusCode == HttpStatusCode.OK);
            await AssertOneMainPerRoom(c);
        }
    }

    [Fact]
    public async Task Put_racing_delete_or_delete_racing_delete_on_a_roomless_tenant_is_never_a_500()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var room = await c.AddRoom(Api.Room(tenant: null));
        await Add(c, "X", room);
        for (var round = 0; round < 8; round++)
        {
            var a = await Add(c, $"A{round}");
            var b = await Add(c, $"B{round}");
            var results = await Task.WhenAll(
                c.DeleteAsync($"/api/tenants/{a}"), c.DeleteAsync($"/api/tenants/{a}"), c.DeleteAsync($"/api/tenants/{a}"),
                c.PutAsJsonAsync($"/api/tenants/{b}", Api.Tenant("B2", roomId: room, isMain: true)),
                c.DeleteAsync($"/api/tenants/{b}"));
            AssertNoServerError(results);
            Assert.Equal(1, results.Take(3).Count(r => r.StatusCode == HttpStatusCode.NoContent));
            Assert.Equal(2, results.Take(3).Count(r => r.StatusCode == HttpStatusCode.NotFound));
            Assert.All(results.Skip(3), r => Assert.Contains(r.StatusCode, new[] { HttpStatusCode.OK, HttpStatusCode.NoContent, HttpStatusCode.NotFound }));
            await AssertOneMainPerRoom(c);
        }
    }

    [Fact]
    public async Task Tenant_changes_racing_room_deletion_keep_the_rule_and_never_500()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        for (var round = 0; round < 6; round++)
        {
            var room = await c.AddRoom(Api.Room($"R{round}", tenant: null));
            var keep = await c.AddRoom(Api.Room($"K{round}", tenant: null));
            var a = await Add(c, $"A{round}", room);
            var free = await Add(c, $"F{round}");
            var results = await Task.WhenAll(
                c.DeleteAsync($"/api/rooms/{room}"),
                c.PutAsJsonAsync($"/api/tenants/{free}", Api.Tenant("F", roomId: room, isMain: true)),
                c.PutAsJsonAsync($"/api/tenants/{a}", Api.Tenant("A", roomId: keep, isMain: true)),
                c.PostAsJsonAsync("/api/tenants", Api.Tenant("N", roomId: room)));
            AssertNoServerError(results);
            await AssertOneMainPerRoom(c);
        }
    }

    [Fact]
    public async Task Tenant_changes_racing_invoice_creation_keep_the_rule_and_never_500()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        for (var round = 0; round < 6; round++)
        {
            var room = await c.AddRoom(Api.Room($"R{round}", tenant: null));
            var a = await Add(c, $"A{round}", room);
            var b = await Add(c, $"B{round}", room);
            var results = await Task.WhenAll(
                c.Bill(room, "2026-12", 110, 11),
                c.PutAsJsonAsync($"/api/tenants/{b}", Api.Tenant("B", roomId: room, isMain: true)),
                c.DeleteAsync($"/api/tenants/{a}"),
                c.Bill(room, "2026-12", 120, 12));
            AssertNoServerError(results);
            Assert.Equal(1, results.Where(r => r.RequestMessage?.Method == HttpMethod.Post).Count(r => r.StatusCode == HttpStatusCode.Created));
            await AssertOneMainPerRoom(c);
        }
    }
}
