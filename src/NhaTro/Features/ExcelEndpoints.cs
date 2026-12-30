using System.Globalization;
using System.IO.Compression;
using System.Text.RegularExpressions;
using System.Xml;
using ClosedXML.Excel;
using Microsoft.EntityFrameworkCore;
using Microsoft.Net.Http.Headers;
using NhaTro.Data;
using static NhaTro.Features.InvoicesEndpoints;

namespace NhaTro.Features;

/// <summary>Bulk invoices: a template with the rooms that need one, a preview of a filled file, and the import.</summary>
public static class ExcelEndpoints
{
    public record ImportRow(int? RoomId, int? OldElectric, int? OldWater, int? NewElectric, int? NewWater, List<FeeInput?>? Fees, long? Total,
        int? TenantId = null, uint? ReadingVersion = null); // sent by the web pages, not by an Excel preview
    public record ImportInput(string? Month, List<ImportRow?>? Rows);

    private record PreviewRow(int? RoomId, string? RoomName, string? TenantName, int? OldElectric, int? NewElectric,
        int? OldWater, int? NewWater, List<FeeDto> Fees, long? Rent, long? MonthlyFees, long? Total, string Status, string? Error, string? Note = null,
        List<PendingIncident>? Incidents = null, List<HeldIncident>? HeldIncidents = null,
        int? Days = null, UsageDto? Previous = null, long? Rounding = null, string? WaterMode = null, int? WaterPeople = null);

    // Formulas and XML trees are read by recursion, and a stack overflow ends the process: no catch helps. So before the file is
    // opened, no text or attribute in it may be longer than Excel's longest formula (a formula cannot nest deeper than it is
    // long) nor elements nest deeply, and it is parsed on a stack sized for that.
    private const int MaxXmlText = 8192, MaxXmlDepth = 64, ParseStackBytes = 64 * 1024 * 1024;

    private const string Xlsx = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private const string SheetName = "Hóa đơn", MetaSheet = "_nhatro", Marker = "NHATRO-HOADON";
    private const int Version = 1;
    internal const int MaxRows = 500; // rooms in one bulk call
    private const int MaxFileBytes = 2 * 1024 * 1024, FirstRow = 3, FeeSlots = 3;
    private const long MaxUnpackedBytes = 10L * 1024 * 1024, MinExtraFee = 1_000;
    private const int ColName = 1, ColTenant = 2, ColOldE = 3, ColNewE = 4, ColOldW = 5, ColNewW = 6, ColFees = 7, ColFee1 = 8,
        ColRoomId = ColFee1 + 2 * FeeSlots, // hidden
        ColRent = ColRoomId + 1, ColNote = ColRoomId + 2; // read-only info after the id: the import never reads them

    private const string ColumnsChanged = "Các cột trong file đã bị đổi. Hãy dùng file mẫu tải từ trang này.";
    private const string Unreadable = "Không đọc được file. Hãy dùng file mẫu tải từ trang này.";
    private const string StaleReadings = "Số cũ đã thay đổi từ khi tải file. Hãy tải lại file mẫu.";
    private const string OtherWaterWay = "Cách tính nước của phòng khác với lúc tải file. Hãy tải lại file mẫu.";

    // Parsing a workbook is the one expensive step that takes a stranger's input: one at a time.
    private static readonly SemaphoreSlim ParseGate = new(1, 1);

    private static readonly string[] Headers = ["Phòng", "Người thuê", "Điện cũ", "Điện mới", "Nước cũ", "Nước mới", "Phí hằng tháng",
        "Phát sinh 1", "Số tiền 1", "Phát sinh 2", "Số tiền 2", "Phát sinh 3", "Số tiền 3", "Mã phòng"];

    /// <summary>"16/31 ngày" for a part-month, else null.</summary>
    private static string? DaysNote(int days, int monthDays) => days == monthDays ? null : $"{days}/{monthDays} ngày";

    private static (long Rent, long Fees) Prorated(long rent, IEnumerable<InvoiceFee> fees, int days, int monthDays) =>
        (Billing.Prorate(rent, days, monthDays), ProrateFees(fees, days, monthDays).Sum(f => f.Amount));

    private static string Vn(long n) => n.ToString("N0", CultureInfo.InvariantCulture).Replace(',', '.');
    private static string MonthText(DateOnly m) => m.ToString("MM/yyyy", CultureInfo.InvariantCulture);
    private static string StaleText(string room) => $"Giá hoặc số liệu phòng {room} vừa thay đổi. Hãy xem lại rồi lập.";

