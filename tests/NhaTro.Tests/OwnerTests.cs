using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using ClosedXML.Excel;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using NhaTro.Data;
using Npgsql;

namespace NhaTro.Tests;

public class OwnerTests
{
    private const string Month = "2026-11", Next = "2026-12";
    private const string Xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private const string IdA = "001099000001", AddressOfA = "chua@example.com";
    // Every text of owner A's that must never reach owner B.
    private static readonly string[] Secrets = ["BíMật", "0911222333", IdA, "0123456789", "chua@example.com"];

    private static readonly string Today = DateTime.Now.ToString("yyyy-MM-dd");

    /// <summary>Owner A with something in every table, and owner B with one rented room.</summary>
    private sealed record World(TestApp App, HttpClient A, HttpClient B, int BranchB, int RoomB, int TenantB, int RoomA, int Room2A, int TenantA,
        int StayA, int FeeA, int InvoiceA, int DepositA, int IncidentA, Guid BatchA, byte[] FileA, int ExpenseA) : IAsyncDisposable
    {
        public ValueTask DisposeAsync() => App.DisposeAsync();
    }

    private static int Id(JsonElement e) => e.GetProperty("id").GetInt32();

    private static async Task<World> Build()
    {
        var app = await TestApp.StartAsync();
        var a = await app.OwnerClientAsync();
        (await a.PutAsJsonAsync("/api/branches/1", new { name = "BíMật nhà" })).EnsureSuccessStatusCode();
        (await a.PutAsJsonAsync("/api/settings", new { electricPrice = 3500, waterPrice = 15000 })).EnsureSuccessStatusCode();
        (await a.PutAsJsonAsync("/api/settings/bank", new { bankBin = "970436", accountNo = "0123456789", accountName = "BIMAT" })).EnsureSuccessStatusCode();
        var fee = Id(await a.PostAsJsonAsync("/api/fees", new { name = "BíMật wifi", amount = 50_000 }).Ok(HttpStatusCode.Created));
        var room = await a.AddRoom(Api.Room("BíMật101", tenant: null));
        var tenant = Id(await a.AddTenant(Api.Tenant("BíMật An", "0911222333", IdA, room)));
        var room2 = await a.AddRoom(Api.Room("BíMật102", tenant: "BíMật Bình"));
        var incident = Id(await a.PostAsJsonAsync("/api/incidents", new { roomId = room2, title = "BíMật khóa", reportedOn = Today, cost = 70_000 }).Ok(HttpStatusCode.Created));
        var invoice = Id(await a.Bill(room, Month, 110, 12).Ok(HttpStatusCode.Created));
        var batch = Guid.NewGuid();
        await a.PostAsJsonAsync($"/api/rooms/{room}/payments",
            new { tenantName = "BíMật An", amount = 1000, paidOn = Today, method = "cash", batchId = batch }).Ok(HttpStatusCode.Created);
        var deposit = Id(await a.PutAsJsonAsync($"/api/rooms/{room}/deposit", new { amount = 500_000, receivedOn = Today }).Ok(HttpStatusCode.OK));
        await a.PutAsJsonAsync("/api/readings", new { branchId = 1, month = Next, rows = new[] { new { roomId = room, newElectric = 120, newWater = 13, version = 0, tenantId = tenant } } }).Ok(HttpStatusCode.OK);
        await a.PutAsJsonAsync("/api/power-bill", new { branchId = 1, month = Month, kwh = 9, amount = 9_000 }).Ok(HttpStatusCode.OK);
        var stay = (await a.GetFromJsonAsync<JsonElement>($"/api/tenants/{tenant}/stays"))[0];
        var file = await (await a.GetAsync($"/api/invoices/template?month={Next}")).Content.ReadAsByteArrayAsync();

        await using (var scope = app.Services.CreateAsyncScope())
            await scope.ServiceProvider.GetRequiredService<AppDb>().Users.Where(u => u.Id == 1)
                .ExecuteUpdateAsync(u => u.SetProperty(x => x.Email, AddressOfA));
        var (b, _, branchB) = await app.SecondOwnerAsync();
        var roomB = await b.AddRoom(Api.Room("Phòng B", tenant: null), branchB);
        var tenantB = Id(await b.AddTenant(Api.Tenant("Khách B", roomId: roomB)));
        int expense;
        await using (var scope = app.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDb>();
            db.OwnerId = 1;
            var e = db.Expenses.Add(new Expense { BranchId = 1, Kind = "other", Note = "BíMật chổi", Amount = 7_000, SpentOn = DateOnly.Parse(Today), Repeats = true });
            db.Expenses.Add(new Expense { Kind = "wage", Note = "BíMật lương", Amount = 8_000, SpentOn = DateOnly.Parse(Today) });
            await db.SaveChangesAsync();
            expense = e.Entity.Id;
        }
        return new(app, a, b, branchB, roomB, tenantB, room, room2, tenant, Id(stay), fee, invoice, deposit, incident, batch, file, expense);
    }

