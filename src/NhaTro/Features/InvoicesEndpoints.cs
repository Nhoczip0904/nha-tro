using System.Globalization;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

public static class InvoicesEndpoints
{
    // MonthlyFees: the room's monthly fees (full-month amounts, the server prorates) as changed for this invoice only; left out means as set on the room.
    // Days: bill fewer days than the default, counted back from the month end.
    public record CreateInput(int? RoomId, string? Month, int? NewElectric, int? NewWater, List<FeeInput?>? Fees, List<FeeInput?>? MonthlyFees, int? Days = null, List<int>? IncidentIds = null,
        int? TenantId = null, uint? ReadingVersion = null, int? WaterPeople = null, string? WaterMode = null); // what the page saw, see OtherTenant, ReadingChanged and WaterFits
    public record EditInput(int? NewElectric, int? NewWater, List<FeeInput?>? Fees, uint? Version = null, int? WaterPeople = null); // as the form was opened
    // Due: what the slip that was sent asks for; left out means unchecked.
    public record SentInput(bool? Sent, long? Due = null);
    public record FeeInput(string? Name, long? Amount)
    {
        private readonly int? _incidentId;
        /// <summary>The repair this line charges. <see cref="SaysIncident"/> tells a null apart from a client that sends none at all.</summary>
        public int? IncidentId { get => _incidentId; init { _incidentId = value; SaysIncident = true; } }
        public bool SaysIncident { get; private init; }
    }
    /// <summary>The move-out invoice asked for with a move-out: new readings and one-off fees.</summary>
    // IncidentIds, here and on CreateInput: the repairs to bill; left out means every billable one.
    public record ClosingInput(int? NewElectric, int? NewWater, List<FeeInput?>? Fees, List<int>? IncidentIds = null, int? WaterPeople = null, string? WaterMode = null);
    public record PendingIncident(int Id, string Title, long Cost, DateOnly ReportedOn);
    /// <summary>A repair not billed by itself, and why; asking for its id still bills it.</summary>
    public record HeldIncident(int Id, string Title, long Cost, DateOnly ReportedOn, string Reason);
    public record FeeDto(string Name, long Amount, int? IncidentId = null);

    public record InvoiceDto(int Id, int RoomId, string RoomName, string Month, string TenantName, string? Phone,
        long Rent, int OldElectric, int NewElectric, long ElectricPrice, int OldWater, int NewWater, long WaterPrice,
        List<FeeDto> Fees, long? Rounding, long Total, DateTime? PaidAt, bool IsLatest, bool CanDelete,
        bool Closing, DateOnly? FromDate, DateOnly? ToDate, int Days, int MonthDays, int BranchId,
        long Paid, List<PaymentDto> Payments, List<OldDebtDto> OldDebt, int? TenantId, UsageDto? Previous, DateTime? SentAt, uint Version,
        string WaterMode, int? WaterPeople, long WaterFixed);
    /// <summary>What the room used on the invoice before, over how many days. Null when that was not this month or the last: the readings then span more.</summary>
    /// <remarks>Water is null when no meter counted it.</remarks>
    public record UsageDto(int Electric, int? Water, int Days);
    internal record UsageRow(DateOnly Month, int NewElectric, int NewWater, int Electric, int Water, DateOnly? FromDate, DateOnly? ToDate, string WaterMode);
    public record PaymentDto(Guid BatchId, long Amount, DateOnly PaidOn, string Method);
    /// <summary>What an earlier invoice of the same room and person still owes.</summary>
    public record OldDebtDto(string Month, long Owed);
    internal record OldDebtRow(DateOnly Month, long Owed);

    /// <summary>Rent and fees are full-month amounts; Days of MonthDays is what the new invoice bills.</summary>
    public record Pending(int RoomId, string RoomName, string? TenantName, long MonthlyRent, int OldElectric, int OldWater, List<FeeDto> Fees,
        int Days, int MonthDays, int BranchId, long ElectricPrice, long WaterPrice, List<PendingIncident> Incidents, List<HeldIncident> HeldIncidents,
        UsageDto? Previous, SavedReading? Saved, int? TenantId, string WaterMode, int People);
    /// <summary>What was noted down for the room and month, see <see cref="ReadingsEndpoints"/>.</summary>
    public record SavedReading(int? NewElectric, int? NewWater, List<FeeDto> Fees, uint Version);

    // EF cannot format the month, so the query returns the DateOnly and it is formatted afterwards.
    internal record Row(int Id, int RoomId, string RoomName, DateOnly Month, string TenantName, string? Phone,
        long Rent, int OldElectric, int NewElectric, long ElectricPrice, int OldWater, int NewWater, long WaterPrice,
        List<FeeDto> Fees, long? Rounding, long Total, DateTime? PaidAt, bool IsLatest, bool Closing, DateOnly? FromDate, DateOnly? ToDate, int BranchId,
        long Paid, List<PaymentDto> Payments, List<OldDebtRow> OldDebt, int? TenantId, UsageRow? Previous, DateTime? SentAt, uint Version,
        string WaterMode, int? WaterPeople, long WaterFixed);

