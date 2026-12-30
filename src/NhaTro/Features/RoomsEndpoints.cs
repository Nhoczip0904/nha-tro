using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

public static class RoomsEndpoints
{
    // Nullable so a missing field is a 400 from us, not a silent default.
    public record RoomFeeInput(int? FeeId, bool? On, long? Amount);
    public record RoomFeeDto(int FeeId, string Name, long Amount);

    // Fees: only the charges named here change, so a form opened before a charge was added cannot switch it off.
    // A new room starts with every charge on.
    // Version, on every edit: the one the form was opened with.
    public record RoomInput(string? Name, int? Floor, long? MonthlyRent,
        int? InitialElectric, int? InitialWater, bool? IsActive, List<RoomFeeInput?>? Fees, uint? Version = null)
    {
        private readonly string? _waterMode;
        /// <summary>The room's own way for water; null = as the branch. <see cref="SaysWater"/> tells a null apart from a page that sends none at all.</summary>
        public string? WaterMode { get => _waterMode; init { _waterMode = value; SaysWater = true; } }
        public bool SaysWater { get; private init; }
        public long? WaterPrice { get; init; }
        /// <summary>What the meter shows now, for a room going back to it.</summary>
        public int? WaterStart { get; init; }
    }

    // Deposit: settle the room's deposit on the way out; left out means it stays open.
    public record ContractInput(DateOnly? From, DateOnly? To, uint? Version = null);
    public record MoveOutInput(DateOnly? MovedOn, InvoicesEndpoints.ClosingInput? Bill, DepositsEndpoints.SettleInput? Deposit = null,
        uint? Version = null);

    public record RoomTenantDto(int Id, string Name, string? Phone, bool IsMain);

    // TenantName and Phone are the main tenant's. The ID number is deliberately not here.
    public record RoomDto(int Id, string Name, int Floor, long MonthlyRent, string? TenantName, string? Phone,
        int InitialElectric, int InitialWater, bool IsActive, bool HasInvoices, List<RoomFeeDto> Fees, List<RoomTenantDto> Tenants, int BranchId,
        DepositsEndpoints.OpenDepositDto? Deposit, DateOnly? ContractFrom, DateOnly? ContractTo, uint Version,
        string? WaterMode, long? WaterPrice, bool NeedsWaterStart);

    /// <summary>The room's newest invoice is not by the meter, so the meter cannot go on from it.</summary>
    internal static Expression<Func<Room, bool>> OffMeter(AppDb db) => r => db.Invoices.Where(i => i.RoomId == r.Id)
        .OrderByDescending(i => i.Month).ThenByDescending(i => i.Id).Take(1).Any(i => i.WaterMode != Water.Meter);

    private static string? Validate(RoomInput? i)
    {
        if (i is null) return "Thiếu dữ liệu phòng.";
        if (string.IsNullOrWhiteSpace(i.Name)) return "Vui lòng nhập tên phòng.";
        if (!Billing.MoneyOk(i.MonthlyRent)) return "Tiền phòng phải từ 0 đến 1.000.000.000.";
        if (!Billing.ReadingOk(i.InitialElectric) || !Billing.ReadingOk(i.InitialWater))
            return "Chỉ số ban đầu phải từ 0 đến 99.999.999.";
        if (i.IsActive is null) return "Thiếu trạng thái phòng.";
        if (i.Floor is not (>= 0 and <= Billing.MaxFloor)) return "Tầng phải từ 0 (trệt) đến 20.";
        if (i.WaterMode is null ? i.SaysWater && i.WaterPrice is not null
            : !Water.Modes.Contains(i.WaterMode) || !Billing.MoneyOk(i.WaterPrice) || (i.WaterMode == Water.None && i.WaterPrice != 0))
            return "Cách tính hoặc giá nước của phòng không hợp lệ.";
        if (i.WaterStart is not null && !Billing.ReadingOk(i.WaterStart)) return "Số nước đang có trên đồng hồ phải từ 0 đến 99.999.999.";
        if (i.Fees is null) return null;
        if (i.Fees.Any(f => f?.FeeId is null) || i.Fees.DistinctBy(f => f!.FeeId).Count() != i.Fees.Count) return "Danh sách phí của phòng không hợp lệ.";
        return i.Fees.All(f => f!.Amount is null or (> 0 and <= Billing.MaxMoney)) ? null : "Mức phí phải từ 1 đến 1.000.000.000.";
    }

