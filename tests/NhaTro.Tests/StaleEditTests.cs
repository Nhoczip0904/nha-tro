using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace NhaTro.Tests;

/// <summary>FEAT-02: of two sessions editing one record, the older one is refused and the newer data stays.</summary>
public class StaleEditTests
{
    private const string Message = "Dữ liệu đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.";
    private const string Today = "2026-12-20";

    private static async Task<(TestApp App, HttpClient C)> Start()
    {
        var app = await TestApp.StartAsync(new FixedClock("2026-12-25"));
        return (app, await app.OwnerClientAsync());
    }

    private static async Task<JsonElement> Get(HttpClient c, string url, int id) =>
        (await c.GetFromJsonAsync<JsonElement>(url)).EnumerateArray().Single(x => x.GetProperty("id").GetInt32() == id);

    private static Task<JsonElement> Room(HttpClient c, int id) => Get(c, "/api/rooms", id);
    private static Task<JsonElement> Tenant(HttpClient c, int id) => Get(c, "/api/tenants", id);

    private static async Task<JsonElement> Invoice(HttpClient c, int id) =>
        (await c.GetFromJsonAsync<JsonElement>("/api/invoices?month=2026-12")).GetProperty("invoices").EnumerateArray()
            .Single(x => x.GetProperty("id").GetInt32() == id);

    private static uint V(JsonElement e) => e.GetProperty("version").GetUInt32();
    private static int Id(JsonElement e) => e.GetProperty("id").GetInt32();

    private static object RoomForm(uint? version, long rent = 3_000_000, object[]? fees = null) => new
    { name = "P101", floor = 1, monthlyRent = rent, initialElectric = 100, initialWater = 10, isActive = true, fees, version };

    private static object TenantForm(uint? version, string name, int? roomId, bool? isMain = null) =>
        new { name, roomId, isMain, version };

    private static object InvoiceForm(uint? version, int electric = 130, object[]? fees = null) =>
        new { newElectric = electric, newWater = 15, fees, version };

    private static async Task Refused(Task<HttpResponseMessage> send)
    {
        var body = await send.Ok(HttpStatusCode.Conflict);
        Assert.Equal(Message, body.GetProperty("error").GetString());
        Assert.Equal("stale", body.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Room_edit_and_contract_refuse_an_older_version_and_keep_the_newer_data()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var id = await c.AddRoom();
        var seen = V(await Room(c, id));

        var saved = await c.PutAsJsonAsync($"/api/rooms/{id}", RoomForm(seen, 4_000_000)).Ok(HttpStatusCode.OK);
        await Refused(c.PutAsJsonAsync($"/api/rooms/{id}", RoomForm(seen, 5_000_000)));
        await Refused(c.PutAsJsonAsync($"/api/rooms/{id}/contract", new { from = Today, to = "2027-12-01", version = seen }));
        var now = await Room(c, id);
        Assert.Equal(4_000_000, now.GetProperty("monthlyRent").GetInt64());
        Assert.Equal(JsonValueKind.Null, now.GetProperty("contractFrom").ValueKind);

        // The version in the answer to one's own save is good for the next one.
        var next = await c.PutAsJsonAsync($"/api/rooms/{id}/contract", new { from = Today, to = "2027-12-01", version = V(saved) }).Ok(HttpStatusCode.OK);
        await Refused(c.PutAsJsonAsync($"/api/rooms/{id}", RoomForm(V(saved))));
        await c.PutAsJsonAsync($"/api/rooms/{id}", RoomForm(V(next))).Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Tenant_edit_refuses_an_older_version_and_keeps_the_newer_data()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        var free = Id(await c.AddTenant(Api.Tenant("Lan")));
        var seen = V(await Tenant(c, free));

        var saved = await c.PutAsJsonAsync($"/api/tenants/{free}", TenantForm(seen, "Lan A", null)).Ok(HttpStatusCode.OK);
        await Refused(c.PutAsJsonAsync($"/api/tenants/{free}", TenantForm(seen, "Lan B", room)));
        var now = await Tenant(c, free);
        Assert.Equal("Lan A", now.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, now.GetProperty("roomId").ValueKind);
        await c.PutAsJsonAsync($"/api/tenants/{free}", TenantForm(V(saved), "Lan C", room)).Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Another_tenant_taking_the_name_on_the_bill_makes_the_older_tenant_and_room_forms_stale()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        var an = Id((await c.GetFromJsonAsync<JsonElement>("/api/tenants"))[0]);
        var (anSeen, roomSeen) = (V(await Tenant(c, an)), V(await Room(c, room)));

        // Someone joins: the move-out form opened before lists one person too few.
        var binh = await c.AddTenant(Api.Tenant("Bình", roomId: room));
        await Refused(c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = Today, version = roomSeen }));
        Assert.Equal(anSeen, V(await Tenant(c, an))); // joining did not touch An