    // Filter and order the source before this: EF cannot filter on a constructor projection.
    internal static IQueryable<Row> Rows(AppDb db, IQueryable<Invoice> q) => q.AsNoTracking().AsSingleQuery().Select(i => new Row(i.Id, i.RoomId,
        i.Room.Name, i.Month, i.TenantName,
        // The invoice's own person wherever they live now; without one, only a main tenant of the room with that name.
        i.TenantId != null ? db.Tenants.Where(t => t.Id == i.TenantId).Select(t => t.Phone).FirstOrDefault()
            : i.Room.Tenants.Where(t => t.IsMain && t.Name == i.TenantName).Select(t => t.Phone).FirstOrDefault(), i.Rent, i.OldElectric, i.NewElectric, i.ElectricPrice,
        i.OldWater, i.NewWater, i.WaterPrice,
        i.Fees.OrderBy(f => f.Id).Select(f => new FeeDto(f.Name, f.Amount, f.IncidentId)).ToList(), i.Rounding, i.Total, i.PaidAt,
        !db.Invoices.Any(o => o.RoomId == i.RoomId && (o.Month > i.Month || o.Month == i.Month && o.Id > i.Id)), i.Closing, i.FromDate, i.ToDate, i.Room.BranchId,
        i.Paid, i.Payments.OrderBy(p => p.PaidOn).ThenBy(p => p.Id).Select(p => new PaymentDto(p.BatchId, p.Amount, p.PaidOn, p.Method)).ToList(),
        // "Earlier" as in the spreading of a collection: by month, then Id.
        db.Invoices.Where(o => o.RoomId == i.RoomId && o.Paid < o.Total
                && (i.TenantId == null ? o.TenantId == null && o.TenantName == i.TenantName : o.TenantId == i.TenantId)
                && (o.Month < i.Month || o.Month == i.Month && o.Id < i.Id))
            .OrderBy(o => o.Month).ThenBy(o => o.Id).Select(o => new OldDebtRow(o.Month, o.Total - o.Paid)).ToList(), i.TenantId,
        db.Invoices.Where(o => o.RoomId == i.RoomId && (o.Month < i.Month || o.Month == i.Month && o.Id < i.Id))
            .OrderByDescending(o => o.Month).ThenByDescending(o => o.Id)
            .Select(o => new UsageRow(o.Month, o.NewElectric, o.NewWater, o.NewElectric - o.OldElectric, o.NewWater - o.OldWater, o.FromDate, o.ToDate, o.WaterMode)).FirstOrDefault(),
        i.SentAt, i.Version, i.WaterMode, i.WaterPeople, i.WaterFixed));

    private static int DaysOf(DateOnly month, DateOnly? from, DateOnly? to) =>
        from is { } f && to is { } t ? t.DayNumber - f.DayNumber + 1 : DateTime.DaysInMonth(month.Year, month.Month);

    internal static UsageDto? PreviousUsage(UsageRow? last, DateOnly month) =>
        last is null || last.Month < month.AddMonths(-1) ? null
            : new(last.Electric, last.WaterMode == Water.Meter ? last.Water : null, DaysOf(last.Month, last.FromDate, last.ToDate));

    internal static InvoiceDto ToDto(Row r) => new(r.Id, r.RoomId, r.RoomName, Billing.FormatMonth(r.Month), r.TenantName,
        r.Phone, r.Rent, r.OldElectric, r.NewElectric, r.ElectricPrice, r.OldWater, r.NewWater, r.WaterPrice,
        r.Fees, r.Rounding, r.Total, r.PaidAt, r.IsLatest, r.IsLatest && r.Paid == 0, r.Closing, r.FromDate, r.ToDate,
        DaysOf(r.Month, r.FromDate, r.ToDate),
        DateTime.DaysInMonth(r.Month.Year, r.Month.Month), r.BranchId, r.Paid, r.Payments,
        r.OldDebt.Select(o => new OldDebtDto(Billing.FormatMonth(o.Month), o.Owed)).ToList(), r.TenantId,
        PreviousUsage(r.Previous, r.Month), r.SentAt, r.Version, r.WaterMode, r.WaterPeople, r.WaterFixed);

    private static async Task<InvoiceDto> One(AppDb db, int id) =>
        ToDto(await Rows(db, db.Invoices.Where(i => i.Id == id)).SingleAsync());

    internal const string NoDaysText = "Hóa đơn trả phòng đã tính đến hết tháng nên không còn ngày nào để lập hóa đơn thường.";
    internal const string MonthTakenText = "Phòng đã có hóa đơn cho tháng này hoặc tháng sau đó.";
    private static readonly IResult NotFound = Billing.Error(404, "Không tìm thấy hóa đơn.");
    private static readonly IResult BadReadings = Billing.Error(400, "Chỉ số mới phải từ 0 đến 99.999.999.");
    private static readonly IResult ReadingDown = Billing.Error(400, "Chỉ số mới không được nhỏ hơn chỉ số cũ.");
    private const string WaterChangedText = "Cách tính nước vừa đổi. Hãy tải lại trang rồi lập.";
    private static readonly IResult BadPeople = Billing.Error(400, $"Số người phải từ 1 đến {Water.MaxPeople}.");
    private static readonly IResult MonthTaken = Billing.Error(409, MonthTakenText);
    private static readonly IResult NotDeletable = Billing.Error(409,
        "Chỉ xóa được hóa đơn mới nhất của phòng và chưa thanh toán.");
    private static readonly IResult ReadingsLocked = Billing.Error(409,
        "Phòng đã có hóa đơn tháng sau nên không đổi được số điện nước của hóa đơn này, chỉ sửa được các khoản phí.");

    private static bool BadReadingsSent(int? newElectric, int? newWater) =>
        !Billing.ReadingOk(newElectric) || newWater is not null && !Billing.ReadingOk(newWater);

    private static bool BadPeopleSent(int? people) => people is < 1 or > Water.MaxPeople;

