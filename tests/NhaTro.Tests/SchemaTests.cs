using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using NhaTro.Data;

namespace NhaTro.Tests;

public class SchemaTests
{
    private static Invoice NewInvoice(Room room) => new()
    {
        Room = room, Month = new DateOnly(2026, 12, 1), TenantName = "An",
        OldElectric = 10, NewElectric = 20, OldWater = 1, NewWater = 2,
    };

    [Fact]
    public async Task Database_rejects_second_regular_invoice_for_same_room_and_month()
    {
        await using var app = await TestApp.StartAsync();
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        var room = new Room { Name = "P101", BranchId = 1 };
        db.AddRange(NewInvoice(room), NewInvoice(room));
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
    }

    [Fact]
    public async Task Database_rejects_reading_that_goes_down()
    {
        await using var app = await TestApp.StartAsync();
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        var invoice = NewInvoice(new Room { Name = "P101", BranchId = 1 });
        invoice.NewElectric = 9;
        db.Add(invoice);
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
    }

    [Fact]
    public async Task Settings_row_exists_after_migration()
    {
        await using var app = await TestApp.StartAsync();
        using var scope = app.Services.CreateScope();
        Assert.Equal(1, await scope.ServiceProvider.GetRequiredService<AppDb>().Settings.IgnoreQueryFilters().CountAsync());
    }

    private static async Task<AppDb> Fresh(TestApp app) =>
        app.Services.CreateScope().ServiceProvider.GetRequiredService<AppDb>();

    private static Invoice Closing(Room room, int fromDay, int toDay, bool closing = true) =>
        new()
        {
            Room = room, Month = new DateOnly(2026, 12, 1), TenantName = "An", Closing = closing,
            FromDate = new DateOnly(2026, 12, fromDay), ToDate = new DateOnly(2026, 12, toDay),
        };