        roomSeen = V(await Room(c, room));
        await c.PutAsJsonAsync($"/api/tenants/{Id(binh)}", TenantForm(V(binh), "Bình", room, isMain: true)).Ok(HttpStatusCode.OK);
        await Refused(c.PutAsJsonAsync($"/api/tenants/{an}", TenantForm(anSeen, "An", room, isMain: true)));
        await Refused(c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = Today, version = roomSeen }));
        Assert.True((await Tenant(c, Id(binh))).GetProperty("isMain").GetBoolean());

        await c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = Today, version = V(await Room(c, room)) }).Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_save_that_changes_nothing_of_the_room_leaves_other_forms_good()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        var an = Id((await c.GetFromJsonAsync<JsonElement>("/api/tenants"))[0]);
        var seen = V(await Room(c, room));
        await c.PutAsJsonAsync($"/api/tenants/{an}", TenantForm(V(await Tenant(c, an)), "An Văn", room)).Ok(HttpStatusCode.OK);
        await c.Bill(room, "2026-12", 130, 15).Ok(HttpStatusCode.Created);
        Assert.Equal(seen, V(await Room(c, room)));
    }

    [Fact]
    public async Task A_change_of_fees_only_makes_the_older_room_form_stale()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await c.PostAsJsonAsync("/api/fees", new { name = "Rác", amount = 20_000 }).Ok(HttpStatusCode.Created);
        var id = await c.AddRoom();
        var fee = (await Room(c, id)).GetProperty("fees")[0].GetProperty("feeId").GetInt32();
        var seen = V(await Room(c, id));

        foreach (var sent in new object[] { new { feeId = fee, on = true, amount = 30_000 }, new { feeId = fee, on = false }, new { feeId = fee, on = true } })
        {
            await c.PutAsJsonAsync($"/api/rooms/{id}", RoomForm(V(await Room(c, id)), 2_000_000, [sent])).Ok(HttpStatusCode.OK);
            await Refused(c.PutAsJsonAsync($"/api/rooms/{id}", RoomForm(seen, 2_000_000, [new { feeId = fee, on = true, amount = 1 }])));
            seen = V(await Room(c, id));
        }
    }

    [Fact]
    public async Task Invoice_edit_refuses_an_older_version_also_after_a_change_of_fees_only_or_a_payment()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        var id = Id(await c.Bill(room, "2026-12", 120, 15).Ok(HttpStatusCode.Created));
        var seen = V(await Invoice(c, id));

        var saved = await c.PutAsJsonAsync($"/api/invoices/{id}", InvoiceForm(seen, 130)).Ok(HttpStatusCode.OK);
        await Refused(c.PutAsJsonAsync($"/api/invoices/{id}", InvoiceForm(seen, 140)));
        Assert.Equal(130, (await Invoice(c, id)).GetProperty("newElectric").GetInt32());

        // A new name on a line moves no money: the invoice row would not be written by itself.
        seen = V(await c.PutAsJsonAsync($"/api/invoices/{id}", InvoiceForm(V(saved), fees: [new { name = "a", amount = 1_000 }])).Ok(HttpStatusCode.OK));
        var renamed = await c.PutAsJsonAsync($"/api/invoices/{id}", InvoiceForm(seen, fees: [new { name = "b", amount = 1_000 }])).Ok(HttpStatusCode.OK);
        await Refused(c.PutAsJsonAsync($"/api/invoices/{id}", InvoiceForm(seen, fees: [new { name = "c", amount = 1_000 }])));
        Assert.Equal("b", (await Invoice(c, id)).GetProperty("fees")[0].GetProperty("name").GetString());

        // The same values again write nothing.
        var same = await c.PutAsJsonAsync($"/api/invoices/{id}", InvoiceForm(V(renamed), fees: [new { name = "b", amount = 1_000 }])).Ok(HttpStatusCode.OK);
        Assert.Equal(V(renamed), V(same));

        var paid = await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        await Refused(c.PutAsJsonAsync($"/api/invoices/{id}", InvoiceForm(V(same))));
        await c.PutAsJsonAsync($"/api/invoices/{id}", InvoiceForm(V(paid))).Ok(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Of_two_saves_at_the_same_time_exactly_one_wins()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        var an = Id((await c.GetFromJsonAsync<JsonElement>("/api/tenants"))[0]);
        var invoice = Id(await c.Bill(room, "2026-12", 120, 15).Ok(HttpStatusCode.Created));
        async Task OneWins(Func<int, Task<HttpResponseMessage>> save)
        {
            var pair = await Task.WhenAll(save(1), save(2));
            Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], pair.Select(x => x.StatusCode).Order());
        }
        for (var round = 0; round < 3; round++)
        {
            // Read right before each pair: saving a tenant's new name also writes their unpaid invoice.
            var r = V(await Room(c, room));
            await OneWins(n => c.PutAsJsonAsync($"/api/rooms/{room}", RoomForm(r, 4_000_000 + 10 * round + n)));
            var t = V(await Tenant(c, an));
            await OneWins(n => c.PutAsJsonAsync($"/api/tenants/{an}", TenantForm(t, $"An {round} {n}", room)));
            var i = V(await Invoice(c, invoice));
            await OneWins(n => c.PutAsJsonAsync($"/api/invoices/{invoice}", InvoiceForm(i, 130 + 10 * round + n)));
        }
    }

    [Fact]
    public async Task A_missing_version_is_a_bad_request()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        var an = Id((await c.GetFromJsonAsync<JsonElement>("/api/tenants"))[0]);
        var invoice = Id(await c.Bill(room, "2026-12", 120, 15).Ok(HttpStatusCode.Created));
        foreach (var send in new[]
        {
            c.PutAsJsonAsync($"/api/rooms/{room}", RoomForm(null)),
            c.PutAsJsonAsync($"/api/rooms/{room}/contract", new { from = Today, to = Today, version = (uint?)null }),
            c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = Today, version = (uint?)null }),
            c.PutAsJsonAsync($"/api/tenants/{an}", TenantForm(null, "An", room)),
            c.PutAsJsonAsync($"/api/invoices/{invoice}", InvoiceForm(null)),
        })
            Assert.Equal("Trang đang dùng bản cũ. Hãy tải lại trang.", await send.ErrorOf(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task Deposit_change_refuses_an_older_version_and_keeps_the_newer_amount()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        object Form(long amount, int? depositId, uint? version) => new { amount, receivedOn = Today, depositId, version };
        Task<HttpResponseMessage> Put(object form) => c.PutAsJsonAsync($"/api/rooms/{room}/deposit", form);

        // Taking one names no record yet, so it has no version to send.
        var taken = await Put(Form(1_000_000, null, null)).Ok(HttpStatusCode.OK);
        var saved = await Put(Form(2_000_000, Id(taken), V(taken))).Ok(HttpStatusCode.OK);
        await Refused(Put(Form(3_000_000, Id(taken), V(taken))));
        Assert.Equal("Trang đang dùng bản cũ. Hãy tải lại trang.",
            await Put(Form(3_000_000, Id(taken), null)).ErrorOf(HttpStatusCode.BadRequest));
        var now = (await c.GetFromJsonAsync<JsonElement>($"/api/rooms/{room}/deposits"))[0];
        Assert.Equal(2_000_000, now.GetProperty("amount").GetInt64());
        Assert.Equal(V(saved), V(now));
        var pair = await Task.WhenAll(Put(Form(4_000_000, Id(taken), V(now))), Put(Form(5_000_000, Id(taken), V(now))));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], pair.Select(x => x.StatusCode).Order());
    }
}