    /// <summary>A new water reading goes with the meter alone, and must come with it; a number of people only with per person.
    /// <paramref name="shown"/> is the way the page showed: fixed, not billed and per person can send the same fields. Left out, it is not checked.</summary>
    private static bool WaterFits(string mode, int? newWater, int? people, string? shown = null) =>
        (shown is null || shown == mode) && (newWater is not null) == (mode == Water.Meter) && (people is null || mode == Water.Person);

    internal static string? ValidateFees(List<FeeInput?>? fees, int max)
    {
        if (fees is null) return null;
        if (fees.Count > max) return $"Mỗi hóa đơn tối đa {max} khoản phí.";
        if (fees.Any(f => string.IsNullOrWhiteSpace(f?.Name) || f.Name.Trim().Length > 100 || Billing.HasNul(f.Name)))
            return "Mỗi khoản phí cần có tên, tối đa 100 ký tự.";
        return fees.All(f => f!.Amount is > 0 and <= Billing.MaxMoney) ? null : "Số tiền mỗi khoản phí phải từ 1 đến 1.000.000.000.";
    }

    internal static List<InvoiceFee> ToFees(List<FeeInput?>? fees) =>
        fees?.Select(f => new InvoiceFee { Name = f!.Name!.Trim(), Amount = f.Amount!.Value }).ToList() ?? [];

    /// <summary>Rooms that are active, have a main tenant and nothing to settle the month: no regular invoice for it and no invoice after it. Sorted as the page shows them.</summary>
    internal static async Task<List<Pending>> PendingRooms(AppDb db, DateOnly m, int? branchId = null)
    {
        var rooms = db.Rooms.AsNoTracking().Where(r => r.IsActive && r.Tenants.Any(t => t.IsMain)
            && !db.Invoices.Any(i => i.RoomId == r.Id && (i.Month > m || i.Month == m && !i.Closing)));
        if (branchId is { } b) rooms = rooms.Where(r => r.BranchId == b);
        var ids = await rooms.OrderBy(r => r.Name).Select(r => r.Id).ToArrayAsync();
        var states = await LoadRooms(db, ids, m);
        var saved = await db.Readings.AsNoTracking().Where(x => x.Month == m && ids.Contains(x.RoomId)).ToDictionaryAsync(x => x.RoomId);
        // A room deleted since the ids query is skipped; one with no day left is not billable (Check would refuse it).
        return ids.Where(states.ContainsKey).Select(id => states[id]).Where(s => DefaultPeriod(s, m).Days > 0).Select(s =>
        {
            var p = DefaultPeriod(s, m);
            return new Pending(s.Room.Id, s.Room.Name, s.TenantName, s.Room.MonthlyRent, s.OldElectric, s.OldWater,
                s.MonthlyFees.Select(f => new FeeDto(f.Name, f.Amount)).ToList(), p.Days, p.MonthDays, s.Room.BranchId, s.Prices.ElectricPrice, s.Prices.WaterPrice,
                Billable(s, p).Select(x => new PendingIncident(x.Id, x.Title, x.Cost, x.ReportedOn)).ToList(),
                HeldList(s, p), PreviousUsage(s.Last, m),
                // Another person's readings are not offered to the one there now.
                saved.TryGetValue(s.Room.Id, out var x) && x.TenantId == s.TenantId
                    ? new SavedReading(x.NewElectric, s.Prices.WaterMode == Water.Meter ? x.NewWater : null,
                        x.Fees.Select(f => new FeeDto(f.Name, f.Amount)).ToList(), x.Version) : null,
                s.TenantId, s.Prices.WaterMode, s.People);
        }).ToList();
    }

    /// <summary>Why the room cannot be billed for the person the page showed; null when it can, or the page did not say.</summary>
    internal static string? OtherTenant(RoomState s, int? tenantId) =>
        tenantId is { } t && t != s.TenantId ? $"Phòng {s.Room.Name} đã đổi khách. Hãy xem lại rồi lập." : null;

    /// <summary>Billing deletes the saved reading, so one the page has not seen refuses it. Version 0 = the page saw none;
    /// another person's row counts as none; left out means unchecked.</summary>
    internal static string? ReadingChanged(RoomState s, Reading? saved, uint? version) =>
        version is { } v && v != (saved is not null && saved.TenantId == s.TenantId ? saved.Version : 0)
            ? $"Số phòng {s.Room.Name} vừa được sửa ở máy khác. Hãy xem lại rồi lập." : null;

    /// <summary>Everything an invoice for the room depends on, read once. ClosedUntil: end of the latest move-out invoice of the month.
    /// MovedIn: see <see cref="OccupiedSince"/>.</summary>
    internal record RoomState(Room Room, string? TenantName, UsageRow? Last, List<InvoiceFee> MonthlyFees,
        Prices Prices, bool HasRegular = false, // closing invoices always have ToDate: DB CHECK on invoices
         DateOnly? ClosedUntil = null, DateOnly? MovedIn = null, List<Incident>? Unbilled = null, int? TenantId = null,
         List<(Incident Incident, string Reason)>? Withheld = null, int People = 0)
    {
        public DateOnly? LastMonth => Last?.Month;
        public int OldElectric => Last?.NewElectric ?? Room.InitialElectric;
        /// <remarks>Back on the meter: what it showed then, not what the last invoice without it carried over.</remarks>
        public int OldWater => Last is null ? Room.InitialWater
            : Last.WaterMode != Water.Meter && Room.WaterStart is { } start ? start : Last.NewWater;
    }

    /// <summary>What the room is charged by: the electricity price of its branch; the way and price of water its own, else the branch's.</summary>
    internal record Prices(long ElectricPrice, long WaterPrice, string WaterMode);

