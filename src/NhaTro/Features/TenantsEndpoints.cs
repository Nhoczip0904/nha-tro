using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

public static class TenantsEndpoints
{
    // IsMain null = keep as is when the tenant stays in the room, otherwise false.
    // MovedOn: the day of moving in or out; only used when the room changes, null = unknown.
    // Deposit: settle the room's deposit, only when the last person leaves it; left out means it stays open.
    public record TenantInput(string? Name, string? Phone, string? IdNumber, int? RoomId, bool? IsMain, DateOnly? MovedOn = null,
        InvoicesEndpoints.ClosingInput? Bill = null, int? NextMainId = null, DepositsEndpoints.SettleInput? Deposit = null,
        uint? Version = null); // on every edit: the one the form was opened with
    public record TenantDto(int Id, string Name, string? Phone, string? IdNumber, int? RoomId, string? RoomName, bool IsMain, int? ClosingInvoiceId = null, int? BranchId = null,
        DepositsEndpoints.DepositDto? Deposit = null, uint Version = 0);

    private static readonly IResult NotFound = Billing.Error(404, "Không tìm thấy người thuê.");
    private static readonly IResult RoomGone = Billing.Error(400, "Phòng này không còn nữa. Hãy tải lại trang.");

    internal static readonly IResult BillNeedsLastMain = Billing.Error(400, "Chỉ lập được hóa đơn trả phòng khi người đứng tên hóa đơn rời khỏi phòng đang hoạt động.");

    private static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>Spaces, dots and dashes are dropped and +84 becomes 0. False when a new value is not a Vietnamese number.
    /// A stored value sent back unchanged is kept: old data must not block editing or moving out.</summary>
    private static bool TryPhone(string? typed, string? stored, out string? phone)
    {
        phone = Blank(typed);
        if (phone is null) return true;
        var digits = Regex.Replace(phone, @"[\s.\-]", "");
        if (digits.StartsWith("+84", StringComparison.Ordinal)) digits = "0" + digits[3..];
        if (digits.Length == 0) phone = null;
        else if (Regex.IsMatch(digits, @"^(0[35789][0-9]{8}|02[0-9]{9})\z")) phone = digits;
        else if (phone == stored?.Trim()) phone = stored;
        else return false;
        return true;
    }

    /// <summary>Spaces and dots are dropped; what is left must be 9 or 12 ASCII digits.</summary>
    private static string? Validate(TenantInput? i, out string? idNumber)
    {
        idNumber = null;
        if (i is null) return "Thiếu dữ liệu người thuê.";
        if (string.IsNullOrWhiteSpace(i.Name)) return "Vui lòng nhập họ tên.";
        if (i.Name.Trim().Length > 100) return "Họ tên tối đa 100 ký tự.";
        var id = i.IdNumber?.Replace(" ", "").Replace(".", "");
        if (string.IsNullOrEmpty(id)) return null;
        if (id.Length is not (9 or 12) || !id.All(char.IsAsciiDigit)) return "CCCD phải đủ 12 số, hoặc 9 số với CMND cũ.";
        idNumber = id;
        return null;
    }

    internal static IQueryable<TenantDto> Dtos(IQueryable<Tenant> q) => q.AsNoTracking()
        .Select(t => new TenantDto(t.Id, t.Name, t.Phone, t.IdNumber, t.RoomId, t.Room == null ? null : t.Room.Name, t.IsMain, null, t.Room == null ? null : t.Room.BranchId, null, t.Version));

    /// <summary>Gives the room exactly one main: the wanted person, else the current main, else the smallest Id other than avoid.</summary>
    internal static async Task FixMain(AppDb db, int roomId, int? wanted, int? avoid)
    {
        var people = await db.Tenants.Where(t => t.RoomId == roomId).OrderBy(t => t.Id).ToListAsync();
        if (people.Count == 0)
        {
            await EndContract(db, roomId);
            return;
        }
        var main = people.FirstOrDefault(t => t.Id == wanted) ?? people.FirstOrDefault(t => t.IsMain)
            ?? people.FirstOrDefault(t => t.Id != avoid) ?? people[0];
        // Clear first: the unique index allows one main only, and EF does not order the two updates for us.
        var old = people.Where(t => t.IsMain && t != main).ToList();
        if (old.Count > 0)
        {
            old.ForEach(t => t.IsMain = false);
            await db.SaveChangesAsync();
        }
        if (!main.IsMain)
        {
            main.IsMain = true;
            await db.SaveChangesAsync();
        }
    }

