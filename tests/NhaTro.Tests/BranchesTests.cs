using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using NhaTro.Data;

namespace NhaTro.Tests;

public class BranchesTests
{
    private static async Task<int> AddBranch(HttpClient c, string name, string? address = null) =>
        (await c.PostAsJsonAsync("/api/branches", new { name, address }).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

    private static async Task<List<JsonElement>> List(HttpClient c) =>
        (await c.GetAsync("/api/branches").Ok(HttpStatusCode.OK)).EnumerateArray().ToList();

    [Fact]
    public async Task Fresh_database_has_one_branch_with_its_settings()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var list = await List(c);
        var b = Assert.Single(list);
        Assert.Equal("Nhà chính", b.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, b.GetProperty("address").ValueKind);
        Assert.Equal(0, b.GetProperty("rooms").GetInt32());
    }

    [Fact]
    public async Task Requires_sign_in()
    {
        await using var app = await TestApp.StartAsync();
        var c = app.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.GetAsync("/api/branches")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PostAsJsonAsync("/api/branches", new { name = "B" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PutAsJsonAsync("/api/branches/1", new { name = "B" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.DeleteAsync("/api/branches/1")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PutAsJsonAsync("/api/branches/order", new[] { 1 })).StatusCode);
    }

    [Fact]
    public async Task Create_trims_makes_a_settings_row_and_lists_after_the_others()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = await c.PostAsJsonAsync("/api/branches", new { name = "  Nhà Q7 ", address = " 12 Nguyễn Văn Linh " }).Ok(HttpStatusCode.Created);
        Assert.Equal("Nhà Q7", b.GetProperty("name").GetString());
        Assert.Equal("12 Nguyễn Văn Linh", b.GetProperty("address").GetString());
        Assert.Equal(0, b.GetProperty("rooms").GetInt32());
        Assert.Equal(["Nhà chính", "Nhà Q7"], (await List(c)).Select(x => x.GetProperty("name").GetString()));

        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        db.OwnerId = 1;
        var s = await db.Settings.AsNoTracking().SingleAsync(x => x.BranchId == b.GetProperty("id").GetInt32());
        Assert.Equal((0, 0, null), (s.ElectricPrice, s.WaterPrice, s.AccountNo));
        Assert.Equal(2, await db.Settings.CountAsync());
    }

    [Fact]
    public async Task Blank_address_is_null_and_bad_input_is_400()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = await c.PostAsJsonAsync("/api/branches", new { name = "B", address = "  " }).Ok(HttpStatusCode.Created);
        Assert.Equal(JsonValueKind.Null, b.GetProperty("address").ValueKind);
        foreach (var bad in new object?[] { new { name = " " }, new { name = new string('a', 81) }, new { name = "x", address = new string('a', 201) }, new { }, null })
        {
            var r = await c.PostAsJsonAsync("/api/branches", bad);
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            Assert.False(string.IsNullOrWhiteSpace((await r.Json()).GetProperty("error").GetString()));
        }
    }

