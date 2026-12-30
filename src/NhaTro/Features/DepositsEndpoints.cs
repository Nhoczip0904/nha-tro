using System.Globalization;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

public static class DepositsEndpoints
{
    // DepositId, here and on delete: the open deposit the form showed, null when it showed none.
    // Version: that record's, as the form showed it; taking a new one has none to send.
    public record DepositInput(long? Amount, DateOnly? ReceivedOn, int? DepositId = null, uint? Version = null);
    /// <summary>How an open deposit is closed: damage is kept first, then the ticked invoices, the rest is handed back.
    /// DepositId, Amount and Refunded are what the form showed. IncludeClosing: move-outs only, for the closing invoice being made.</summary>
    public record SettleInput(long? Damage, string? DamageNote, int? DepositId = null, long? Amount = null,
        List<int>? InvoiceIds = null, bool? IncludeClosing = null, long? Refunded = null);
    public record SettleNowInput(long? Damage, string? DamageNote, DateOnly? SettledOn, int? DepositId = null, long? Amount = null,
        List<int>? InvoiceIds = null, long? Refunded = null);
    public record DepositDto(int Id, string TenantName, int? TenantId, long Amount, DateOnly ReceivedOn, DateOnly? SettledOn,
        long DebtPart, long DamagePart, string? DamageNote, long Refunded, uint Version);
    /// <summary>The open deposit as the room list shows it.</summary>
    public record OpenDepositDto(int Id, string TenantName, int? TenantId, long Amount, DateOnly ReceivedOn);

    private static readonly IResult RoomNotFound = Billing.Error(404, "Không tìm thấy phòng.");
    private static readonly IResult NoOpenDeposit = Billing.Error(409, "Phòng không có tiền cọc chưa tất toán.");

    private static readonly IResult Stale = Billing.Error(409, "Dữ liệu vừa thay đổi. Hãy thử lại.");

    private static DepositDto ToDto(Deposit d) =>
        new(d.Id, d.TenantName, d.TenantId, d.Amount, d.ReceivedOn, d.SettledOn, d.DebtPart, d.DamagePart, d.DamageNote, d.Refunded, d.Version);

    private static Task<Deposit?> Open(AppDb db, int roomId) => db.Deposits.FirstOrDefaultAsync(d => d.RoomId == roomId && d.SettledOn == null);

    /// <summary>An unpaid invoice of the room, for the owner to tick. Own: the holder's, ticked beforehand.</summary>
    public record DepositDebt(int InvoiceId, string Month, string TenantName, int? TenantId, long Owed, bool Own);

    /// <summary>By the recorded person. Without one on the invoice or the deposit: the same name, and no sign of another
    /// person of that name in the room; in doubt it is not theirs.</summary>
    private static async Task<List<DepositDebt>> Debts(AppDb db, Deposit d)
    {
        var unpaid = await db.Invoices.AsNoTracking().Where(i => i.RoomId == d.RoomId && i.Paid < i.Total)
            .OrderBy(i => i.Month).ThenBy(i => i.Id).Select(i => new { i.Id, i.Month, i.TenantName, i.TenantId, Owed = i.Total - i.Paid }).ToListAsync();
        var namesakes = (await db.Stays.AsNoTracking().Where(s => s.RoomId == d.RoomId && s.TenantName == d.TenantName).Select(s => s.TenantId).ToListAsync())
            .Concat(await db.Invoices.Where(i => i.RoomId == d.RoomId && i.TenantName == d.TenantName && i.TenantId != null).Select(i => i.TenantId).ToListAsync())
            .ToList();
        // A recorded holder: anyone else of the name. A deleted one: any living record, or more than one stay without one.
        var doubt = d.TenantId is { } holder ? namesakes.Any(x => x != holder)
            : namesakes.Any(x => x != null) || namesakes.Count > 1;
        return unpaid.Select(i => new DepositDebt(i.Id, Billing.FormatMonth(i.Month), i.TenantName, i.TenantId, i.Owed,
            i.TenantId is { } person && d.TenantId is { } theirs ? person == theirs
                : i.TenantId is null && i.TenantName == d.TenantName && !doubt)).ToList();
    }

