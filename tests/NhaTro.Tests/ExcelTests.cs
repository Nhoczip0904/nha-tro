using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using ClosedXML.Excel;
using NhaTro.Features;
using Npgsql;

namespace NhaTro.Tests;

public class ExcelTests(Xunit.Abstractions.ITestOutputHelper output)
{
    private const string Xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private const int ColName = 1, ColTenant = 2, ColOldE = 3, ColNewE = 4, ColOldW = 5, ColNewW = 6, ColFees = 7, ColFee1 = 8, ColRoomId = 14;

    private static async Task<HttpClient> Prices(TestApp app, long e = 3_500, long w = 15_000, long fee = 100_000)
    {
        var c = await app.OwnerClientAsync();
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = e, waterPrice = w }).Ok(HttpStatusCode.OK);
        if (fee > 0) await c.PostAsJsonAsync("/api/fees", new { name = "Phí dịch vụ", amount = fee }).Ok(HttpStatusCode.Created);
        return c;
    }

    private static async Task<byte[]> Download(HttpClient c, string month = "2026-12")
    {
        var r = await c.GetAsync($"/api/invoices/template?month={month}");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await r.Content.ReadAsByteArrayAsync();
    }

    private static XLWorkbook Open(byte[] bytes) => new(new MemoryStream(bytes));

    private static byte[] Save(XLWorkbook wb)
    {
        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    private static IXLWorksheet Sheet(XLWorkbook wb) => wb.Worksheet("Hóa đơn");

    private static int RowOf(IXLWorksheet ws, string room) =>
        ws.RowsUsed().First(r => r.RowNumber() >= 3 && r.Cell(ColName).GetString() == room).RowNumber();

    private static void Fill(IXLWorksheet ws, string room, int? e, int? w)
    {
        var r = RowOf(ws, room);
        if (e is not null) ws.Cell(r, ColNewE).Value = e.Value;
        if (w is not null) ws.Cell(r, ColNewW).Value = w.Value;
    }

    private static void Extra(IXLWorksheet ws, string room, int n, string? name, long? amount)
    {
        var r = RowOf(ws, room);
        if (name is not null) ws.Cell(r, ColFee1 + 2 * (n - 1)).Value = name;
        if (amount is not null) ws.Cell(r, ColFee1 + 2 * (n - 1) + 1).Value = amount.Value;
    }

    private static Task<HttpResponseMessage> PostFile(HttpClient c, string url, byte[] bytes, string? contentType = Xlsx)
    {
        var content = new ByteArrayContent(bytes);
        if (contentType is not null) content.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        return c.PostAsync(url, content);
    }

    private static Task<HttpResponseMessage> PreviewRaw(HttpClient c, byte[] bytes, string month = "2026-12") =>
        PostFile(c, $"/api/invoices/import/preview?month={month}", bytes);

    private static Task<JsonElement> Preview(HttpClient c, byte[] bytes, string month = "2026-12") =>
        PreviewRaw(c, bytes, month).Ok(HttpStatusCode.OK);

    private static JsonElement RowOfName(JsonElement preview, string room) =>
        preview.GetProperty("rows").EnumerateArray().First(r => r.GetProperty("roomName").GetString() == room);

    private static object ImportBody(JsonElement preview, string month = "2026-12") => new
    {
        month,
        rows = preview.GetProperty("rows").EnumerateArray().Where(r => r.GetProperty("status").GetString() == "ok").Select(r => new
        {
            roomId = r.GetProperty("roomId").GetInt32(),
            oldElectric = r.GetProperty("oldElectric").GetInt32(),
            oldWater = r.GetProperty("oldWater").GetInt32(),
            newElectric = r.GetProperty("newElectric").GetInt32(),
            newWater = r.GetProperty("newWater").GetInt32(),
            fees = r.GetProperty("fees").EnumerateArray().Select(f => new { name = f.GetProperty("name").GetString(), amount = f.GetProperty("amount").GetInt64() }).ToArray(),
            total = r.GetProperty("total").GetInt64(),
        }).ToArray(),
    };

    private static async Task<List<(string Room, long Total)>> Totals(HttpClient c, string month = "2026-12") =>
        (await c.GetAsync($"/api/invoices?month={month}").Ok(HttpStatusCode.OK)).GetProperty("invoices").EnumerateArray()
            .Select(i => (i.GetProperty("roomName").GetString()!, i.GetProperty("total").GetInt64())).OrderBy(t => t.Item1).ToList();

    /// <summary>Rewrites one cell's XML inside the saved file, to build what Excel would store (formula results, errors).</summary>
    private static byte[] PatchCell(byte[] file, string cell, Func<string, string> patch)
    {
        using var input = new MemoryStream();
        input.Write(file);
        using var zip = new ZipArchive(input, ZipArchiveMode.Update);
        var entry = zip.Entries.First(e => e.FullName.StartsWith("xl/worksheets/sheet") && Regex.IsMatch(ReadAll(e), $"<x:c r=\"{cell}\""));
        var xml = ReadAll(entry);
        var m = Regex.Match(xml, $"<x:c r=\"{cell}\"[^>]*?(/>|>.*?</x:c>)");
        var patched = xml.Replace(m.Value, patch(m.Value));
        var name = entry.FullName;
        entry.Delete();
        using (var w = new StreamWriter(zip.CreateEntry(name).Open(), new UTF8Encoding(false))) w.Write(patched);
        zip.Dispose();
        return input.ToArray();
    }

    private static string ReadAll(ZipArchiveEntry e)
    {
        using var r = new StreamReader(e.Open());
        return r.ReadToEnd();
    }

    // ---- template ----

    [Fact]
    public async Task Template_has_the_agreed_layout_and_leaks_no_phone_or_id_number()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var b = await c.AddRoom(Api.Room("B1", rent: 2_000_000, tenant: "Bình", phone: "0912345678"));
        await c.AddRoom(Api.Room("A1", tenant: "An", phone: "0987654321"));
        await c.AddRoom(Api.Room("C1", tenant: null)); // nobody lives there: not on the sheet
        var tenant = (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK)).EnumerateArray().First(t => t.GetProperty("name").GetString() == "Bình");
        await c.PutAsJsonAsync($"/api/tenants/{tenant.GetProperty("id").GetInt32()}", Api.Tenant("Bình", "0912345678", "079123456789", b, true)).Ok(HttpStatusCode.OK);

        var r = await c.GetAsync("/api/invoices/template?month=2026-12");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(Xlsx, r.Content.Headers.ContentType!.MediaType);
        Assert.Equal("hoa-don-2026-12-cn1.xlsx", r.Content.Headers.ContentDisposition!.FileNameStar ?? r.Content.Headers.ContentDisposition.FileName);
        var bytes = await r.Content.ReadAsByteArrayAsync();

        using var wb = Open(bytes);
        var ws = Sheet(wb);
        Assert.Equal("Hóa đơn tháng 12/2026. Điền các ô màu vàng rồi nhập lại trên web. Chỉ khoản sửa chữa chắc chắn được tự cộng (đừng ghi lại ở Phát sinh). Khoản chưa chắc hiện ở bảng xem trước: muốn tính thì lập hóa đơn phòng đó trên web và tích chọn.", ws.Cell(1, 1).GetString());
        var headers = new[] { "Phòng", "Người thuê", "Điện cũ", "Điện mới", "Nước cũ", "Nước mới", "Phí hằng tháng",
            "Phát sinh 1", "Số tiền 1", "Phát sinh 2", "Số tiền 2", "Phát sinh 3", "Số tiền 3" };
        for (var i = 0; i < headers.Length; i++) Assert.Equal(headers[i], ws.Cell(2, i + 1).GetString());
        Assert.Equal(["A1", "B1"], new[] { ws.Cell(3, 1).GetString(), ws.Cell(4, 1).GetString() }); // sorted as on the page
        Assert.Equal("", ws.Cell(5, 1).GetString());
        Assert.Equal("Bình", ws.Cell(4, ColTenant).GetString());
        Assert.Equal(100, ws.Cell(3, ColOldE).GetValue<int>());
        Assert.Equal(10, ws.Cell(3, ColOldW).GetValue<int>());
        Assert.Equal(100_000, ws.Cell(3, ColFees).GetValue<long>());
        Assert.True(ws.Column(ColRoomId).IsHidden);
        Assert.Equal(XLWorksheetVisibility.VeryHidden, wb.Worksheets.First(s => s.Name != "Hóa đơn").Visibility);
        Assert.True(ws.IsProtected);
        Assert.False(ws.Cell(3, ColNewE).Style.Protection.Locked);
        Assert.False(ws.Cell(3, ColFee1).Style.Protection.Locked);
        Assert.True(ws.Cell(3, ColOldE).Style.Protection.Locked);
        Assert.True(ws.Cell(3, ColName).Style.Protection.Locked);
        Assert.NotEqual(ws.Cell(3, ColNewE).Style.Fill.BackgroundColor, ws.Cell(3, ColOldE).Style.Fill.BackgroundColor);
        Assert.Equal(2, ws.SheetView.SplitRow);
        Assert.Equal(XLPageOrientation.Landscape, ws.PageSetup.PageOrientation);
        Assert.Equal(1, ws.PageSetup.PagesWide);
        Assert.True(ws.DataValidations.Any());

        // No phone and no ID number anywhere in the package.
        using var zip = new ZipArchive(new MemoryStream(bytes));
        foreach (var e in zip.Entries)
        {
            var text = ReadAll(e);
            Assert.DoesNotContain("0912345678", text);
            Assert.DoesNotContain("0987654321", text);
            Assert.DoesNotContain("079123456789", text);
        }
    }

    [Fact]
    public async Task Template_without_pending_rooms_is_409_and_bad_input_is_400()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom(Api.Room(tenant: null));
        Assert.Equal("Tháng này không có phòng nào cần lập hóa đơn.", await c.GetAsync("/api/invoices/template?month=2026-12").ErrorOf(HttpStatusCode.Conflict));
        await c.GetAsync("/api/invoices/template?month=nope").ErrorOf(HttpStatusCode.BadRequest);
        await c.GetAsync("/api/invoices/template").ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Names_starting_with_formula_characters_are_written_as_text()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var names = new[] { "=1+1", "+cmd", "-2", "@SUM(A1)" };
        foreach (var (n, i) in names.Select((n, i) => (n, i))) await c.AddRoom(Api.Room($"=R{i}", tenant: n));
        using var wb = Open(await Download(c));
        var ws = Sheet(wb);
        for (var r = 3; r < 3 + names.Length; r++)
        {
            Assert.False(ws.Cell(r, ColName).HasFormula);
            Assert.False(ws.Cell(r, ColTenant).HasFormula);
            Assert.Equal(XLDataType.Text, ws.Cell(r, ColTenant).DataType);
            Assert.Equal(XLDataType.Text, ws.Cell(r, ColName).DataType);
        }
        Assert.Equal(names.OrderBy(_ => 0).ToHashSet(), Enumerable.Range(3, names.Length).Select(r => ws.Cell(r, ColTenant).GetString()).ToHashSet());
        // No cell of the package is stored as a formula.
        await using var ms = new MemoryStream();
        wb.SaveAs(ms);
        using var zip = new ZipArchive(new MemoryStream(ms.ToArray()));
        Assert.DoesNotContain(zip.Entries.Where(e => e.FullName.StartsWith("xl/worksheets/")), e => Regex.IsMatch(ReadAll(e), "<(x:)?f[ >/]"));
    }

    // ---- part-month rooms ----

    [Fact]
    public async Task Template_and_preview_show_the_prorated_rent_and_fees_with_a_days_note_and_import_matches()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var closed = await c.AddRoom(Api.Room("A1", rent: 2_000_000, tenant: "An", e: 100, w: 10));
        await c.AddRoom(Api.Room("B1", rent: 2_000_000, tenant: "Bình", e: 100, w: 10));
        await InvoicePeriodTests.InsertClosing(app, closed, "2026-12-15", Billing.Prorate(2_000_000, 15, 31), 130, 15);

        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            var (a, b) = (RowOf(ws, "A1"), RowOf(ws, "B1"));
            Assert.Equal(Billing.Prorate(2_000_000, 16, 31), ws.Cell(a, 15).GetValue<long>());
            Assert.Equal(Billing.Prorate(100_000, 16, 31), ws.Cell(a, ColFees).GetValue<long>());
            Assert.Equal("16/31 ngày", ws.Cell(a, 16).GetString());
            Assert.Equal(2_000_000, ws.Cell(b, 15).GetValue<long>());
            Assert.Equal(100_000, ws.Cell(b, ColFees).GetValue<long>());
            Assert.Equal("", ws.Cell(b, 16).GetString());
            Fill(ws, "A1", 150, 17);
            Fill(ws, "B1", 150, 17);
            file = Save(wb);
        }
        var preview = await Preview(c, file);
        var pa = RowOfName(preview, "A1");
        Assert.Equal(Billing.Prorate(2_000_000, 16, 31), pa.GetProperty("rent").GetInt64());
        Assert.Equal(Billing.Prorate(100_000, 16, 31), pa.GetProperty("monthlyFees").GetInt64());
        Assert.Equal("16/31 ngày", pa.GetProperty("note").GetString());
        Assert.Equal(16, pa.GetProperty("days").GetInt32());
        Assert.Equal(30, pa.GetProperty("previous").GetProperty("electric").GetInt32());
        Assert.Equal(15, pa.GetProperty("previous").GetProperty("days").GetInt32());
        var pb = RowOfName(preview, "B1");
        Assert.Equal(2_000_000, pb.GetProperty("rent").GetInt64());
        Assert.Equal(100_000, pb.GetProperty("monthlyFees").GetInt64());
        Assert.Equal(JsonValueKind.Null, pb.GetProperty("note").ValueKind);
        Assert.Equal(JsonValueKind.Null, pb.GetProperty("previous").ValueKind);

        await c.PostAsJsonAsync("/api/invoices/import", ImportBody(preview)).Ok(HttpStatusCode.Created);
        var made = (await Totals(c)).GroupBy(t => t.Room).ToDictionary(g => g.Key, g => g.Last().Total); // A1 has the closing one first
        Assert.Equal(pa.GetProperty("total").GetInt64(), made["A1"]);
        Assert.Equal(pb.GetProperty("total").GetInt64(), made["B1"]);
    }

    [Fact]
    public async Task A_monthly_fee_that_prorates_to_zero_is_dropped_in_the_preview_sum_and_the_invoice()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 1);
        var room = await c.AddRoom(Api.Room("A1", rent: 2_000_000, tenant: "An", e: 100, w: 10));
        await InvoicePeriodTests.InsertClosing(app, room, "2026-12-30", Billing.Prorate(2_000_000, 30, 31), 130, 15);
        Assert.Equal(0, Billing.Prorate(1, 1, 31));

        var file = await Download(c);
        using (var wb = Open(file)) { var ws = Sheet(wb); Assert.Equal(0, ws.Cell(RowOf(ws, "A1"), ColFees).GetValue<long>()); Fill(ws, "A1", 150, 17); file = Save(wb); }
        var preview = await Preview(c, file);
        var row = RowOfName(preview, "A1");
        Assert.Equal(0, row.GetProperty("monthlyFees").GetInt64());
        await c.PostAsJsonAsync("/api/invoices/import", ImportBody(preview)).Ok(HttpStatusCode.Created);
        var inv = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices").EnumerateArray().Last();
        Assert.Equal(0, inv.GetProperty("fees").GetArrayLength());
        Assert.Equal(row.GetProperty("total").GetInt64(), inv.GetProperty("total").GetInt64());
    }

    // ---- round trip ----

    [Fact]
    public async Task Round_trip_gives_the_same_totals_as_creating_one_by_one()
    {
        await using var app = await TestApp.StartAsync();
        await using var app2 = await TestApp.StartAsync();
        var bulk = await Prices(app);
        var single = await Prices(app2);
        foreach (var c in new[] { bulk, single })
        {
            await c.AddRoom(Api.Room("P101", rent: 2_000_000, tenant: "An", e: 100, w: 10));
            await c.AddRoom(Api.Room("P102", rent: 2_500_000, tenant: "Bình", e: 0, w: 0));
            await c.AddRoom(Api.Room("P103", rent: 1_800_000, tenant: "Chi", e: 5_000, w: 300));
        }
        var file = await Download(bulk);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            Fill(ws, "P101", 130, 15);
            Extra(ws, "P101", 1, "Sửa vòi", 150_000);
            Extra(ws, "P101", 3, "Rác", 20_000);
            Fill(ws, "P102", 480, 33);
            Fill(ws, "P103", 5_000, 300); // no use
            file = Save(wb);
        }
        var preview = await Preview(bulk, file);
        Assert.Equal("2026-12", preview.GetProperty("month").GetString());
        Assert.All(preview.GetProperty("rows").EnumerateArray(), r => Assert.Equal("ok", r.GetProperty("status").GetString()));
        var p101 = RowOfName(preview, "P101");
        Assert.Equal("An", p101.GetProperty("tenantName").GetString());
        Assert.Equal(2_000_000, p101.GetProperty("rent").GetInt64());
        Assert.Equal(100_000, p101.GetProperty("monthlyFees").GetInt64());
        Assert.Equal(2, p101.GetProperty("fees").GetArrayLength());
        Assert.Equal(["P101", "P102", "P103"], preview.GetProperty("rows").EnumerateArray().Select(r => r.GetProperty("roomName").GetString()));

        var done = await bulk.PostAsJsonAsync("/api/invoices/import", ImportBody(preview)).Ok(HttpStatusCode.Created);
        Assert.Equal(3, done.GetProperty("count").GetInt32());

        var ids = new Dictionary<string, int>();
        foreach (var r in (await single.GetAsync("/api/rooms").Ok(HttpStatusCode.OK)).EnumerateArray())
            ids[r.GetProperty("name").GetString()!] = r.GetProperty("id").GetInt32();
        var send = async (string room, int e, int w, object? fees) =>
            await single.PostAsJsonAsync("/api/invoices", new { roomId = ids[room], month = "2026-12", newElectric = e, newWater = w, fees }).Ok(HttpStatusCode.Created);
        await send("P101", 130, 15, new[] { new { name = "Sửa vòi", amount = 150_000 }, new { name = "Rác", amount = 20_000 } });
        await send("P102", 480, 33, null);
        await send("P103", 5_000, 300, null);

        var a = await Totals(bulk);
        var b = await Totals(single);
        Assert.Equal(b, a);
        Assert.Equal(a.Sum(t => t.Total), done.GetProperty("total").GetInt64());
        // Prices and monthly fees are copied like in single creation.
        var inv = (await bulk.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal(3_500, inv.GetProperty("electricPrice").GetInt64());
        Assert.Equal(3, inv.GetProperty("fees").GetArrayLength());
        Assert.Equal(100, inv.GetProperty("oldElectric").GetInt32());
    }

    [Fact]
    public async Task Reordered_rows_and_renamed_rooms_still_import_right()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        var a = await c.AddRoom(Api.Room("A1", tenant: "An"));
        await c.AddRoom(Api.Room("B1", tenant: "Bình", e: 0, w: 0));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            Fill(ws, "A1", 110, 11);
            Fill(ws, "B1", 50, 5);
            // Swap the two data rows by moving values (the room id column travels with its row).
            var tmp = Enumerable.Range(1, ColRoomId).Select(i => ws.Cell(3, i).Value).ToArray();
            for (var i = 1; i <= ColRoomId; i++) { ws.Cell(3, i).Value = ws.Cell(4, i).Value; ws.Cell(4, i).Value = tmp[i - 1]; }
            file = Save(wb);
        }
        await c.PutAsJsonAsync($"/api/rooms/{a}", Api.Room("A1-moi", tenant: null, e: 100, w: 10)).Ok(HttpStatusCode.OK);
        var preview = await Preview(c, file);
        var rows = preview.GetProperty("rows").EnumerateArray().ToList();
        Assert.All(rows, r => Assert.Equal("ok", r.GetProperty("status").GetString()));
        Assert.Equal("B1", rows[0].GetProperty("roomName").GetString()); // file order
        Assert.Contains(rows, r => r.GetProperty("roomName").GetString() == "A1-moi" && r.GetProperty("newElectric").GetInt32() == 110); // name from the database
        await c.PostAsJsonAsync("/api/invoices/import", ImportBody(preview)).Ok(HttpStatusCode.Created);
        var totals = await Totals(c);
        Assert.Equal(["A1-moi", "B1"], totals.Select(t => t.Room));
    }

    // ---- preview rules ----

    private static async Task<(HttpClient C, byte[] File, TestApp App)> Rules()
    {
        var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        for (var i = 1; i <= 12; i++) await c.AddRoom(Api.Room($"R{i:00}", e: 2_310, w: 10));
        return (c, await Download(c), app);
    }

    [Fact]
    public async Task Preview_reports_each_rule_in_vietnamese_and_keeps_good_rows()
    {
        var (c, file, app) = await Rules();
        await using var appScope = app;
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            Fill(ws, "R01", 2_400, 12); // fine
            Fill(ws, "R02", 2_130, 12); // electric down
            Fill(ws, "R03", 2_400, 9); // water down
            Fill(ws, "R04", 2_400, null); // only electric
            Fill(ws, "R05", null, 20); // only water
            // R06 untouched: skipped
            ws.Cell(RowOf(ws, "R07"), ColNewE).Value = 2_400.5; // not whole
            Fill(ws, "R07", null, 11);
            Fill(ws, "R08", 2_400, 12);
            Extra(ws, "R08", 1, "Sửa vòi", null); // name without amount
            Fill(ws, "R09", 2_400, 12);
            Extra(ws, "R09", 2, null, 5_000); // amount without name
            Fill(ws, "R10", 2_400, 12);
            Extra(ws, "R10", 1, "Rác", 50); // under 1,000
            Fill(ws, "R11", 2_400, 12);
            Extra(ws, "R11", 3, new string('x', 101), 5_000);
            Fill(ws, "R12", 100_000_000, 12);
            file = Save(wb);
        }
        var p = await Preview(c, file);
        string St(string r) => RowOfName(p, r).GetProperty("status").GetString()!;
        string Er(string r) => RowOfName(p, r).GetProperty("error").GetString()!;
        Assert.Equal("ok", St("R01"));
        Assert.Equal(JsonValueKind.Null, RowOfName(p, "R01").GetProperty("error").ValueKind);
        Assert.Equal(90 * 3_500 + 2 * 15_000 + 2_000_000, RowOfName(p, "R01").GetProperty("total").GetInt64());
        Assert.Equal("error", St("R02"));
        Assert.Equal("Điện mới 2.130 nhỏ hơn điện cũ 2.310.", Er("R02"));
        Assert.Equal("Nước mới 9 nhỏ hơn nước cũ 10.", Er("R03"));
        Assert.Equal("error", St("R04"));
        Assert.Contains("nước mới", Er("R04"), StringComparison.OrdinalIgnoreCase);
        Assert.Equal("error", St("R05"));
        Assert.Contains("điện mới", Er("R05"), StringComparison.OrdinalIgnoreCase);
        Assert.Equal("skipped", St("R06"));
        Assert.Equal("error", St("R07"));
        Assert.Contains("Điện mới", Er("R07"));
        Assert.Equal("error", St("R08"));
        Assert.Contains("thiếu số tiền", Er("R08"));
        Assert.Equal("error", St("R09"));
        Assert.Contains("thiếu tên", Er("R09"));
        Assert.Equal("error", St("R10"));
        Assert.Contains("1.000", Er("R10"));
        Assert.Equal("error", St("R11"));
        Assert.Contains("100", Er("R11"));
        Assert.Equal("error", St("R12"));
        Assert.Contains("99.999.999", Er("R12"));
        Assert.Equal(12, p.GetProperty("rows").GetArrayLength());
    }

    [Fact]
    public async Task All_problems_of_a_row_are_joined_in_one_text()
    {
        var (c, file, app) = await Rules();
        await using var appScope = app;
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            Fill(ws, "R01", 2_130, 9);
            file = Save(wb);
        }
        var er = RowOfName(await Preview(c, file), "R01").GetProperty("error").GetString()!;
        Assert.Contains("Điện mới 2.130 nhỏ hơn điện cũ 2.310.", er);
        Assert.Contains("Nước mới 9 nhỏ hơn nước cũ 10.", er);
    }

    [Theory]
    [InlineData("46.500", 46_500, true)]
    [InlineData("46 500", 46_500, true)]
    [InlineData("46 500", 46_500, true)]
    [InlineData("1,000", 1_000, true)]
    [InlineData(" 3.000 ", 3_000, true)]
    [InlineData("2400", 2_400, true)]
    [InlineData("46\u202F500", 46_500, true)]
    [InlineData("0.500", 0, false)]
    [InlineData("01.000", 0, false)]
    [InlineData("１２３", 0, false)] // full-width digits
    [InlineData("1\n000", 0, false)]
    [InlineData("1.000\n", 1_000, true)] // trailing line break is trimmed like any space
    [InlineData("1.5", 0, false)]
    [InlineData("46.50", 0, false)]
    [InlineData("1.000,5", 0, false)]
    [InlineData("1.000.00", 0, false)]
    [InlineData("1,000.000", 0, false)]
    [InlineData("12abc", 0, false)]
    [InlineData("-5", 0, false)]
    [InlineData("1e3", 0, false)]
    public async Task Numbers_stored_as_text_need_proper_thousands_grouping(string text, long expected, bool ok)
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        await c.AddRoom(Api.Room("R1", e: 0, w: 0));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            ws.Cell(3, ColNewE).Style.NumberFormat.Format = "@";
            ws.Cell(3, ColNewE).SetValue(text);
            Assert.Equal(XLDataType.Text, ws.Cell(3, ColNewE).DataType);
            ws.Cell(3, ColNewW).Value = 0;
            file = Save(wb);
        }
        var row = RowOfName(await Preview(c, file), "R1");
        if (ok) { Assert.Equal("ok", row.GetProperty("status").GetString()); Assert.Equal(expected, row.GetProperty("newElectric").GetInt64()); }
        else { Assert.Equal("error", row.GetProperty("status").GetString()); Assert.Contains("Điện mới", row.GetProperty("error").GetString()); }
    }

    [Fact]
    public async Task Formulas_use_their_stored_result_and_error_values_are_errors()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        await c.AddRoom(Api.Room("R1", e: 0, w: 0));
        await c.AddRoom(Api.Room("R2", e: 0, w: 0));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            Fill(ws, "R1", 5, 5);
            Fill(ws, "R2", 5, 5);
            file = Save(wb);
        }
        file = PatchCell(file, "D3", x => x.Replace("<x:v>5</x:v>", "<x:f>2+3</x:f><x:v>7</x:v>"));
        file = PatchCell(file, "F3", x => x.Replace("<x:v>5</x:v>", "<x:f>2+3</x:f><x:v>8</x:v>"));
        file = PatchCell(file, "D4", x => x.Replace("<x:c r=\"D4\"", "<x:c r=\"D4\" t=\"e\"").Replace("<x:v>5</x:v>", "<x:v>#DIV/0!</x:v>"));
        var p = await Preview(c, file);
        var r1 = RowOfName(p, "R1");
        Assert.Equal("ok", r1.GetProperty("status").GetString());
        Assert.Equal(7, r1.GetProperty("newElectric").GetInt32());
        Assert.Equal(8, r1.GetProperty("newWater").GetInt32());
        var r2 = RowOfName(p, "R2");
        Assert.Equal("error", r2.GetProperty("status").GetString());
        Assert.Contains("Điện mới", r2.GetProperty("error").GetString());
    }

    [Fact]
    public async Task Room_level_rules_old_readings_duplicates_unknown_and_stale_rooms()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        var ids = new Dictionary<string, int>();
        foreach (var n in new[] { "R1", "R2", "R3", "R4", "R5", "R6" }) ids[n] = await c.AddRoom(Api.Room(n, e: 100, w: 10));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            foreach (var n in ids.Keys) Fill(ws, n, 200, 20);
            var r5Row = RowOf(ws, "R5");
            ws.Cell(RowOf(ws, "R2"), ColOldE).Value = 50; // edited old reading: stale
            ws.Cell(r5Row, ColName).Value = "đổi tên trong file"; // edited locked cell: ignored
            ws.Cell(r5Row, ColTenant).Value = "khác";
            ws.Cell(r5Row, ColFees).Value = 999;
            // Duplicate: copy R1's row to a new row at the end.
            var r1 = RowOf(ws, "R1");
            var last = ws.LastRowUsed()!.RowNumber() + 1;
            for (var i = 1; i <= ColRoomId; i++) ws.Cell(last, i).Value = ws.Cell(r1, i).Value;
            // Unknown room and an entirely empty row.
            ws.Cell(last + 1, ColRoomId).Value = 99_999;
            ws.Cell(last + 1, ColNewE).Value = 5;
            ws.Cell(last + 1, ColNewW).Value = 5;
            file = Save(wb);
        }
        await c.Bill(ids["R3"], "2026-12", 150, 15).Ok(HttpStatusCode.Created); // invoiced after the download
        foreach (var t in (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK)).EnumerateArray()
            .Where(x => x.GetProperty("roomId").ValueKind == JsonValueKind.Number && x.GetProperty("roomId").GetInt32() == ids["R4"]).ToList())
            await c.DeleteAsync($"/api/tenants/{t.GetProperty("id").GetInt32()}").Ok(HttpStatusCode.NoContent); // nobody lives in R4 any more
        await c.PutAsJsonAsync($"/api/rooms/{ids["R6"]}", Api.Room("R6", e: 100, w: 10, active: false)).Ok(HttpStatusCode.OK);

        var p = await Preview(c, file);
        var rows = p.GetProperty("rows").EnumerateArray().ToList();
        string Er(JsonElement r) => r.GetProperty("error").GetString() ?? "";
        Assert.Equal(8, rows.Count); // 6 rooms + duplicate + unknown
        Assert.Contains("hai lần", Er(RowOfName(p, "R1"))); // nobody can tell which of the two rows is right
        Assert.Equal("Số cũ đã thay đổi từ khi tải file. Hãy tải lại file mẫu.", Er(RowOfName(p, "R2")));
        Assert.Equal("error", RowOfName(p, "R3").GetProperty("status").GetString()); // month taken
        Assert.Equal("error", RowOfName(p, "R4").GetProperty("status").GetString()); // nobody lives there
        var r5 = RowOfName(p, "R5");
        Assert.Equal("ok", r5.GetProperty("status").GetString());
        Assert.Equal("R5", r5.GetProperty("roomName").GetString());
        Assert.Equal("error", RowOfName(p, "R6").GetProperty("status").GetString());
        var dup = rows[6];
        Assert.Equal(ids["R1"], dup.GetProperty("roomId").GetInt32());
        Assert.Equal("error", dup.GetProperty("status").GetString());
        Assert.Contains("hai lần", Er(dup));
        Assert.Equal("error", rows[7].GetProperty("status").GetString());
        Assert.Equal(99_999, rows[7].GetProperty("roomId").GetInt32());
    }

    // Evaluating a formula from an uploaded file can take minutes and gigabytes: marker and heading cells must never be calculated.
    [Theory]
    [InlineData("_nhatro", 1, "NHATRO-HOADON", "Không đọc được file. Hãy dùng file mẫu tải từ trang này.")]
    [InlineData("_nhatro", 3, "2026-12", "Không đọc được file. Hãy dùng file mẫu tải từ trang này.")]
    [InlineData("Hóa đơn", 2, "Phòng", "Các cột trong file đã bị đổi. Hãy dùng file mẫu tải từ trang này.")]
    public async Task Formulas_in_the_marker_or_headings_are_refused(string sheet, int row, string result, string error)
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        await c.AddRoom(Api.Room("R1", e: 0, w: 0));
        using var wb = Open(await Download(c));
        wb.Worksheet(sheet).Cell(row, 1).FormulaA1 = $"\"{result}\"";
        var r = await PreviewRaw(c, Save(wb)).Ok(HttpStatusCode.BadRequest);
        Assert.Equal(error, r.GetProperty("error").GetString());
    }

    [Fact]
    public async Task A_room_filled_in_twice_is_an_error_on_both_rows_and_a_blank_copy_is_skipped()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        await c.AddRoom(Api.Room("R1", e: 0, w: 0));
        await c.AddRoom(Api.Room("R2", e: 0, w: 0));
        using var wb = Open(await Download(c));
        var ws = Sheet(wb);
        Fill(ws, "R1", 5, 5);
        ws.Row(RowOf(ws, "R1")).CopyTo(ws.Row(5));
        ws.Row(RowOf(ws, "R2")).CopyTo(ws.Row(6)); // still blank
        Fill(ws, "R2", 7, 7);
        var rows = (await Preview(c, Save(wb))).GetProperty("rows").EnumerateArray().Select(r => r.GetProperty("status").GetString()).ToList();
        Assert.Equal(["error", "ok", "error", "skipped"], rows);
    }

    [Fact]
    public async Task A_nul_character_is_a_row_error_not_a_500()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        var id = await c.AddRoom(Api.Room("R1", e: 0, w: 0));
        var file = await Download(c);
        foreach (var col in new[] { ColName, ColFee1 })
        {
            using var wb = Open(file);
            var ws = Sheet(wb);
            Fill(ws, "R1", 5, 5);
            Extra(ws, "R1", 1, "xe", 50_000);
            ws.Cell(3, col).Value = "a\0b";
            var row = (await Preview(c, Save(wb))).GetProperty("rows")[0];
            Assert.Equal("error", row.GetProperty("status").GetString());
        }
        await c.PostAsJsonAsync("/api/invoices/import", new { month = "2026-12", rows = new[] { new { roomId = id, oldElectric = 0, oldWater = 0, newElectric = 5, newWater = 5,
            fees = new[] { new { name = "a\0b", amount = 50_000 } }, total = 1 } } }).Ok(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Rows_without_a_room_id_are_ignored_only_when_entirely_empty()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        await c.AddRoom(Api.Room("R1", e: 0, w: 0));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            Fill(ws, "R1", 5, 5);
            ws.Cell(5, ColNewE).Value = 77; // typed on a row that has no room id
            ws.Cell(6, ColName).Value = ""; // empty row
            file = Save(wb);
        }
        var rows = (await Preview(c, file)).GetProperty("rows").EnumerateArray().ToList();
        Assert.Equal(2, rows.Count);
        Assert.Equal("error", rows[1].GetProperty("status").GetString());
    }

    [Fact]
    public async Task More_than_500_rows_is_400()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        await c.AddRoom(Api.Room("R1", e: 0, w: 0));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            for (var r = 3; r < 3 + 501; r++) ws.Cell(r, ColRoomId).Value = r;
            file = Save(wb);
        }
        var r2 = await PreviewRaw(c, file);
        Assert.Equal(HttpStatusCode.BadRequest, r2.StatusCode);
        Assert.Contains("500", (await r2.Json()).GetProperty("error").GetString());
    }

    // ---- bad files ----

    private const string Unreadable = "Không đọc được file. Hãy dùng file mẫu tải từ trang này.";

    [Fact]
    public async Task Bad_files_get_clear_errors()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom();
        var good = await Download(c);

        Assert.Equal(Unreadable, await PreviewRaw(c, Encoding.UTF8.GetBytes("khong phai xlsx")).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(Unreadable, await PreviewRaw(c, good[..(good.Length / 2)]).ErrorOf(HttpStatusCode.BadRequest)); // truncated
        Assert.Equal(Unreadable, await PreviewRaw(c, []).ErrorOf(HttpStatusCode.BadRequest));

        // A zip that is not a workbook.
        using var ms = new MemoryStream();
        using (var z = new ZipArchive(ms, ZipArchiveMode.Create, true))
            using (var w = new StreamWriter(z.CreateEntry("hello.txt").Open())) w.Write("hi");
        Assert.Equal(Unreadable, await PreviewRaw(c, ms.ToArray()).ErrorOf(HttpStatusCode.BadRequest));

        // A real workbook that is not ours.
        using (var wb = new XLWorkbook())
        {
            wb.AddWorksheet("Hóa đơn").Cell(3, 1).Value = "x";
            Assert.Equal(Unreadable, await PreviewRaw(c, Save(wb)).ErrorOf(HttpStatusCode.BadRequest));
        }

        // Our file with the marker sheet removed.
        using (var wb = Open(good))
        {
            wb.Worksheets.First(s => s.Name != "Hóa đơn").Delete();
            Assert.Equal(Unreadable, await PreviewRaw(c, Save(wb)).ErrorOf(HttpStatusCode.BadRequest));
        }

        // Wrong content type, and none at all.
        await PostFile(c, "/api/invoices/import/preview?month=2026-12", good, "application/octet-stream").ErrorOf(HttpStatusCode.BadRequest);
        await PostFile(c, "/api/invoices/import/preview?month=2026-12", good, "text/plain").ErrorOf(HttpStatusCode.BadRequest);
        await PostFile(c, "/api/invoices/import/preview?month=2026-12", good, null).ErrorOf(HttpStatusCode.BadRequest);
        await PostFile(c, "/api/invoices/import/preview?month=2026-12", good, "multipart/form-data").ErrorOf(HttpStatusCode.BadRequest);
        await PreviewRaw(c, good, "bad").ErrorOf(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task File_of_another_month_is_refused_with_both_months_named()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom();
        var nov = await Download(c, "2026-11");
        Assert.Equal("File này là của tháng 11/2026, không phải tháng 12/2026.", await PreviewRaw(c, nov, "2026-12").ErrorOf(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task Files_over_2_MB_are_413_and_zip_bombs_are_refused()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom();
        var good = await Download(c);

        var big = new byte[2 * 1024 * 1024 + 1];
        new Random(1).NextBytes(big);
        Assert.Equal("File lớn hơn 2 MB.", await PreviewRaw(c, big).ErrorOf(HttpStatusCode.RequestEntityTooLarge));

        // Small on the wire, 60 MB once unpacked.
        using var ms = new MemoryStream();
        ms.Write(good);
        using (var z = new ZipArchive(ms, ZipArchiveMode.Update, true))
        {
            using var s = z.CreateEntry("xl/bomb.bin", CompressionLevel.SmallestSize).Open();
            var zeros = new byte[1024 * 1024];
            for (var i = 0; i < 60; i++) s.Write(zeros);
        }
        var bomb = ms.ToArray();
        Assert.True(bomb.Length < 2 * 1024 * 1024);
        Assert.Equal(Unreadable, await PreviewRaw(c, bomb).ErrorOf(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task A_lying_size_header_does_not_get_a_zip_bomb_through()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom();
        using var ms = new MemoryStream();
        ms.Write(await Download(c));
        using (var z = new ZipArchive(ms, ZipArchiveMode.Update, true))
        {
            using var s = z.CreateEntry("xl/bomb.bin", CompressionLevel.SmallestSize).Open();
            var zeros = new byte[1024 * 1024];
            for (var i = 0; i < 60; i++) s.Write(zeros);
        }
        var bytes = ms.ToArray();
        // Zero the declared uncompressed size of the bomb entry in the central directory and its local header.
        var name = Encoding.ASCII.GetBytes("xl/bomb.bin");
        for (var i = 0; i < bytes.Length - 46; i++)
        {
            if (bytes[i] == 0x50 && bytes[i + 1] == 0x4B && bytes[i + 2] == 1 && bytes[i + 3] == 2 && bytes.AsSpan(i + 46, name.Length).SequenceEqual(name))
                for (var k = 0; k < 4; k++) bytes[i + 24 + k] = 0; // central directory: uncompressed size
            if (bytes[i] == 0x50 && bytes[i + 1] == 0x4B && bytes[i + 2] == 3 && bytes[i + 3] == 4 && bytes.AsSpan(i + 30, name.Length).SequenceEqual(name))
                for (var k = 0; k < 4; k++) bytes[i + 22 + k] = 0; // local header
        }
        // .NET stops at the declared size, so the bomb is never inflated and the file reads as the harmless workbook it is.
        Assert.Equal(HttpStatusCode.OK, (await PreviewRaw(c, bytes)).StatusCode);
    }

    // ---- formulas and XML deep enough to overflow the stack (a stack overflow ends the whole process) ----

    private static string Deep(string kind, int length) => kind switch
    {
        "parentheses" => new string('(', length / 2) + "1" + new string(')', length / 2),
        "unclosed" => new string('(', length),
        "signs" => new string('-', length) + "1",
        "functions" => string.Concat(Enumerable.Repeat("SUM(", length / 5)) + "1" + new string(')', length / 5),
        _ => "1" + string.Concat(Enumerable.Repeat("+1", length / 2)),
    };

    /// <summary>Puts the formula where the given place keeps it, in a real template.</summary>
    private static byte[] Inject(byte[] file, string place, string formula)
    {
        using var ms = new MemoryStream();
        ms.Write(file);
        using (var zip = new ZipArchive(ms, ZipArchiveMode.Update, true))
        {
            var name = place == "name" ? "xl/workbook.xml"
                : zip.Entries.First(e => e.FullName.StartsWith("xl/worksheets/sheet")).FullName;
            var entry = zip.GetEntry(name)!;
            var xml = ReadAll(entry);
            string Before(string tag, string added)
            {
                var at = xml.IndexOf(tag, StringComparison.Ordinal);
                Assert.True(at >= 0, tag);
                return xml.Insert(at + (tag.StartsWith("</x:sheets") ? tag.Length : 0), added);
            }
            var rows = $"<x:row r=\"900\"><x:c r=\"Z900\"><x:f t=\"shared\" ref=\"Z900:Z901\" si=\"0\">{formula}</x:f><x:v>1</x:v></x:c></x:row>"
                + "<x:row r=\"901\"><x:c r=\"Z901\"><x:f t=\"shared\" si=\"0\"/><x:v>1</x:v></x:c></x:row>";
            xml = place == "name"
                ? Before("</x:sheets>", $"<x:definedNames><x:definedName name=\"sau\">{formula}</x:definedName></x:definedNames>")
                : Before("</x:sheetData>", rows);
            var encoding = place == "utf16" ? Encoding.Unicode : new UTF8Encoding(false);
            if (place == "doctype") xml = xml.Insert(xml.IndexOf("?>", StringComparison.Ordinal) + 2, "<!DOCTYPE x>");
            if (place == "utf16") xml = xml.Replace("encoding=\"utf-8\"", "encoding=\"utf-16\"");
            entry.Delete();
            using var w = new StreamWriter(zip.CreateEntry(name).Open(), encoding);
            w.Write(xml);
        }
        return ms.ToArray();
    }

    [Theory]
    [InlineData("cell", "parentheses")]
    [InlineData("cell", "signs")]
    [InlineData("cell", "functions")]
    [InlineData("name", "parentheses")]
    [InlineData("utf16", "parentheses")]
    [InlineData("doctype", "parentheses")]
    public async Task A_formula_longer_than_Excel_allows_is_refused_unread(string place, string kind)
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom();
        var bomb = Inject(await Download(c), place, Deep(kind, 20_000));
        Assert.Equal(Unreadable, await PreviewRaw(c, bomb).ErrorOf(HttpStatusCode.BadRequest));
    }

    [Theory] // as deep as a formula may be: it has to be parsed without running out of stack
    [InlineData("cell", "parentheses")]
    [InlineData("cell", "signs")]
    [InlineData("cell", "functions")]
    [InlineData("cell", "sums")]
    [InlineData("name", "parentheses")]
    [InlineData("utf16", "signs")]
    public async Task The_longest_formula_Excel_allows_is_read(string place, string kind)
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom();
        var file = Inject(await Download(c), place, Deep(kind, 8_190));
        Assert.Equal(HttpStatusCode.OK, (await PreviewRaw(c, file)).StatusCode);
    }

    [Fact] // the deepest input that gets past the length check: a broken formula, so refused, but by the parser and not by a crash
    public async Task The_deepest_broken_formula_is_refused_and_the_server_goes_on()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom();
        var good = await Download(c);
        Assert.Equal(Unreadable, await PreviewRaw(c, Inject(good, "cell", Deep("unclosed", 8_190))).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(HttpStatusCode.OK, (await PreviewRaw(c, good)).StatusCode);
    }

    [Fact]
    public async Task Deeply_nested_elements_are_refused_unread()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom();
        var nested = string.Concat(Enumerable.Repeat("<x:a>", 100_000)) + string.Concat(Enumerable.Repeat("</x:a>", 100_000));
        var bomb = Inject(await Download(c), "cell", nested);
        Assert.Equal(Unreadable, await PreviewRaw(c, bomb).ErrorOf(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task Preview_writes_nothing()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        await c.AddRoom();
        var file = await Download(c);
        using (var wb = Open(file)) { Fill(Sheet(wb), "P101", 120, 12); file = Save(wb); }
        await Preview(c, file);
        await Preview(c, file);
        Assert.Empty((await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices").EnumerateArray());
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        Assert.Equal(0L, (long)(await new NpgsqlCommand("SELECT count(*) FROM invoices", conn).ExecuteScalarAsync())!);
        Assert.Equal(0L, (long)(await new NpgsqlCommand("SELECT count(*) FROM invoice_fees", conn).ExecuteScalarAsync())!);
    }

    [Fact]
    public async Task Validation_command_count_does_not_grow_with_rows()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var db = new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!;
        using var counter = new SqlCounter(db);

        async Task<int> Count(int rooms, int from)
        {
            for (var i = from; i < rooms; i++) await c.AddRoom(Api.Room($"R{i:000}"));
            var file = await Download(c);
            using (var wb = Open(file))
            {
                var ws = Sheet(wb);
                for (var r = 3; r < 3 + rooms; r++) { ws.Cell(r, ColNewE).Value = 200; ws.Cell(r, ColNewW).Value = 20; }
                file = Save(wb);
            }
            counter.Count = 0;
            await Preview(c, file);
            return counter.Count;
        }

        var small = await Count(2, 0);
        var large = await Count(15, 2);
        Assert.True(small > 0);
        Assert.Equal(small, large);
    }

    [Fact]
    public async Task Preview_notes_a_saved_fee_the_file_does_not_charge()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var missing = await c.AddRoom(Api.Room("A1", tenant: "An", e: 100, w: 10));
        var charged = await c.AddRoom(Api.Room("B1", tenant: "Bình", e: 100, w: 10));
        var mains = (await c.GetAsync("/api/tenants").Ok(HttpStatusCode.OK)).EnumerateArray()
            .ToDictionary(t => t.GetProperty("roomId").GetInt32(), t => t.GetProperty("id").GetInt32());
        object Saved(int roomId) => new
        {
            roomId,
            tenantId = mains[roomId],
            fees = new[] { new { name = "Gửi xe", amount = 100_000 } },
            version = 0,
        };
        await c.PutAsJsonAsync("/api/readings", new { branchId = 1, month = "2026-12", rows = new[] { Saved(missing), Saved(charged) } })
            .Ok(HttpStatusCode.OK);

        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            Fill(ws, "A1", 150, 15);
            Fill(ws, "B1", 150, 15);
            Extra(ws, "B1", 1, "Gửi xe", 100_000);
            file = Save(wb);
        }
        var preview = await Preview(c, file);

        Assert.Equal("Đã lưu phí Gửi xe 100.000 đ, chưa có trong file.", RowOfName(preview, "A1").GetProperty("note").GetString());
        Assert.Equal(JsonValueKind.Null, RowOfName(preview, "B1").GetProperty("note").ValueKind);
    }

    // ---- import ----

    private static async Task<(HttpClient C, JsonElement Preview, Dictionary<string, int> Ids, TestApp App)> Previewed(int rooms = 2)
    {
        var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var ids = new Dictionary<string, int>();
        for (var i = 1; i <= rooms; i++) ids[$"R{i}"] = await c.AddRoom(Api.Room($"R{i}", e: 100, w: 10));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            foreach (var n in ids.Keys) { Fill(ws, n, 150, 15); }
            Extra(ws, "R1", 1, "Sửa vòi", 150_000);
            file = Save(wb);
        }
        return (c, await Preview(c, file), ids, app);
    }

    [Fact]
    public async Task Importing_the_same_rows_twice_creates_no_duplicates()
    {
        var (c, p, _, app) = await Previewed();
        await using var appScope = app;
        var body = ImportBody(p);
        await c.PostAsJsonAsync("/api/invoices/import", body).Ok(HttpStatusCode.Created);
        var err = await c.PostAsJsonAsync("/api/invoices/import", body);
        Assert.Equal(HttpStatusCode.Conflict, err.StatusCode);
        Assert.True((await err.Json()).TryGetProperty("roomId", out _));
        Assert.Equal(2, (await Totals(c)).Count);
    }

    [Fact]
    public async Task Two_imports_at_the_same_moment_one_wins_and_none_is_a_500()
    {
        var (c, p, _, app) = await Previewed(8);
        await using var appScope = app;
        var body = ImportBody(p);
        var rs = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => c.PostAsJsonAsync("/api/invoices/import", body)));
        Assert.Equal(1, rs.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.All(rs.Where(r => r.StatusCode != HttpStatusCode.Created), r => Assert.Equal(HttpStatusCode.Conflict, r.StatusCode));
        Assert.Equal(8, (await Totals(c)).Count);
    }

    [Fact]
    public async Task Import_concurrent_with_a_single_invoice_is_never_a_500_and_never_duplicates()
    {
        var (c, p, ids, app) = await Previewed(4);
        await using var appScope = app;
        var rs = await Task.WhenAll(c.PostAsJsonAsync("/api/invoices/import", ImportBody(p)), c.Bill(ids["R4"], "2026-12", 120, 12), c.Bill(ids["R1"], "2026-12", 120, 12));
        Assert.All(rs, r => Assert.NotEqual(HttpStatusCode.InternalServerError, r.StatusCode));
        var totals = await Totals(c);
        Assert.Equal(totals.Count, totals.Select(t => t.Room).Distinct().Count());
    }

    [Fact]
    public async Task A_changed_price_fee_or_reading_since_the_preview_is_409_and_saves_nothing()
    {
        var (c, p, ids, app) = await Previewed();
        await using var appScope = app;
        var body = ImportBody(p);
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 4_000, waterPrice = 15_000 }).Ok(HttpStatusCode.OK);
        var msg = await c.PostAsJsonAsync("/api/invoices/import", body).ErrorOf(HttpStatusCode.Conflict);
        Assert.Contains("Giá hoặc số liệu phòng R1 vừa thay đổi. Hãy xem lại rồi lập.", msg);
        Assert.Empty(await Totals(c));

        // Rent changed: also stale.
        await c.PutAsJsonAsync("/api/settings", new { electricPrice = 3_500, waterPrice = 15_000 }).Ok(HttpStatusCode.OK);
        await c.PutAsJsonAsync($"/api/rooms/{ids["R2"]}", Api.Room("R2", rent: 2_100_000, e: 100, w: 10)).Ok(HttpStatusCode.OK);
        Assert.Contains("R2", await c.PostAsJsonAsync("/api/invoices/import", body).ErrorOf(HttpStatusCode.Conflict));
        Assert.Empty(await Totals(c));

        // Monthly fee changed.
        await c.PutAsJsonAsync($"/api/rooms/{ids["R2"]}", Api.Room("R2", e: 100, w: 10)).Ok(HttpStatusCode.OK);
        await c.PutAsJsonAsync("/api/fees/1", new { name = "Phí dịch vụ", amount = 120_000 }).Ok(HttpStatusCode.OK);
        Assert.Contains("vừa thay đổi", await c.PostAsJsonAsync("/api/invoices/import", body).ErrorOf(HttpStatusCode.Conflict));
        Assert.Empty(await Totals(c));
    }

    [Fact]
    public async Task One_failing_row_means_no_invoice_is_saved()
    {
        var (c, p, ids, app) = await Previewed(4);
        await using var appScope = app;
        await c.Bill(ids["R3"], "2026-12", 120, 12).Ok(HttpStatusCode.Created); // R3 got its invoice meanwhile
        var r = await c.PostAsJsonAsync("/api/invoices/import", ImportBody(p));
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        var j = await r.Json();
        Assert.Equal(ids["R3"], j.GetProperty("roomId").GetInt32());
        Assert.Contains("R3", j.GetProperty("error").GetString());
        Assert.Equal(["R3"], (await Totals(c)).Select(t => t.Room));
    }

    [Fact]
    public async Task Import_checks_its_own_input_from_scratch()
    {
        var (c, p, ids, app) = await Previewed();
        await using var appScope = app;
        Task<HttpResponseMessage> Post(object body) => c.PostAsJsonAsync("/api/invoices/import", body);
        object Row(int room, int oe = 100, int ow = 10, int ne = 150, int nw = 15, object? fees = null, long total = 0) =>
            new { roomId = room, oldElectric = oe, oldWater = ow, newElectric = ne, newWater = nw, fees = fees ?? Array.Empty<object>(), total };
        var r1 = ids["R1"];

        await Post(new { month = "2026-12", rows = Array.Empty<object>() }).ErrorOf(HttpStatusCode.BadRequest);
        await Post(new { month = "2026-12" }).ErrorOf(HttpStatusCode.BadRequest);
        await Post(new { month = "nope", rows = new[] { Row(r1) } }).ErrorOf(HttpStatusCode.BadRequest);
        await Post(new { month = "2026-12", rows = Enumerable.Range(0, 501).Select(i => Row(r1 + i)).ToArray() }).ErrorOf(HttpStatusCode.BadRequest);
        await Post(new { month = "2026-12", rows = new[] { Row(r1), Row(r1) } }).ErrorOf(HttpStatusCode.BadRequest); // duplicate
        await Post(new { month = "2026-12", rows = new[] { Row(r1, ne: 99) } }).ErrorOf(HttpStatusCode.BadRequest); // below old
        await Post(new { month = "2026-12", rows = new[] { Row(r1, ne: 100_000_000) } }).ErrorOf(HttpStatusCode.BadRequest);
        await Post(new { month = "2026-12", rows = new[] { Row(r1, fees: new[] { new { name = "x", amount = 999L } }) } }).ErrorOf(HttpStatusCode.BadRequest);
        await Post(new { month = "2026-12", rows = new[] { Row(r1, fees: new[] { new { name = " ", amount = 5_000L } }) } }).ErrorOf(HttpStatusCode.BadRequest);
        await Post(new { month = "2026-12", rows = new[] { Row(r1, fees: new[] { new { name = "x", amount = 1_000_000_001L } }) } }).ErrorOf(HttpStatusCode.BadRequest);
        await Post(new { month = "2026-12", rows = new[] { Row(999_999) } }).ErrorOf(HttpStatusCode.BadRequest);
        await Post(new { month = "2026-12", rows = new object?[] { null } }).ErrorOf(HttpStatusCode.BadRequest);
        // A total that is not what the server computes is stale, not silently corrected.
        await Post(new { month = "2026-12", rows = new[] { Row(r1, total: 1) } }).ErrorOf(HttpStatusCode.Conflict);
        Assert.Empty(await Totals(c));
        await c.PostAsJsonAsync("/api/invoices/import", ImportBody(p)).Ok(HttpStatusCode.Created);
    }

    // ---- layout, order of checks, odd cells ----

    private const string ColumnsChanged = "Các cột trong file đã bị đổi. Hãy dùng file mẫu tải từ trang này.";
    private const string TakenText = "Phòng đã có hóa đơn cho tháng này hoặc tháng sau đó.";
    private const string StaleText = "Số cũ đã thay đổi từ khi tải file. Hãy tải lại file mẫu.";

    private static async Task<(HttpClient C, byte[] File, Dictionary<string, int> Ids, TestApp App)> TwoRooms(int e = 0, int w = 0)
    {
        var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        var ids = new Dictionary<string, int>();
        foreach (var n in new[] { "A1", "B1" }) ids[n] = await c.AddRoom(Api.Room(n, e: e, w: w));
        return (c, await Download(c), ids, app);
    }

    [Fact]
    public async Task Changed_layout_is_refused()
    {
        var (c, file, _, app) = await TwoRooms();
        await using var appScope = app;
        byte[] Edit(Action<IXLWorksheet> change) { using var wb = Open(file); change(Sheet(wb)); return Save(wb); }

        Assert.Equal(ColumnsChanged, await PreviewRaw(c, Edit(ws => ws.Row(1).Delete())).ErrorOf(HttpStatusCode.BadRequest)); // instruction row deleted
        Assert.Equal(ColumnsChanged, await PreviewRaw(c, Edit(ws => ws.Row(2).InsertRowsAbove(1))).ErrorOf(HttpStatusCode.BadRequest)); // row inserted
        Assert.Equal(ColumnsChanged, await PreviewRaw(c, Edit(ws => { ws.Cell(2, ColOldE).Value = "Điện mới"; ws.Cell(2, ColNewE).Value = "Điện cũ"; })).ErrorOf(HttpStatusCode.BadRequest)); // swapped
        Assert.Equal(ColumnsChanged, await PreviewRaw(c, Edit(ws => ws.Column(ColNewE).InsertColumnsBefore(1))).ErrorOf(HttpStatusCode.BadRequest)); // column inserted
        Assert.Equal(ColumnsChanged, await PreviewRaw(c, Edit(ws => ws.Cell(2, ColRoomId).Value = "x")).ErrorOf(HttpStatusCode.BadRequest));
        // Extra spaces around a header are fine.
        await Preview(c, Edit(ws => ws.Cell(2, ColName).Value = " Phòng "));
    }

    [Fact]
    public async Task Rows_sorted_without_the_id_column_are_errors_but_a_plain_rename_still_imports()
    {
        var (c, file, ids, app) = await TwoRooms(e: 0, w: 0); // equal old readings: only the name tells the rows apart
        await using var appScope = app;
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            Fill(ws, "A1", 5, 5);
            Fill(ws, "B1", 9, 9);
            // Sort A:M only: the names (and everything else) swap, the hidden ids stay.
            for (var col = 1; col <= ColFees; col++)
            {
                var (a, b) = (ws.Cell(3, col).Value, ws.Cell(4, col).Value);
                ws.Cell(3, col).Value = b;
                ws.Cell(4, col).Value = a;
            }
            file = Save(wb);
        }
        var rows = (await Preview(c, file)).GetProperty("rows").EnumerateArray().ToList();
        Assert.All(rows, r => Assert.Equal("error", r.GetProperty("status").GetString()));
        Assert.Equal("Hàng này ghi phòng B1 nhưng mã là của phòng A1. Hãy tải lại file mẫu.", rows[0].GetProperty("error").GetString());
        Assert.Equal("Hàng này ghi phòng A1 nhưng mã là của phòng B1. Hãy tải lại file mẫu.", rows[1].GetProperty("error").GetString());

        // Plain rename: no room has the old name any more, so the id decides.
        var (c2, file2, ids2, app2) = await TwoRooms();
        await using var appScope2 = app2;
        using (var wb = Open(file2)) { Fill(Sheet(wb), "A1", 5, 5); file2 = Save(wb); }
        await c2.PutAsJsonAsync($"/api/rooms/{ids2["A1"]}", Api.Room("Z9", e: 0, w: 0, tenant: null)).Ok(HttpStatusCode.OK);
        var one = RowOfName(await Preview(c2, file2), "Z9");
        Assert.Equal("ok", one.GetProperty("status").GetString());
        _ = ids;
    }

    [Fact]
    public async Task Checks_run_in_order_and_every_problem_is_reported_with_exact_text()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app, fee: 0);
        var ids = new Dictionary<string, int>();
        foreach (var n in new[] { "R1", "R2", "R3", "R4", "R5" }) ids[n] = await c.AddRoom(Api.Room(n, e: 100, w: 10));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            // R1, R2: untouched. R3: filled, billed meanwhile. R4: filled, moved out (inactive), water down, electric missing.
            Fill(ws, "R3", 150, 15);
            Fill(ws, "R4", null, 5);
            Fill(ws, "R5", 50, null);
            ws.Cell(RowOf(ws, "R5"), ColNewW).Value = "abc";
            file = Save(wb);
        }
        await c.Bill(ids["R1"], "2026-12", 120, 12).Ok(HttpStatusCode.Created); // blank row, billed meanwhile
        await c.PutAsJsonAsync($"/api/rooms/{ids["R2"]}", Api.Room("R2", e: 100, w: 10, tenant: null)).Ok(HttpStatusCode.OK);
        await c.Bill(ids["R3"], "2026-12", 130, 13).Ok(HttpStatusCode.Created);
        await c.PutAsJsonAsync($"/api/rooms/{ids["R4"]}", Api.Room("R4", e: 100, w: 10, active: false)).Ok(HttpStatusCode.OK);

        string Er(JsonElement p, string r) => RowOfName(p, r).GetProperty("error").GetString() ?? "";
        string St(JsonElement p, string r) => RowOfName(p, r).GetProperty("status").GetString()!;
        var p = await Preview(c, file);
        Assert.Equal("skipped", St(p, "R1")); // blank wins over "billed meanwhile" and changed readings
        Assert.Equal("skipped", St(p, "R2"));
        Assert.Equal(TakenText, Er(p, "R3"));
        Assert.Equal("Phòng đang ngưng hoặc chưa có người thuê. Thiếu điện mới. Nước mới 5 nhỏ hơn nước cũ 10.", Er(p, "R4"));
        Assert.Equal("Điện mới 50 nhỏ hơn điện cũ 100. Nước mới phải là số nguyên (ví dụ 46500 hoặc 46.500).", Er(p, "R5"));
    }

    [Fact]
    public async Task Importing_the_same_file_again_reports_the_month_as_taken()
    {
        var (c, file, _, app) = await TwoRooms();
        await using var appScope = app;
        using (var wb = Open(file)) { Fill(Sheet(wb), "A1", 5, 5); file = Save(wb); }
        var p = await Preview(c, file);
        await c.PostAsJsonAsync("/api/invoices/import", ImportBody(p)).Ok(HttpStatusCode.Created);
        var again = await Preview(c, file);
        Assert.Equal(TakenText, RowOfName(again, "A1").GetProperty("error").GetString());
        Assert.Equal("skipped", RowOfName(again, "B1").GetProperty("status").GetString());
    }

    [Fact]
    public async Task A_formula_without_a_stored_result_is_an_error_naming_the_column()
    {
        var (c, file, _, app) = await TwoRooms();
        await using var appScope = app;
        using (var wb = Open(file)) { Fill(Sheet(wb), "A1", 5, 5); file = Save(wb); }
        file = PatchCell(file, "D3", x => x.Replace("<x:v>5</x:v>", "<x:f>2+3</x:f>"));
        var row = RowOfName(await Preview(c, file), "A1");
        Assert.Equal("error", row.GetProperty("status").GetString());
        Assert.Equal("Điện mới là công thức chưa có kết quả. Hãy mở file bằng Excel, lưu lại rồi nhập.", row.GetProperty("error").GetString());
    }

    [Fact]
    public async Task Booleans_dates_and_merged_cells_are_row_errors_not_crashes()
    {
        var (c, file, _, app) = await TwoRooms();
        await using var appScope = app;
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            ws.Cell(3, ColNewE).Value = true;
            ws.Cell(3, ColNewW).Value = new DateTime(2026, 12, 1);
            ws.Cell(3, ColNewW).Style.NumberFormat.Format = "dd/mm/yyyy";
            ws.Cell(4, ColNewE).Value = 5;
            ws.Cell(4, ColNewW).Value = 5;
            ws.Range(4, ColNewE, 4, ColOldW).Merge(); // E (old water) is swallowed by the merge
            file = Save(wb);
        }
        var rows = (await Preview(c, file)).GetProperty("rows").EnumerateArray().ToList();
        Assert.Equal("Điện mới không phải là số hợp lệ. Nước mới không phải là số hợp lệ.", rows[0].GetProperty("error").GetString());
        Assert.Equal("error", rows[1].GetProperty("status").GetString());
        Assert.Contains(StaleText, rows[1].GetProperty("error").GetString());
    }

    [Fact]
    public async Task Import_prorates_a_tenant_who_moved_in_mid_month()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var room = await c.AddRoom(Api.Room(tenant: null));
        await c.PostAsJsonAsync("/api/tenants", new { name = "Bình", roomId = room, movedOn = "2026-12-10" }).Ok(HttpStatusCode.Created);
        var file = await Download(c);
        using (var wb = Open(file)) { var ws = Sheet(wb); ws.Cell(3, ColNewE).Value = 120; ws.Cell(3, ColNewW).Value = 12; file = Save(wb); }
        var body = ImportBody(await Preview(c, file));
        await c.PostAsJsonAsync("/api/invoices/import", body).Ok(HttpStatusCode.Created);
        var inv = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("invoices")[0];
        Assert.Equal("2026-12-10", inv.GetProperty("fromDate").GetString());
        Assert.Equal(22, inv.GetProperty("days").GetInt32());
        Assert.Equal(Billing.Prorate(2_000_000, 22, 31), inv.GetProperty("rent").GetInt64());
        Assert.Equal(Billing.RoundTotal(inv.GetProperty("rent").GetInt64() + 20 * 3_500 + 2 * 15_000 + Billing.Prorate(100_000, 22, 31)), inv.GetProperty("total").GetInt64());
    }

    [Fact]
    public async Task Import_reads_do_not_grow_with_rows()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        var db = new NpgsqlConnectionStringBuilder(app.ConnectionString).Database!;
        using var counter = new SqlCounter(db) { Prefix = "SELECT" };
        var made = 0;

        async Task<int> Run(int rooms)
        {
            for (; made < rooms; made++) await c.AddRoom(Api.Room($"R{made:000}"));
            var file = await Download(c);
            using (var wb = Open(file))
            {
                var ws = Sheet(wb);
                for (var r = 3; r < 3 + rooms; r++) { ws.Cell(r, ColNewE).Value = 200; ws.Cell(r, ColNewW).Value = 20; }
                file = Save(wb);
            }
            var body = ImportBody(await Preview(c, file));
            counter.Count = 0;
            await c.PostAsJsonAsync("/api/invoices/import", body).Ok(HttpStatusCode.Created);
            return counter.Count;
        }

        var small = await Run(2);
        // New month for the second run: the first rooms are billed, so use a fresh app state via more rooms billed together.
        var large = await RunLarge(c, counter);
        Assert.True(small > 0);
        Assert.Equal(small, large);
    }

    private static async Task<int> RunLarge(HttpClient c, SqlCounter counter)
    {
        for (var i = 0; i < 12; i++) await c.AddRoom(Api.Room($"S{i:000}"));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            for (var r = 3; r < 3 + 12; r++) { ws.Cell(r, ColNewE).Value = 200; ws.Cell(r, ColNewW).Value = 20; }
            file = Save(wb);
        }
        var body = ImportBody(await Preview(c, file));
        counter.Count = 0;
        await c.PostAsJsonAsync("/api/invoices/import", body).Ok(HttpStatusCode.Created);
        return counter.Count;
    }

    [Fact]
    public async Task A_full_500_room_template_is_far_below_the_unpacked_limit()
    {
        await using var app = await TestApp.StartAsync();
        var c = await Prices(app);
        for (var i = 0; i < 500; i++) await c.AddRoom(Api.Room($"P{i:000}"));
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            for (var r = 3; r < 503; r++)
            {
                ws.Cell(r, ColNewE).Value = 200;
                ws.Cell(r, ColNewW).Value = 20;
                ws.Cell(r, ColFee1).Value = "Sửa chữa";
                ws.Cell(r, ColFee1 + 1).Value = 50_000;
            }
            file = Save(wb);
        }
        using var zip = new ZipArchive(new MemoryStream(file));
        var unpacked = zip.Entries.Sum(e => e.Length);
        output.WriteLine($"500-room file: {file.Length} bytes zipped, {unpacked} bytes unpacked");
        Assert.True(unpacked < 5L * 1024 * 1024);
        var p = await Preview(c, file);
        Assert.Equal(500, p.GetProperty("rows").GetArrayLength());
    }

    // ---- unchanged and guarded ----

    [Fact]
    public async Task Everything_needs_sign_in()
    {
        await using var app = await TestApp.StartAsync();
        var anon = app.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync("/api/invoices/template?month=2026-12")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await PreviewRaw(anon, [1, 2, 3])).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsJsonAsync("/api/invoices/import", new { month = "2026-12", rows = Array.Empty<object>() })).StatusCode);
    }

    [Fact]
    public async Task Single_create_and_listing_still_behave_as_before()
    {
        await using var app = await TestApp.StartAsync(new FixedClock("2027-12-15"));
        var c = await Prices(app);
        var room = await c.AddRoom();
        var list = await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK);
        Assert.Equal("P101", list.GetProperty("pending")[0].GetProperty("roomName").GetString());
        Assert.Equal("Phòng đã có hóa đơn cho tháng này hoặc tháng sau đó.",
            await Task.Run(async () => { await c.Bill(room, "2026-12", 120, 12).Ok(HttpStatusCode.Created); return await c.Bill(room, "2026-12", 130, 13).ErrorOf(HttpStatusCode.Conflict); }));
        await c.Bill(room, "2027-01", 110, 12).ErrorOf(HttpStatusCode.BadRequest);
        await c.Bill(999, "2027-01", 110, 12).ErrorOf(HttpStatusCode.NotFound);
    }

    // ---- rooms not by the meter ----

    private const string WayNotAsInFile = "Cách tính nước của phòng khác với lúc tải file. Hãy tải lại file mẫu.";

    /// <summary>"M1" follows the branch (meter), "P2" is per person with 2 people, "R3" pays a fixed sum.</summary>
    private static async Task<(HttpClient C, int Person, int Room)> Mixed(TestApp app)
    {
        var c = await Prices(app);
        await c.AddRoom(Api.Room("M1", tenant: "An", phone: null));
        var person = await c.AddRoom(Api.Room("P2", tenant: "Bình", phone: null));
        await c.AddTenant(Api.Tenant("Chi", roomId: person));
        var room = await c.AddRoom(Api.Room("R3", tenant: "Dũng", phone: null));
        await WaterBillTests.Own(app, person, "person", 60_000);
        await WaterBillTests.Own(app, room, "room", 80_000);
        return (c, person, room);
    }

    private static string? ErrorText(JsonElement row) => row.GetProperty("error").GetString();

    private static object ImportWater(JsonElement preview) => new
    {
        month = "2026-12",
        rows = preview.GetProperty("rows").EnumerateArray().Where(r => r.GetProperty("status").GetString() == "ok").Select(r => new
        {
            roomId = r.GetProperty("roomId").GetInt32(),
            oldElectric = r.GetProperty("oldElectric").GetInt32(),
            oldWater = r.GetProperty("oldWater"),
            newElectric = r.GetProperty("newElectric").GetInt32(),
            newWater = r.GetProperty("newWater"),
            fees = Array.Empty<object>(),
            total = r.GetProperty("total").GetInt64(),
        }).ToArray(),
    };

    [Fact]
    public async Task Rooms_not_by_the_meter_have_locked_empty_water_cells_and_import_with_the_water_line()
    {
        await using var app = await TestApp.StartAsync();
        var (c, _, _) = await Mixed(app);
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            var (m, p) = (RowOf(ws, "M1"), RowOf(ws, "P2"));
            foreach (var col in new[] { ColOldW, ColNewW })
            {
                Assert.True(ws.Cell(p, col).IsEmpty());
                Assert.True(ws.Cell(p, col).Style.Protection.Locked);
                Assert.Equal(ws.Cell(p, ColName).Style.Fill.BackgroundColor, ws.Cell(p, col).Style.Fill.BackgroundColor);
            }
            Assert.False(ws.Cell(m, ColNewW).Style.Protection.Locked);
            Assert.Equal(10, ws.Cell(m, ColOldW).GetValue<int>());
            Fill(ws, "M1", 110, 14);
            Fill(ws, "P2", 110, null);
            Fill(ws, "R3", 110, null);
            file = Save(wb);
        }
        var preview = await Preview(c, file);
        const long Base = 2_000_000 + 10 * 3_500 + 100_000;
        (string, string?, int?, int?, int?, long) Row(string name)
        {
            var r = RowOfName(preview, name);
            int? Maybe(string n) => r.GetProperty(n).ValueKind == JsonValueKind.Null ? null : r.GetProperty(n).GetInt32();
            Assert.Equal("ok", r.GetProperty("status").GetString());
            return (name, r.GetProperty("waterMode").GetString(), Maybe("waterPeople"), Maybe("oldWater"), Maybe("newWater"), r.GetProperty("total").GetInt64());
        }
        Assert.Equal(("M1", "meter", null, 10, 14, Base + 4 * 15_000), Row("M1"));
        Assert.Equal(("P2", "person", 2, null, null, Base + 120_000), Row("P2"));
        Assert.Equal(("R3", "room", null, null, null, Base + 80_000), Row("R3"));

        await c.PostAsJsonAsync("/api/invoices/import", ImportWater(preview)).Ok(HttpStatusCode.Created);
        Assert.Equal([("M1", Base + 60_000), ("P2", Base + 120_000), ("R3", Base + 80_000)], await Totals(c));
    }

    [Fact]
    public async Task Typed_water_or_a_file_from_another_way_is_that_rows_error_alone()
    {
        await using var app = await TestApp.StartAsync();
        var (c, _, room) = await Mixed(app);
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var ws = Sheet(wb);
            Fill(ws, "M1", 110, 14);
            Fill(ws, "P2", 110, 12); // the cell is locked, but a file can be unprotected
            Fill(ws, "R3", 110, null);
            file = Save(wb);
        }
        var p = await Preview(c, file);
        Assert.Equal(WayNotAsInFile, ErrorText(RowOfName(p, "P2")));
        Assert.Equal(("ok", "ok"), (RowOfName(p, "M1").GetProperty("status").GetString(), RowOfName(p, "R3").GetProperty("status").GetString()));

        // Made while M1 was by the meter and R3 was not; now the other way round.
        await WaterBillTests.Own(app, room, "meter", 15_000);
        await WaterBillTests.Branch(app, "room", 70_000);
        using (var wb = Open(file))
        {
            Sheet(wb).Cell(RowOf(Sheet(wb), "P2"), ColNewW).Clear(XLClearOptions.Contents);
            file = Save(wb);
        }
        p = await Preview(c, file);
        Assert.Equal(WayNotAsInFile, ErrorText(RowOfName(p, "M1")));
        Assert.Equal(WayNotAsInFile, ErrorText(RowOfName(p, "R3")));
        Assert.Equal("ok", RowOfName(p, "P2").GetProperty("status").GetString());
    }

    // The readings page sends the old water it shows for every room, and no new one where no meter counts.
    [Fact]
    public async Task Import_takes_an_old_water_without_a_new_one_only_for_a_room_not_by_the_meter()
    {
        await using var app = await TestApp.StartAsync();
        var (c, _, _) = await Mixed(app);
        const long Base = 2_000_000 + 10 * 3_500 + 100_000;
        var rooms = (await c.GetAsync("/api/invoices?month=2026-12").Ok(HttpStatusCode.OK)).GetProperty("pending").EnumerateArray()
            .ToDictionary(p => p.GetProperty("roomName").GetString()!, p => p.GetProperty("roomId").GetInt32());
        object Row(string name, int? newWater, long total) =>
            new { roomId = rooms[name], oldElectric = 100, oldWater = 10, newElectric = 110, newWater, total };
        Task<HttpResponseMessage> Import(params object[] rows) => c.PostAsJsonAsync("/api/invoices/import", new { month = "2026-12", rows });

        await Import(Row("M1", null, Base), Row("P2", null, Base + 120_000)).ErrorOf(HttpStatusCode.Conflict);
        Assert.Empty(await Totals(c));
        await Import(Row("M1", 14, Base + 60_000), Row("P2", null, Base + 120_000)).Ok(HttpStatusCode.Created);
        Assert.Equal([("M1", Base + 60_000), ("P2", Base + 120_000)], await Totals(c));
    }

    [Theory]
    [InlineData("people")]
    [InlineData("price")]
    [InlineData("way")]
    [InlineData("meter")]
    [InlineData("from-meter")]
    public async Task A_change_of_water_after_the_preview_refuses_the_import(string change)
    {
        await using var app = await TestApp.StartAsync();
        var (c, person, _) = await Mixed(app);
        var file = await Download(c);
        using (var wb = Open(file))
        {
            var (name, water) = change == "from-meter" ? ("M1", (int?)14) : ("P2", null);
            Fill(Sheet(wb), name, 110, water);
            file = Save(wb);
        }
        var preview = await Preview(c, file);
        if (change == "people") await c.AddTenant(Api.Tenant("Em", roomId: person));
        else if (change == "price") await WaterBillTests.Own(app, person, "person", 61_000);
        else if (change == "way") await WaterBillTests.Own(app, person, "room", 60_000);
        else if (change == "meter") await WaterBillTests.Own(app, person, "meter", 15_000);
        else await WaterBillTests.Branch(app, "none", 0);

        await c.PostAsJsonAsync("/api/invoices/import", ImportWater(preview)).ErrorOf(HttpStatusCode.Conflict);
        Assert.Empty(await Totals(c));
    }
}