    [Fact]
    public async Task Database_allows_a_closing_invoice_and_a_regular_one_in_the_same_month()
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        var room = new Room { Name = "P101", BranchId = 1 };
        db.AddRange(Closing(room, 1, 15), NewInvoice(room));
        await db.SaveChangesAsync();
        Assert.Equal(2, await db.Invoices.IgnoreQueryFilters().CountAsync());
    }

    [Theory]
    [InlineData(1, 40, true)]   // ToDate outside the month
    [InlineData(20, 10, true)]  // From after To
    public async Task Database_rejects_bad_invoice_dates(int from, int to, bool closing)
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        var room = new Room { Name = "P101", BranchId = 1 };
        var i = Closing(room, 1, 2, closing);
        i.FromDate = new DateOnly(2026, 12, 1).AddDays(from - 1);
        i.ToDate = new DateOnly(2026, 12, 1).AddDays(to - 1);
        db.Add(i);
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
    }

    [Fact]
    public async Task Database_rejects_dates_in_another_month_one_date_only_and_closing_without_ToDate()
    {
        foreach (var bad in new Action<Invoice>[]
        {
            i => { i.FromDate = new DateOnly(2026, 11, 30); i.ToDate = new DateOnly(2026, 12, 5); },
            i => { i.FromDate = null; i.ToDate = new DateOnly(2026, 12, 5); },
            i => { i.FromDate = new DateOnly(2026, 12, 5); i.ToDate = null; },
            i => { i.FromDate = null; i.ToDate = null; i.Closing = true; },
        })
        {
            await using var app = await TestApp.StartAsync();
            var db = await Fresh(app);
            var i = Closing(new Room { Name = "P101", BranchId = 1 }, 1, 5);
            bad(i);
            db.Add(i);
            await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
        }
    }

    [Fact]
    public async Task Upgrade_keeps_old_invoices_as_regular_whole_month_and_Down_works()
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        await db.GetService<IMigrator>().MigrateAsync("Stays");
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO rooms ("Name", "Floor", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive")
            VALUES ('A', 1, 1000, 0, 0, true);
            """);
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total")
            SELECT "Id", '2026-11-01', 'An', 1000, 0, 10, 100, 0, 1, 200, 2200 FROM rooms;
            """);
        await db.GetService<IMigrator>().MigrateAsync();
        Assert.Equal(1, await db.Invoices.IgnoreQueryFilters().CountAsync(i => !i.Closing && i.FromDate == null && i.ToDate == null && i.Total == 2200));
        await db.GetService<IMigrator>().MigrateAsync("Stays");
        Assert.Equal(1, await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM invoices").SingleAsync());
    }

    [Fact]
    public async Task Upgrade_keeps_settings_with_null_bank_and_Down_works_and_check_rejects_half_account()
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        await db.GetService<IMigrator>().MigrateAsync("InvoicePeriods");
        await db.Database.ExecuteSqlRawAsync("UPDATE settings SET \"ElectricPrice\" = 3500, \"WaterPrice\" = 15000");
        await db.GetService<IMigrator>().MigrateAsync();
        var s = await db.Settings.IgnoreQueryFilters().AsNoTracking().SingleAsync();
        Assert.Equal((3500, 15000), (s.ElectricPrice, s.WaterPrice));
        Assert.Null(s.BankBin);
        Assert.Null(s.AccountNo);
        Assert.Null(s.AccountName);
        await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("UPDATE settings SET \"BankBin\" = '970436'"));
        await db.GetService<IMigrator>().MigrateAsync("InvoicePeriods");
        Assert.Equal(0, await db.Database.SqlQueryRaw<int>(
            "SELECT count(*)::int AS \"Value\" FROM information_schema.columns WHERE table_name = 'settings' AND column_name IN ('BankBin','AccountNo','AccountName')").SingleAsync());
        Assert.Equal(3500, await db.Database.SqlQueryRaw<long>("SELECT \"ElectricPrice\" AS \"Value\" FROM settings").SingleAsync());
    }
    private static Task<T> Scalar<T>(AppDb db, string sql) =>
        db.Database.SqlQueryRaw<T>($"SELECT ({sql}) AS \"Value\"").SingleAsync();

    [Fact]
    public async Task Upgrade_puts_everything_in_Nha_chinh_keeps_totals_and_Down_needs_one_branch()
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("AddBankAccount");
        await db.Database.ExecuteSqlRawAsync("""
            UPDATE settings SET "ElectricPrice" = 3500, "WaterPrice" = 15000,
                "BankBin" = '970436', "AccountNo" = '0123456789', "AccountName" = 'NGUYEN VAN A';
            INSERT INTO rooms ("Name", "Floor", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive")
            VALUES ('A', 1, 1000000, 0, 0, true), ('B', 2, 2000000, 5, 5, true);
            INSERT INTO fee_items ("Name", "Amount") VALUES ('Wifi', 50000), ('Rác', 20000);
            INSERT INTO room_fees ("RoomId", "FeeItemId", "Amount") SELECT r."Id", f."Id", NULL FROM rooms r, fee_items f;
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total", "Closing")
            SELECT "Id", '2026-11-01', 'An', "MonthlyRent", 0, 10, 3500, 0, 1, 15000, "MonthlyRent" + 35000 + 15000 + 70000, false FROM rooms;
            INSERT INTO invoice_fees ("InvoiceId", "Name", "Amount") SELECT "Id", 'Wifi', 50000 FROM invoices;
            """);
        var total = await Scalar<long>(db, "SELECT sum(\"Total\") FROM invoices");

        await migrator.MigrateAsync();
        Assert.Equal(1, await Scalar<int>(db, "SELECT count(*)::int FROM branches"));
        Assert.Equal(("Nhà chính", null, 0), (
            await Scalar<string>(db, "SELECT \"Name\" FROM branches WHERE \"Id\" = 1"),
            await Scalar<string?>(db, "SELECT \"Address\" FROM branches WHERE \"Id\" = 1"),
            await Scalar<int>(db, "SELECT \"Position\" FROM branches WHERE \"Id\" = 1")));
        Assert.Equal((2, 2, 1), (
            await Scalar<int>(db, "SELECT count(*)::int FROM rooms WHERE \"BranchId\" = 1"),
            await Scalar<int>(db, "SELECT count(*)::int FROM fee_items WHERE \"BranchId\" = 1"),
            await Scalar<int>(db, "SELECT count(*)::int FROM settings WHERE \"BranchId\" = 1")));
        Assert.Equal(total, await Scalar<long>(db, "SELECT sum(\"Total\") FROM invoices"));
        Assert.Equal(2, await Scalar<int>(db, "SELECT count(*)::int FROM invoices"));
        Assert.Equal(4, await Scalar<int>(db, "SELECT count(*)::int FROM room_fees"));
        var s = await db.Settings.IgnoreQueryFilters().AsNoTracking().SingleAsync();
        Assert.Equal((3500, 15000, "970436", "0123456789", "NGUYEN VAN A"), (s.ElectricPrice, s.WaterPrice, s.BankBin, s.AccountNo, s.AccountName));
        await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("UPDATE settings SET \"AccountNo\" = NULL")); // bank check still on

        // Two branches: refuse, and nothing changes.
        await db.Database.ExecuteSqlRawAsync("INSERT INTO branches (\"Name\", \"Position\", \"Color\") VALUES ('B', 1, 'mint'); INSERT INTO settings (\"Id\", \"BranchId\", \"ElectricPrice\", \"WaterPrice\") SELECT 2, \"Id\", 0, 0 FROM branches WHERE \"Name\" = 'B'");
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => migrator.MigrateAsync("AddBankAccount"));
        Assert.Contains("Không thể hạ cấp khi có nhiều chi nhánh", ex.ToString());
        Assert.Equal(2, await Scalar<int>(db, "SELECT count(*)::int FROM branches"));

        // One branch: Down restores the old schema and data.
        await db.Database.ExecuteSqlRawAsync("DELETE FROM branches WHERE \"Name\" = 'B'");
        await migrator.MigrateAsync("AddBankAccount");
        Assert.Equal(0, await Scalar<int>(db, "SELECT count(*)::int FROM information_schema.tables WHERE table_name = 'branches'"));
        Assert.Equal(0, await Scalar<int>(db, "SELECT count(*)::int FROM information_schema.columns WHERE column_name = 'BranchId'"));
        Assert.Equal(total, await Scalar<long>(db, "SELECT sum(\"Total\") FROM invoices"));
        Assert.Equal((2, 2), (await Scalar<int>(db, "SELECT count(*)::int FROM rooms"), await Scalar<int>(db, "SELECT count(*)::int FROM fee_items")));
        Assert.Equal(3500, await Scalar<long>(db, "SELECT \"ElectricPrice\" FROM settings WHERE \"Id\" = 1"));
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync("INSERT INTO rooms (\"Name\", \"Floor\", \"MonthlyRent\", \"InitialElectric\", \"InitialWater\", \"IsActive\") VALUES ('A', 1, 1, 0, 0, true)"));
        // And it can go up again.
        await migrator.MigrateAsync();
        Assert.Equal(2, await Scalar<int>(db, "SELECT count(*)::int FROM rooms WHERE \"BranchId\" = 1"));
    }

    [Fact]
    public async Task Upgrade_adds_readings_keeps_invoices_and_Down_works()
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("BranchColor");
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO rooms ("BranchId", "Name", "Floor", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive")
            VALUES (1, 'A', 1, 1000, 0, 0, true);
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total", "Closing", "Paid")
            SELECT "Id", '2026-11-01', 'An', 1000, 0, 10, 100, 0, 1, 200, 2200, false, 0 FROM rooms;
            INSERT INTO tenants ("Name", "RoomId", "IsMain") SELECT 'An', "Id", true FROM rooms;
            """);
        const string kept = "SELECT count(*)::int FROM invoices WHERE \"Total\" = 2200";
        const string table = "SELECT count(*)::int FROM information_schema.tables WHERE table_name = 'readings'";

        await migrator.MigrateAsync();
        Assert.Equal((1, 1), (await Scalar<int>(db, kept), await Scalar<int>(db, table)));
        foreach (var bad in new[] { "'2026-12-02', 1, 1", "'2026-12-01', -1, 1", "'2026-12-01', 1, -1" })
            await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync(
                "INSERT INTO readings (\"RoomId\", \"TenantId\", \"Month\", \"NewElectric\", \"NewWater\") " +
                $"SELECT \"RoomId\", \"Id\", {bad} FROM tenants"));
        Assert.Equal(1, await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO readings (\"RoomId\", \"TenantId\", \"Month\") SELECT \"RoomId\", \"Id\", '2026-12-01' FROM tenants"));

        await migrator.MigrateAsync("BranchColor");
        Assert.Equal((1, 0), (await Scalar<int>(db, kept), await Scalar<int>(db, table)));
    }

    [Fact]
    public async Task Branch_name_index_is_case_insensitive_and_a_settings_row_must_be_its_branchs()
    {
        await using var app = await TestApp.StartAsync();
        _ = app.Services; // building the host runs the migrations
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        var def = (string)(await new NpgsqlCommand("SELECT indexdef FROM pg_indexes WHERE indexname = 'IX_branches_Name_lower'", conn).ExecuteScalarAsync())!;
        Assert.Contains("lower(", def);
        await new NpgsqlCommand("INSERT INTO branches (\"Name\", \"Position\", \"Color\") VALUES ('B', 1, 'mint')", conn).ExecuteNonQueryAsync();
        var ex = await Assert.ThrowsAsync<PostgresException>(() =>
            new NpgsqlCommand("INSERT INTO settings (\"Id\", \"BranchId\", \"ElectricPrice\", \"WaterPrice\") VALUES (7, 2, 0, 0)", conn).ExecuteNonQueryAsync());
        Assert.Equal("ck_settings_branch", ex.ConstraintName);
    }

    [Fact]
    public async Task Mail_tables_and_the_two_indexes_come_and_go_and_names_differ_by_more_than_case()
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        const string made = """
            SELECT count(*)::int FROM pg_indexes WHERE indexname IN ('IX_users_Username_lower', 'IX_tenants_OwnerId', 'IX_mail_codes_UserId_Purpose', 'IX_mail_log_Email_SentAt')
            """;
        Assert.Equal(4, await Scalar<int>(db, made));
        Assert.Contains("lower(", await Scalar<string>(db, "SELECT indexdef FROM pg_indexes WHERE indexname = 'IX_users_Username_lower'"));
        const string user = """
            INSERT INTO users ("Username", "Status", "IsAdmin", "CreatedAt", "PasswordHash", "SecurityStamp") VALUES ('{0}', 'active', false, now(), '', 'x')
            """;
        await db.Database.ExecuteSqlRawAsync(string.Format(user, "Chu"));
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync(string.Format(user, "chu")));
        await db.GetService<IMigrator>().MigrateAsync("Owners");
        Assert.Equal(0, await Scalar<int>(db, made));
        Assert.Equal(1, await Scalar<int>(db, "SELECT count(*)::int FROM users"));
        await db.GetService<IMigrator>().MigrateAsync();
        Assert.Equal(4, await Scalar<int>(db, made));
    }

    [Fact]
    public async Task Upgrade_adds_power_bills_and_Down_drops_only_that()
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        var migrator = db.GetService<IMigrator>();
        const string table = "SELECT count(*)::int FROM information_schema.tables WHERE table_name = 'power_bills'";

        await migrator.MigrateAsync("RowVersions");
        Assert.Equal(0, await Scalar<int>(db, table));
        await migrator.MigrateAsync();
        foreach (var bad in new[] { "'2026-12-02', 1, 1", "'2026-12-01', -1, 1", "'2026-12-01', 1, -1" })
            await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync(
                $"INSERT INTO power_bills (\"BranchId\", \"Month\", \"Kwh\", \"Amount\") VALUES (1, {bad})"));
        await migrator.MigrateAsync("RowVersions");
        Assert.Equal((0, 1), (await Scalar<int>(db, table), await Scalar<int>(db, "SELECT count(*)::int FROM branches")));
    }

    [Fact]
    public async Task Upgrade_bills_all_old_water_by_the_meter_and_refuses_bad_ways()
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("Expenses");
        await db.Database.ExecuteSqlRawAsync("""
            UPDATE settings SET "WaterPrice" = 200;
            INSERT INTO rooms ("BranchId", "Name", "Floor", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive")
            VALUES (1, 'A', 1, 1000, 0, 0, true);
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total", "Closing", "Paid")
            SELECT "Id", '2026-11-01', 'An', 1000, 0, 10, 100, 0, 1, 200, 2200, false, 0 FROM rooms;
            """);

        await migrator.MigrateAsync();
        Assert.Equal(1, await Scalar<int>(db, """
            SELECT count(*)::int FROM invoices i JOIN rooms r ON r."Id" = i."RoomId" JOIN settings s ON s."BranchId" = r."BranchId"
            WHERE i."Total" = 2200 AND i."WaterMode" = 'meter' AND i."WaterFixed" = 0 AND i."WaterPeople" IS NULL
                AND r."WaterMode" IS NULL AND r."WaterPrice" IS NULL AND r."WaterStart" IS NULL AND s."WaterMode" = 'meter' AND s."WaterPrice" = 200
            """));
        foreach (var good in new[]
                 {
                     "rooms SET \"WaterMode\" = 'person', \"WaterPrice\" = 5, \"WaterStart\" = 3", "rooms SET \"WaterMode\" = NULL, \"WaterPrice\" = NULL",
                     "settings SET \"WaterMode\" = 'none', \"WaterPrice\" = 0", "settings SET \"WaterMode\" = 'room', \"WaterPrice\" = 9",
                     "invoices SET \"WaterMode\" = 'person', \"WaterPeople\" = 2, \"WaterFixed\" = 9, \"NewWater\" = \"OldWater\"",
                     "invoices SET \"WaterMode\" = 'room', \"WaterPeople\" = NULL",
                 })
            Assert.Equal(1, await db.Database.ExecuteSqlRawAsync("UPDATE " + good));
        foreach (var bad in new[]
                 {
                     "rooms SET \"WaterMode\" = 'well', \"WaterPrice\" = 5", "rooms SET \"WaterMode\" = 'room'", "rooms SET \"WaterPrice\" = 5",
                     "rooms SET \"WaterMode\" = 'room', \"WaterPrice\" = -1", "rooms SET \"WaterMode\" = 'none', \"WaterPrice\" = 5", "rooms SET \"WaterStart\" = -1",
                     "settings SET \"WaterMode\" = 'well'", "settings SET \"WaterMode\" = 'none', \"WaterPrice\" = 5",
                     "invoices SET \"WaterMode\" = 'meter'", // with a fixed amount left on it
                     "invoices SET \"NewWater\" = \"OldWater\" + 1", "invoices SET \"WaterPeople\" = 2", "invoices SET \"WaterFixed\" = -1",
                     "invoices SET \"WaterMode\" = 'person'", "invoices SET \"WaterMode\" = 'person', \"WaterPeople\" = 0", "invoices SET \"WaterMode\" = 'person', \"WaterPeople\" = 100",
                 })
            Assert.Equal(PostgresErrorCodes.CheckViolation, (await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync("UPDATE " + bad))).SqlState);
    }

    [Fact]
    public async Task Old_invoices_start_unsent()
    {
        await using var app = await TestApp.StartAsync();
        var db = await Fresh(app);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("Readings");
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO rooms ("BranchId", "Name", "Floor", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive")
            VALUES (1, 'A', 1, 1000, 0, 0, true);
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total", "Closing", "Paid")
            SELECT "Id", '2026-11-01', 'An', 1000, 0, 10, 100, 0, 1, 200, 2200, false, 0 FROM rooms;
            """);

        await migrator.MigrateAsync();
        Assert.Equal((1, 0), (await Scalar<int>(db, "SELECT count(*)::int FROM invoices WHERE \"Total\" = 2200"),
            await Scalar<int>(db, "SELECT count(*)::int FROM invoices WHERE \"SentAt\" IS NOT NULL")));
        Assert.Equal("timestamp with time zone", await Scalar<string>(db,
            "SELECT data_type::text FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'SentAt'"));

        await migrator.MigrateAsync("Readings");
        Assert.Equal((1, 0), (await Scalar<int>(db, "SELECT count(*)::int FROM invoices WHERE \"Total\" = 2200"),
            await Scalar<int>(db, "SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'invoices' AND column_name = 'SentAt'")));
    }
}