    private static string ReadingDownText(RoomState s, int newE, int? newW) => string.Join(" ", new[]
    {
        newE < s.OldElectric ? $"Điện mới {Vn(newE)} nhỏ hơn điện cũ {Vn(s.OldElectric)}." : null,
        newW < s.OldWater ? $"Nước mới {Vn(newW.Value)} nhỏ hơn nước cũ {Vn(s.OldWater)}." : null,
    }.Where(t => t is not null));

    /// <summary>Null when the one-off charge is fine. The label names it for the person reading the message.</summary>
    private static string? FeeProblem(string? name, long? amount, string label)
    {
        if (string.IsNullOrWhiteSpace(name)) return $"{label} thiếu tên.";
        if (amount is null) return $"{label} thiếu số tiền.";
        if (name.Contains('\0')) return $"{label} có ký tự không hợp lệ.";
        if (name.Trim().Length > 100) return $"{label}: tên tối đa 100 ký tự.";
        return amount is >= MinExtraFee and <= Billing.MaxMoney ? null : $"{label}: số tiền phải từ {Vn(MinExtraFee)} đến {Vn(Billing.MaxMoney)}.";
    }

    /// <summary>The one-off fees a bulk invoice accepts; saved readings follow it so they can always be billed.</summary>
    internal static string? FeesProblem(List<FeeInput?> fees)
    {
        if (fees.Count > Billing.MaxFees) return $"tối đa {Billing.MaxFees} khoản phát sinh.";
        return fees.Select((f, i) => FeeProblem(f?.Name, f?.Amount, $"Khoản phát sinh {i + 1}")).FirstOrDefault(x => x is not null);
    }

