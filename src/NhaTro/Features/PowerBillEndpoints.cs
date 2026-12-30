using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

/// <summary>The power company's bill of a branch and month, next to the electricity on that month's invoices. It only
/// compares: nothing is blocked and no price changes.</summary>
public static class PowerBillEndpoints
{
    // Version: the one the form was opened with; null when there was no bill yet.
    public record PowerBillInput(int? BranchId, string? Month, int? Kwh, long? Amount, uint? Version);
    // Over: what the rooms pay beyond the power bill; null while no bill is entered.
    public record PowerBillDto(int? Kwh, long? Amount, uint? Version, long BilledKwh, long BilledAmount, long? Over);

    private static readonly IResult NoBranch = Billing.Error(404, "Không tìm thấy chi nhánh.");
    private static readonly IResult BadMonth = Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");

    /// <summary>The branch and month the call is about, or why not.</summary>
    private static async Task<(int Branch, DateOnly Month, IResult? Error)> Target(AppDb db, int? branchId, string? month)
    {
        if (branchId is null) return (0, default, BranchesEndpoints.ChooseBranch);
        if (!Billing.TryParseMonth(month, out var m)) return (0, default, BadMonth);
        return await BranchesEndpoints.Existing(db, branchId) is { } id ? (id, m, null) : (0, default, NoBranch);
    }

    private static async Task<PowerBillDto> Dto(AppDb db, int branchId, DateOnly m, PowerBill? bill)
    {
        // Every invoice of the month, closing ones too, each at its own price. Other lines and the rounding are not electricity.
        var billed = await db.Invoices.Where(i => i.Month == m && db.Rooms.Any(r => r.Id == i.RoomId && r.BranchId == branchId))
            .GroupBy(_ => 1)
            .Select(g => new
            {
                Kwh = g.Sum(i => (long)(i.NewElectric - i.OldElectric)),
                Amount = g.Sum(i => (i.NewElectric - i.OldElectric) * i.ElectricPrice),
            })
            .FirstOrDefaultAsync();
        var amount = billed?.Amount ?? 0;
        return new(bill?.Kwh, bill?.Amount, bill?.Version, billed?.Kwh ?? 0, amount,
            bill is null ? null : Math.Max(0, amount - bill.Amount));
    }

    public static void MapPowerBill(this IEndpointRouteBuilder api)
    {
        var g = api.MapGroup("/power-bill");

        g.MapGet("/", async (int? branchId, string? month, AppDb db) =>
        {
            var (bid, m, error) = await Target(db, branchId, month);
            if (error is not null) return error;
            var bill = await db.PowerBills.AsNoTracking().FirstOrDefaultAsync(p => p.BranchId == bid && p.Month == m);
            return Results.Ok(await Dto(db, bid, m, bill));
        });

        g.MapPut("/", async (PowerBillInput? x, AppDb db, TimeProvider clock) =>
        {
            var (bid, m, error) = await Target(db, x?.BranchId, x?.Month);
            if (error is not null) return error;
            if (Billing.NotYet(m, clock) is { } early) return Billing.Error(400, early);
            if (!Billing.ReadingOk(x!.Kwh)) return Billing.Error(400, $"Số kWh phải từ 0 đến {Billing.FormatMoney(Billing.MaxReading)}.");
            if (!Billing.MoneyOk(x.Amount)) return Billing.Error(400, $"Số tiền phải từ 0 đến {Billing.FormatMoney(Billing.MaxMoney)} đ.");

            var bill = await db.PowerBills.FirstOrDefaultAsync(p => p.BranchId == bid && p.Month == m);
            // Also covers one entered or deleted since the form opened.
            if (bill?.Version != x.Version) return Billing.Stale;
            if (bill is null) db.PowerBills.Add(bill = new PowerBill { BranchId = bid, Month = m });
            bill.Kwh = x.Kwh!.Value;
            bill.Amount = x.Amount!.Value;
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return Billing.Stale; }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e)) { return Billing.Stale; }
            catch (DbUpdateException e) when (Billing.IsForeignKeyViolation(e)) { return NoBranch; } // the branch was just deleted
            return Results.Ok(await Dto(db, bid, m, bill));
        });

        g.MapDelete("/", async (int? branchId, string? month, uint? version, AppDb db) =>
        {
            var (bid, m, error) = await Target(db, branchId, month);
            if (error is not null) return error;
            if (version is null) return Billing.OldPage;
            var mine = db.PowerBills.Where(p => p.BranchId == bid && p.Month == m);
            if (await mine.Where(p => p.Version == version).ExecuteDeleteAsync() > 0) return Results.NoContent();
            return await mine.AnyAsync() ? Billing.Stale : Billing.Error(404, "Chưa nhập hóa đơn điện lực của tháng này.");
        });
    }
}
