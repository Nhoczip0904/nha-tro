using System.Net;
using System.Net.Http.Json;
using Npgsql;

namespace NhaTro.Tests;

/// <summary>The expenses table: what the database itself refuses, and what it does to branches.</summary>
public class ExpenseSchemaTests
{
    private static async Task Insert(TestApp app, string values)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(
            $"""INSERT INTO expenses ("OwnerId", "BranchId", "Kind", "Amount", "SpentOn", "Repeats", "Until", "Note", "SeriesId") VALUES ({values}, gen_random_uuid())""", conn);
        await cmd.ExecuteNonQueryAsync();
    }

    [Fact]
    public async Task Database_takes_good_rows_and_refuses_bad_ones()
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        await Insert(app, "1, 1, 'rent', 12000000, '2026-12-05', true, NULL, NULL");
        await Insert(app, "1, 1, 'rent', 12000000, '2026-12-31', true, '2026-12-01', NULL"); // ends in its first month
        await Insert(app, "1, NULL, 'other', 1, '2026-12-05', false, NULL, 'Chổi'");
        foreach (var bad in new[]
                 {
                     "1, 1, 'power', 1, '2026-12-05', false, NULL, NULL", "1, 1, 'rent', 0, '2026-12-05', false, NULL, NULL",
                     "1, 1, 'other', 1, '2026-12-05', false, NULL, NULL", "1, 1, 'rent', 1, '2026-12-05', false, '2026-12-01', NULL",
                     "1, 1, 'rent', 1, '2026-12-05', true, '2026-12-02', NULL", "1, 1, 'rent', 1, '2026-12-05', true, '2026-11-01', NULL",
                 })
            Assert.Equal(PostgresErrorCodes.CheckViolation, (await Assert.ThrowsAsync<PostgresException>(() => Insert(app, bad))).SqlState);
    }

    [Fact]
    public async Task A_branch_with_expenses_is_not_deleted()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = (await c.PostAsJsonAsync("/api/branches", new { name = "B" }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();
        await Insert(app, $"1, {b}, 'rent', 1000, '2026-12-05', false, NULL, NULL");
        var r = await c.DeleteAsync($"/api/branches/{b}");
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("Chi nhánh còn khoản chi, không xóa được.", (await r.Json()).GetProperty("error").GetString());
    }
}