    /// <summary>A longer name from before the limit stays while it is unchanged, so the room can still be edited.</summary>
    private static IResult? NameTooLong(RoomInput i, string? current) =>
        i.Name!.Trim() is var name && name.Length > 30 && name != current ? Billing.Error(400, "Tên phòng tối đa 30 ký tự.") : null;

    private static void Apply(Room r, RoomInput i)
    {
        r.Name = i.Name!.Trim();
        r.MonthlyRent = i.MonthlyRent!.Value;
        r.InitialElectric = i.InitialElectric!.Value;
        r.InitialWater = i.InitialWater!.Value;
        r.IsActive = i.IsActive!.Value;
        r.Floor = i.Floor!.Value;
        if (i.SaysWater)
        {
            r.WaterMode = i.WaterMode;
            r.WaterPrice = i.WaterMode is null ? null : i.WaterPrice;
        }
        foreach (var f in i.Fees ?? [])
        {
            var row = r.Fees.Find(x => x.FeeItemId == f!.FeeId);
            if (f!.On == false) { if (row is not null) r.Fees.Remove(row); }
            else if (row is not null) row.Amount = f.Amount;
            else r.Fees.Add(new RoomFee { FeeItemId = f.FeeId!.Value, Amount = f.Amount });
        }
    }

    private static IQueryable<RoomDto> Dtos(AppDb db, IQueryable<Room> q)
    {
        var offMeter = db.Rooms.Where(OffMeter(db)).Select(r => r.Id);
        return q.AsNoTracking().OrderBy(r => r.Name).Select(r => new RoomDto(r.Id, r.Name, r.Floor, r.MonthlyRent,
            r.Tenants.Where(t => t.IsMain).Select(t => t.Name).FirstOrDefault(),
            r.Tenants.Where(t => t.IsMain).Select(t => t.Phone).FirstOrDefault(), r.InitialElectric,
            r.InitialWater, r.IsActive, db.Invoices.Any(i => i.RoomId == r.Id),
            r.Fees.OrderBy(f => f.FeeItemId).Select(f => new RoomFeeDto(f.FeeItemId, f.FeeItem.Name, f.Amount ?? f.FeeItem.Amount)).ToList(),
            r.Tenants.OrderByDescending(t => t.IsMain).ThenBy(t => t.Id).Select(t => new RoomTenantDto(t.Id, t.Name, t.Phone, t.IsMain)).ToList(), r.BranchId,
            db.Deposits.Where(d => d.RoomId == r.Id && d.SettledOn == null)
                .Select(d => new DepositsEndpoints.OpenDepositDto(d.Id, d.TenantName, d.TenantId, d.Amount, d.ReceivedOn)).FirstOrDefault(),
            r.ContractFrom, r.ContractTo, r.Version, r.WaterMode, r.WaterPrice, offMeter.Contains(r.Id)));
    }

    private static readonly IResult OtherBranchFee = Billing.Error(400, "Loại phí không thuộc chi nhánh của phòng.");

    /// <summary>False when a fee being switched on belongs to another branch than the room's. Ids that no longer exist pass: the foreign key answers those.</summary>
    private static async Task<bool> FeesFit(AppDb db, int branchId, RoomInput input)
    {
        var ids = (input.Fees ?? []).Where(f => f!.On != false).Select(f => f!.FeeId!.Value).ToArray();
        return ids.Length == 0 || !await db.FeeItems.AnyAsync(f => ids.Contains(f.Id) && f.BranchId != branchId);
    }

    private static readonly IResult FeeGone = Billing.Error(400, "Có loại phí không còn nữa. Hãy tải lại trang.");

    private static readonly IResult NameTaken = Billing.Error(409, "Tên phòng đã tồn tại.");

    /// <summary>Writes the room row though nothing on it changes, so forms opened before get an older version.</summary>
    internal static Task Touch(AppDb db, int roomId) =>
        db.Rooms.Where(r => r.Id == roomId).ExecuteUpdateAsync(u => u.SetProperty(r => r.Name, r => r.Name));

