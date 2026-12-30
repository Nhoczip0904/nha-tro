using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

/// <summary>Money in against money out. The shape is CashflowData in web/src/features/cashflow/types.ts.</summary>
public static class CashflowEndpoints
{
    public record Item(string Source, int? Id, int? RoomId, int? BranchId, string? Kind, string Name, DateOnly? Date, long Amount,
        bool Repeats, string? Note, uint? Version);

    // As KIND_LABEL in types.ts.
    private static string Name(Expense e) => e.Kind switch
    {
        "rent" => "Thuê nhà",
        "water" => "Tiền nước",
        "internet" => "Internet",
        "wage" => "Lương",
        "repair" => "Sửa chữa",
        _ => e.Note!,
    };

    public static void MapCashflow(this IEndpointRouteBuilder api)
    {
        // No branchId = every branch added together, plus the expenses shared between them.
        api.MapGet("/cashflow", async (string? month, int? branchId, AppDb db, TimeProvider clock) =>
        {
            if (!Billing.TryParseMonth(month, out var m)) return Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
            if (branchId is not null && await BranchesEndpoints.Existing(db, branchId) is null)
                return Billing.Error(404, "Không tìm thấy chi nhánh.");
            var from = m.AddMonths(-11);
            var end = m.AddMonths(1);
            var current = ExpenseMonths.MonthOf(DateOnly.FromDateTime(clock.GetLocalNow().DateTime));
            var branches = branchId is null
                ? await db.Branches.AsNoTracking().OrderBy(b => b.Position).ThenBy(b => b.Id).Select(b => new { b.Id, b.Name }).ToListAsync()
                : null;

            var invoices = db.Invoices.AsNoTracking().Where(i => i.Month >= from && i.Month <= m);
            var deposits = db.Deposits.AsNoTracking().Where(d => d.SettledOn >= from && d.SettledOn < end && d.DamagePart > 0)
                .Join(db.Rooms, d => d.RoomId, r => r.Id, (d, r) => new { r.BranchId, On = d.SettledOn!.Value, d.DamagePart });
            var expenses = db.Expenses.AsNoTracking().Within(from, m);
            var bills = db.PowerBills.AsNoTracking().Where(p => p.Month >= from && p.Month <= m);
            var repairs = db.Incidents.AsNoTracking()
                .Where(i => i.Cost > 0 && (i.FixedOn ?? i.ReportedOn) >= from && (i.FixedOn ?? i.ReportedOn) < end)
                .Join(db.Rooms, i => i.RoomId, r => r.Id, (i, r) => new
                {
                    i.Id, i.RoomId, r.BranchId, i.Title, Room = r.Name, On = i.FixedOn ?? i.ReportedOn, i.Cost,
                });
            if (branchId is { } only)
            {
                // With a single branch there is no "all branches" page, so the shared expenses are its own.
                var single = await db.Branches.CountAsync() == 1;
                invoices = invoices.Where(i => i.Room.BranchId == only);
                deposits = deposits.Where(d => d.BranchId == only);
                expenses = expenses.Where(e => e.BranchId == only || single && e.BranchId == null);
                bills = bills.Where(p => p.BranchId == only);
                repairs = repairs.Where(r => r.BranchId == only);
            }

            var paid = await invoices.GroupBy(i => new { i.Month, i.Room.BranchId }).Select(g => new
            {
                g.Key.Month, g.Key.BranchId, Paid = g.Sum(i => i.Paid), Owed = g.Sum(i => i.Total - i.Paid),
                Electric = g.Count(i => i.ElectricPrice > 0 && i.NewElectric > i.OldElectric),
            }).ToListAsync();
            var kept = await deposits.GroupBy(d => new { d.On.Year, d.On.Month, d.BranchId })
                .Select(g => new { g.Key.Year, g.Key.Month, g.Key.BranchId, Amount = g.Sum(d => d.DamagePart) }).ToListAsync();
            var typed = await expenses.ToListAsync();
            var power = await bills.Select(p => new { p.BranchId, p.Month, p.Amount }).ToListAsync();
            var repaired = await repairs.ToListAsync(); // one row each: the same list makes the sums and the items

            // A month still to come has no repeating expense yet.
            bool Counts(Expense e, DateOnly d) => ExpenseMonths.CountsIn(e, d) && !(e.Repeats && d > current);

            var income = paid.Select(x => (x.Month, BranchId: (int?)x.BranchId, Amount: x.Paid))
                .Concat(kept.Select(x => (Month: new DateOnly(x.Year, x.Month, 1), BranchId: (int?)x.BranchId, x.Amount))).ToLookup(x => x.Month);
            var months = Enumerable.Range(0, 12).Select(n => from.AddMonths(n)).ToList();
            var costs = months.SelectMany(d => typed.Where(e => Counts(e, d)).Select(e => (Month: d, e.BranchId, e.Amount)))
                .Concat(power.Select(x => (x.Month, BranchId: (int?)x.BranchId, x.Amount)))
                .Concat(repaired.Select(x => (Month: ExpenseMonths.MonthOf(x.On), BranchId: (int?)x.BranchId, Amount: x.Cost))).ToLookup(x => x.Month);

            var series = months.Select(d =>
            {
                var collected = income[d].Sum(x => x.Amount);
                var spent = costs[d].Sum(x => x.Amount);
                return new { month = Billing.FormatMonth(d), collected, spent, profit = collected - spent };
            }).ToList();

            var billed = paid.Where(x => x.Electric > 0).Select(x => (x.Month, x.BranchId)).ToHashSet();
            billed.ExceptWith(power.Select(x => (x.Month, x.BranchId)));
            bool Missing(int id) => billed.Contains((m, id));

            // With one branch asked for, all of its costs; else only the shared ones.
            var items = typed.Where(e => (branchId is not null || e.BranchId is null) && Counts(e, m))
                .Select(e => new Item("expense", e.Id, null, e.BranchId, e.Kind, Name(e), ExpenseMonths.DateIn(e, m), e.Amount,
                    e.Repeats, e.Note, e.Version)).ToList();
            if (branchId is { } b)
            {
                items.AddRange(power.Where(x => x.Month == m)
                    .Select(x => new Item("power", null, null, b, null, "Tiền điện", null, x.Amount, false, null, null)));
                items.AddRange(repaired.Where(r => r.On >= m)
                    .Select(r => new Item("repair", r.Id, r.RoomId, b, null, $"{r.Title} ({r.Room})", r.On, r.Cost, false, null, null)));
            }

            var now = series[^1];
            var earned = income[m].ToLookup(x => x.BranchId, x => x.Amount);
            var spentBy = costs[m].ToLookup(x => x.BranchId, x => x.Amount);
            return Results.Ok(new
            {
                month = now.month,
                now.collected,
                depositKept = kept.Where(x => x.Year == m.Year && x.Month == m.Month).Sum(x => x.Amount),
                outstanding = paid.Where(x => x.Month == m).Sum(x => x.Owed),
                now.spent,
                now.profit,
                powerMissing = billed.Any(x => x.Month == m),
                powerMissingBefore = billed.Any(x => x.Month == m.AddMonths(-1)),
                items = items.OrderByDescending(x => x.Amount).ThenBy(x => x.Name, StringComparer.Ordinal).ThenBy(x => x.Id),
                series,
                branches = branches?.Select(x =>
                {
                    var collected = earned[x.Id].Sum();
                    var spent = spentBy[x.Id].Sum();
                    return new { id = x.Id, name = x.Name, collected, spent, profit = collected - spent, powerMissing = Missing(x.Id) };
                }),
            });
        });
    }
}