    /// <summary>The stretch an invoice bills. Days is 0 when the move-out invoice already covers the month's last day.</summary>
    internal record Period(DateOnly From, DateOnly To, int MonthDays)
    {
        public int Days => Math.Max(0, To.DayNumber - From.DayNumber + 1);
        public bool IsWholeMonth => Days == MonthDays;
    }

    /// <summary>One start-day rule for every invoice: the latest of the 1st, the day after a move-out in the month and the move-in of the first
    /// person into an empty room, inside the month. Ends at the month end. Move-out and Excel use this too.</summary>
    internal static Period DefaultPeriod(RoomState s, DateOnly month)
    {
        var end = month.AddMonths(1).AddDays(-1);
        var from = month;
        if (s.ClosedUntil is { } closed && closed.AddDays(1) > from) from = closed.AddDays(1);
        if (s.MovedIn is { } moved && moved > from && moved <= end) from = moved;
        return new(from, end, end.Day);
    }

    /// <summary>Days counts back from the month end; null or the default keeps the default period.</summary>
    internal static Period PeriodFor(RoomState s, DateOnly month, int? days)
    {
        var p = DefaultPeriod(s, month);
        return days is { } d ? p with { From = p.To.AddDays(1 - d) } : p;
    }

    internal enum Problem { NotFound, Inactive, MonthTaken, ReadingDown, NoDaysLeft, WaterChanged }
    internal record Fail(Problem Kind, int Status, string Message);

    /// <summary>A constant number of queries for any number of rooms. Call it after locking the rooms. Unknown ids are missing from the result.</summary>
    internal static async Task<Dictionary<int, RoomState>> LoadRooms(AppDb db, int[] ids, DateOnly month)
    {
        var rooms = await db.Rooms.AsNoTracking().Where(r => ids.Contains(r.Id)).Select(r => new
        {   // Newest first: the later month, and in one month the one made later.
            Room = r,
            Tenant = r.Tenants.Where(t => t.IsMain).Select(t => new { t.Id, t.Name }).FirstOrDefault(),
            Last = db.Invoices.Where(i => i.RoomId == r.Id).OrderByDescending(i => i.Month).ThenByDescending(i => i.Id)
                .Select(i => new UsageRow(i.Month, i.NewElectric, i.NewWater, i.NewElectric - i.OldElectric, i.NewWater - i.OldWater, i.FromDate, i.ToDate, i.WaterMode)).FirstOrDefault(),
            People = r.Tenants.Count(),
            HasRegular = db.Invoices.Any(i => i.RoomId == r.Id && i.Month == month && !i.Closing),
            ClosedUntil = db.Invoices.Where(i => i.RoomId == r.Id && i.Month == month && i.Closing).Max(i => i.ToDate),
            // The room's own branch: one query for every room, never the first branch's.
            Prices = db.Settings.Where(s => s.BranchId == r.BranchId).Select(s => new Prices(s.ElectricPrice, s.WaterPrice, s.WaterMode)).FirstOrDefault(),
        }).ToListAsync();
        // One query for every room's stays: who is in now decides the start day and which repairs are theirs.
        var stays = (await db.Stays.AsNoTracking().Where(x => ids.Contains(x.RoomId))
            .Select(x => new { x.RoomId, x.IsOpen, x.MovedIn, x.MovedOut, x.TenantId }).ToListAsync()).ToLookup(x => x.RoomId);
        var unbilled = (await db.Incidents.AsNoTracking().Where(x => ids.Contains(x.RoomId) && x.InvoiceId == null && x.ChargeTenant && x.Cost > 0)
            .OrderBy(x => x.ReportedOn).ThenBy(x => x.Id).ToListAsync()).ToLookup(x => x.RoomId);
        var fees = (await db.Set<RoomFee>().AsNoTracking().Where(f => ids.Contains(f.RoomId)).OrderBy(f => f.FeeItemId)
            .Select(f => new { f.RoomId, f.FeeItem.Name, Amount = f.Amount ?? f.FeeItem.Amount }).ToListAsync())
            .ToLookup(f => f.RoomId);
        return rooms.ToDictionary(r => r.Room.Id, r =>
        {
            var here = stays[r.Room.Id].Select(x => new StayRow(x.IsOpen, x.MovedIn, x.MovedOut, x.TenantId)).ToList();
            var repairs = unbilled[r.Room.Id].Select(x => (Incident: x, Reason: WhyWithheld(here, r.Tenant?.Id, x.ReportedOn))).ToList();
            var prices = r.Prices ?? throw new InvalidOperationException($"Branch {r.Room.BranchId} has no settings row");
            if (r.Room.WaterMode is { } own) prices = prices with { WaterMode = own, WaterPrice = r.Room.WaterPrice!.Value };
            return new RoomState(r.Room, r.Tenant?.Name, r.Last,
                fees[r.Room.Id].Select(f => new InvoiceFee { Name = f.Name, Amount = f.Amount }).ToList(),
                prices, r.HasRegular, r.ClosedUntil,
                OccupiedSince(here.Select(x => (x.IsOpen, x.MovedIn, x.MovedOut))),
                repairs.Where(x => x.Reason is null).Select(x => x.Incident).ToList(), r.Tenant?.Id,
                repairs.Where(x => x.Reason is not null).Select(x => (x.Incident, x.Reason!)).ToList(), r.People);
        });
    }

    private record StayRow(bool IsOpen, DateOnly? MovedIn, DateOnly? MovedOut, int? TenantId);

    private const string BeforeThem = "Ghi nhận trước ngày người đứng tên nhận phòng.";
    private const string HandoverDay = "Ghi nhận đúng ngày nhận phòng, có thể còn là của người trước.";
    private const string NoMoveIn = "Người đứng tên chưa có ngày nhận phòng, không chắc là của họ.";

