using Microsoft.EntityFrameworkCore;
using NhaTro.Data;
using static NhaTro.Features.InvoicesEndpoints;

namespace NhaTro.Features;

public static class PaymentsEndpoints
{
    // BatchId: made by the client, so the same request sent again records nothing twice. Left out, the server makes one.
    // TenantId: needed when two people of that name owe in the room. NoPerson: the debt with no person recorded, by name.
    public record CollectInput(string? TenantName, long? Amount, DateOnly? PaidOn, string? Method, Guid? BatchId = null, int? TenantId = null, bool NoPerson = false);

    public record DebtMonth(int InvoiceId, string Month, long Owed);
    /// <summary>One person in one room. TenantId is null for invoices with no person recorded: those go by the name on them.</summary>
    public record Debt(int RoomId, string RoomName, int BranchId, string TenantName, int? TenantId, string? Phone, long Total, List<DebtMonth> Months, bool PartlyPaid);

    internal static readonly IResult FromDeposit = Billing.Error(409, "Khoản này trừ từ tiền cọc nên không xóa riêng được.");

    /// <summary>The only writer of Paid and PaidAt. The invoice's payments must be loaded.
    /// markFree: pay (true) or unpay (false) of a 0 đồng invoice, which has no payment to tell; null keeps its mark.</summary>
    internal static void Sync(Invoice i, bool? markFree = null)
    {
        i.Paid = i.Payments.Sum(p => p.Amount);
        var settled = i.Total == 0 ? markFree ?? i.PaidAt is not null : i.Paid >= i.Total;
        i.PaidAt = settled ? i.PaidAt ?? DateTime.UtcNow : null;
    }

    /// <summary>Spreads amount over the invoices in the order given. They are tracked with payments loaded, their room is locked,
    /// and the caller has checked that the amount is no more than they owe; the caller saves.</summary>
    internal static void Collect(IEnumerable<Invoice> invoices, long amount, DateOnly paidOn, string method, Guid batchId)
    {
        var now = DateTime.UtcNow;
        foreach (var i in invoices)
        {
            var take = Math.Min(amount, i.Total - i.Paid);
            if (take <= 0) continue;
            i.Payments.Add(new Payment { Amount = take, PaidOn = paidOn, Method = method, BatchId = batchId, CreatedAt = now });
            amount -= take;
            Sync(i);
        }
    }

    /// <summary>The answer to a collection: the invoices its batch touched, oldest first.</summary>
    private static async Task<IResult> Collected(AppDb db, Guid batchId, int status)
    {
        var changed = await Rows(db, db.Invoices.Where(i => i.Payments.Any(p => p.BatchId == batchId))
            .OrderBy(i => i.Month).ThenBy(i => i.Id)).ToListAsync();
        return Results.Json(new { batchId, invoices = changed.Select(ToDto) }, statusCode: status);
    }

    /// <summary>An invoice that is owed again takes the name its person has now; a paid one keeps what was printed.
    /// Call it after <see cref="Sync"/>, under the room lock; the caller saves.</summary>
    internal static async Task FollowNames(AppDb db, IReadOnlyCollection<Invoice> invoices)
    {
        var owed = invoices.Where(i => i.PaidAt is null && i.TenantId is not null).ToList();
        if (owed.Count == 0) return;
        var ids = owed.Select(i => i.TenantId!.Value).Distinct().ToList();
        var names = await db.Tenants.AsNoTracking().Where(t => ids.Contains(t.Id)).ToDictionaryAsync(t => t.Id, t => t.Name);
        foreach (var i in owed)
            if (names.TryGetValue(i.TenantId!.Value, out var name)) i.TenantName = name;
    }

