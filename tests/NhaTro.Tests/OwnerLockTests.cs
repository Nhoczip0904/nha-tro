using System.Net;
using System.Net.Http.Json;
using Npgsql;

namespace NhaTro.Tests;

public class OwnerLockTests
{
    /// <summary>A request naming another owner's rooms must not hold them while it waits for its own.</summary>
    [Fact]
    public async Task Naming_another_owners_rooms_does_not_lock_them()
    {
        await using var app = await TestApp.StartAsync();
        var a = await app.OwnerClientAsync();
        var (b, _, branch) = await app.SecondOwnerAsync();
        static async Task<int> Room(HttpClient c) =>
            (await (await c.PostAsJsonAsync("/api/rooms", Api.Room("P1"))).Json()).GetProperty("id").GetInt32();
        var roomA = await Room(a);
        var roomB = await Room(b);

        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var tx = await conn.BeginTransactionAsync();
        await using (var cmd = new NpgsqlCommand($"SELECT 1 FROM rooms WHERE \"Id\" = {roomB} FOR UPDATE", conn, tx)) await cmd.ExecuteNonQueryAsync();

        var stuck = b.PutAsJsonAsync("/api/readings", new
        {
            branchId = branch, month = DateTime.Now.ToString("yyyy-MM"),
            rows = new[] { roomA, roomB }.Select(id => new { roomId = id, newElectric = 1, newWater = 1, fees = Array.Empty<object>(), version = 0 }),
        });
        await WaitForLockAsync(app);

        var mine = a.PutAsJsonAsync($"/api/rooms/{roomA}/contract", new { from = (string?)null, to = (string?)null });
        var first = await Task.WhenAny(mine, Task.Delay(TimeSpan.FromSeconds(8)));
        await tx.RollbackAsync();
        await stuck;
        Assert.Same(mine, first);
        Assert.NotEqual(HttpStatusCode.InternalServerError, (await mine).StatusCode);
    }

    private static async Task WaitForLockAsync(TestApp app)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        for (var i = 0; i < 100; i++)
        {
            await using var cmd = new NpgsqlCommand("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'", conn);
            if ((long)(await cmd.ExecuteScalarAsync())! > 0) return;
            await Task.Delay(100);
        }
        Assert.Fail("B's request never waited for its own room.");
    }
}