    /// <summary>Why a repair of that day is not billed by itself; null when it is. Only the main tenant's present stay and
    /// the days others left are looked at: anything those do not settle is for the owner to tick.</summary>
    private static string? WhyWithheld(List<StayRow> stays, int? main, DateOnly day)
    {
        var now = stays.FirstOrDefault(x => x.IsOpen && x.TenantId == main);
        var closed = stays.Where(x => !x.IsOpen);
        // Without a date: only when nobody else was ever recorded leaving (an empty room's repair would pass any date test).
        if (now?.MovedIn is not { } since) return now is not null && closed.All(x => x.TenantId == main && x.MovedOut < day) ? null : NoMoveIn;
        if (day < since) return BeforeThem;
        return day == since && closed.Any(x => x.TenantId != main && (x.MovedOut is null || x.MovedOut == day)) ? HandoverDay : null;
    }

    /// <summary>The repairs an invoice for the period bills.</summary>
    internal static IEnumerable<Incident> Billable(RoomState s, Period p) => s.Unbilled?.Where(x => x.ReportedOn <= p.To) ?? [];

    internal static IEnumerable<(Incident Incident, string Reason)> Held(RoomState s, Period p) =>
        s.Withheld?.Where(x => x.Incident.ReportedOn <= p.To) ?? [];

    internal static List<HeldIncident> HeldList(RoomState s, Period p) =>
        Held(s, p).Select(x => new HeldIncident(x.Incident.Id, x.Incident.Title, x.Incident.Cost, x.Incident.ReportedOn, x.Reason)).ToList();

    /// <summary>What an invoice bills: by itself the billable repairs; asked for by id, a withheld one too.</summary>
    private static List<Incident> Chosen(RoomState s, Period p, List<int>? ids) => ids is null
        ? Billable(s, p).ToList()
        : Billable(s, p).Concat(Held(s, p).Select(x => x.Incident)).Where(x => ids.Contains(x.Id))
            .OrderBy(x => x.ReportedOn).ThenBy(x => x.Id).ToList();

    /// <summary>False when a repair asked for cannot be billed (any more).</summary>
    private static bool AllBillable(RoomState s, Period p, List<int>? ids) =>
        ids is null || ids.Distinct().Count() == Chosen(s, p, ids).Count;

    private static readonly IResult Changed = Billing.Error(409, "Dữ liệu vừa thay đổi. Hãy thử lại.");

    /// <summary>Adds new invoices, marks their repairs as billed and drops the readings saved for their rooms up to their month.
    /// Call it inside the transaction that saves them: the delete happens now. The repairs came untracked from LoadRooms.</summary>
    internal static async Task AddInvoices(AppDb db, params IEnumerable<Invoice> invoices)
    {
        db.AttachRange(invoices.SelectMany(i => i.Incidents));
        db.Invoices.AddRange(invoices);
        var rooms = invoices.Select(i => i.RoomId).ToArray();
        var months = invoices.Select(i => i.Month).ToArray();
        await db.Database.ExecuteSqlAsync(
            $"DELETE FROM readings r USING unnest({rooms}, {months}) AS b(room, month) WHERE r.\"RoomId\" = b.room AND r.\"Month\" <= b.month");
    }

    /// <summary>Where the room's continuous occupancy begins: the earliest move-in among open stays, pulled back through stays that ended on or after
    /// the day before it (overlapping or adjacent) until stable. A stay that ended without a date never chains: with no day to compare, an empty room would look occupied. Null when nobody is in, or an open stay has no date (the room was not empty).
    /// A gap with nobody in the room stops the chain.</summary>
    public static DateOnly? OccupiedSince(IEnumerable<(bool IsOpen, DateOnly? MovedIn, DateOnly? MovedOut)> stays)
    {
        var all = stays.ToList();
        var open = all.Where(x => x.IsOpen).ToList();
        if (open.Count == 0 || open.Any(x => x.MovedIn is null)) return null;
        var start = open.Min(x => x.MovedIn!.Value);
        for (var moved = true; moved;)
        {
            moved = false;
            foreach (var x in all.Where(x => !x.IsOpen && x.MovedOut >= start.AddDays(-1)))
            {
                if (x.MovedIn is null) return null; // undated (pre-history) stay: the room was not empty before
                if (x.MovedIn < start) { start = x.MovedIn.Value; moved = true; }
            }
        }
        return start;
    }

    /// <summary>The rules every new regular invoice must pass, for single and bulk creation alike. Null means it may be created.</summary>
    internal static Fail? Check(RoomState? s, DateOnly month, int newElectric, int? newWater, int? people = null, string? shownWater = null)
    {
        if (s is null) return new(Problem.NotFound, 404, "Không tìm thấy phòng.");
        if (!s.Room.IsActive || s.TenantName is null) return new(Problem.Inactive, 409, "Phòng đang ngưng hoặc chưa có người thuê.");
        if (s.HasRegular || s.LastMonth > month) return new(Problem.MonthTaken, 409, MonthTakenText);
        if (DefaultPeriod(s, month).Days == 0) return new(Problem.NoDaysLeft, 409, NoDaysText);
        if (!WaterFits(s.Prices.WaterMode, newWater, people, shownWater)) return new(Problem.WaterChanged, 409, WaterChangedText);
        if (newElectric < s.OldElectric || newWater < s.OldWater)
            return new(Problem.ReadingDown, 400, "Chỉ số mới không được nhỏ hơn chỉ số cũ.");
        return null;
    }

