using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;

namespace NhaTro.Tests;

public class RoomTests
{
    [Fact]
    public async Task Create_trims_name_blanks_become_null_and_list_is_sorted()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r = await c.PostAsJsonAsync("/api/rooms", Api.Room("  P2  ", tenant: "  ", phone: "")).Ok(HttpStatusCode.Created);
        Assert.Equal("P2", r.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, r.GetProperty("tenantName").ValueKind);
        Assert.Equal(JsonValueKind.Null, r.GetProperty("phone").ValueKind);
        Assert.False(r.GetProperty("hasInvoices").GetBoolean());
        await c.AddRoom(Api.Room("P1"));
        var list = await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK);
        Assert.Equal(["P1", "P2"], list.EnumerateArray().Select(x => x.GetProperty("name").GetString()));
    }

    [Fact]
    public async Task Html_in_names_is_stored_as_text()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var id = await c.AddRoom(Api.Room("<b>x</b>", tenant: "<script>"));
        var r = (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().Single(x => x.GetProperty("id").GetInt32() == id);
        Assert.Equal("<b>x</b>", r.GetProperty("name").GetString());
        Assert.Equal("<script>", r.GetProperty("tenantName").GetString());
    }

    [Fact]
    public async Task Duplicate_name_is_409_on_create_and_update()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.AddRoom(Api.Room("A"));
        var b = await c.AddRoom(Api.Room("B"));
        await c.PostAsJsonAsync("/api/rooms", Api.Room("A")).ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync($"/api/rooms/{b}", Api.Room("A")).ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync($"/api/rooms/{b}", Api.Room("B", rent: 5)).Ok(HttpStatusCode.OK);
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("null")]
    [InlineData("""{"floor":0,"name":"  ","monthlyRent":1,"initialElectric":0,"initialWater":0,"isActive":true}""")]
    [InlineData("""{"floor":0,"name":"A","initialElectric":0,"initialWater":0,"isActive":true}""")]
    [InlineData("""{"floor":0,"name":"A","monthlyRent":null,"initialElectric":0,"initialWater":0,"isActive":true}""")]
    [InlineData("""{"floor":0,"name":"A","monthlyRent":-1,"initialElectric":0,"initialWater":0,"isActive":true}""")]
    [InlineData("""{"floor":0,"name":"A","monthlyRent":1000000001,"initialElectric":0,"initialWater":0,"isActive":true}""")]
    [InlineData("""{"floor":0,"name":"A","monthlyRent":1,"initialElectric":100000000,"initialWater":0,"isActive":true}""")]
    [InlineData("""{"floor":0,"name":"A","monthlyRent":1,"initialElectric":0,"initialWater":-1,"isActive":true}""")]
    [InlineData("""{"floor":0,"name":"A","monthlyRent":1,"initialElectric":0,"initialWater":0}""")]
    [InlineData("""{"name":"A","monthlyRent":1,"initialElectric":0,"initialWater":0,"isActive":true}""")]
    public async Task Invalid_input_is_400_with_error(string body)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r = await c.PostAsync("/api/rooms", new StringContent(body, System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.False(string.IsNullOrWhiteSpace((await r.Json()).GetProperty("error").GetString()));
    }

    [Fact]
    public async Task Too_long_values_are_400()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PostAsJsonAsync("/api/rooms", Api.Room(new string('a', 51))).ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task A_room_name_is_at_most_30_characters_after_trimming()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        const string message = "Tên phòng tối đa 30 ký tự.";
        Assert.Equal(message, await c.PostAsJsonAsync("/api/rooms", Api.Room(new string('a', 31))).ErrorOf(HttpStatusCode.BadRequest));
        var id = await c.AddRoom(Api.Room($"  {new string('a', 30)}  ", tenant: null));
        Assert.Equal(message, await c.PutAsJsonAsync($"/api/rooms/{id}", Api.Room(new string('b', 31))).ErrorOf(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task An_unchanged_longer_name_does_not_block_other_edits()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var id = await c.AddRoom(Api.Room(tenant: null));
        var old = new string('x', 40);
        await using (var conn = new NpgsqlConnection(app.ConnectionString))
        {
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand($"""UPDATE rooms SET "Name" = '{old}' WHERE "Id" = {id}""", conn);
            await cmd.ExecuteNonQueryAsync();
        }
        var saved = await c.PutAsJsonAsync($"/api/rooms/{id}", Api.Room(old, rent: 3_000_000)).Ok(HttpStatusCode.OK);
        Assert.Equal(3_000_000, saved.GetProperty("monthlyRent").GetInt64());
        await c.PutAsJsonAsync($"/api/rooms/{id}", Api.Room(new string('y', 40))).ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Update_and_delete_missing_room_is_404()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/rooms/999", Api.Room()).ErrorOf(HttpStatusCode.NotFound);
        await c.DeleteAsync("/api/rooms/999").ErrorOf(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Room_with_invoices_cannot_be_deleted_or_change_initial_readings()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var id = await c.AddRoom();
        await c.Bill(id, "2026-12", 110, 12).Ok(HttpStatusCode.Created);
        await c.DeleteAsync($"/api/rooms/{id}").ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync($"/api/rooms/{id}", Api.Room(e: 50)).ErrorOf(HttpStatusCode.Conflict);
        await c.PutAsJsonAsync($"/api/rooms/{id}", Api.Room(rent: 3_000_000)).Ok(HttpStatusCode.OK);
        var list = await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK);
        Assert.True(list[0].GetProperty("hasInvoices").GetBoolean());
    }

    [Fact]
    public async Task Room_without_invoices_can_be_deleted()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var id = await c.AddRoom();
        await c.DeleteAsync($"/api/rooms/{id}").Ok(HttpStatusCode.NoContent);
        Assert.Equal(0, (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).GetArrayLength());
    }
}