    public static void MapPayments(this IEndpointRouteBuilder api)
    {
        // No branchId = every branch. Oldest month first, then the larger debt.
        api.MapGet("/debts", async (int? branchId, AppDb db) =>
        {
            var q = db.Invoices.AsNoTracking().Where(i => i.Paid < i.Total);
            if (branchId is { } b) q = q.Where(i => i.Room.BranchId == b);
            var owing = await q.OrderBy(i => i.Month).ThenBy(i => i.Id).Select(i => new
            {
                i.Id, i.RoomId, RoomName = i.Room.Name, i.Room.BranchId, i.TenantName, i.TenantId, i.Month, i.Paid, Owed = i.Total - i.Paid,
                // Same rule as InvoicesEndpoints.Rows.
                Phone = i.TenantId != null ? db.Tenants.Where(t => t.Id == i.TenantId).Select(t => t.Phone).FirstOrDefault()
                    : i.Room.Tenants.Where(t => t.IsMain && t.Name == i.TenantName).Select(t => t.Phone).FirstOrDefault(),
            }).ToListAsync();
            return owing.GroupBy(x => (x.RoomId, x.TenantId, Name: x.TenantId is null ? x.TenantName : null)).Select(g =>
                {
                    var (first, last) = (g.First(), g.Last());
                    return new Debt(first.RoomId, first.RoomName, first.BranchId, last.TenantName, first.TenantId, last.Phone, g.Sum(x => x.Owed),
                        g.Select(x => new DebtMonth(x.Id, Billing.FormatMonth(x.Month), x.Owed)).ToList(), g.Any(x => x.Paid > 0));
                })
                .OrderBy(d => d.Months[0].Month, StringComparer.Ordinal).ThenByDescending(d => d.Total).ThenBy(d => d.RoomName).ToList();
        });

        api.MapPost("/rooms/{id:int}/payments", async (int id, CollectInput? x, AppDb db) =>
        {
            if (x is null) return Billing.Error(400, "Thiếu dữ liệu.");
            var name = x.TenantName?.Trim();
            if (string.IsNullOrEmpty(name) || name.Length > 100) return Billing.Error(400, "Tên người thuê không hợp lệ.");
            if (x.Amount is not (> 0 and <= Billing.MaxMoney)) return Billing.Error(400, "Số tiền thu phải từ 1 đến 1.000.000.000.");
            if (x.PaidOn is null) return Billing.Error(400, "Vui lòng chọn ngày thu.");
            if (HistoryEndpoints.CheckDate(x.PaidOn) is { } dateError) return Billing.Error(400, dateError);
            if (x.Method is not ("cash" or "bank")) return Billing.Error(400, "Hình thức thu không hợp lệ.");
            if (x.NoPerson && x.TenantId is not null) return Billing.Error(400, "Chỉ chọn một người hoặc khoản không ghi người.");
            if (x.BatchId == Guid.Empty) return Billing.Error(400, "Mã lần thu không hợp lệ.");

            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, id);
            if (!await db.Rooms.AnyAsync(r => r.Id == id)) return Billing.Error(404, "Không tìm thấy phòng.");
            if (x.BatchId is { } sent)
            {
                // The room lock does not stop the same id arriving for another room: hold the id itself until the commit.
                await db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({sent.ToString()}, 0))");
                var made = await db.Payments.AsNoTracking().Where(p => p.BatchId == sent)
                    .Join(db.Invoices, p => p.InvoiceId, i => i.Id, (p, i) => new { i.RoomId, i.TenantName, i.TenantId, p.Amount, p.PaidOn, p.Method }).ToListAsync();
                if (made.Count > 0)
                    return made.All(m => m.RoomId == id && (x.TenantId is null ? m.TenantName == name && (!x.NoPerson || m.TenantId == null) : m.TenantId == x.TenantId) && m.PaidOn == x.PaidOn && m.Method == x.Method) && made.Sum(m => m.Amount) == x.Amount
                        ? await Collected(db, sent, 200)
                        : Billing.Error(409, "Mã lần thu này đã dùng cho một lần thu khác. Hãy tải lại trang.");
            }
            var owing = await db.Invoices.Include(i => i.Payments)
                .Where(i => i.RoomId == id && i.Paid < i.Total && (x.TenantId == null ? i.TenantName == name && (!x.NoPerson || i.TenantId == null) : i.TenantId == x.TenantId))
                .OrderBy(i => i.Month).ThenBy(i => i.Id).ToListAsync();
            if (owing.Select(i => i.TenantId).Distinct().Count() > 1)
                return Billing.Error(409, $"Phòng có hơn một người tên {name} còn nợ. Hãy chọn đúng người rồi thu.");
            var debt = owing.Sum(i => i.Total - i.Paid);
            if (x.Amount > debt) return Billing.Error(400, $"Số tiền nhiều hơn số còn nợ ({Billing.FormatMoney(debt)}).");
            var batchId = x.BatchId ?? Guid.NewGuid();
            Collect(owing, x.Amount.Value, x.PaidOn.Value, x.Method, batchId);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return await Collected(db, batchId, 201);
        });

        // Removes a whole collection, from every invoice it was spread over.
        api.MapDelete("/payments/{batchId:guid}", async (Guid batchId, AppDb db) =>
        {
            var notFound = Billing.Error(404, "Không tìm thấy lần thu này.");
            await using var tx = await db.Database.BeginTransactionAsync();
            // A collection belongs to one room. Lock it, then read: another delete may have got here first.
            var roomId = await db.Payments.Where(p => p.BatchId == batchId)
                .Join(db.Invoices, p => p.InvoiceId, i => i.Id, (_, i) => (int?)i.RoomId).FirstOrDefaultAsync();
            if (roomId is null) return notFound;
            await Billing.LockRoom(db, roomId.Value);
            var invoices = await db.Invoices.Include(i => i.Payments).Where(i => i.Payments.Any(p => p.BatchId == batchId)).ToListAsync();
            if (invoices.Count == 0) return notFound;
            if (invoices.Any(i => i.Payments.Any(p => p.BatchId == batchId && p.Method == "deposit"))) return FromDeposit;
            foreach (var i in invoices)
            {
                i.Payments.RemoveAll(p => p.BatchId == batchId);
                Sync(i);
            }
            await FollowNames(db, invoices);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.NoContent();
        });
    }
}