    /// <summary>The invoice for a room that passed <see cref="Check"/>. monthlyFees are full-month amounts, prorated here with the rent; one-offs are not.
    /// A line that prorates to 0 is left out. The total comes only from <see cref="SetTotal"/>.</summary>
    internal static Invoice BuildInvoice(RoomState s, DateOnly month, int newElectric, int? newWater,
        List<InvoiceFee> monthlyFees, List<InvoiceFee> oneOffs, int? days = null, List<int>? incidentIds = null, int? people = null) =>
        BuildInvoice(s, month, newElectric, newWater, monthlyFees, oneOffs, PeriodFor(s, month, days), incidentIds: incidentIds, people: people);

    /// <summary>Full-month fees as an invoice stores them: prorated, lines that round to 0 left out. The one place that does it.</summary>
    internal static List<InvoiceFee> ProrateFees(IEnumerable<InvoiceFee> fees, int days, int monthDays) =>
        fees.Select(f => new InvoiceFee { Name = f.Name, Amount = Billing.Prorate(f.Amount, days, monthDays) }).Where(f => f.Amount > 0).ToList();

    /// <summary>The same for an explicit period. A closing invoice always stores its dates, even for a whole month: they tell where the next invoice starts.</summary>
    internal static Invoice BuildInvoice(RoomState s, DateOnly month, int newElectric, int? newWater,
        List<InvoiceFee> monthlyFees, List<InvoiceFee> oneOffs, Period p, bool closing = false, List<int>? incidentIds = null, int? people = null)
    {
        var prices = s.Prices;
        int? billed = prices.WaterMode == Water.Person ? people ?? Math.Min(s.People, Water.MaxPeople) : null;
        var rent = Billing.Prorate(s.Room.MonthlyRent, p.Days, p.MonthDays);
        var fees = ProrateFees(monthlyFees, p.Days, p.MonthDays);
        fees.AddRange(oneOffs);
        var repairs = Chosen(s, p, incidentIds);
        fees.AddRange(repairs.Select(x => new InvoiceFee { Name = x.Title, Amount = x.Cost, IncidentId = x.Id }));
        var invoice = new Invoice
        {
            Rounding = 0, // a new invoice: its total is rounded
            Incidents = repairs,
            RoomId = s.Room.Id, Month = month, TenantName = s.TenantName!, TenantId = s.TenantId, Rent = rent,
            OldElectric = s.OldElectric, NewElectric = newElectric, ElectricPrice = prices.ElectricPrice,
            OldWater = s.OldWater, NewWater = prices.WaterMode == Water.Meter ? newWater!.Value : s.OldWater, Fees = fees,
            WaterMode = prices.WaterMode, WaterPrice = prices.WaterPrice, WaterPeople = billed,
            WaterFixed = Billing.WaterFixed(prices.WaterMode, prices.WaterPrice, billed, p.Days, p.MonthDays),
            Closing = closing, FromDate = p.IsWholeMonth && !closing ? null : p.From, ToDate = p.IsWholeMonth && !closing ? null : p.To,
        };
        SetTotal(invoice);
        return invoice;
    }

    /// <summary>The sum of the lines, rounded once. An invoice from before the rule (Rounding null) keeps the plain sum.</summary>
    private static void SetTotal(Invoice i)
    {
        var sum = Billing.Total(i.Rent, i.OldElectric, i.NewElectric, i.ElectricPrice,
            i.OldWater, i.NewWater, i.WaterPrice, i.Fees.Sum(f => f.Amount), i.WaterFixed);
        i.Total = i.Rounding is null ? sum : Billing.RoundTotal(sum);
        if (i.Rounding is not null) i.Rounding = i.Total - sum;
    }

    /// <summary>The move-out invoice of a room the main tenant leaves on <paramref name="moveOut"/>. Call it after locking the room; it only builds, the caller saves.
    /// A failure is returned as the error response and nothing may be saved.</summary>
    internal static async Task<(Invoice? Invoice, IResult? Error)> ClosingFor(AppDb db, int roomId, int tenantId, string tenantName, DateOnly moveOut, ClosingInput bill)
    {
        if (BadReadingsSent(bill.NewElectric, bill.NewWater)) return (null, BadReadings);
        if (BadPeopleSent(bill.WaterPeople)) return (null, BadPeople);
        if (ValidateFees(bill.Fees, Billing.MaxFees) is { } feeError) return (null, Billing.Error(400, feeError));
        var month = new DateOnly(moveOut.Year, moveOut.Month, 1);
        var s = (await LoadRooms(db, [roomId], month)).GetValueOrDefault(roomId);
        if (s is null) return (null, Billing.Error(404, "Không tìm thấy phòng."));
        if (s.HasRegular || s.LastMonth > month)
            return (null, Billing.Error(409, $"Tháng {month.ToString("MM/yyyy", CultureInfo.InvariantCulture)} của phòng đã có hóa đơn (hoặc đã có hóa đơn tháng sau) nên không lập được hóa đơn trả phòng. Tắt phần hóa đơn trả phòng rồi trả phòng lại."));
        if (s.LastMonth is { } last && last < month.AddMonths(-1))
            return (null, Billing.Error(409, $"Phòng còn tháng {last.AddMonths(1).ToString("MM/yyyy", CultureInfo.InvariantCulture)} chưa lập hóa đơn. Lập hóa đơn tháng đó trước rồi trả phòng."));
        var from = DefaultPeriod(s, month).From;
        if (moveOut < from) return (null, Billing.Error(409, "Ngày trả phòng nằm trong khoảng đã có hóa đơn trả phòng trước đó."));
        if (!WaterFits(s.Prices.WaterMode, bill.NewWater, bill.WaterPeople, bill.WaterMode)) return (null, Billing.Error(409, WaterChangedText));
        if (bill.NewElectric < s.OldElectric || bill.NewWater < s.OldWater) return (null, ReadingDown);
        var period = new Period(from, moveOut, DateTime.DaysInMonth(month.Year, month.Month));
        if (!AllBillable(s, period, bill.IncidentIds)) return (null, Changed);
        var invoice = BuildInvoice(s, month, bill.NewElectric!.Value, bill.NewWater, s.MonthlyFees, ToFees(bill.Fees),
            period, closing: true, bill.IncidentIds, bill.WaterPeople);
        invoice.TenantName = tenantName;
        invoice.TenantId = tenantId;
        return (invoice, null);
    }