    public static void MapExcel(this IEndpointRouteBuilder api)
    {
        api.MapGet("/invoices/template", async (string? month, int? branchId, AppDb db, TimeProvider clock) =>
        {
            if (await BranchesEndpoints.Existing(db, branchId) is not { } bid) return BranchesEndpoints.ChooseBranch;
            if (!Billing.TryParseMonth(month, out var m)) return Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
            if (Billing.NotYet(m, clock) is { } early) return Billing.Error(400, early);
            var rooms = await PendingRooms(db, m, bid);
            if (rooms.Count == 0) return Billing.Error(409, "Tháng này không có phòng nào cần lập hóa đơn.");
            return Results.File(BuildTemplate(m, rooms), Xlsx, $"hoa-don-{Billing.FormatMonth(m)}-cn{bid}.xlsx");
        });

        // The raw file is the body, not a form: a plain cross-site form cannot send this content type.
        api.MapPost("/invoices/import/preview", async (string? month, int? branchId, HttpRequest req, AppDb db, ILogger<Program> log, TimeProvider clock) =>
        {
            if (await BranchesEndpoints.Existing(db, branchId) is not { } bid) return BranchesEndpoints.ChooseBranch;
            if (!Billing.TryParseMonth(month, out var m)) return Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
            if (Billing.NotYet(m, clock) is { } early) return Billing.Error(400, early);
            if (!MediaTypeHeaderValue.TryParse(req.ContentType, out var type) || !type.MediaType.Equals(Xlsx, StringComparison.OrdinalIgnoreCase))
                return Billing.Error(400, "Chỉ nhận file Excel .xlsx.");
            var tooBig = Billing.Error(413, "File lớn hơn 2 MB.");
            if (req.ContentLength > MaxFileBytes) return tooBig;
            var data = await ReadLimited(req.Body);
            if (data is null) return tooBig;

            (IResult? error, List<FileRow>? rows) parsed;
            await ParseGate.WaitAsync(req.HttpContext.RequestAborted);
            try
            {
                (IResult?, List<FileRow>?) read = default;
                var thread = new Thread(() => read = ParseFile(data, m, log), ParseStackBytes);
                thread.Start();
                thread.Join(); // ParseFile never throws
                parsed = read;
            }
            finally { ParseGate.Release(); }
            if (parsed.error is not null) return parsed.error;
            var rows = parsed.rows!;

            var ids = rows.Where(r => r.RoomId is >= 0 and <= int.MaxValue).Select(r => (int)r.RoomId!.Value).Distinct().ToArray();
            var states = InBranch(await LoadRooms(db, ids, m), bid);
            var roomIds = states.Keys.ToArray();
            var saved = await db.Readings.AsNoTracking().Where(r => r.Month == m && roomIds.Contains(r.RoomId)).ToDictionaryAsync(r => r.RoomId);
            var names = rows.Where(r => r.Name is not null).Select(r => r.Name!).Distinct().ToArray();
            // Which rooms carry the names typed in the file: a name of another room than the id's means the rows were sorted without the id column.
            var named = (await db.Rooms.AsNoTracking().Where(r => r.BranchId == bid && names.Contains(r.Name)).Select(r => new { r.Id, r.Name }).ToListAsync())
                .ToLookup(r => r.Name, r => r.Id);
            var repeated = rows.Where(r => !r.Blank && r.RoomId is not null).GroupBy(r => r.RoomId!.Value).Where(g => g.Count() > 1).Select(g => g.Key).ToHashSet();
            var result = new List<PreviewRow>();
            foreach (var row in rows)
            {
                var state = row.RoomId is { } id and >= 0 and <= int.MaxValue ? states.GetValueOrDefault((int)id) : null;
                if (Evaluate(row, state, state is null ? null : saved.GetValueOrDefault(state.Room.Id), m, repeated, named) is { } r)
                    result.Add(r);
            }
            return Results.Ok(new { month = Billing.FormatMonth(m), rows = result });
        });

        api.MapPost("/invoices/import", async (int? branchId, ImportInput? x, AppDb db, TimeProvider clock) =>
        {
            if (await BranchesEndpoints.Existing(db, branchId) is not { } bid) return BranchesEndpoints.ChooseBranch;
            if (x?.Rows is not { Count: >= 1 and <= MaxRows } list) return Billing.Error(400, $"Cần từ 1 đến {MaxRows} hàng.");
            if (!Billing.TryParseMonth(x.Month, out var m)) return Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
            if (Billing.NotYet(m, clock) is { } early) return Billing.Error(400, early);
            var seen = new HashSet<int>();
            foreach (var row in list)
            {
                // No new water for a room not by the meter; the old one may still come, as the readings page shows it.
                if (row?.RoomId is null || row.OldElectric is null || row.NewElectric is null || row.Total is null || row.NewWater is not null && row.OldWater is null)
                    return Billing.Error(400, "Thiếu dữ liệu.");
                if (!seen.Add(row.RoomId.Value)) return ImportError(400, "Một phòng xuất hiện hai lần.", row.RoomId);
            }

            await using var tx = await db.Database.BeginTransactionAsync();
            var ids = seen.Order().ToArray();
            await Billing.LockRooms(db, ids);
            // Read after the locks: every rule is checked against what is true now, not what the preview saw.
            var states = InBranch(await LoadRooms(db, ids, m), bid);
            var saved = await db.Readings.AsNoTracking().Where(r => r.Month == m && ids.Contains(r.RoomId)).ToDictionaryAsync(r => r.RoomId);
            var invoices = new List<Invoice>();
            foreach (var row in list)
            {
                var state = states.GetValueOrDefault(row!.RoomId!.Value);
                var name = state?.Room.Name ?? $"mã {row.RoomId}";
                IResult Reject(int status, string text) => ImportError(status, text, row.RoomId);
                if (state is null) return Reject(400, $"Không tìm thấy phòng ({name}).");
                if (OtherTenant(state, row.TenantId) is { } other) return Reject(409, other);
                var (newE, newW) = (row.NewElectric!.Value, row.NewWater);
                if (!Billing.ReadingOk(newE) || newW is not null && !Billing.ReadingOk(newW)) return Reject(400, $"Phòng {name}: chỉ số mới phải từ 0 đến {Vn(Billing.MaxReading)}.");
                var fees = row.Fees ?? [];
                if (FeesProblem(fees) is { } bad) return Reject(400, $"Phòng {name}: {bad}");

                var fail = Check(state, m, newE, newW);
                var changed = row.OldElectric != state.OldElectric || newW is not null && row.OldWater != state.OldWater;
                if (fail is { Kind: not Problem.ReadingDown }) return Reject(fail.Status == 404 ? 400 : fail.Status, $"Phòng {name}: {fail.Message}");
                if (ReadingChanged(state, saved.GetValueOrDefault(state.Room.Id), row.ReadingVersion) is { } newer) return Reject(409, newer);
                if (changed) return Reject(409, StaleText(name));
                if (fail is not null) return Reject(400, $"Phòng {name}: {ReadingDownText(state, newE, newW)}");
                var invoice = BuildInvoice(state, m, newE, newW, state.MonthlyFees,
                    fees.Select(f => new InvoiceFee { Name = f!.Name!.Trim(), Amount = f.Amount!.Value }).ToList());
                if (invoice.Total != row.Total) return Reject(409, StaleText(name));
                invoices.Add(invoice);
            }

            await AddInvoices(db, invoices);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e)) { return ImportError(409, MonthTakenText, null); }
            await tx.CommitAsync();
            return Results.Json(new { count = invoices.Count, total = invoices.Sum(i => i.Total) }, statusCode: 201);
        });
    }

    /// <summary>A room of another branch is as good as missing: a file made for one branch never bills another's rooms.</summary>
    private static Dictionary<int, RoomState> InBranch(Dictionary<int, RoomState> states, int branchId) =>
        states.Where(kv => kv.Value.Room.BranchId == branchId).ToDictionary();

    internal static IResult ImportError(int status, string error, int? roomId) => Results.Json(new { error, roomId }, statusCode: status);

    // ---- template ----

    private static byte[] BuildTemplate(DateOnly month, List<Pending> rooms)
    {
        using var wb = new XLWorkbook();
        var ws = wb.AddWorksheet(SheetName);
        var last = FirstRow + rooms.Count - 1;
        ws.Cell(1, 1).Value = $"Hóa đơn tháng {MonthText(month)}. Điền các ô màu vàng rồi nhập lại trên web. Chỉ khoản sửa chữa chắc chắn được tự cộng (đừng ghi lại ở Phát sinh). Khoản chưa chắc hiện ở bảng xem trước: muốn tính thì lập hóa đơn phòng đó trên web và tích chọn.";
        ws.Cell(1, 1).Style.Font.Bold = true;
        for (var i = 0; i < Headers.Length; i++) ws.Cell(2, i + 1).Value = Headers[i];
        var head = ws.Range(2, 1, 2, ColNote);
        head.Style.Font.Bold = true;
        head.Style.Fill.BackgroundColor = XLColor.FromHtml("#D9D9D9");
        head.Style.Alignment.WrapText = true;
        ws.Cell(2, ColRent).Value = "Tiền phòng";
        ws.Cell(2, ColNote).Value = "Ghi chú";

        var gray = XLColor.FromHtml("#E7E6E6");
        var yellow = XLColor.FromHtml("#FFF9C4");
        for (var i = 0; i < rooms.Count; i++)
        {
            var (r, p) = (FirstRow + i, rooms[i]);
            // Names come from people: always text, so a leading = + - @ can never become a formula.
            Text(ws.Cell(r, ColName), p.RoomName);
            Text(ws.Cell(r, ColTenant), p.TenantName ?? "");
            ws.Cell(r, ColOldE).Value = p.OldElectric;
            var meter = p.WaterMode == Water.Meter;
            if (meter) ws.Cell(r, ColOldW).Value = p.OldWater;
            var (rent, monthly) = Prorated(p.MonthlyRent, p.Fees.Select(f => new InvoiceFee { Name = f.Name, Amount = f.Amount }), p.Days, p.MonthDays);
            ws.Cell(r, ColFees).Value = monthly;
            ws.Cell(r, ColRent).Value = rent;
            ws.Cell(r, ColRent).Style.NumberFormat.Format = "#,##0";
            Text(ws.Cell(r, ColNote), DaysNote(p.Days, p.MonthDays) ?? "");
            ws.Cell(r, ColRoomId).Value = p.RoomId;
            foreach (var c in new[] { ColName, ColTenant, ColOldE, ColOldW, ColNewW, ColFees, ColRent, ColNote }) ws.Cell(r, c).Style.Fill.BackgroundColor = gray;
            // No meter to read: the water cells stay gray, locked and empty.
            foreach (var c in (meter ? [ColNewE, ColNewW] : new[] { ColNewE }).Concat(Enumerable.Range(ColFee1, 2 * FeeSlots)))
            {
                ws.Cell(r, c).Style.Protection.Locked = false;
                ws.Cell(r, c).Style.Fill.BackgroundColor = yellow;
            }
            for (var k = 0; k < FeeSlots; k++) ws.Cell(r, ColFee1 + 2 * k).Style.NumberFormat.Format = "@";
            Whole(ws.Cell(r, ColNewE), p.OldElectric, Billing.MaxReading, "Điện mới phải là số nguyên từ điện cũ đến 99.999.999.");
            if (meter) Whole(ws.Cell(r, ColNewW), p.OldWater, Billing.MaxReading, "Nước mới phải là số nguyên từ nước cũ đến 99.999.999.");
            for (var k = 0; k < FeeSlots; k++)
                Whole(ws.Cell(r, ColFee1 + 2 * k + 1), (int)MinExtraFee, (int)Billing.MaxMoney, "Số tiền phải là số nguyên từ 1.000 đến 1.000.000.000.");
        }
        ws.Range(FirstRow, ColOldE, last, ColOldW).Style.NumberFormat.Format = "#,##0";
        ws.Range(FirstRow, ColNewE, last, ColFees).Style.NumberFormat.Format = "#,##0";
        for (var k = 0; k < FeeSlots; k++) ws.Range(FirstRow, ColFee1 + 2 * k + 1, last, ColFee1 + 2 * k + 1).Style.NumberFormat.Format = "#,##0";

        // The fills hide Excel's own grid lines.
        var grid = ws.Range(2, 1, last, ColNote).Style.Border;
        grid.InsideBorder = grid.OutsideBorder = XLBorderStyleValues.Thin;
        grid.InsideBorderColor = grid.OutsideBorderColor = XLColor.FromHtml("#BFBFBF");
        head.Style.Alignment.Vertical = XLAlignmentVerticalValues.Center;
        foreach (var c in Enumerable.Range(ColOldE, ColFees - ColOldE + 1).Append(ColRent).Concat(Enumerable.Range(0, FeeSlots).Select(k => ColFee1 + 2 * k + 1)))
            ws.Cell(2, c).Style.Alignment.Horizontal = XLAlignmentHorizontalValues.Right;

        double[] widths = [12, 24, 12, 12, 12, 12, 16, 22, 14, 22, 14, 22, 14];
        ws.Column(ColRent).Width = 14;
        ws.Column(ColNote).Width = 14;
        for (var i = 0; i < widths.Length; i++) ws.Column(i + 1).Width = widths[i];
        ws.Column(ColRoomId).Hide();
        ws.SheetView.FreezeRows(2);
        ws.PageSetup.PageOrientation = XLPageOrientation.Landscape;
        ws.PageSetup.FitToPages(1, 0);
        ws.Protect(allowedElements: XLSheetProtectionElements.SelectEverything | XLSheetProtectionElements.FormatColumns);

        // What the import recognises as "our template", and for which month.
        var meta = wb.AddWorksheet(MetaSheet);
        meta.Cell(1, 1).Value = Marker;
        meta.Cell(2, 1).Value = Version;
        meta.Cell(3, 1).Value = Billing.FormatMonth(month);
        meta.Visibility = XLWorksheetVisibility.VeryHidden;
        ws.SetTabActive();

        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    private static void Text(IXLCell cell, string text)
    {
        cell.Style.NumberFormat.Format = "@";
        cell.SetValue(text);
    }

    private static void Whole(IXLCell cell, int min, int max, string message)
    {
        var v = cell.CreateDataValidation();
        v.WholeNumber.Between(min, max);
        v.IgnoreBlanks = true;
        v.ShowErrorMessage = true;
        v.ErrorStyle = XLErrorStyle.Stop;
        v.ErrorTitle = "Giá trị không hợp lệ";
        v.ErrorMessage = message;
    }

    // ---- reading a file ----

    /// <summary>Null when the body is over the limit. Counts what really arrives, not what the header claims.</summary>
    private static async Task<byte[]?> ReadLimited(Stream body)
    {
        using var ms = new MemoryStream();
        var buffer = new byte[81920];
        int n;
        while ((n = await body.ReadAsync(buffer)) > 0)
        {
            if (ms.Length + n > MaxFileBytes) return null;
            ms.Write(buffer, 0, n);
        }
        return ms.ToArray();
    }

    /// <summary>The cell's text, never its formula's: calculating one from an uploaded file can take minutes and gigabytes.</summary>
    private static string Plain(IXLCell cell) => cell.HasFormula ? "" : cell.GetString();

    /// <summary>Reads the sheet rows, or says why the file cannot be used. Never throws.</summary>
    private static (IResult? Error, List<FileRow>? Rows) ParseFile(byte[] data, DateOnly month, ILogger log)
    {
        try
        {
            if (!Unpackable(data)) return (Billing.Error(400, Unreadable), null);
            using var wb = new XLWorkbook(new MemoryStream(data));
            if (!wb.TryGetWorksheet(MetaSheet, out var meta) || !wb.TryGetWorksheet(SheetName, out var ws)
                || Plain(meta.Cell(1, 1)) != Marker || Plain(meta.Cell(2, 1)) != Version.ToString(CultureInfo.InvariantCulture)
                || !Billing.TryParseMonth(Plain(meta.Cell(3, 1)), out var fileMonth))
                return (Billing.Error(400, Unreadable), null);
            if (fileMonth != month)
                return (Billing.Error(400, $"File này là của tháng {MonthText(fileMonth)}, không phải tháng {MonthText(month)}."), null);
            // Deleted, inserted or swapped rows and columns would put numbers under the wrong heading.
            for (var i = 0; i < Headers.Length; i++)
                if (Plain(ws.Cell(2, i + 1)).Trim() != Headers[i]) return (Billing.Error(400, ColumnsChanged), null);
            var used = ws.RowsUsed(XLCellsUsedOptions.Contents).Where(r => r.RowNumber() >= FirstRow).ToList();
            if (used.Count > MaxRows) return (Billing.Error(400, $"File có hơn {MaxRows} hàng."), null);
            return (null, used.Select(r => ReadRow(ws, r.RowNumber())).ToList());
        }
        catch (Exception e)
        {
            log.LogWarning(e, "Could not read an uploaded invoice workbook");
            return (Billing.Error(400, Unreadable), null);
        }
    }

    /// <summary>False for a broken zip, one that unpacks to more than the limit, or one with XML that is not safe to open. Counts the bytes it really gets: the declared sizes can lie.</summary>
    private static bool Unpackable(byte[] data)
    {
        try
        {
            using var zip = new ZipArchive(new MemoryStream(data), ZipArchiveMode.Read);
            if (zip.Entries.Sum(e => e.Length) > MaxUnpackedBytes) return false;
            long total = 0;
            var buffer = new byte[81920];
            foreach (var e in zip.Entries)
            {
                // A part cut into pieces could not be checked piece by piece; Excel and LibreOffice do not write them.
                if (e.FullName.EndsWith(".piece", StringComparison.OrdinalIgnoreCase)) return false;
                using var s = e.Open();
                using var part = new MemoryStream();
                int n;
                while ((n = s.Read(buffer)) > 0)
                {
                    if ((total += n) > MaxUnpackedBytes) return false;
                    part.Write(buffer, 0, n);
                }
                part.Position = 0;
                if (!SafeXml(part)) return false;
            }
            return true;
        }
        catch (Exception) { return false; }
    }

    /// <summary>Every part is read as XML whatever its name says, in whatever encoding it declares.</summary>
    private static bool SafeXml(Stream part)
    {
        var started = false;
        try
        {
            using var xml = XmlReader.Create(part, new XmlReaderSettings 
            {
                IgnoreComments = true, IgnoreProcessingInstructions = true, CheckCharacters = false,
                DtdProcessing = DtdProcessing.Ignore, // Prohibit throws before the first node, which would pass for "not XML"
            });
            var lengths = new int[MaxXmlDepth + 2]; // text so far of the element open at each depth, however it is split up
            while (xml.Read())
            {
                started = true;
                if (xml.Depth > MaxXmlDepth) return false;
                if (xml.NodeType == XmlNodeType.Element)
                {
                    lengths[xml.Depth + 1] = 0;
                    while (xml.MoveToNextAttribute())
                        if (xml.Value.Length > MaxXmlText) return false;
                    xml.MoveToElement();
                }
                else if (xml.NodeType is XmlNodeType.Text or XmlNodeType.CDATA && (lengths[xml.Depth] += xml.Value.Length) > MaxXmlText) return false;
            }
            return true;
        }
        // Not XML at all (a picture, printer settings): nothing reads it as formulas. Broken after a good start is refused.
        catch (XmlException) { return !started; }
    }

    private record Cv(long? Value, string? Error);

    /// <summary>Everything read from one row, before it is compared with the database.</summary>
    private record FileRow(long? RoomId, string? Name, List<string> Errors, Cv OldE, Cv OldW, Cv NewE, Cv NewW, List<(string? Name, Cv Amount, string? Error)> Fees, bool NoRoomId, bool Blank);

    // "46.500", "46 500", "1,000": thousands groups with one separator, nothing else.
    // ASCII digits only; groups of three after a first group of one to three digits that does not start with 0; one separator throughout.
    private static readonly Regex Grouped = new(@"^(?:[0-9]+|[1-9][0-9]{0,2}([.,\u0020\u00A0\u202F])[0-9]{3}(?:\1[0-9]{3})*)\z", RegexOptions.CultureInvariant);
    private static string NoResult(string label) => $"{label} là công thức chưa có kết quả. Hãy mở file bằng Excel, lưu lại rồi nhập.";

    private static Cv ReadWhole(IXLCell cell, string label)
    {
        var v = cell.HasFormula ? cell.CachedValue : cell.Value; // a formula counts by the result stored in the file
        if (cell.HasFormula && v.IsBlank) return new(null, NoResult(label));
        switch (v.Type)
        {
            case XLDataType.Blank: return new(null, null);
            case XLDataType.Number when cell.DataType == XLDataType.DateTime: // a date is a number with a date format
                return new(null, $"{label} không phải là số hợp lệ.");
            case XLDataType.Number:
                var d = v.GetNumber();
                return d == Math.Floor(d) && Math.Abs(d) < 1e15 ? new((long)d, null) : new(null, $"{label} phải là số nguyên.");
            case XLDataType.Text:
                var t = v.GetText().Trim();
                if (t.Length == 0) return new(null, null);
                return Grouped.IsMatch(t) && t.Count(char.IsAsciiDigit) <= 15
                    ? new(long.Parse(new string(t.Where(char.IsAsciiDigit).ToArray()), CultureInfo.InvariantCulture), null)
                    : new(null, $"{label} phải là số nguyên (ví dụ 46500 hoặc 46.500).");
            default: return new(null, $"{label} không phải là số hợp lệ.");
        }
    }

    private static (string? Name, string? Error) ReadText(IXLCell cell, string label)
    {
        var v = cell.HasFormula ? cell.CachedValue : cell.Value;
        if (cell.HasFormula && v.IsBlank) return (null, NoResult(label));
        return v.Type switch
        {
            XLDataType.Blank => (null, null),
            XLDataType.Text when v.GetText().Contains('\0') => (null, $"{label} có ký tự không hợp lệ."), // PostgreSQL refuses it
            XLDataType.Text => (v.GetText().Trim() is { Length: > 0 } s ? s : null, null),
            XLDataType.Number => (v.GetNumber().ToString(CultureInfo.InvariantCulture), null),
            _ => (null, $"{label} không đọc được."),
        };
    }

    private static FileRow ReadRow(IXLWorksheet ws, int r)
    {
        var errors = new List<string>();
        var room = ReadWhole(ws.Cell(r, ColRoomId), "Mã phòng");
        var (oldE, oldW) = (ReadWhole(ws.Cell(r, ColOldE), "Điện cũ"), ReadWhole(ws.Cell(r, ColOldW), "Nước cũ"));
        var (newE, newW) = (ReadWhole(ws.Cell(r, ColNewE), "Điện mới"), ReadWhole(ws.Cell(r, ColNewW), "Nước mới"));
        var fees = new List<(string?, Cv, string?)>();
        for (var k = 0; k < FeeSlots; k++)
        {
            var (name, nameError) = ReadText(ws.Cell(r, ColFee1 + 2 * k), $"Phát sinh {k + 1}");
            fees.Add((name, ReadWhole(ws.Cell(r, ColFee1 + 2 * k + 1), $"Số tiền {k + 1}"), nameError));
        }
        var blank = newE is { Value: null, Error: null } && newW is { Value: null, Error: null }
            && fees.All(f => f.Item1 is null && f.Item2 is { Value: null, Error: null } && f.Item3 is null);
        var (roomName, roomNameError) = ReadText(ws.Cell(r, ColName), "Phòng");
        if (roomNameError is not null) errors.Add(roomNameError);
        if (room.Error is not null) errors.Add("Mã phòng không hợp lệ.");
        return new(room.Value, roomName, errors, oldE, oldW, newE, newW, fees, room.Value is null && room.Error is null, blank);
    }

    private static int? Int(long? v) => v is >= int.MinValue and <= int.MaxValue ? (int)v : null;

    /// <summary>Turns a file row into a preview row, or null for a row that is ignored. Names shown come from the database.</summary>
    private static PreviewRow? Evaluate(FileRow f, RoomState? s, Reading? saved, DateOnly month, HashSet<long> repeated, ILookup<string, int> named)
    {
        if (f.NoRoomId && f.Blank) return null; // an empty row
        var fees = f.Fees.Where(x => x.Name is not null && x.Amount.Value is not null)
            .Select(x => new FeeDto(x.Name!, x.Amount.Value!.Value)).ToList();
        var period = s is null ? null : DefaultPeriod(s, month);
        var (rent, monthly) = s is null ? ((long?)null, (long?)null)
            : Prorated(s.Room.MonthlyRent, s.MonthlyFees, period!.Days, period.MonthDays);
        var note = period is null ? null : DaysNote(period.Days, period.MonthDays);
        // Billing deletes the saved row: say which of the present tenant's fees the file would leave out.
        var left = saved is null || saved.TenantId != s?.TenantId ? []
            : saved.Fees.Where(x => !fees.Any(y => y.Name.Trim() == x.Name && y.Amount == x.Amount)).Select(x => $"{x.Name} {Vn(x.Amount)} đ").ToList();
        if (left.Count > 0) note = string.Join(" · ", new[] { note, $"Đã lưu phí {string.Join(", ", left)}, chưa có trong file." }.Where(t => t is not null));
        var mode = s?.Prices.WaterMode;
        var meter = mode is null or Water.Meter;
        int? oldWater = meter ? s?.OldWater : null;
        int? people = mode == Water.Person ? s!.People : null;
        PreviewRow Bad(params string[] errors) => new(s?.Room.Id ?? Int(f.RoomId), s?.Room.Name, s?.TenantName, s?.OldElectric, Int(f.NewE.Value), oldWater,
            meter ? Int(f.NewW.Value) : null, fees, rent, monthly, null, "error", string.Join(" ", errors), note, WaterMode: mode, WaterPeople: people);

        if (f.NoRoomId) return Bad("Hàng này không có mã phòng.");
        if (f.Errors.Count > 0) return Bad([.. f.Errors]);
        if (s is null) return Bad($"Không tìm thấy phòng (mã {f.RoomId}).");
        if (f.Blank) return new(s.Room.Id, s.Room.Name, s.TenantName, s.OldElectric, null, oldWater, null, [], rent,
            monthly, null, "skipped", null, note, WaterMode: mode, WaterPeople: people);
        if (repeated.Contains(s.Room.Id)) return Bad("Phòng này xuất hiện hai lần trong file."); // every copy: nobody can tell which is right
        if (f.Name is not null && f.Name != s.Room.Name && named[f.Name].Any(id => id != s.Room.Id))
            return Bad($"Hàng này ghi phòng {f.Name} nhưng mã là của phòng {s.Room.Name}. Hãy tải lại file mẫu.");

        // Every problem of the row is reported: the room's state first, then stale readings, then the values typed.
        var errors = new List<string>();
        var roomProblem = Check(s, month, s.OldElectric, oldWater);
        if (roomProblem is not null) errors.Add(roomProblem.Message);
        // The template fills the old water cell for the meter alone, so the water cells tell which way the file was made for.
        static bool Empty(Cv v) => v is { Value: null, Error: null };
        var otherWay = meter ? Empty(f.OldW) && Empty(f.NewW) : !Empty(f.OldW) || !Empty(f.NewW);
        var stale = f.OldE.Value != s.OldElectric || meter && !otherWay && f.OldW.Value != s.OldWater;
        if (roomProblem?.Kind != Problem.MonthTaken) // billed meanwhile: a new template would not help
        {
            if (stale) errors.Add(StaleReadings);
            if (otherWay) errors.Add(OtherWaterWay);
        }
        void ReadingProblems(Cv v, string label, string missing, string unit, int old)
        {
            if (v.Error is not null) errors.Add(v.Error);
            else if (v.Value is null) errors.Add(missing);
            else if (v.Value is < 0 or > Billing.MaxReading) errors.Add($"{label} phải từ 0 đến {Vn(Billing.MaxReading)}.");
            else if (!stale && v.Value < old) errors.Add($"{label} {Vn(v.Value.Value)} nhỏ hơn {unit} cũ {Vn(old)}.");
        }
        ReadingProblems(f.NewE, "Điện mới", "Thiếu điện mới.", "điện", s.OldElectric);
        if (meter && !otherWay) ReadingProblems(f.NewW, "Nước mới", "Thiếu nước mới.", "nước", s.OldWater);
        for (var k = 0; k < f.Fees.Count; k++)
        {
            var (name, amount, nameError) = f.Fees[k];
            if (nameError is not null) errors.Add(nameError);
            if (amount.Error is not null) errors.Add(amount.Error);
            else if (nameError is null && (name is not null || amount.Value is not null) && FeeProblem(name, amount.Value, $"Phát sinh {k + 1}") is { } bad) errors.Add(bad);
        }
        if (errors.Count > 0) return Bad([.. errors]);

        var invoice = BuildInvoice(s, month, (int)f.NewE.Value!.Value, Int(f.NewW.Value), s.MonthlyFees,
            fees.Select(x => new InvoiceFee { Name = x.Name, Amount = x.Amount }).ToList());
        return new(s.Room.Id, s.Room.Name, s.TenantName, s.OldElectric, invoice.NewElectric, oldWater, meter ? invoice.NewWater : null, fees,
            rent, monthly, invoice.Total, "ok", null, note,
            invoice.Incidents.Select(i => new PendingIncident(i.Id, i.Title, i.Cost, i.ReportedOn)).ToList(),
            HeldList(s, period!), period!.Days, PreviousUsage(s.Last, month), invoice.Rounding, mode, people);
    }
}