    /// <summary>Settles the room's open deposit on date and saves. Call it inside a transaction with the room locked, after the
    /// closing invoice is saved. movingOut: one of the two move-out paths, which also says whether that invoice (closingId, when
    /// one was made) is paid too. An error means nothing may be committed.</summary>
    internal static async Task<(DepositDto? Deposit, IResult? Error)> Settle(AppDb db, int roomId, SettleInput input, DateOnly date,
        bool movingOut = false, int? closingId = null)
    {
        var d = await Open(db, roomId);
        if (d is null) return (null, NoOpenDeposit);
        if (input.Damage is not { } damage || damage < 0 || damage > d.Amount)
            return (null, Billing.Error(400, $"Tiền hư hỏng phải từ 0 đến {Billing.FormatMoney(d.Amount)}."));
        var note = string.IsNullOrWhiteSpace(input.DamageNote) ? null : input.DamageNote.Trim();
        if (note?.Length > 200 || Billing.HasNul(note)) return (null, Billing.Error(400, "Ghi chú hư hỏng tối đa 200 ký tự."));
        if (date < d.ReceivedOn)
            return (null, Billing.Error(400, $"Ngày tất toán không được trước ngày nhận cọc ({d.ReceivedOn.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture)})."));

        if (input.DepositId is null || input.Amount is null || input.Refunded is null) return (null, Billing.Error(400, "Thiếu thông tin khoản cọc đang tất toán."));
        if (input.InvoiceIds is not { } ticked) return (null, Billing.Error(400, "Vui lòng chọn hóa đơn được trừ vào tiền cọc."));
        if (movingOut && input.IncludeClosing is null)
            return (null, Billing.Error(400, "Vui lòng cho biết có trừ hóa đơn trả phòng vào tiền cọc không."));
        if (input.DepositId != d.Id || input.Amount != d.Amount) return (null, Stale);

        var wanted = ticked.ToHashSet();
        var also = input.IncludeClosing == true ? closingId : null;
        var owing = await db.Invoices.Include(i => i.Payments)
            .Where(i => i.RoomId == roomId && i.Paid < i.Total && (wanted.Contains(i.Id) || i.Id == also))
            .OrderBy(i => i.Month).ThenBy(i => i.Id).ToListAsync();
        // Ticked from a list that has changed since: another room's, paid meanwhile, or gone.
        if (wanted.Except(owing.Select(i => i.Id)).Any()) return (null, Stale);
        var debtPart = Math.Min(owing.Sum(i => i.Total - i.Paid), d.Amount - damage);
        // Collected, edited or a closing bill grown since the form was filled in: the owner looks again before handing money back.
        if (d.Amount - damage - debtPart != input.Refunded) return (null, Billing.Error(409, "Số tiền vừa thay đổi. Hãy xem lại rồi tất toán."));
        d.DebtPart = debtPart;
        d.DamagePart = damage;
        d.DamageNote = note;
        d.Refunded = d.Amount - damage - d.DebtPart;
        d.SettledOn = date;
        d.BatchId = Guid.NewGuid();
        PaymentsEndpoints.Collect(owing, d.DebtPart, date, "deposit", d.BatchId.Value);
        await db.SaveChangesAsync();
        return (ToDto(d), null);
    }

