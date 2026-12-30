using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using NhaTro.Data;

namespace NhaTro.Tests;

public class PaymentTests
{
    internal static string Today => DateTime.Now.ToString("yyyy-MM-dd");

    /// <summary>Electricity and water are free, so an invoice's total is the room's rent.</summary>
    internal static async Task<(TestApp App, HttpClient Client)> Start(TimeProvider? clock = null)
    {
        var app = await TestApp.StartAsync(clock);
        return (app, await app.OwnerClientAsync());
    }

    internal static async Task<int> Invoice(HttpClient c, int room, string month) =>
        (await c.Bill(room, month, 100, 10).Ok(HttpStatusCode.Created)).GetProperty("id").GetInt32();

    internal static Task<HttpResponseMessage> Collect(HttpClient c, int room, long? amount, string? tenantName = "An",
        string? paidOn = null, string? method = "cash") =>
        c.PostAsJsonAsync($"/api/rooms/{room}/payments", new { tenantName, amount, paidOn = paidOn ?? Today, method });

    internal static async Task<JsonElement> Get(HttpClient c, string month, int id) =>
        (await c.GetAsync($"/api/invoices?month={month}").Ok(HttpStatusCode.OK)).GetProperty("invoices").EnumerateArray()
            .Single(i => i.GetProperty("id").GetInt32() == id);

    private static long Paid(JsonElement i) => i.GetProperty("paid").GetInt64();
    private static bool Settled(JsonElement i) => i.GetProperty("paidAt").ValueKind != JsonValueKind.Null;
    private static List<JsonElement> Payments(JsonElement i) => i.GetProperty("payments").EnumerateArray().ToList();