    /// <summary>The contract was the leavers'. Call it once the room is empty.</summary>
    internal static Task EndContract(AppDb db, int roomId) => db.Rooms.Where(r => r.Id == roomId)
        .ExecuteUpdateAsync(u => u.SetProperty(r => r.ContractFrom, (DateOnly?)null).SetProperty(r => r.ContractTo, (DateOnly?)null));

    /// <summary>Close before opening: the unique index allows one open stay per person.</summary>
    internal static Task CloseStays(IQueryable<Stay> open, DateOnly? movedOut) =>
        open.Where(x => x.IsOpen).ExecuteUpdateAsync(u => u.SetProperty(x => x.IsOpen, false).SetProperty(x => x.MovedOut, movedOut));

    /// <summary>Who may be named the person's move-in date is checked against; <paramref name="who"/> is shown when several people share the room.</summary>
    internal static string BeforeMoveIn(DateOnly? since, string? who = null) =>
        $"Ngày trả phòng không được trước ngày nhận phòng ({since?.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture)}){(who is null ? "" : " của " + who)}.";

    /// <summary>Carries a corrected name to the person's invoices not fully paid, and to their open deposit. An old row with no
    /// person recorded follows only when their stay, and nobody else's of that name, covers the billed days (an undated end
    /// counts). Call it before the person's stays are changed, with <see cref="PersonRooms"/> locked; the caller saves.</summary>
    private static async Task RenameOpenBills(AppDb db, int tenantId, string oldName, string newName)
    {
        var rooms = await PersonRooms(db, tenantId);
        var stays = await db.Stays.AsNoTracking().Where(s => rooms.Contains(s.RoomId) && (s.TenantId == tenantId || s.TenantName == oldName)).ToListAsync();
        var invoices = await db.Invoices.Where(i => rooms.Contains(i.RoomId) && i.PaidAt == null
            && (i.TenantId == tenantId || i.TenantId == null && i.TenantName == oldName)).ToListAsync();
        foreach (var i in invoices)
        {
            if (i.TenantId is null)
            {
                var from = i.FromDate ?? i.Month;
                var to = i.ToDate ?? i.Month.AddMonths(1).AddDays(-1);
                var there = stays.Where(s => s.RoomId == i.RoomId && !(s.MovedIn > to) && (s.IsOpen || !(s.MovedOut < from))).ToList();
                if (there.Count == 0 || there.Any(s => s.TenantId != tenantId)) continue;
            }
            i.TenantName = newName;
        }
        foreach (var d in await db.Deposits.Where(d => d.TenantId == tenantId && d.SettledOn == null).ToListAsync())
            d.TenantName = newName;
    }

    /// <summary>Every room with a stay, an invoice or a deposit of the person.</summary>
    private static Task<List<int>> PersonRooms(AppDb db, int tenantId) =>
        db.Stays.Where(s => s.TenantId == tenantId).Select(s => s.RoomId)
            .Union(db.Invoices.Where(i => i.TenantId == tenantId).Select(i => i.RoomId))
            .Union(db.Deposits.Where(d => d.TenantId == tenantId).Select(d => d.RoomId)).ToListAsync();

    private static Task LockTenant(AppDb db, int id) =>
        db.Database.ExecuteSqlAsync($"SELECT 1 FROM tenants WHERE \"Id\" = {id} FOR UPDATE");

    internal static readonly IResult StillOccupied = Billing.Error(400, "Phòng còn người ở, hóa đơn tháng này lập vào cuối tháng.");
    private static readonly IResult Changed = Billing.Error(409, "Dữ liệu vừa thay đổi. Hãy thử lại.");