    public static void MapRooms(this IEndpointRouteBuilder api)
    {
        // No branchId = every branch's rooms.
        api.MapGet("/rooms", async (int? branchId, AppDb db) =>
            await Dtos(db, branchId is { } b ? db.Rooms.Where(r => r.BranchId == b) : db.Rooms).ToListAsync());

        api.MapPost("/rooms", async (int? branchId, RoomInput? input, AppDb db) =>
        {
            if (await BranchesEndpoints.Existing(db, branchId) is not { } bid) return BranchesEndpoints.ChooseBranch;
            if (Validate(input) is { } err) return Billing.Error(400, err);
            if (NameTooLong(input!, null) is { } tooLong) return tooLong;
            if (!await FeesFit(db, bid, input!)) return OtherBranchFee;
            var room = new Room { Name = "", BranchId = bid };
            room.Fees = await db.FeeItems.Where(f => f.BranchId == bid).Select(f => new RoomFee { FeeItemId = f.Id }).ToListAsync();
            Apply(room, input!);
            db.Rooms.Add(room);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e)) { return NameTaken; }
            catch (DbUpdateException e) when (Billing.IsForeignKeyViolation(e))
            {   // The branch was deleted after we looked, or a fee was.
                return await db.Branches.AnyAsync(x => x.Id == bid) ? FeeGone : BranchesEndpoints.ChooseBranch;
            }
            return Results.Json(await Dtos(db, db.Rooms.Where(r => r.Id == room.Id)).SingleAsync(), statusCode: 201);
        });

        api.MapPut("/rooms/{id:int}", async (int id, RoomInput? input, AppDb db) =>
        {
            if (Validate(input) is { } err) return Billing.Error(400, err);
            if (input!.Version is null) return Billing.OldPage;
            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, id);
            var room = await db.Rooms.Include(r => r.Fees).FirstOrDefaultAsync(r => r.Id == id);
            if (room is null) return Billing.Error(404, "Không tìm thấy phòng.");
            if (room.Version != input.Version) return Billing.Stale;
            if (NameTooLong(input!, room.Name) is { } tooLong) return tooLong;
            if (!await FeesFit(db, room.BranchId, input!)) return OtherBranchFee;
            var hasInvoices = await db.Invoices.AnyAsync(i => i.RoomId == id);
            if (hasInvoices && (room.InitialElectric != input!.InitialElectric || room.InitialWater != input.InitialWater))
                return Billing.Error(409, "Phòng đã có hóa đơn, không thể đổi chỉ số ban đầu.");
            var branchMode = await db.Settings.Where(s => s.BranchId == room.BranchId).Select(s => s.WaterMode).SingleAsync();
            var before = room.WaterMode ?? branchMode;
            Apply(room, input!);
            // Leaving the meter keeps the stored start: with no bill in between, deleting the newest meter bill makes it count again.
            if ((room.WaterMode ?? branchMode) == Water.Meter && (input.WaterStart is not null || before != Water.Meter)
                && await db.Rooms.Where(r => r.Id == id).AnyAsync(OffMeter(db)))
            {
                if (input.WaterStart is { } start) room.WaterStart = start;
                else if (before != Water.Meter)
                    return Billing.Error(409, "Phòng đang không tính nước theo đồng hồ. Vui lòng nhập số đang có trên đồng hồ nước.");
            }
            // Fees live in their own table: a change there alone must still give the room a new version.
            if (db.ChangeTracker.Entries<RoomFee>().Any(e => e.State != EntityState.Unchanged))
                db.Entry(room).Property(r => r.Name).IsModified = true;
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e)) { return NameTaken; }
            catch (DbUpdateException e) when (Billing.IsForeignKeyViolation(e)) { return FeeGone; }
            catch (DbUpdateConcurrencyException e) when (e.Entries.All(x => x.Entity is RoomFee)) { return FeeGone; } // deleted after we read it
            catch (DbUpdateConcurrencyException) { return Billing.Stale; }
            await tx.CommitAsync();
            return Results.Ok(await Dtos(db, db.Rooms.Where(r => r.Id == id)).SingleAsync());
        });

        // Both null clears it.
        api.MapPut("/rooms/{id:int}/contract", async (int id, ContractInput? x, AppDb db) =>
        {
            if (x is null) return Billing.Error(400, "Thiếu dữ liệu.");
            // The start follows the usual date rules; the end is normally ahead.
            if (HistoryEndpoints.CheckDate(x.From) is { } dateError) return Billing.Error(400, dateError);
            if (x.To is { Year: < 2000 or > 2100 }) return Billing.Error(400, "Ngày hết hạn không hợp lệ.");
            if (x.To < x.From) return Billing.Error(400, "Ngày hết hạn không được trước ngày bắt đầu.");
            if (x.Version is null) return Billing.OldPage;
            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, id);
            var room = await db.Rooms.FirstOrDefaultAsync(r => r.Id == id);
            if (room is null) return Billing.Error(404, "Không tìm thấy phòng.");
            if (room.Version != x.Version) return Billing.Stale;
            if ((x.From ?? x.To) is not null && !await db.Tenants.AnyAsync(t => t.RoomId == id))
                return Billing.Error(409, "Phòng chưa có người ở nên chưa ghi hợp đồng được.");
            room.ContractFrom = x.From;
            room.ContractTo = x.To;
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Billing.Stale; }
            await tx.CommitAsync();
            return Results.Ok(await Dtos(db, db.Rooms.Where(r => r.Id == id)).SingleAsync());
        });

        // Everyone leaves on one day, in one transaction; the closing invoice (optional) is made out to the main tenant.
        api.MapPost("/rooms/{id:int}/move-out", async (int id, MoveOutInput? input, AppDb db) =>
        {
            if (input is null) return Billing.Error(400, "Thiếu dữ liệu.");
            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, id);
            // Read after the lock: a racing move-out has finished by now and the room is empty.
            var active = await db.Rooms.AsNoTracking().Where(r => r.Id == id).Select(r => new { r.IsActive, r.Version }).FirstOrDefaultAsync();
            if (active is null) return Billing.Error(404, "Không tìm thấy phòng.");
            if (input.MovedOn is null) return Billing.Error(400, "Vui lòng chọn ngày trả phòng.");
            if (HistoryEndpoints.CheckDate(input.MovedOn) is { } dateError) return Billing.Error(400, dateError);
            if (input.Version is null) return Billing.OldPage;
            var movedOn = input.MovedOn.Value;
            var people = await db.Tenants.AsNoTracking().Where(t => t.RoomId == id).OrderByDescending(t => t.IsMain).ThenBy(t => t.Id)
                .Select(t => new { t.Id, t.Name, t.IsMain, MovedIn = db.Stays.Where(s => s.TenantId == t.Id && s.IsOpen).Select(s => s.MovedIn).FirstOrDefault() }).ToListAsync();
            if (people.Count == 0) return Billing.Error(400, "Phòng này không có ai đang ở.");
            // People joining, leaving or swapping the name on the bill write the room row too (TenantsEndpoints).
            if (active.Version != input.Version) return Billing.Stale;
            var late = people.Where(p => p.MovedIn > movedOn).OrderByDescending(p => p.MovedIn).FirstOrDefault();
            if (late is not null) return Billing.Error(400, TenantsEndpoints.BeforeMoveIn(late.MovedIn, late.Name));
            Invoice? closing = null;
            if (input.Bill is { } bill)
            {
                if (!active.IsActive) return Billing.Error(400, "Phòng đã ngừng cho thuê, không lập được hóa đơn trả phòng.");
                var (invoice, error) = await InvoicesEndpoints.ClosingFor(db, id, people[0].Id, people[0].Name, movedOn, bill);
                if (error is not null) return error;
                closing = invoice;
                await InvoicesEndpoints.AddInvoices(db, closing!);
                await db.SaveChangesAsync();
            }
            DepositsEndpoints.DepositDto? deposit = null;
            if (input.Deposit is { } settle)
            {
                (deposit, var error) = await DepositsEndpoints.Settle(db, id, settle, movedOn, movingOut: true, closing?.Id);
                if (error is not null) return error;
            }
            var ids = people.Select(p => p.Id).ToList();
            await TenantsEndpoints.CloseStays(db.Stays.Where(s => ids.Contains(s.TenantId!.Value)), movedOn);
            await db.Tenants.Where(t => ids.Contains(t.Id))
                .ExecuteUpdateAsync(u => u.SetProperty(t => t.RoomId, (int?)null).SetProperty(t => t.IsMain, false));
            await TenantsEndpoints.EndContract(db, id);
            await tx.CommitAsync();
            return Results.Ok(new { closingInvoiceId = closing?.Id, deposit });
        });

        api.MapDelete("/rooms/{id:int}", async (int id, AppDb db) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, id);
            var room = await db.Rooms.FirstOrDefaultAsync(r => r.Id == id);
            if (room is null) return Billing.Error(404, "Không tìm thấy phòng.");
            if (await db.Invoices.AnyAsync(i => i.RoomId == id))
                return Billing.Error(409, "Phòng đã có hóa đơn, không thể xóa.");
            if (await db.Deposits.AnyAsync(d => d.RoomId == id && d.SettledOn == null))
                return Billing.Error(409, "Phòng còn tiền cọc chưa tất toán, không thể xóa.");
            // People are kept: they go to "no room" so they can still be looked up.
            await db.Tenants.Where(t => t.RoomId == id).ExecuteUpdateAsync(s => s.SetProperty(t => t.RoomId, (int?)null).SetProperty(t => t.IsMain, false));
            db.Rooms.Remove(room);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.NoContent();
        });
    }
}