    /// <summary>Every row that is A's, or that ties something to a row of A's.</summary>
    private static async Task<string> RowsOfA(TestApp app)
    {
        const string branches = """SELECT "Id" FROM branches WHERE "OwnerId" = 1""";
        const string rooms = $"""SELECT "Id" FROM rooms WHERE "BranchId" IN ({branches})""";
        const string tenants = """SELECT "Id" FROM tenants WHERE "OwnerId" = 1""";
        const string invoices = $"""SELECT "Id" FROM invoices WHERE "RoomId" IN ({rooms})""";
        const string fees = $"""SELECT "Id" FROM fee_items WHERE "BranchId" IN ({branches})""";
        (string Table, string Where)[] tables =
        [
            ("users", "\"Id\" = 1"), ("branches", "\"OwnerId\" = 1"), ("settings", $"\"BranchId\" IN ({branches})"), ("fee_items", $"\"BranchId\" IN ({branches})"),
            ("rooms", $"\"BranchId\" IN ({branches})"), ("tenants", $"\"OwnerId\" = 1 OR \"RoomId\" IN ({rooms})"),
            ("stays", $"\"RoomId\" IN ({rooms}) OR \"TenantId\" IN ({tenants})"), ("room_fees", $"\"RoomId\" IN ({rooms}) OR \"FeeItemId\" IN ({fees})"),
            ("invoices", $"\"RoomId\" IN ({rooms}) OR \"TenantId\" IN ({tenants})"), ("invoice_fees", $"\"InvoiceId\" IN ({invoices})"),
            ("payments", $"\"InvoiceId\" IN ({invoices})"), ("deposits", $"\"RoomId\" IN ({rooms}) OR \"TenantId\" IN ({tenants})"),
            ("incidents", $"\"RoomId\" IN ({rooms})"), ("power_bills", $"\"BranchId\" IN ({branches})"),
            ("expenses", $"\"OwnerId\" = 1 OR \"BranchId\" IN ({branches})"),
            ("readings", $"\"RoomId\" IN ({rooms}) OR \"TenantId\" IN ({tenants})"),
        ];
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        var all = new List<string>();
        foreach (var (table, where) in tables)
        {
            await using var cmd = new NpgsqlCommand($"SELECT coalesce(string_agg(to_jsonb(t)::text, ',' ORDER BY to_jsonb(t)::text), '') FROM {table} t WHERE {where}", conn);
            var rows = (string)(await cmd.ExecuteScalarAsync())!;
            Assert.NotEqual("", rows); // an empty table would prove nothing
            all.Add(table + ":" + rows);
        }
        return string.Join("\n", all);
    }

    /// <summary>Sends as B; the status must be the expected one and nothing of A's may be in the answer.</summary>
    private static async Task<string> Hidden(Task<HttpResponseMessage> call, HttpStatusCode code)
    {
        var r = await call;
        var bytes = await r.Content.ReadAsByteArrayAsync();
        var text = System.Text.Encoding.UTF8.GetString(bytes);
        if (r.Content.Headers.ContentType?.MediaType == "application/json") text = JsonSerializer.Deserialize<JsonElement>(bytes).ToString() is var j ? Decode(j) : text;
        Assert.True(code == r.StatusCode, $"{r.RequestMessage!.Method} {r.RequestMessage.RequestUri}: {r.StatusCode} {text}");
        Assert.All(Secrets, s => Assert.DoesNotContain(s, text));
        return text;
    }