    public static void MapDeposits(this IEndpointRouteBuilder api)
    {
        api.MapGet("/rooms/{id:int}/deposit/debts", async (int id, AppDb db) =>
        {
            if (!await db.Rooms.AnyAsync(r => r.Id == id)) return RoomNotFound;
            var d = await db.Deposits.AsNoTracking().FirstOrDefaultAsync(d => d.RoomId == id && d.SettledOn == null);
            return d is null ? NoOpenDeposit : Results.Ok(await Debts(db, d));
        });

        api.MapGet("/rooms/{id:int}/deposits", async (int id, AppDb db) =>
        {
            if (!await db.Rooms.AnyAsync(r => r.Id == id)) return RoomNotFound;
            var all = await db.Deposits.AsNoTracking().Where(d => d.RoomId == id).OrderByDescending(d => d.Id).ToListAsync();
            return Results.Ok(all.Select(ToDto));
        });

        // Takes the deposit, or corrects the open one.
        api.MapPut("/rooms/{id:int}/deposit", async (int id, DepositInput? x, AppDb db) =>
        {
            if (x is null) return Billing.Error(400, "Thiếu dữ liệu.");
            if (x.Amount is not (> 0 and <= Billing.MaxMoney)) return Billing.Error(400, "Tiền cọc phải từ 1 đến 1.000.000.000.");
            if (x.ReceivedOn is null) return Billing.Error(400, "Vui lòng chọn ngày nhận cọc.");
            if (HistoryEndpoints.CheckDate(x.ReceivedOn) is { } dateError) return Billing.Error(400, dateError);
            if (x.DepositId is not null && x.Version is null) return Billing.OldPage;

            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, id);
            if (!await db.Rooms.AnyAsync(r => r.Id == id)) return RoomNotFound;
            var people = await db.Tenants.AsNoTracking().Where(t => t.RoomId == id).Select(t => new { t.Id, t.Name, t.IsMain }).ToListAsync();
            var d = await Open(db, id);
            if (d?.Id != x.DepositId) return Stale;
            if (d is not null && d.Version != x.Version) return Billing.Stale;
            if (d is null)
            {
                var main = people.FirstOrDefault(p => p.IsMain);
                if (main is null) return Billing.Error(409, "Phòng chưa có người đứng tên nên chưa nhận cọc được.");
                d = new Deposit { RoomId = id, TenantId = main.Id, TenantName = main.Name };
                db.Deposits.Add(d);
            }
            d.Amount = x.Amount.Value;
            d.ReceivedOn = x.ReceivedOn.Value;
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Billing.Stale; }
            await tx.CommitAsync();
            return Results.Ok(ToDto(d));
        });

        // Only an open one: it was entered by mistake.
        api.MapDelete("/rooms/{id:int}/deposit", async (int id, int? depositId, uint? version, AppDb db) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, id);
            var d = await Open(db, id);
            if (d?.Id != depositId) return Stale;
            if (d is null) return Billing.Error(404, "Phòng không có tiền cọc chưa tất toán.");
            if (version is null) return Billing.OldPage;
            if (d.Version != version) return Billing.Stale;
            db.Deposits.Remove(d);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Billing.Stale; }
            await tx.CommitAsync();
            return Results.NoContent();
        });

        api.MapPost("/rooms/{id:int}/deposit/settle", async (int id, SettleNowInput? x, AppDb db) =>
        {
            if (x is null) return Billing.Error(400, "Thiếu dữ liệu.");
            if (x.SettledOn is null) return Billing.Error(400, "Vui lòng chọn ngày tất toán.");
            if (HistoryEndpoints.CheckDate(x.SettledOn) is { } dateError) return Billing.Error(400, dateError);
            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, id);
            if (!await db.Rooms.AnyAsync(r => r.Id == id)) return RoomNotFound;
            var (deposit, error) = await Settle(db, id, new SettleInput(x.Damage, x.DamageNote, x.DepositId, x.Amount, x.InvoiceIds, Refunded: x.Refunded), x.SettledOn.Value);
            if (error is not null) return error;
            await tx.CommitAsync();
            return Results.Ok(deposit);
        });

        // Undoes a mistaken settlement: its payments go, the deposit is held again.
        api.MapPost("/deposits/{id:int}/reopen", async (int id, AppDb db) =>
        {
            var notFound = Billing.Error(404, "Không tìm thấy khoản cọc này.");
            await using var tx = await db.Database.BeginTransactionAsync();
            var roomId = await db.Deposits.Where(d => d.Id == id).Select(d => (int?)d.RoomId).FirstOrDefaultAsync();
            if (roomId is null) return notFound;
            await Billing.LockRoom(db, roomId.Value);
            var d = await db.Deposits.FirstOrDefaultAsync(d => d.Id == id);
            if (d is null) return notFound;
            if (d.SettledOn is null) return Billing.Error(409, "Khoản cọc này chưa tất toán.");
            // An open deposit is always the newest, so this also means no other one is open.
            if (await db.Deposits.AnyAsync(o => o.RoomId == d.RoomId && o.Id > d.Id))
                return Billing.Error(409, "Chỉ mở lại được khoản cọc gần nhất của phòng.");
            var invoices = await db.Invoices.Include(i => i.Payments).Where(i => i.Payments.Any(p => p.BatchId == d.BatchId)).ToListAsync();
            foreach (var i in invoices)
            {
                i.Payments.RemoveAll(p => p.BatchId == d.BatchId);
                PaymentsEndpoints.Sync(i);
            }
            await PaymentsEndpoints.FollowNames(db, invoices);
            if (d.TenantId is { } holder)
                d.TenantName = await db.Tenants.Where(t => t.Id == holder).Select(t => t.Name).FirstOrDefaultAsync() ?? d.TenantName;
            d.SettledOn = null;
            d.BatchId = null;
            d.DebtPart = d.DamagePart = d.Refunded = 0;
            d.DamageNote = null;
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.Ok(ToDto(d));
        });
    }
}