    /// <summary>Locks the invoice's room, then reads the invoice, so every rule is checked against current data.</summary>
    private static async Task<Invoice?> LockInvoice(AppDb db, int id)
    {
        var roomId = await db.Invoices.Where(i => i.Id == id).Select(i => (int?)i.RoomId).FirstOrDefaultAsync();
        if (roomId is null) return null;
        await Billing.LockRoom(db, roomId.Value);
        return await db.Invoices.Include(i => i.Payments).FirstOrDefaultAsync(i => i.Id == id);
    }

    private static async Task<bool> IsLatest(AppDb db, Invoice i) =>
        !await db.Invoices.AnyAsync(o => o.RoomId == i.RoomId && (o.Month > i.Month || o.Month == i.Month && o.Id > i.Id));

    public static void MapInvoices(this IEndpointRouteBuilder api)
    {
        // No branchId = every branch.
        api.MapGet("/invoices", async (string? month, int? branchId, AppDb db) =>
        {
            if (!Billing.TryParseMonth(month, out var m)) return Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
            var q = db.Invoices.Where(i => i.Month == m);
            if (branchId is { } b) q = q.Where(i => i.Room.BranchId == b);
            var invoices = await Rows(db, q.OrderBy(i => i.Room.Name).ThenBy(i => i.Id)).ToListAsync();
            var pending = await PendingRooms(db, m, branchId);
            return Results.Ok(new { invoices = invoices.Select(ToDto), pending });
        });

        api.MapPost("/invoices", async (CreateInput? x, AppDb db, TimeProvider clock) =>
        {
            if (x?.RoomId is null) return Billing.Error(400, "Thiếu phòng.");
            if (!Billing.TryParseMonth(x.Month, out var m)) return Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
            if (Billing.NotYet(m, clock) is { } early) return Billing.Error(400, early);
            if (BadReadingsSent(x.NewElectric, x.NewWater)) return BadReadings;
            if (BadPeopleSent(x.WaterPeople)) return BadPeople;
            if ((ValidateFees(x.MonthlyFees, Billing.MaxFees) ?? ValidateFees(x.Fees, Billing.MaxFees)) is { } feeError) return Billing.Error(400, feeError);

            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, x.RoomId.Value);
            var state = (await LoadRooms(db, [x.RoomId.Value], m)).GetValueOrDefault(x.RoomId.Value);
            if (state is not null && OtherTenant(state, x.TenantId) is { } other) return ExcelEndpoints.ImportError(409, other, x.RoomId);
            if (Check(state, m, x.NewElectric!.Value, x.NewWater, x.WaterPeople, x.WaterMode) is { } fail) return Billing.Error(fail.Status, fail.Message);
            var saved = await db.Readings.AsNoTracking().FirstOrDefaultAsync(r => r.RoomId == x.RoomId && r.Month == m);
            if (ReadingChanged(state!, saved, x.ReadingVersion) is { } newer) return ExcelEndpoints.ImportError(409, newer, x.RoomId);
            var left = DefaultPeriod(state!, m).Days;
            if (x.Days is { } d && (d < 1 || d > left)) return Billing.Error(400, $"Số ngày tính phải từ 1 đến {left}.");

            if (!AllBillable(state!, PeriodFor(state!, m, x.Days), x.IncidentIds)) return Changed;

            // One-offs are typed for this month; monthly fees default to the room's own.
            var invoice = BuildInvoice(state!, m, x.NewElectric.Value, x.NewWater,
                x.MonthlyFees is not null ? ToFees(x.MonthlyFees) : state!.MonthlyFees, ToFees(x.Fees), x.Days, x.IncidentIds, x.WaterPeople);
            await AddInvoices(db, invoice);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e)) { return MonthTaken; }
            await tx.CommitAsync();
            return Results.Json(await One(db, invoice.Id), statusCode: 201);
        });

        api.MapPut("/invoices/{id:int}", async (int id, EditInput? x, AppDb db) =>
        {
            if (x is null || BadReadingsSent(x.NewElectric, x.NewWater)) return BadReadings;
            if (BadPeopleSent(x.WaterPeople)) return BadPeople;
            if (x.Version is null) return Billing.OldPage;
            await using var tx = await db.Database.BeginTransactionAsync();
            var i = await LockInvoice(db, id);
            if (i is null) return NotFound;
            if (i.Version != x.Version) return Billing.Stale;
            // The way is the invoice's own: what the form sends must fit it, people included.
            if (!WaterFits(i.WaterMode, x.NewWater, x.WaterPeople) || i.WaterMode == Water.Person && x.WaterPeople is null)
                return Billing.Error(400, WaterChangedText);
            var newWater = x.NewWater ?? i.OldWater;
            // The next month starts from these readings. A paid invoice can be corrected; one that grows is partly paid again.
            if ((x.NewElectric != i.NewElectric || newWater != i.NewWater) && !await IsLatest(db, i)) return ReadingsLocked;
            if (x.NewElectric < i.OldElectric || newWater < i.OldWater) return ReadingDown;
            await db.Entry(i).Collection(v => v.Fees).LoadAsync();
            await db.Entry(i).Collection(v => v.Incidents).LoadAsync();
            // The line says which repair it charges; a page that does not know that would drop the link.
            if (i.Incidents.Count > 0 && x.Fees?.Any(f => f is { SaysIncident: false }) == true)
                return Billing.OldPage;
            // Room for the monthly fees copied at creation, the one-offs and the repairs.
            if (ValidateFees(x.Fees, 2 * Billing.MaxFees + i.Incidents.Count) is { } feeError) return Billing.Error(400, feeError);
            i.NewElectric = x.NewElectric!.Value;
            i.NewWater = newWater;
            if (i.WaterMode == Water.Person) // its own price and days, not today's
            {
                i.WaterPeople = x.WaterPeople;
                i.WaterFixed = Billing.WaterFixed(i.WaterMode, i.WaterPrice, i.WaterPeople, DaysOf(i.Month, i.FromDate, i.ToDate),
                    DateTime.DaysInMonth(i.Month.Year, i.Month.Month));
            }
            if (x.Fees is not null) // left out means unchanged
            {
                var sent = x.Fees.Select(f => f!.IncidentId).OfType<int>().ToList();
                if (sent.Except(i.Incidents.Select(r => r.Id)).Any()) return Changed;
                var fees = ToFees(x.Fees);
                for (var k = 0; k < fees.Count; k++) fees[k].IncidentId = x.Fees[k]!.IncidentId;
                if (!fees.Select(f => (f.Name, f.Amount, f.IncidentId)).SequenceEqual(i.Fees.OrderBy(f => f.Id).Select(f => (f.Name, f.Amount, f.IncidentId))))
                {
                    i.Fees = fees;
                    // Lines live in their own table and may move no money: the invoice must still get a new version.
                    db.Entry(i).Property(v => v.TenantName).IsModified = true;
                }
                foreach (var r in i.Incidents.Where(r => !sent.Contains(r.Id))) r.InvoiceId = null; // no line charges it any more
            }
            var oldSum = i.Total - (i.Rounding ?? 0); // the slip shows the lines too, so a change the rounding hides counts
            SetTotal(i);
            if (i.Total < i.Paid)
                return i.Payments.Any(p => p.Method == "deposit")
                    ? Billing.Error(409, "Hóa đơn này đã trừ vào tiền cọc. Hãy hoàn tác việc tất toán khoản cọc đó trước khi giảm hóa đơn. Nếu phòng đã có khoản cọc mới hơn: "
                        + "xóa khoản mới trước (đã tất toán thì hoàn tác rồi xóa), hoàn tác khoản cũ, sửa hóa đơn, tất toán lại rồi nhập lại khoản cọc mới.")
                    : Billing.Error(409, $"Khách đã trả {Billing.FormatMoney(i.Paid)}. Xóa lần thu đó trước khi giảm hóa đơn.");
            if (i.Total - (i.Rounding ?? 0) != oldSum) i.SentAt = null;
            PaymentsEndpoints.Sync(i);
            await PaymentsEndpoints.FollowNames(db, [i]);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Billing.Stale; }
            await tx.CommitAsync();
            return Results.Ok(await One(db, id));
        });

        api.MapDelete("/invoices/{id:int}", async (int id, AppDb db) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            var i = await LockInvoice(db, id);
            if (i is null) return NotFound;
            if (i.Paid > 0 || !await IsLatest(db, i)) return NotDeletable;
            db.Invoices.Remove(i);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.NoContent();
        });

        api.MapPost("/invoices/{id:int}/sent", async (int id, SentInput? x, AppDb db) =>
        {
            if (x?.Sent is not { } sent) return Billing.Error(400, "Thiếu trạng thái đã gửi.");
            await using var tx = await db.Database.BeginTransactionAsync();
            var i = await LockInvoice(db, id);
            if (i is null) return NotFound;
            if (sent && x.Due is { } due)
            {
                // As the slip and its QR add it up (amountDue in web/src/lib/calc.ts).
                var now = await Rows(db, db.Invoices.Where(v => v.Id == id)).SingleAsync();
                if (due != now.Total - now.Paid + now.OldDebt.Sum(o => o.Owed))
                    return Billing.Error(409, "Số tiền vừa thay đổi. Hãy xem lại phiếu rồi gửi.");
            }
            i.SentAt = sent ? i.SentAt ?? DateTime.UtcNow : null;
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.Ok(await One(db, id));
        });

        api.MapPost("/invoices/{id:int}/pay", (int id, AppDb db) => SetPaid(db, id, true));
        api.MapPost("/invoices/{id:int}/unpay", (int id, AppDb db) => SetPaid(db, id, false));
    }

    private static async Task<IResult> SetPaid(AppDb db, int id, bool paid)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        var i = await LockInvoice(db, id);
        if (i is null) return NotFound;
        if (paid) PaymentsEndpoints.Collect([i], i.Total - i.Paid, DateOnly.FromDateTime(DateTime.Now), "cash", Guid.NewGuid());
        else if (i.Payments.Any(p => p.Method == "deposit")) return PaymentsEndpoints.FromDeposit;
        else i.Payments.Clear();
        PaymentsEndpoints.Sync(i, markFree: paid);
        await PaymentsEndpoints.FollowNames(db, [i]);
        await db.SaveChangesAsync();
        await tx.CommitAsync();
        return Results.Ok(await One(db, id));
    }
}