    // Vietnamese letters arrive escaped; a second serialisation writes them out so a name can be searched for.
    private static string Decode(string json) => json.Length == 0 ? json : JsonSerializer.Serialize(JsonSerializer.Deserialize<JsonElement>(json),
        new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });

    private static ByteArrayContent Workbook(byte[] data) => new(data) { Headers = { ContentType = new MediaTypeHeaderValue(Xlsx) } };

    private static object ImportRow(int roomId, int total) =>
        new { roomId, oldElectric = 110, oldWater = 12, newElectric = 120, newWater = 13, total };

    private static Task<HttpResponseMessage> Fresh(HttpClient c, string url, object body)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, url) { Content = JsonContent.Create(body) };
        req.Headers.Add("X-Test-Fresh", "1");
        return c.SendAsync(req);
    }

    /// <summary>One entry for every /api route: B uses whatever of A's the route can name.</summary>
    private static Dictionary<string, Func<World, Task>> Cases()
    {
        const HttpStatusCode ok = HttpStatusCode.OK, bad = HttpStatusCode.BadRequest, missing = HttpStatusCode.NotFound,
            conflict = HttpStatusCode.Conflict, none = HttpStatusCode.NoContent;
        async Task Empty(Task<HttpResponseMessage> call) => Assert.Equal("[]", await Hidden(call, ok));
        var settle = new { damage = 0, settledOn = Today, amount = 500_000, refunded = 500_000, invoiceIds = Array.Empty<int>() };
        return new()
        {
            ["GET /api/auth/status"] = w => Hidden(w.B.GetAsync("/api/auth/status"), ok),
            ["POST /api/auth/setup"] = w => Hidden(w.B.PostAsJsonAsync("/api/auth/setup", new { username = "chutro", password = "matkhau-123" }), conflict),
            ["POST /api/auth/login"] = w => Hidden(w.B.PostAsJsonAsync("/api/auth/login", new { username = "chukhac", password = "matkhau-123" }), none),
            ["POST /api/auth/password"] = w => Hidden(w.B.PostAsJsonAsync("/api/auth/password", new { current = "matkhau-123", next = "matkhau-moi-456" }), none),
            // The new auth calls: from addresses of their own, or they would use up B's ten a minute.
            ["POST /api/auth/register"] = w => Hidden(Fresh(w.B, "/api/auth/register", new { fullName = "B", email = AddressOfA, phone = "0912345678", password = "matkhau-cua-b" }), none),
            ["POST /api/auth/resend"] = w => Hidden(Fresh(w.B, "/api/auth/resend", new { email = AddressOfA }), none),
            ["POST /api/auth/forgot"] = w => Hidden(Fresh(w.B, "/api/auth/forgot", new { email = AddressOfA }), none),
            ["POST /api/auth/confirm"] = w => Hidden(Fresh(w.B, "/api/auth/confirm", new { email = AddressOfA, code = "x", password = "matkhau-cua-b" }), bad),
            ["POST /api/auth/reset"] = w => Hidden(Fresh(w.B, "/api/auth/reset", new { email = AddressOfA, code = "x", password = "matkhau-cua-b" }), bad),
            ["POST /api/auth/email"] = w => Hidden(Fresh(w.B, "/api/auth/email", new { email = AddressOfA, password = "matkhau-moi-456" }), none),
            ["POST /api/auth/email/confirm"] = w => Hidden(Fresh(w.B, "/api/auth/email/confirm", new { code = "x" }), bad),
            ["GET /api/admin/users"] = w => Hidden(w.B.GetAsync("/api/admin/users"), missing),
            ["POST /api/admin/users/{id:int}/approve"] = w => Hidden(w.B.PostAsync("/api/admin/users/1/approve", null), missing),
            ["POST /api/admin/users/{id:int}/lock"] = w => Hidden(w.B.PostAsync("/api/admin/users/1/lock", null), missing),
            ["POST /api/admin/users/{id:int}/unlock"] = w => Hidden(w.B.PostAsync("/api/admin/users/1/unlock", null), missing),
            ["DELETE /api/admin/users/{id:int}"] = w => Hidden(w.B.DeleteAsync("/api/admin/users/1"), missing),
            ["POST /api/auth/logout"] = async w =>
            {
                await Hidden(w.B.PostAsync("/api/auth/logout", null), none);
                Assert.Equal(ok, (await w.A.GetAsync("/api/rooms")).StatusCode); // only B's own devices
            },
            ["GET /api/branches"] = async w => Assert.DoesNotContain("\"Id\":1,", await Hidden(w.B.GetAsync("/api/branches"), ok), StringComparison.OrdinalIgnoreCase),
            ["POST /api/branches"] = w => Hidden(w.B.PostAsJsonAsync("/api/branches", new { name = "BÍ mỜ" }), HttpStatusCode.Created),
            ["PUT /api/branches/order"] = w => Hidden(w.B.PutAsJsonAsync("/api/branches/order", new[] { 1, w.BranchB }), bad),
            ["PUT /api/branches/{id:int}"] = w => Hidden(w.B.PutAsJsonAsync("/api/branches/1", new { name = "của tôi" }), missing),
            ["DELETE /api/branches/{id:int}"] = w => Hidden(w.B.DeleteAsync("/api/branches/1"), missing),
            ["GET /api/rooms"] = async w =>
            {
                await Empty(w.B.GetAsync("/api/rooms?branchId=1"));
                Assert.Contains("Phòng B", await Hidden(w.B.GetAsync("/api/rooms"), ok));
            },
            ["POST /api/rooms"] = async w =>
            {
                await Hidden(w.B.PostAsJsonAsync("/api/rooms?branchId=1", Api.Room("X")), bad);
                await Hidden(w.B.PostAsJsonAsync($"/api/rooms?branchId={w.BranchB}", new { name = "X", floor = 1, monthlyRent = 1, initialElectric = 0, initialWater = 0, isActive = true, fees = new[] { new { feeId = w.FeeA, on = true } } }), bad);
            },
            ["PUT /api/rooms/{id:int}"] = async w =>
            {
                await Hidden(w.B.PutAsJsonAsync($"/api/rooms/{w.RoomA}", Api.Room("của tôi")), missing);
                await Hidden(w.B.PutAsJsonAsync($"/api/rooms/{w.RoomB}", new { name = "Phòng B", floor = 1, monthlyRent = 2_000_000, initialElectric = 100, initialWater = 10, isActive = true, fees = new[] { new { feeId = w.FeeA, on = true, amount = 1 } } }), bad);
            },
            ["PUT /api/rooms/{id:int}/contract"] = w => Hidden(w.B.PutAsJsonAsync($"/api/rooms/{w.RoomA}/contract", new { from = Today, to = "2027-12-01" }), missing),
            ["POST /api/rooms/{id:int}/move-out"] = w => Hidden(w.B.PostAsJsonAsync($"/api/rooms/{w.RoomA}/move-out", new { movedOn = Today }), missing),
            ["DELETE /api/rooms/{id:int}"] = w => Hidden(w.B.DeleteAsync($"/api/rooms/{w.Room2A}"), missing),
            ["GET /api/rooms/{id:int}/history"] = w => Hidden(w.B.GetAsync($"/api/rooms/{w.RoomA}/history"), missing),
            ["PUT /api/stays/{id:int}"] = w => Hidden(w.B.PutAsJsonAsync($"/api/stays/{w.StayA}", new { movedIn = "2020-01-01" }), missing),
            ["GET /api/tenants"] = async w =>
            {
                await Hidden(w.B.GetAsync("/api/tenants"), ok);
                await Hidden(w.B.GetAsync("/api/tenants?branchId=1"), ok);
            },
            ["GET /api/tenants/{id:int}/stays"] = w => Hidden(w.B.GetAsync($"/api/tenants/{w.TenantA}/stays"), missing),
            ["POST /api/tenants"] = w => Hidden(w.B.PostAsJsonAsync("/api/tenants", Api.Tenant("Mới", roomId: w.RoomA)), bad),
            ["PUT /api/tenants/{id:int}"] = async w =>
            {
                await Hidden(w.B.PutAsJsonAsync($"/api/tenants/{w.TenantA}", Api.Tenant("Đổi")), missing);
                await Hidden(w.B.PutAsJsonAsync($"/api/tenants/{w.TenantB}", Api.Tenant("Khách B", roomId: w.RoomA)), bad);
                await Hidden(w.B.PutAsJsonAsync($"/api/tenants/{w.TenantB}", new { name = "Khách B", movedOn = Today, nextMainId = w.TenantA }), bad);
            },
            ["DELETE /api/tenants/{id:int}"] = w => Hidden(w.B.DeleteAsync($"/api/tenants/{w.TenantA}"), missing),
            ["GET /api/settings"] = w => Hidden(w.B.GetAsync("/api/settings?branchId=1"), bad),
            ["PUT /api/settings"] = w => Hidden(w.B.PutAsJsonAsync("/api/settings?branchId=1", new { electricPrice = 1, waterPrice = 1 }), bad),
            ["GET /api/settings/bank"] = w => Hidden(w.B.GetAsync("/api/settings/bank?branchId=1"), bad),
            ["PUT /api/settings/bank"] = async w =>
            {
                await Hidden(w.B.PutAsJsonAsync("/api/settings/bank?branchId=1", new { bankBin = "970436", accountNo = "999999" }), bad);
                await Hidden(w.B.PutAsJsonAsync("/api/settings/bank?branchId=1", new { }), bad);
            },
            ["GET /api/settings/phone"] = w => Hidden(w.B.GetAsync("/api/settings/phone"), missing),
            ["GET /api/fees"] = w => Hidden(w.B.GetAsync("/api/fees?branchId=1"), bad),
            ["POST /api/fees"] = w => Hidden(w.B.PostAsJsonAsync("/api/fees?branchId=1", new { name = "x", amount = 1 }), bad),
            ["PUT /api/fees/{id:int}"] = w => Hidden(w.B.PutAsJsonAsync($"/api/fees/{w.FeeA}", new { name = "x", amount = 1 }), missing),
            ["DELETE /api/fees/{id:int}"] = w => Hidden(w.B.DeleteAsync($"/api/fees/{w.FeeA}"), missing),
            ["GET /api/invoices"] = async w =>
            {
                foreach (var url in new[] { $"/api/invoices?month={Month}", $"/api/invoices?month={Next}&branchId=1" })
                    Assert.Contains("\"invoices\":[]", await Hidden(w.B.GetAsync(url), ok));
            },
            ["POST /api/invoices"] = async w =>
            {
                await Hidden(w.B.Bill(w.RoomA, Next, 200, 20), missing);
                await Hidden(w.B.PostAsJsonAsync("/api/invoices", new { roomId = w.RoomB, month = Next, newElectric = 200, newWater = 20, incidentIds = new[] { w.IncidentA } }), conflict);
            },
            ["PUT /api/invoices/{id:int}"] = w => Hidden(w.B.PutAsJsonAsync($"/api/invoices/{w.InvoiceA}", new { newElectric = 500, newWater = 50 }), missing),
            ["DELETE /api/invoices/{id:int}"] = w => Hidden(w.B.DeleteAsync($"/api/invoices/{w.InvoiceA}"), missing),
            ["POST /api/invoices/{id:int}/sent"] = w => Hidden(w.B.PostAsJsonAsync($"/api/invoices/{w.InvoiceA}/sent", new { sent = true }), missing),
            ["POST /api/invoices/{id:int}/pay"] = w => Hidden(w.B.PostAsync($"/api/invoices/{w.InvoiceA}/pay", null), missing),
            ["POST /api/invoices/{id:int}/unpay"] = w => Hidden(w.B.PostAsync($"/api/invoices/{w.InvoiceA}/unpay", null), missing),
            ["GET /api/invoices/template"] = async w =>
            {
                await Hidden(w.B.GetAsync($"/api/invoices/template?month={Next}&branchId=1"), bad);
                using var wb = new XLWorkbook(new MemoryStream(await w.B.GetByteArrayAsync($"/api/invoices/template?month={Next}")));
                Assert.DoesNotContain(wb.Worksheets.SelectMany(s => s.CellsUsed()), c => c.GetString().Contains("BíMật"));
            },
            ["POST /api/invoices/import/preview"] = async w =>
            {
                await Hidden(w.B.PostAsync($"/api/invoices/import/preview?month={Next}&branchId=1", Workbook(w.FileA)), bad);
                // A's own file, with A's room ids, sent to B's branch: rows of A's are only "not found".
                var text = JsonDocument.Parse(await (await w.B.PostAsync($"/api/invoices/import/preview?month={Next}", Workbook(w.FileA))).Content.ReadAsStringAsync());
                Assert.All(text.RootElement.GetProperty("rows").EnumerateArray(), row =>
                {
                    Assert.Equal("error", row.GetProperty("status").GetString());
                    Assert.Equal(JsonValueKind.Null, row.GetProperty("roomName").ValueKind);
                    Assert.Equal(JsonValueKind.Null, row.GetProperty("tenantName").ValueKind);
                    Assert.Equal(JsonValueKind.Null, row.GetProperty("oldElectric").ValueKind);
                });
            },
            ["POST /api/invoices/import"] = async w =>
            {
                var rows = new { month = Next, rows = new[] { ImportRow(w.RoomA, 1) } };
                await Hidden(w.B.PostAsJsonAsync("/api/invoices/import?branchId=1", rows), bad);
                await Hidden(w.B.PostAsJsonAsync("/api/invoices/import", rows), bad);
            },
            ["PUT /api/readings"] = async w =>
            {
                var rows = new[] { new { roomId = w.RoomA, newElectric = 999, newWater = 99, version = 0, tenantId = w.TenantA } };
                await Hidden(w.B.PutAsJsonAsync("/api/readings", new { branchId = 1, month = Next, rows }), bad);
                Assert.Contains("\"gone\"", await Hidden(w.B.PutAsJsonAsync("/api/readings", new { branchId = w.BranchB, month = Next, rows }), ok));
            },
            ["GET /api/power-bill"] = async w =>
            {
                await Hidden(w.B.GetAsync($"/api/power-bill?branchId=1&month={Month}"), missing);
                Assert.Contains("\"billedAmount\":0", await Hidden(w.B.GetAsync($"/api/power-bill?branchId={w.BranchB}&month={Month}"), ok));
            },
            ["PUT /api/power-bill"] = w => Hidden(w.B.PutAsJsonAsync("/api/power-bill", new { branchId = 1, month = Month, kwh = 1, amount = 1 }), missing),
            ["DELETE /api/power-bill"] = w => Hidden(w.B.DeleteAsync($"/api/power-bill?branchId=1&month={Month}"), missing),
            ["POST /api/expenses"] = async w =>
            {
                await Hidden(w.B.PostAsJsonAsync("/api/expenses", new { branchId = 1, kind = "rent", amount = 1, spentOn = Today, repeats = false }), missing);
                // The form's id belongs to its owner: the same one from B is another expense.
                var batchId = Guid.NewGuid();
                var mine = await w.A.PostAsJsonAsync("/api/expenses", new { kind = "rent", amount = 1, spentOn = Today, batchId }).Ok(HttpStatusCode.Created);
                await w.B.PostAsJsonAsync("/api/expenses", new { kind = "rent", amount = 1, spentOn = Today, batchId }).Ok(HttpStatusCode.Created);
                await w.A.DeleteAsync($"/api/expenses/{Id(mine)}?month={Today[..7]}&version={mine.GetProperty("version")}").Ok(HttpStatusCode.NoContent);
            },
            ["PUT /api/expenses/{id:int}"] = async w =>
            {
                await Hidden(w.B.PutAsJsonAsync($"/api/expenses/{w.ExpenseA}", new { kind = "rent", amount = 1, spentOn = Today, repeats = true, month = Today[..7], version = 1 }), missing);
                // B's own expense cannot be moved into A's branch.
                var own = Id(await w.B.PostAsJsonAsync("/api/expenses", new { branchId = w.BranchB, kind = "rent", amount = 1, spentOn = Today, repeats = false }).Ok(HttpStatusCode.Created));
                await Hidden(w.B.PutAsJsonAsync($"/api/expenses/{own}", new { branchId = 1, kind = "rent", amount = 1, spentOn = Today, repeats = false, month = Today[..7], version = 1 }), missing);
            },
            ["DELETE /api/expenses/{id:int}"] = w => Hidden(w.B.DeleteAsync($"/api/expenses/{w.ExpenseA}?month={Today[..7]}&version=1"), missing),
            ["GET /api/cashflow"] = async w =>
            {
                await Hidden(w.B.GetAsync($"/api/cashflow?month={Month}&branchId=1"), missing);
                Assert.Contains("\"collected\":0", await Hidden(w.B.GetAsync($"/api/cashflow?month={Month}"), ok));
            },
            ["GET /api/debts"] = async w =>
            {
                await Empty(w.B.GetAsync("/api/debts"));
                await Empty(w.B.GetAsync("/api/debts?branchId=1"));
            },
            ["POST /api/rooms/{id:int}/payments"] = async w =>
            {
                await Hidden(w.B.PostAsJsonAsync($"/api/rooms/{w.RoomA}/payments", new { tenantName = "BíMật An", amount = 1, paidOn = Today, method = "cash" }), missing);
                // A's collection id on B's own room is like an unused one.
                await Hidden(w.B.PostAsJsonAsync($"/api/rooms/{w.RoomB}/payments", new { tenantName = "Khách B", amount = 1000, paidOn = Today, method = "cash", batchId = w.BatchA }), bad);
            },
            ["DELETE /api/payments/{batchId:guid}"] = w => Hidden(w.B.DeleteAsync($"/api/payments/{w.BatchA}"), missing),
            ["GET /api/rooms/{id:int}/deposit/debts"] = w => Hidden(w.B.GetAsync($"/api/rooms/{w.RoomA}/deposit/debts"), missing),
            ["GET /api/rooms/{id:int}/deposits"] = w => Hidden(w.B.GetAsync($"/api/rooms/{w.RoomA}/deposits"), missing),
            ["PUT /api/rooms/{id:int}/deposit"] = w => Hidden(w.B.PutAsJsonAsync($"/api/rooms/{w.RoomA}/deposit", new { amount = 1, receivedOn = Today, depositId = w.DepositA }), missing),
            // Without the id it answers as for any room with nothing held.
            ["DELETE /api/rooms/{id:int}/deposit"] = async w =>
            {
                await Hidden(w.B.DeleteAsync($"/api/rooms/{w.RoomA}/deposit?depositId={w.DepositA}"), conflict);
                await Hidden(w.B.DeleteAsync($"/api/rooms/{w.RoomA}/deposit"), missing);
            },
            ["POST /api/rooms/{id:int}/deposit/settle"] = w => Hidden(w.B.PostAsJsonAsync($"/api/rooms/{w.RoomA}/deposit/settle", settle), missing),
            ["POST /api/deposits/{id:int}/reopen"] = w => Hidden(w.B.PostAsync($"/api/deposits/{w.DepositA}/reopen", null), missing),
            ["GET /api/incidents"] = async w =>
            {
                await Empty(w.B.GetAsync("/api/incidents"));
                await Empty(w.B.GetAsync("/api/incidents?branchId=1"));
            },
            ["POST /api/incidents"] = w => Hidden(w.B.PostAsJsonAsync("/api/incidents", new { roomId = w.RoomA, title = "x", reportedOn = Today, cost = 1 }), missing),
            ["PUT /api/incidents/{id:int}"] = w => Hidden(w.B.PutAsJsonAsync($"/api/incidents/{w.IncidentA}", new { title = "x", reportedOn = Today, cost = 1 }), missing),
            ["DELETE /api/incidents/{id:int}"] = w => Hidden(w.B.DeleteAsync($"/api/incidents/{w.IncidentA}"), missing),
            ["GET /api/stats"] = async w =>
            {
                Assert.Contains("\"totalRooms\":0", await Hidden(w.B.GetAsync($"/api/stats?month={Month}&branchId=1"), ok));
                var all = await Hidden(w.B.GetAsync($"/api/stats?month={Month}"), ok);
                Assert.Contains("\"due\":0", all);
                Assert.Contains("\"totalRooms\":1", all);
            },
            ["GET /api/stats/branches"] = async w => Assert.DoesNotContain("\"id\":1,", await Hidden(w.B.GetAsync($"/api/stats/branches?month={Month}"), ok)),
        };
    }

    [Fact]
    public async Task Every_route_hides_another_owners_data()
    {
        await using var w = await Build();
        var routes = w.App.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText!.StartsWith("/api/"))
            .SelectMany(e => e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Select(m => $"{m} {e.RoutePattern.RawText!.TrimEnd('/')}"))
            .ToHashSet();
        var cases = Cases();
        // A new route needs a case here before it can ship.
        Assert.Equal([], routes.Except(cases.Keys).Order());
        Assert.Equal([], cases.Keys.Except(routes).Order());

        var before = await RowsOfA(w.App);
        // Signing out ends B's session, so it goes last.
        foreach (var (route, run) in cases.OrderBy(c => c.Key == "POST /api/auth/logout"))
        {
            await run(w);
            Assert.True(before == await RowsOfA(w.App), $"{route} changed A's data");
        }
    }

    [Fact]
    public async Task Same_id_number_and_branch_name_are_fine_for_two_owners()
    {
        await using var w = await Build();
        await w.B.PutAsJsonAsync($"/api/branches/{w.BranchB}", new { name = "bíMật NHÀ" }).Ok(HttpStatusCode.OK);
        await w.B.PostAsJsonAsync("/api/tenants", Api.Tenant("Người của B", idNumber: IdA)).Ok(HttpStatusCode.Created);
        // Twice within one owner is still refused, and the name given is that owner's own.
        var error = await w.B.PostAsJsonAsync("/api/tenants", Api.Tenant("Người khác", idNumber: IdA)).ErrorOf(HttpStatusCode.Conflict);
        Assert.Contains("Người của B", error);
        Assert.DoesNotContain("BíMật", error);
        Assert.Equal("Đã có chi nhánh tên này.", await w.B.PostAsJsonAsync("/api/branches", new { name = "BÍMẬT nhà" }).ErrorOf(HttpStatusCode.Conflict));
    }

    [Fact]
    public async Task Foreign_ids_in_the_body_or_the_excel_file_change_nothing()
    {
        await using var w = await Build();
        var before = await RowsOfA(w.App);
        var gone = 999_999;
        // Another owner's charge answers exactly as a charge that does not exist, and no row is written.
        object Room(int fee) => new { name = "X", floor = 1, monthlyRent = 1, initialElectric = 0, initialWater = 0, isActive = true, fees = new[] { new { feeId = fee, on = true } } };
        foreach (var send in new Func<int, Task<HttpResponseMessage>>[]
        {
            fee => w.B.PostAsJsonAsync($"/api/rooms?branchId={w.BranchB}", Room(fee)),
            fee => w.B.PutAsJsonAsync($"/api/rooms/{w.RoomB}", Room(fee)),
        })
            Assert.Equal(await send(gone).ErrorOf(HttpStatusCode.BadRequest), await send(w.FeeA).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(1, (await w.B.GetFromJsonAsync<JsonElement>("/api/rooms")).GetArrayLength());
        Assert.Equal(before, await RowsOfA(w.App));

        // B's own file with one row switched to A's room id.
        using var wb = new XLWorkbook(new MemoryStream(await w.B.GetByteArrayAsync($"/api/invoices/template?month={Next}")));
        var sheet = wb.Worksheet("Hóa đơn");
        sheet.Cell(3, 14).Value = w.RoomA;
        sheet.Cell(3, 4).Value = 500;
        sheet.Cell(3, 6).Value = 50;
        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        var preview = await Hidden(w.B.PostAsync($"/api/invoices/import/preview?month={Next}", Workbook(ms.ToArray())), HttpStatusCode.OK);
        Assert.Contains($"Không tìm thấy phòng (mã {w.RoomA}).", preview);
        Assert.Equal(before, await RowsOfA(w.App));
    }

    [Theory]
    [InlineData("locked")]
    [InlineData("pending")]
    [InlineData("unconfirmed")]
    public async Task An_account_that_is_not_active_is_signed_out_on_its_next_request(string status)
    {
        await using var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        var (b, id, _) = await app.SecondOwnerAsync();
        await using (var scope = app.Services.CreateAsyncScope())
            await scope.ServiceProvider.GetRequiredService<AppDb>().Users.Where(u => u.Id == id)
                .ExecuteUpdateAsync(s => s.SetProperty(u => u.Status, status));
        Assert.Equal(HttpStatusCode.Unauthorized, (await b.GetAsync("/api/rooms")).StatusCode);
    }

    [Fact]
    public async Task A_context_nobody_set_sees_nothing()
    {
        await using var w = await Build();
        await using var scope = w.App.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        Assert.Equal(0, await db.Branches.CountAsync() + await db.Tenants.CountAsync() + await db.Rooms.CountAsync() + await db.Settings.CountAsync()
            + await db.FeeItems.CountAsync() + await db.Set<RoomFee>().CountAsync() + await db.Stays.CountAsync() + await db.Invoices.CountAsync()
            + await db.Set<InvoiceFee>().CountAsync() + await db.Payments.CountAsync() + await db.Deposits.CountAsync()
            + await db.Incidents.CountAsync() + await db.Readings.CountAsync() + await db.PowerBills.CountAsync()
            + await db.Expenses.CountAsync());
        // Every table but users and the mail ones has a filter: a new one must not be forgotten.
        Assert.Equal(["CodeGuess", "MailCode", "MailLog", "ReadingFee", "User"], db.Model.GetEntityTypes().Where(t => t.GetDeclaredQueryFilters().Count == 0).Select(t => t.ClrType.Name).Order());
    }

    private static async Task<T> Scalar<T>(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        return (T)(await cmd.ExecuteScalarAsync())!;
    }

    private const string OldData = """
        INSERT INTO rooms ("BranchId", "Name", "Floor", "MonthlyRent", "InitialElectric", "InitialWater", "IsActive")
        VALUES (1, 'Cũ', 1, 1000, 0, 0, true);
        INSERT INTO tenants ("Name", "IdNumber", "RoomId", "IsMain") SELECT 'Người cũ', '001099000009', "Id", true FROM rooms;
        """;

    private const string Owned = """
        SELECT (SELECT count(*) FROM branches WHERE "OwnerId" = 1) * 10 + (SELECT count(*) FROM tenants WHERE "OwnerId" = 1)
        """;

    [Theory]
    [InlineData(true)]
    [InlineData(false)] // setup never run, or the account deleted to reset the password
    public async Task The_old_data_belongs_to_the_first_account(bool accountExists)
    {
        await using var app = await TestApp.StartAsync();
        await using (var db = new AppDb(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options))
        {
            var migrator = db.GetService<IMigrator>();
            await migrator.MigrateAsync("InvoiceRounding");
            await db.Database.ExecuteSqlRawAsync(OldData);
            if (accountExists)
                await db.Database.ExecuteSqlRawAsync("""INSERT INTO users ("Id", "Username", "PasswordHash", "SecurityStamp") VALUES (1, 'chutro', '', 'a')""");
        }

        var client = app.CreateClient(); // starting the app runs the new migration
        if (accountExists)
        {
            Assert.Equal(11L, await Scalar<long>(app, Owned));
            Assert.True(await Scalar<bool>(app, """SELECT "IsAdmin" AND "Status" = 'active' AND "CreatedAt" > '2026-01-01' FROM users WHERE "Id" = 1"""));
        }
        else
        {
            Assert.Equal(0L, await Scalar<long>(app, Owned));
            await client.PostAsJsonAsync("/api/auth/setup", new { username = "chutro", password = "matkhau-123" }).Ok(HttpStatusCode.NoContent);
            Assert.Equal(11L, await Scalar<long>(app, Owned));
            Assert.Contains("Người cũ", Decode(await client.GetStringAsync("/api/tenants")));
            Assert.True(await Scalar<bool>(app, """SELECT "IsAdmin" AND "Status" = 'active' FROM users WHERE "Id" = 1"""));
        }
        // Numbering of new accounts starts after the first one's.
        var (_, id, _) = await app.SecondOwnerAsync("moi");
        Assert.Equal(2, id);

        await using var check = new AppDb(new DbContextOptionsBuilder<AppDb>().UseNpgsql(app.ConnectionString).Options);
        var down = check.GetService<IMigrator>();
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => down.MigrateAsync("InvoiceRounding"));
        Assert.Contains("Không thể hạ cấp khi có nhiều tài khoản", ex.ToString());
        await check.Database.ExecuteSqlRawAsync("""
            DELETE FROM settings WHERE "BranchId" <> 1; DELETE FROM branches WHERE "Id" <> 1; DELETE FROM users WHERE "Id" <> 1;
            """);
        await down.MigrateAsync("InvoiceRounding");
        Assert.Equal(1L, await Scalar<long>(app, "SELECT count(*) FROM tenants"));
        await down.MigrateAsync();
    }
}
