using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;
using static NhaTro.Tests.PaymentTests;

namespace NhaTro.Tests;

public class ContractTests
{
    private static Task<HttpResponseMessage> Put(HttpClient c, int room, string? from, string? to) =>
        c.PutAsJsonAsync($"/api/rooms/{room}/contract", new { from, to });

    private static async Task<(string?, string?)> Contract(HttpClient c, int room)
    {
        var r = (await c.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray().Single(x => x.GetProperty("id").GetInt32() == room);
        return (r.GetProperty("contractFrom").GetString(), r.GetProperty("contractTo").GetString());
    }

    private static async Task<int> Person(HttpClient c, string name, int room) =>
        (await c.AddTenant(Api.Tenant(name, roomId: room))).GetProperty("id").GetInt32();

    [Fact]
    public async Task Contract_dates_are_set_changed_and_cleared()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        Assert.Equal((null, null), await Contract(c, room));
        var res = await Put(c, room, "2026-01-01", "2099-12-31").Ok(HttpStatusCode.OK); // the end may be ahead
        Assert.Equal(("2026-01-01", "2099-12-31"), (res.GetProperty("contractFrom").GetString(), res.GetProperty("contractTo").GetString()));
        Assert.Equal(("2026-01-01", "2099-12-31"), await Contract(c, room));
        await c.PutAsJsonAsync($"/api/rooms/{room}", Api.Room(rent: 5)).Ok(HttpStatusCode.OK); // the room form leaves them alone
        Assert.Equal(("2026-01-01", "2099-12-31"), await Contract(c, room));
        await Put(c, room, null, "2026-06-30").Ok(HttpStatusCode.OK);
        Assert.Equal((null, "2026-06-30"), await Contract(c, room));
        await Put(c, room, null, null).Ok(HttpStatusCode.OK);
        Assert.Equal((null, null), await Contract(c, room));
    }

    [Fact]
    public async Task Bad_contracts_are_refused()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom();
        var tomorrow = DateTime.Now.AddDays(1).ToString("yyyy-MM-dd");
        foreach (var r in new[]
        {
            Put(c, room, tomorrow, null), Put(c, room, "1999-12-31", null), Put(c, room, "2026-02-01", "2026-01-31"),
            Put(c, room, null, "1999-12-31"), Put(c, room, null, "2101-01-01"), c.PutAsJsonAsync($"/api/rooms/{room}/contract", (object?)null),
        }) Assert.False(string.IsNullOrWhiteSpace(await r.ErrorOf(HttpStatusCode.BadRequest)));
        await Put(c, 999, null, null).ErrorOf(HttpStatusCode.NotFound);
        var empty = await c.AddRoom(Api.Room("empty", tenant: null));
        await Put(c, empty, null, "2027-01-01").ErrorOf(HttpStatusCode.Conflict);

        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        var ex = await Assert.ThrowsAsync<PostgresException>(() =>
            new NpgsqlCommand("UPDATE rooms SET \"ContractFrom\" = '2026-02-01', \"ContractTo\" = '2026-01-01'", conn).ExecuteNonQueryAsync());
        Assert.Equal("ck_rooms_contract", ex.ConstraintName);
    }

    [Theory]
    [InlineData("move-out")]
    [InlineData("leave")]
    [InlineData("delete")]
    public async Task The_contract_ends_when_the_last_person_leaves_not_before(string how)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(tenant: null));
        var an = await Person(c, "An", room);
        var chi = await Person(c, "Chi", room);
        await Put(c, room, "2026-01-01", "2027-01-01").Ok(HttpStatusCode.OK);
        Task<HttpResponseMessage> Leave(int id, string name) => how == "delete" ? c.DeleteAsync($"/api/tenants/{id}")
            : c.PutAsJsonAsync($"/api/tenants/{id}", new { name, roomId = (int?)null, movedOn = Today });

        Assert.True((await Leave(an, "An")).IsSuccessStatusCode);
        Assert.Equal(("2026-01-01", "2027-01-01"), await Contract(c, room));
        if (how == "move-out") await c.PostAsJsonAsync($"/api/rooms/{room}/move-out", new { movedOn = Today }).Ok(HttpStatusCode.OK);
        else Assert.True((await Leave(chi, "Chi")).IsSuccessStatusCode);
        Assert.Equal((null, null), await Contract(c, room));
    }
}