    /// <summary>Every invoice: Paid is the sum of its payments, and it has a paid date exactly when nothing is owed (a 0 đồng one may have either).</summary>
    internal static async Task AssertBooks(TestApp app)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand("""
            SELECT count(*) FROM invoices i
            WHERE i."Paid" <> (SELECT coalesce(sum(p."Amount"), 0) FROM payments p WHERE p."InvoiceId" = i."Id")
                OR i."Total" > 0 AND (i."PaidAt" IS NOT NULL) <> (i."Paid" = i."Total")
            """, conn);
        Assert.Equal(0L, await cmd.ExecuteScalarAsync());
    }

    private static async Task Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        await cmd.ExecuteNonQueryAsync();
    }

    [Fact]
    public async Task Upgrade_turns_each_paid_invoice_into_one_cash_payment_and_Down_keeps_the_invoices()
    {
        await using var app = await TestApp.StartAsync();
        _ = app.Services;
        await using var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("BranchLocation");
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO rooms ("Name", "Floor", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive", "BranchId")
            VALUES ('A', 1, 1000, 0, 0, true, 1);
            INSERT INTO invoices ("RoomId", "Month", "TenantName", "Rent", "OldElectric", "NewElectric", "ElectricPrice",
                "OldWater", "NewWater", "WaterPrice", "Total", "PaidAt", "Closing")
            SELECT r."Id", v.month::date, 'An', v.total, 0, 0, 0, 0, 0, 0, v.total, v.paid::timestamptz, false
            FROM rooms r, (VALUES ('2026-08-01', 700, '2026-08-31 10:00:00+00'), ('2026-09-01', 1000, '2026-09-30 20:00:00+00'),
                ('2026-10-01', 0, '2026-10-05 03:00:00+00'), ('2026-11-01', 500, NULL)) AS v(month, total, paid);
            """);
        const string Invoices = "SELECT string_agg(concat_ws('|', \"Month\", \"Total\", \"PaidAt\"), ';' ORDER BY \"Month\") AS \"Value\" FROM invoices";
        var before = await db.Database.SqlQueryRaw<string>(Invoices).SingleAsync();

        await migrator.MigrateAsync();

        Assert.Equal(before, await db.Database.SqlQueryRaw<string>(Invoices).SingleAsync());
        Assert.Equal("700;1000;0;0", await db.Database.SqlQueryRaw<string>(
            "SELECT string_agg(\"Paid\"::text, ';' ORDER BY \"Month\") AS \"Value\" FROM invoices").SingleAsync());
        // 20:00 UTC on the 30th is already the 1st in Vietnam; the free invoice gets no payment.
        Assert.Equal("2026-08-01|700|cash|2026-08-31;2026-09-01|1000|cash|2026-10-01", await db.Database.SqlQueryRaw<string>("""
            SELECT string_agg(concat_ws('|', i."Month", p."Amount", p."Method", p."PaidOn"), ';' ORDER BY i."Month") AS "Value"
            FROM payments p JOIN invoices i ON i."Id" = p."InvoiceId"
            """).SingleAsync());

        Assert.Equal(2, await db.Database.SqlQueryRaw<int>("SELECT count(DISTINCT \"BatchId\")::int AS \"Value\" FROM payments").SingleAsync());
        await AssertBooks(app);

        await migrator.MigrateAsync("BranchLocation");
        Assert.Equal(before, await db.Database.SqlQueryRaw<string>(Invoices).SingleAsync());
        await migrator.MigrateAsync();
    }

    [Fact]
    public async Task Database_refuses_paid_above_total_a_paid_date_while_owing_and_bad_payments()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Invoice(c, await c.AddRoom(Api.Room(rent: 1000)), "2026-12");
        foreach (var bad in new[]
        {
            "UPDATE invoices SET \"Paid\" = 1001", "UPDATE invoices SET \"Paid\" = -1", "UPDATE invoices SET \"PaidAt\" = now()",
            "INSERT INTO payments (\"InvoiceId\", \"Amount\", \"PaidOn\", \"Method\", \"BatchId\", \"CreatedAt\") SELECT \"Id\", 0, now(), 'cash', gen_random_uuid(), now() FROM invoices",
            "INSERT INTO payments (\"InvoiceId\", \"Amount\", \"PaidOn\", \"Method\", \"BatchId\", \"CreatedAt\") SELECT \"Id\", 1, now(), 'card', gen_random_uuid(), now() FROM invoices",
        })
            await Assert.ThrowsAsync<PostgresException>(() => Sql(app, bad));
    }

    [Fact]
    public async Task Partial_payment_then_the_rest_marks_the_invoice_paid()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        var id = await Invoice(c, room, "2026-12");

        var first = await Collect(c, room, 400_000, paidOn: "2026-01-05", method: "bank").Ok(HttpStatusCode.Created);
        var inv = first.GetProperty("invoices")[0];
        Assert.Equal((400_000L, false), (Paid(inv), Settled(inv)));
        var p = Assert.Single(Payments(inv));
        Assert.Equal(first.GetProperty("batchId").GetGuid(), p.GetProperty("batchId").GetGuid());
        Assert.Equal((400_000L, "2026-01-05", "bank"), (p.GetProperty("amount").GetInt64(), p.GetProperty("paidOn").GetString(), p.GetProperty("method").GetString()));
        Assert.False(inv.GetProperty("canDelete").GetBoolean());
        await c.DeleteAsync($"/api/invoices/{id}").ErrorOf(HttpStatusCode.Conflict);

        Assert.Equal("Số tiền nhiều hơn số còn nợ (600.000).", await Collect(c, room, 600_001).ErrorOf(HttpStatusCode.BadRequest));
        await Collect(c, room, 600_000).Ok(HttpStatusCode.Created);
        inv = await Get(c, "2026-12", id);
        Assert.Equal((1_000_000L, true, 2), (Paid(inv), Settled(inv), Payments(inv).Count));
        await Collect(c, room, 1).ErrorOf(HttpStatusCode.BadRequest);
        await AssertBooks(app);
    }

    [Fact]
    public async Task One_collection_pays_the_oldest_months_first_and_removing_it_reopens_them()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        var oct = await Invoice(c, room, "2026-10");
        var nov = await Invoice(c, room, "2026-11");
        var dec = await Invoice(c, room, "2026-12");

        var batch = (await Collect(c, room, 2_300_000).Ok(HttpStatusCode.Created)).GetProperty("batchId").GetGuid();
        Assert.Equal((1_000_000L, true), (Paid(await Get(c, "2026-10", oct)), Settled(await Get(c, "2026-10", oct))));
        Assert.Equal((1_000_000L, true), (Paid(await Get(c, "2026-11", nov)), Settled(await Get(c, "2026-11", nov))));
        var last = await Get(c, "2026-12", dec);
        Assert.Equal((300_000L, false), (Paid(last), Settled(last)));
        Assert.Equal(batch, Payments(last).Single().GetProperty("batchId").GetGuid());

        var other = (await Collect(c, room, 100_000).Ok(HttpStatusCode.Created)).GetProperty("batchId").GetGuid();
        await c.DeleteAsync($"/api/payments/{batch}").Ok(HttpStatusCode.NoContent);
        foreach (var (month, id) in new[] { ("2026-10", oct), ("2026-11", nov) })
            Assert.Equal((0L, false), (Paid(await Get(c, month, id)), Settled(await Get(c, month, id))));
        last = await Get(c, "2026-12", dec);
        Assert.Equal((100_000L, other), (Paid(last), Payments(last).Single().GetProperty("batchId").GetGuid()));
        await c.DeleteAsync($"/api/payments/{batch}").ErrorOf(HttpStatusCode.NotFound);
        await AssertBooks(app);
    }

    [Fact]
    public async Task Two_people_billed_in_one_room_keep_their_money_apart()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        var an = await Invoice(c, room, "2026-11");
        var tenant = (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK))[0].GetProperty("id").GetInt32();
        await c.PutAsJsonAsync($"/api/tenants/{tenant}", Api.Tenant("An")).Ok(HttpStatusCode.OK); // leaves
        await c.AddTenant(Api.Tenant("Bình", roomId: room));
        var binh = await Invoice(c, room, "2026-12");

        await Collect(c, room, 1_000_001, "Bình").ErrorOf(HttpStatusCode.BadRequest);
        await Collect(c, room, 1_000_000, " Bình ").Ok(HttpStatusCode.Created);
        Assert.Equal(0, Paid(await Get(c, "2026-11", an)));
        Assert.Equal(1_000_000, Paid(await Get(c, "2026-12", binh)));
        await AssertBooks(app);
    }

    [Fact]
    public async Task Parallel_collections_never_take_more_than_the_debt()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        var ids = new[] { await Invoice(c, room, "2026-11"), await Invoice(c, room, "2026-12") };
        for (var round = 0; round < 4; round++)
        {
            var rs = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => Collect(c, room, 1_500_000)));
            Assert.Equal([HttpStatusCode.Created, HttpStatusCode.BadRequest], rs.Select(r => r.StatusCode).Order());
            var total = Paid(await Get(c, "2026-11", ids[0])) + Paid(await Get(c, "2026-12", ids[1]));
            Assert.Equal(1_500_000, total);
            var batch = (await rs.Single(r => r.IsSuccessStatusCode).Json()).GetProperty("batchId").GetGuid();
            await c.DeleteAsync($"/api/payments/{batch}").Ok(HttpStatusCode.NoContent);
        }
        await AssertBooks(app);
    }

    [Fact]
    public async Task Pay_takes_the_remainder_today_and_unpay_removes_every_payment()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        var id = await Invoice(c, room, "2026-12");
        await Collect(c, room, 300_000, paidOn: "2026-01-05", method: "bank").Ok(HttpStatusCode.Created);

        var paid = await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        Assert.Equal((1_000_000L, true), (Paid(paid), Settled(paid)));
        var rest = Payments(paid)[1];
        Assert.Equal((700_000L, Today, "cash"), (rest.GetProperty("amount").GetInt64(), rest.GetProperty("paidOn").GetString(), rest.GetProperty("method").GetString()));
        Assert.Equal(2, Payments(await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK)).Count);

        var open = await c.PostAsync($"/api/invoices/{id}/unpay", null).Ok(HttpStatusCode.OK);
        Assert.Equal((0L, false, 0), (Paid(open), Settled(open), Payments(open).Count));
        await AssertBooks(app);
    }

    [Fact]
    public async Task A_free_invoice_can_be_marked_paid_and_back_without_a_payment()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var id = await Invoice(c, await c.AddRoom(Api.Room(rent: 0)), "2026-12");
        var paid = await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        Assert.Equal((0L, true, 0), (Paid(paid), Settled(paid), Payments(paid).Count));
        // An edit that keeps it free keeps the mark.
        var same = await c.PutAsJsonAsync($"/api/invoices/{id}", new { newElectric = 100, newWater = 10 }).Ok(HttpStatusCode.OK);
        Assert.Equal(paid.GetProperty("paidAt").GetDateTime(), same.GetProperty("paidAt").GetDateTime());
        Assert.False(Settled(await c.PostAsync($"/api/invoices/{id}/unpay", null).Ok(HttpStatusCode.OK)));
        await AssertBooks(app);
    }

    [Fact]
    public async Task Editing_above_what_is_paid_reopens_and_below_is_refused()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        var id = await Invoice(c, room, "2026-12");
        await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
        Task<HttpResponseMessage> Edit(params long[] fees) => c.PutAsJsonAsync($"/api/invoices/{id}",
            new { newElectric = 100, newWater = 10, fees = fees.Select(a => new { name = "Sửa", amount = a }) });

        var more = await Edit(200_000).Ok(HttpStatusCode.OK);
        Assert.Equal((1_000_000L, false, 1_200_000L), (Paid(more), Settled(more), more.GetProperty("total").GetInt64()));
        var back = await Edit().Ok(HttpStatusCode.OK); // exactly what was paid
        Assert.Equal((1_000_000L, true), (Paid(back), Settled(back)));

        await c.PostAsync($"/api/invoices/{id}/unpay", null).Ok(HttpStatusCode.OK);
        await Edit(200_000).Ok(HttpStatusCode.OK);
        await Collect(c, room, 1_100_000).Ok(HttpStatusCode.Created);
        Assert.Equal("Khách đã trả 1.100.000. Xóa lần thu đó trước khi giảm hóa đơn.", await Edit().ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(1_200_000, (await Get(c, "2026-12", id)).GetProperty("total").GetInt64());
        await AssertBooks(app);
    }

    [Fact]
    public async Task Money_taken_from_a_deposit_cannot_be_unpaid_or_deleted()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        var id = await Invoice(c, room, "2026-12");
        var batch = Guid.NewGuid();
        await Sql(app, $"""
            INSERT INTO payments ("InvoiceId", "Amount", "PaidOn", "Method", "BatchId", "CreatedAt") VALUES ({id}, 1000000, now(), 'deposit', '{batch}', now());
            UPDATE invoices SET "Paid" = "Total", "PaidAt" = now();
            """);
        const string Refused = "Khoản này trừ từ tiền cọc nên không xóa riêng được.";
        Assert.Equal(Refused, await c.PostAsync($"/api/invoices/{id}/unpay", null).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(Refused, await c.DeleteAsync($"/api/payments/{batch}").ErrorOf(HttpStatusCode.Conflict));
        await c.DeleteAsync($"/api/invoices/{id}").ErrorOf(HttpStatusCode.Conflict);
        Assert.Equal(1_000_000, Paid(await Get(c, "2026-12", id)));
        await AssertBooks(app);
    }

    private static Task<HttpResponseMessage> CollectAs(HttpClient c, int room, Guid batchId, long amount,
        string tenantName = "An", string? paidOn = null, string method = "cash") =>
        c.PostAsJsonAsync($"/api/rooms/{room}/payments", new { tenantName, amount, paidOn = paidOn ?? Today, method, batchId });

    [Fact]
    public async Task The_same_batch_id_again_returns_the_collection_and_records_nothing()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        var other = await c.AddRoom(Api.Room("P2", rent: 1_000_000));
        var id = await Invoice(c, room, "2026-12");
        await Invoice(c, other, "2026-12");
        var batch = Guid.NewGuid();

        var made = await CollectAs(c, room, batch, 400_000).Ok(HttpStatusCode.Created);
        Assert.Equal(batch, made.GetProperty("batchId").GetGuid());
        var again = await CollectAs(c, room, batch, 400_000, " An ").Ok(HttpStatusCode.OK);
        Assert.Equal((batch, id), (again.GetProperty("batchId").GetGuid(), again.GetProperty("invoices")[0].GetProperty("id").GetInt32()));
        Assert.Equal(400_000, Paid(await Get(c, "2026-12", id)));

        foreach (var r in new[]
        {
            CollectAs(c, other, batch, 400_000), CollectAs(c, room, batch, 300_000), CollectAs(c, room, batch, 400_000, "Bình"),
            CollectAs(c, room, batch, 400_000, paidOn: "2026-01-05"), CollectAs(c, room, batch, 400_000, method: "bank"),
        }) Assert.False(string.IsNullOrWhiteSpace(await r.ErrorOf(HttpStatusCode.Conflict)));

        // Still the same answer once the debt is gone.
        await Collect(c, room, 600_000).Ok(HttpStatusCode.Created);
        await CollectAs(c, room, batch, 400_000).Ok(HttpStatusCode.OK);
        await AssertBooks(app);
    }

    [Fact]
    public async Task One_batch_id_sent_at_once_is_recorded_once()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var a = await c.AddRoom(Api.Room("A", rent: 1_000_000));
        var b = await c.AddRoom(Api.Room("B", rent: 1_000_000));
        await Invoice(c, a, "2026-12");
        await Invoice(c, b, "2026-12");
        for (var round = 0; round < 5; round++)
        {
            var batch = Guid.NewGuid();
            var same = await Task.WhenAll(CollectAs(c, a, batch, 1_000), CollectAs(c, a, batch, 1_000));
            Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Created], same.Select(r => r.StatusCode).Order());
            batch = Guid.NewGuid();
            var two = await Task.WhenAll(CollectAs(c, a, batch, 1_000), CollectAs(c, b, batch, 1_000));
            Assert.Equal([HttpStatusCode.Created, HttpStatusCode.Conflict], two.Select(r => r.StatusCode).Order());
        }
        await AssertBooks(app);
    }

    [Fact]
    public async Task A_collection_racing_pay_a_lowering_edit_or_delete_keeps_the_books()
    {
        var (app, c) = await Start();
        await using var _ = app;
        object Edit(long? fee) => new { newElectric = 100, newWater = 10, fees = fee is null ? [] : new[] { new { name = "Sửa", amount = fee.Value } } };
        for (var round = 0; round < 4; round++)
        {
            var room = await c.AddRoom(Api.Room($"R{round}", rent: 1_000_000));

            var id = await Invoice(c, room, "2026-10");
            var rs = await Task.WhenAll(Collect(c, room, 600_000), c.PostAsync($"/api/invoices/{id}/pay", null));
            Assert.Equal(HttpStatusCode.OK, rs[1].StatusCode);
            Assert.Contains(rs[0].StatusCode, new[] { HttpStatusCode.Created, HttpStatusCode.BadRequest });
            Assert.Equal(1_000_000, Paid(await Get(c, "2026-10", id)));

            id = await Invoice(c, room, "2026-11");
            await c.PutAsJsonAsync($"/api/invoices/{id}", Edit(200_000)).Ok(HttpStatusCode.OK);
            rs = await Task.WhenAll(Collect(c, room, 1_100_000), c.PutAsJsonAsync($"/api/invoices/{id}", Edit(null)));
            Assert.True(rs[0].StatusCode == HttpStatusCode.Created && rs[1].StatusCode == HttpStatusCode.Conflict
                || rs[0].StatusCode == HttpStatusCode.BadRequest && rs[1].StatusCode == HttpStatusCode.OK, $"{rs[0].StatusCode} {rs[1].StatusCode}");

            await c.PostAsync($"/api/invoices/{id}/pay", null).Ok(HttpStatusCode.OK);
            id = await Invoice(c, room, "2026-12");
            rs = await Task.WhenAll(Collect(c, room, 500_000), c.DeleteAsync($"/api/invoices/{id}"));
            Assert.True(rs[0].StatusCode == HttpStatusCode.Created && rs[1].StatusCode == HttpStatusCode.Conflict
                || rs[0].StatusCode == HttpStatusCode.BadRequest && rs[1].StatusCode == HttpStatusCode.NoContent, $"{rs[0].StatusCode} {rs[1].StatusCode}");
            await AssertBooks(app);
        }
    }

    [Fact]
    public async Task An_invoice_with_several_fees_payments_and_old_months_lists_each_once_in_order()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 1_000_000));
        await Invoice(c, room, "2026-09");
        await Invoice(c, room, "2026-10");
        await Invoice(c, room, "2026-11");
        var id = await Invoice(c, room, "2026-12");
        await c.PutAsJsonAsync($"/api/invoices/{id}", new
        {
            newElectric = 100, newWater = 10,
            fees = new[] { new { name = "a", amount = 1_000 }, new { name = "b", amount = 2_000 }, new { name = "c", amount = 3_000 } },
        }).Ok(HttpStatusCode.OK);
        await Collect(c, room, 3_000_000).Ok(HttpStatusCode.Created); // the three older months
        foreach (var month in new[] { "2026-09", "2026-10", "2026-11" })
        {
            var older = (await c.GetAsync($"/api/invoices?month={month}").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0].GetProperty("id").GetInt32();
            await c.PostAsync($"/api/invoices/{older}/unpay", null).Ok(HttpStatusCode.OK);
        }
        await Collect(c, room, 500_000).Ok(HttpStatusCode.Created);
        // Put part of December on the books directly: collections always fill older months first.
        await Sql(app, $"""
            INSERT INTO payments ("InvoiceId", "Amount", "PaidOn", "Method", "BatchId", "CreatedAt") VALUES
                ({id}, 30, '2026-03-01', 'cash', gen_random_uuid(), now()), ({id}, 10, '2026-01-01', 'bank', gen_random_uuid(), now()),
                ({id}, 20, '2026-02-01', 'cash', gen_random_uuid(), now());
            UPDATE invoices SET "Paid" = 60 WHERE "Id" = {id};
            """);

        var inv = await Get(c, "2026-12", id);
        Assert.Equal(["a", "b", "c"], inv.GetProperty("fees").EnumerateArray().Select(f => f.GetProperty("name").GetString()));
        Assert.Equal([10, 20, 30], Payments(inv).Select(p => p.GetProperty("amount").GetInt64()));
        Assert.Equal(["2026-09=500000", "2026-10=1000000", "2026-11=1000000"], inv.GetProperty("oldDebt").EnumerateArray()
            .Select(m => $"{m.GetProperty("month").GetString()}={m.GetProperty("owed").GetInt64()}"));
        await AssertBooks(app);
    }

    [Fact]
    public async Task Bad_collections_are_refused_and_nothing_is_written()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var room = await c.AddRoom(Api.Room(rent: 2_000_000_000 / 2));
        var id = await Invoice(c, room, "2026-12");
        var tomorrow = DateTime.Now.AddDays(1).ToString("yyyy-MM-dd");
        var bad = new[]
        {
            Collect(c, room, null), Collect(c, room, 0), Collect(c, room, -1), Collect(c, room, 1_000_000_001),
            Collect(c, room, 1, null), Collect(c, room, 1, "  "), Collect(c, room, 1, new string('a', 101)),
            Collect(c, room, 1, paidOn: tomorrow), Collect(c, room, 1, paidOn: "1999-12-31"),
            c.PostAsJsonAsync($"/api/rooms/{room}/payments", new { tenantName = "An", amount = 1, method = "cash" }),
            Collect(c, room, 1, method: null), Collect(c, room, 1, method: "deposit"), Collect(c, room, 1, method: "Cash"),
            c.PostAsJsonAsync($"/api/rooms/{room}/payments", (object?)null),
            CollectAs(c, room, Guid.Empty, 1),
        };
        foreach (var r in bad) Assert.False(string.IsNullOrWhiteSpace(await r.ErrorOf(HttpStatusCode.BadRequest)));
        await Collect(c, 999, 1).ErrorOf(HttpStatusCode.NotFound);
        await c.DeleteAsync($"/api/payments/{Guid.NewGuid()}").ErrorOf(HttpStatusCode.NotFound);
        Assert.Equal(0, Paid(await Get(c, "2026-12", id)));
    }
}