    private static async Task<IResult> Save(AppDb db, TenantInput input, string? idNumber, int? id)
    {
        // Rooms are locked in ascending Id order so two requests cannot wait on each other. The tenant's room may
        // change while we wait for the locks, so lock, read again, and start over if it moved.
        for (var attempt = 0; attempt < 5; attempt++)
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            db.ChangeTracker.Clear();
            int? oldRoom = null;
            var newName = input.Name!.Trim();
            var renaming = false;
            if (id is not null)
            {
                var row = await db.Tenants.Where(t => t.Id == id).Select(t => new { t.RoomId, t.Name }).FirstOrDefaultAsync();
                if (row is null) return NotFound;
                oldRoom = row.RoomId;
                renaming = row.Name != newName;
            }
            var rooms = new[] { oldRoom, input.RoomId }.OfType<int>().Distinct().Order().ToList();
            // A rename also touches the bills in every room they have stayed in.
            var locked = renaming ? rooms.Union(await PersonRooms(db, id!.Value)).Order().ToList() : rooms;
            foreach (var r in locked) await Billing.LockRoom(db, r);
            if (id is not null) await LockTenant(db, id.Value); // always after the rooms; covers people without a room
            if (input.RoomId is { } want && !await db.Rooms.AnyAsync(r => r.Id == want)) return RoomGone;

            var tenant = id is null ? new Tenant { Name = "" } : await db.Tenants.FirstOrDefaultAsync(t => t.Id == id);
            if (tenant is null) return NotFound;
            if (tenant.RoomId != oldRoom) continue;
            if (id is not null && tenant.Version != input.Version) return Billing.Stale;
            if (!TryPhone(input.Phone, tenant.Phone, out var phone)) return Billing.Error(400, "Số điện thoại không đúng. Ví dụ: 0912345678.");
            var renamed = id is not null && tenant.Name != newName;
            var oldName = tenant.Name;
            // Renamed or moved by someone else while we waited, so a room is not locked: start over.
            if (renamed && (await PersonRooms(db, id!.Value)).Except(locked).Any()) continue;

            var holder = idNumber is null ? null
                : await db.Tenants.Where(t => t.IdNumber == idNumber && t.Id != tenant.Id).Select(t => t.Name).FirstOrDefaultAsync();
            if (holder is not null) return IdTaken(holder);

            var roomChanged = tenant.RoomId != input.RoomId;
            if (roomChanged)
            {
                var openSince = id is null ? null : await db.Stays.Where(x => x.TenantId == id && x.IsOpen).Select(x => x.MovedIn).FirstOrDefaultAsync();
                if (HistoryEndpoints.CheckDate(input.MovedOn) is { } dateError) return Billing.Error(400, dateError);
                if (input.MovedOn < openSince)
                    return Billing.Error(400, BeforeMoveIn(openSince));
            }
            // With a bill or a settlement the date must be known: they, the closed stay and the new stay all use it.
            var movedOn = input.Bill is null && input.Deposit is null ? input.MovedOn : input.MovedOn ?? DateOnly.FromDateTime(DateTime.Now);
            Invoice? closing = null;
            var wasMain = tenant.IsMain;
            // Who is left in the room this person leaves; a bill is only for the last one out.
            var others = roomChanged && oldRoom is not null
                ? await db.Tenants.AsNoTracking().Where(t => t.RoomId == oldRoom && t.Id != tenant.Id).Select(t => t.Id).ToListAsync() : [];
            if (wasMain && roomChanged && input.NextMainId is { } next && !others.Contains(next))
                return Billing.Error(400, "Người đứng tên mới phải đang ở phòng này.");
            if (input.Bill is { } bill)
            {
                if (!roomChanged || oldRoom is null) return BillNeedsLastMain;
                if (others.Count > 0) return StillOccupied;
                if (!await db.Rooms.AnyAsync(r => r.Id == oldRoom && r.IsActive)) return BillNeedsLastMain;
                var (invoice, error) = await InvoicesEndpoints.ClosingFor(db, oldRoom.Value, tenant.Id, tenant.Name, movedOn!.Value, bill);
                if (error is not null) return error;
                closing = invoice;
                await InvoicesEndpoints.AddInvoices(db, closing!);
            }
            DepositsEndpoints.DepositDto? deposit = null;
            if (input.Deposit is { } settle)
            {
                if (!roomChanged || oldRoom is null || others.Count > 0)
                    return Billing.Error(400, "Chỉ tất toán tiền cọc khi người cuối cùng rời phòng.");
                await db.SaveChangesAsync(); // the closing invoice counts as owed
                (deposit, var error) = await DepositsEndpoints.Settle(db, oldRoom.Value, settle, movedOn!.Value, movingOut: true, closing?.Id);
                if (error is not null) return error;
            }
            // Someone leaving while others stay must give the day: the month's invoice start is worked out from it.
            if (roomChanged && others.Count > 0 && input.MovedOn is null) return Billing.Error(400, "Vui lòng chọn ngày trả phòng.");

            var stays = id is not null && oldRoom == input.RoomId;
            // Left out keeps the current role, but only while the person stays in the same room.
            var wantMain = input.RoomId is not null && (input.IsMain ?? (stays && tenant.IsMain));
            tenant.Name = newName;
            tenant.Phone = phone;
            tenant.IdNumber = idNumber;
            tenant.RoomId = input.RoomId;
            tenant.IsMain = false; // FixMain below decides who is main
            if (id is null) db.Tenants.Add(tenant);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e) && IsIdNumberIndex(e))
            {
                // Two requests with the same number raced: the index decided. Name the winner.
                await tx.RollbackAsync();
                db.ChangeTracker.Clear();
                var name = await db.Tenants.Where(t => t.IdNumber == idNumber).Select(t => t.Name).FirstOrDefaultAsync();
                return IdTaken(name ?? "khác");
            }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e)) { return Changed; } // the one-main index: someone else changed the room
            catch (DbUpdateException e) when (Billing.IsForeignKeyViolation(e)) { return RoomGone; }
            if (renamed)
            {
                await RenameOpenBills(db, tenant.Id, oldName, newName); // after the save above: a closing invoice made here follows too
                await db.SaveChangesAsync();
                await db.Stays.Where(x => x.TenantId == tenant.Id).ExecuteUpdateAsync(u => u.SetProperty(x => x.TenantName, tenant.Name));
            }
            if (roomChanged)
            {
                // Close before opening: the unique index allows one open stay per person.
                await CloseStays(db.Stays.Where(x => x.TenantId == tenant.Id), movedOn);
                if (input.RoomId is { } room)
                {
                    db.Stays.Add(new Stay { RoomId = room, TenantId = tenant.Id, TenantName = tenant.Name, MovedIn = movedOn, IsOpen = true });
                    await db.SaveChangesAsync();
                }
            }
            foreach (var r in rooms)
            {
                var here = r == input.RoomId;
                var wanted = here ? (wantMain ? tenant.Id : (int?)null) : r == oldRoom && wasMain ? input.NextMainId : null;
                await FixMain(db, r, wanted, here && !wantMain ? tenant.Id : null);
            }
            var saved = (await Dtos(db.Tenants.Where(t => t.Id == tenant.Id)).SingleAsync()) with { ClosingInvoiceId = closing?.Id, Deposit = deposit }; // before the locks go: it may be deleted right after
            // Who lives there or whose name is on the bill changed: a room's move-out form opened before lists the old people.
            if (roomChanged || saved.IsMain != wasMain)
                foreach (var r in rooms) await RoomsEndpoints.Touch(db, r);
            await tx.CommitAsync();
            return Results.Json(saved, statusCode: id is null ? 201 : 200);
        }
        return Changed;
    }

    private static bool IsIdNumberIndex(DbUpdateException e) =>
        (e.InnerException as Npgsql.PostgresException)?.ConstraintName == "IX_tenants_IdNumber";

    private static IResult IdTaken(string holder) => Billing.Error(409, $"CCCD này đã có ở hồ sơ {holder}.");

    public static void MapTenants(this IEndpointRouteBuilder api)
    {
        // No branchId = everyone; with one, that branch's people plus those with no room (moved out: no branch, listed last).
        api.MapGet("/tenants", async (int? branchId, AppDb db) => await Dtos((branchId is { } b ? db.Tenants.Where(t => t.RoomId == null || t.Room!.BranchId == b) : db.Tenants)
            .OrderBy(t => t.RoomId == null).ThenBy(t => db.Branches.Where(x => x.Id == t.Room!.BranchId).Select(x => x.Position).FirstOrDefault()).ThenBy(t => t.Room!.BranchId).ThenBy(t => t.Room!.Name).ThenByDescending(t => t.IsMain).ThenBy(t => t.Name).ThenBy(t => t.Id))
            .ToListAsync());

        // Read-only: every stay of one person, no ID number. Unknown dates sort last (Postgres puts nulls first when descending).
        api.MapGet("/tenants/{id:int}/stays", async (int id, AppDb db) =>
        {
            if (!await db.Tenants.AnyAsync(t => t.Id == id)) return NotFound;
            return Results.Ok(await db.Stays.AsNoTracking().Where(s => s.TenantId == id)
                .OrderByDescending(s => s.IsOpen).ThenBy(s => s.MovedIn == null).ThenByDescending(s => s.MovedIn).ThenByDescending(s => s.Id)
                .Select(s => new
                {
                    s.Id, s.RoomId, roomName = s.Room.Name, branchId = s.Room.BranchId,
                    branchName = db.Branches.Where(b => b.Id == s.Room.BranchId).Select(b => b.Name).First(),
                    s.MovedIn, s.MovedOut, s.IsOpen,
                }).ToListAsync());
        });

        api.MapPost("/tenants", async (TenantInput? input, AppDb db) =>
        {
            if (Validate(input, out var idNumber) is { } err) return Billing.Error(400, err);
            return await Save(db, input!, idNumber, null);
        });

        api.MapPut("/tenants/{id:int}", async (int id, TenantInput? input, AppDb db) =>
        {
            if (Validate(input, out var idNumber) is { } err) return Billing.Error(400, err);
            if (input!.Version is null) return Billing.OldPage;
            try { return await Save(db, input, idNumber, id); }
            catch (DbUpdateConcurrencyException) { return Billing.Stale; }
        });

        api.MapDelete("/tenants/{id:int}", async (int id, AppDb db) =>
        {
            for (var attempt = 0; attempt < 5; attempt++)
            {
                await using var tx = await db.Database.BeginTransactionAsync();
                db.ChangeTracker.Clear();
                var row = await db.Tenants.Where(t => t.Id == id).Select(t => new { t.RoomId }).FirstOrDefaultAsync();
                if (row is null) return NotFound;
                // Deleting clears the person from bills and deposits of every room they were in.
                var locked = (await PersonRooms(db, id)).Union(new[] { row.RoomId }.OfType<int>()).Order().ToList();
                foreach (var r in locked) await Billing.LockRoom(db, r);
                await LockTenant(db, id);
                var tenant = await db.Tenants.FirstOrDefaultAsync(t => t.Id == id);
                if (tenant is null) return NotFound;
                if (tenant.RoomId != row.RoomId || (await PersonRooms(db, id)).Except(locked).Any()) continue; // moved while we waited for the lock
                var today = DateOnly.FromDateTime(DateTime.Now);
                await db.Stays.Where(x => x.TenantId == id && x.IsOpen)
                    .ExecuteUpdateAsync(u => u.SetProperty(x => x.IsOpen, false).SetProperty(x => x.MovedOut, today));
                db.Tenants.Remove(tenant);
                await db.SaveChangesAsync();
                if (row.RoomId is { } room)
                {
                    await FixMain(db, room, null, null);
                    await RoomsEndpoints.Touch(db, room);
                }
                await tx.CommitAsync();
                return Results.NoContent();
            }
            return Changed;
        });
    }
}