    [Fact]
    public async Task Name_is_unique_ignoring_case_on_create_and_update()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var r = await c.PostAsJsonAsync("/api/branches", new { name = "NHÀ CHÍNH" });
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("Đã có chi nhánh tên này.", (await r.Json()).GetProperty("error").GetString());
        var id = await AddBranch(c, "B");
        Assert.Equal(HttpStatusCode.Conflict, (await c.PutAsJsonAsync($"/api/branches/{id}", new { name = "nhà chính" })).StatusCode);
        // Renaming to itself (even with other case) is fine.
        var ok = await c.PutAsJsonAsync($"/api/branches/{id}", new { name = "b", address = "X" }).Ok(HttpStatusCode.OK);
        Assert.Equal(("b", "X"), (ok.GetProperty("name").GetString(), ok.GetProperty("address").GetString()));
        Assert.Equal(HttpStatusCode.NotFound, (await c.PutAsJsonAsync("/api/branches/999", new { name = "Z" })).StatusCode);
    }

    [Fact]
    public async Task Order_sets_positions_and_rejects_anything_but_every_id_once()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = await AddBranch(c, "B");
        var d = await AddBranch(c, "D");
        Assert.Equal(HttpStatusCode.NoContent, (await c.PutAsJsonAsync("/api/branches/order", new[] { d, 1, b })).StatusCode);
        Assert.Equal(["D", "Nhà chính", "B"], (await List(c)).Select(x => x.GetProperty("name").GetString()));
        foreach (var bad in new[] { new[] { 1, b }, new[] { 1, b, b }, new[] { 1, b, 999 } })
            Assert.Equal(HttpStatusCode.BadRequest, (await c.PutAsJsonAsync("/api/branches/order", bad)).StatusCode);
        Assert.Equal(["D", "Nhà chính", "B"], (await List(c)).Select(x => x.GetProperty("name").GetString()));
    }

    [Fact]
    public async Task Delete_refuses_a_branch_with_rooms_and_the_last_branch_and_cascades_settings()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await c.AddRoom(Api.Room("P1")); // lands in the only branch
        var one = (await List(c)).Single();
        Assert.Equal(1, one.GetProperty("rooms").GetInt32());
        var last = await c.DeleteAsync("/api/branches/1");
        Assert.Equal(HttpStatusCode.Conflict, last.StatusCode);
        Assert.Equal("Phải còn ít nhất một chi nhánh.", (await last.Json()).GetProperty("error").GetString());

        var b = await AddBranch(c, "B");
        var withRooms = await c.DeleteAsync("/api/branches/1");
        Assert.Equal(HttpStatusCode.Conflict, withRooms.StatusCode);
        Assert.Equal("Chi nhánh còn phòng, không xóa được.", (await withRooms.Json()).GetProperty("error").GetString());

        Assert.Equal(HttpStatusCode.NoContent, (await c.DeleteAsync($"/api/branches/{b}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.DeleteAsync($"/api/branches/{b}")).StatusCode);
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        db.OwnerId = 1;
        Assert.Equal(1, await db.Settings.CountAsync());
    }

    [Fact]
    public async Task Room_name_is_unique_per_branch_not_across_branches()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = await AddBranch(c, "B");
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        db.AddRange(new Room { Name = "101", BranchId = 1 }, new Room { Name = "101", BranchId = b });
        await db.SaveChangesAsync();
        db.Add(new Room { Name = "101", BranchId = b });
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
    }

    [Fact]
    public async Task Fee_name_is_unique_per_branch_and_a_room_needs_a_real_branch()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = await AddBranch(c, "B");
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        db.AddRange(new FeeItem { Name = "Wifi", Amount = 1, BranchId = 1 }, new FeeItem { Name = "Wifi", Amount = 1, BranchId = b });
        await db.SaveChangesAsync();
        db.Add(new FeeItem { Name = "Wifi", Amount = 1, BranchId = 1 });
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
        db.ChangeTracker.Clear();
        db.Add(new Room { Name = "X", BranchId = 999 });
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
    }

    // ---- map location ----

    [Fact]
    public async Task Put_saves_the_location_get_returns_it_and_clearing_both_nulls_it()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var put = await c.PutAsJsonAsync("/api/branches/1", new { name = "Nhà chính", latitude = 10.7769, longitude = 106.7009 }).Ok(HttpStatusCode.OK);
        Assert.Equal((10.7769, 106.7009), (put.GetProperty("latitude").GetDouble(), put.GetProperty("longitude").GetDouble()));
        var got = Assert.Single(await List(c));
        Assert.Equal((10.7769, 106.7009), (got.GetProperty("latitude").GetDouble(), got.GetProperty("longitude").GetDouble()));
        var cleared = await c.PutAsJsonAsync("/api/branches/1", new { name = "Nhà chính" }).Ok(HttpStatusCode.OK);
        Assert.Equal((JsonValueKind.Null, JsonValueKind.Null), (cleared.GetProperty("latitude").ValueKind, cleared.GetProperty("longitude").ValueKind));
    }

    [Theory]
    [InlineData(10.0, null)]
    [InlineData(null, 106.0)]
    [InlineData(90.1, 0.0)]
    [InlineData(-90.1, 0.0)]
    [InlineData(0.0, 180.1)]
    [InlineData(0.0, -180.1)]
    public async Task Bad_location_is_400_on_put_and_post_and_nothing_changes(double? lat, double? lng)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        foreach (var r in new[] { await c.PutAsJsonAsync("/api/branches/1", new { name = "X", latitude = lat, longitude = lng }),
                                  await c.PostAsJsonAsync("/api/branches", new { name = "Y", latitude = lat, longitude = lng }) })
        {
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            Assert.Equal("Vị trí không hợp lệ.", (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
        }
        Assert.Equal("Nhà chính", Assert.Single(await List(c)).GetProperty("name").GetString());
    }

    [Fact]
    public async Task Edge_coordinates_are_accepted_and_post_with_location_works()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = await c.PostAsJsonAsync("/api/branches", new { name = "Cực", latitude = -90.0, longitude = 180.0 }).Ok(HttpStatusCode.Created);
        Assert.Equal((-90.0, 180.0), (b.GetProperty("latitude").GetDouble(), b.GetProperty("longitude").GetDouble()));
    }

    [Fact]
    public async Task Post_without_location_still_creates_with_null_coordinates()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var b = await c.PostAsJsonAsync("/api/branches", new { name = "Không vị trí" }).Ok(HttpStatusCode.Created);
        Assert.Equal((JsonValueKind.Null, JsonValueKind.Null), (b.GetProperty("latitude").ValueKind, b.GetProperty("longitude").ValueKind));
    }

    [Theory]
    [InlineData("10", "NULL")]
    [InlineData("91", "0")]
    [InlineData("0", "181")]
    [InlineData("'NaN'::float8", "0")]
    public async Task Database_rejects_a_bad_location(string lat, string lng)
    {
        await using var app = await TestApp.StartAsync();
        _ = app.Services;
        await using var conn = new Npgsql.NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        var ex = await Assert.ThrowsAsync<Npgsql.PostgresException>(() =>
            new Npgsql.NpgsqlCommand($"UPDATE branches SET \"Latitude\" = {lat}, \"Longitude\" = {lng} WHERE \"Id\" = 1", conn).ExecuteNonQueryAsync());
        Assert.Equal("ck_branches_location", ex.ConstraintName);
    }

    // ---- colour ----

    private static string? Color(JsonElement b) => b.GetProperty("color").GetString();

    private static Task<JsonElement> Paint(HttpClient c, int id, string name, string? color) =>
        c.PutAsJsonAsync($"/api/branches/{id}", new { name, color }).Ok(HttpStatusCode.OK);

    [Fact]
    public async Task Color_IsStoredAndReturned()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        Assert.Equal("cyan", Color(Assert.Single(await List(c))));
        Assert.Equal("pink", Color(await Paint(c, 1, "Nhà chính", "pink")));
        Assert.Equal("pink", Color(Assert.Single(await List(c))));
        var b = await c.PostAsJsonAsync("/api/branches", new { name = "B", color = "sand" }).Ok(HttpStatusCode.Created);
        Assert.Equal("sand", Color(b));
    }

    [Fact]
    public async Task Color_LeftOut_KeepsTheOldOne()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        await Paint(c, 1, "Nhà chính", "pink");
        var put = await c.PutAsJsonAsync("/api/branches/1", new { name = "Đổi tên" }).Ok(HttpStatusCode.OK);
        Assert.Equal("pink", Color(put));
        Assert.Equal("pink", Color(await Paint(c, 1, "Đổi tên", null)));
    }

    [Theory]
    [InlineData("red")]
    [InlineData("")]
    [InlineData("CYAN")]
    public async Task Color_Unknown_Is400(string color)
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        foreach (var r in new[] { await c.PutAsJsonAsync("/api/branches/1", new { name = "X", color }),
                                  await c.PostAsJsonAsync("/api/branches", new { name = "Y", color }) })
        {
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            Assert.Equal("Màu chi nhánh không hợp lệ.", (await r.Json()).GetProperty("error").GetString());
        }
        var only = Assert.Single(await List(c));
        Assert.Equal(("Nhà chính", "cyan"), (only.GetProperty("name").GetString(), Color(only)));
    }

    [Fact]
    public async Task NewBranch_GetsTheLeastUsedColor()
    {
        await using var app = await TestApp.StartAsync();
        var c = await app.OwnerClientAsync();
        var ids = new List<int>();
        for (var i = 2; i <= 8; i++) ids.Add(await AddBranch(c, $"B{i}"));
        Assert.Equal(["cyan", "mint", "sky", "lavender", "pink", "sand", "gray", "cyan"], (await List(c)).Select(Color));
        // Counted, not just the next in turn: repaint the mint house and mint is free again.
        await Paint(c, ids[0], "B2", "gray");
        var b = await c.PostAsJsonAsync("/api/branches", new { name = "B9" }).Ok(HttpStatusCode.Created);
        Assert.Equal("mint", Color(b));
    }

    [Fact]
    public async Task Migration_GivesExistingBranchesDifferentColors()
    {
        await using var app = await TestApp.StartAsync();
        _ = app.Services;
        await using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("FeeIncident");
        // Ids 2..9 are inserted against the list order; B8 and B9 share a position, so Id decides.
        await db.Database.ExecuteSqlRawAsync("""
            UPDATE branches SET "Position" = 5 WHERE "Id" = 1;
            INSERT INTO branches ("Name", "Position")
            VALUES ('B2', 8), ('B3', 7), ('B4', 6), ('B5', 4), ('B6', 3), ('B7', 2), ('B8', 1), ('B9', 1);
            """);

        await migrator.MigrateAsync();

        Assert.Equal("B8=cyan;B9=mint;B7=sky;B6=lavender;B5=pink;Nhà chính=sand;B4=gray;B3=cyan;B2=mint", await db.Database.SqlQueryRaw<string>(
            "SELECT string_agg(\"Name\" || '=' || \"Color\", ';' ORDER BY \"Position\", \"Id\") AS \"Value\" FROM branches").SingleAsync());
        var ex = await Assert.ThrowsAsync<Npgsql.PostgresException>(() => db.Database.ExecuteSqlRawAsync("UPDATE branches SET \"Color\" = 'red'"));
        Assert.Equal("ck_branches_color", ex.ConstraintName);
        // NOT NULL and no default left behind.
        ex = await Assert.ThrowsAsync<Npgsql.PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("INSERT INTO branches (\"Name\", \"Position\") VALUES ('C', 9)"));
        Assert.Equal(Npgsql.PostgresErrorCodes.NotNullViolation, ex.SqlState);

        await migrator.MigrateAsync("FeeIncident");
        await migrator.MigrateAsync();
    }
}
