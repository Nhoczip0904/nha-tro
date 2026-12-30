using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

public static class StatsEndpoints
{
    public record Part(int Id, long Collected, long Outstanding, long ElectricUsage, long WaterUsage);
    // Branches: the same month split per branch, in branch order (the charts colour each one).
    public record Point(string Month, long Collected, long Outstanding, long ElectricUsage, long WaterUsage, List<Part> Branches);

    public static void MapStats(this IEndpointRouteBuilder api)
    {
        // No branchId = every branch added together.
        api.MapGet("/stats", async (string? month, int? branchId, AppDb db) =>
        {
            if (!Billing.TryParseMonth(month, out var m)) return Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
            var from = m.AddMonths(-11);
            var invoices = db.Invoices.AsNoTracking().Where(i => i.Month >= from && i.Month <= m);
            var activeRooms = db.Rooms.AsNoTracking().Where(r => r.IsActive);
            if (branchId is { } b)
            {
                invoices = invoices.Where(i => i.Room.BranchId == b);
                activeRooms = activeRooms.Where(r => r.BranchId == b);
            }
            var branchIds = await db.Branches.AsNoTracking().Where(x => branchId == null || x.Id == branchId)
                .OrderBy(x => x.Position).ThenBy(x => x.Id).Select(x => x.Id).ToListAsync();
            var rows = await invoices
                .GroupBy(i => new { i.Month, i.Room.BranchId })
                .Select(g => new
                {
                    g.Key.Month,
                    g.Key.BranchId,
                    Collected = g.Sum(i => i.Paid),
                    Outstanding = g.Sum(i => i.Total - i.Paid),
                    Electric = g.Sum(i => (long)(i.NewElectric - i.OldElectric)),
                    Water = g.Sum(i => (long)(i.NewWater - i.OldWater)),
                }).ToListAsync();
            var cell = rows.ToDictionary(x => (x.Month, x.BranchId));

            var series = Enumerable.Range(0, 12).Select(n => from.AddMonths(n)).Select(d =>
            {
                var parts = branchIds.Select(id => cell.TryGetValue((d, id), out var x)
                    ? new Part(id, x.Collected, x.Outstanding, x.Electric, x.Water)
                    : new Part(id, 0, 0, 0, 0)).ToList();
                return new Point(Billing.FormatMonth(d), parts.Sum(p => p.Collected), parts.Sum(p => p.Outstanding),
                    parts.Sum(p => p.ElectricUsage), parts.Sum(p => p.WaterUsage), parts);
            }).ToList();

            var rooms = await activeRooms
                .GroupBy(_ => 1)
                .Select(g => new { Total = g.Count(), Vacant = g.Count(r => !r.Tenants.Any()) })
                .FirstOrDefaultAsync();
            var now = series[^1];
            return Results.Ok(new
            {
                month = now.Month, due = now.Collected + now.Outstanding, collected = now.Collected,
                outstanding = now.Outstanding, totalRooms = rooms?.Total ?? 0, vacantRooms = rooms?.Vacant ?? 0, series,
            });
        });

        // One card per branch for the month: active rooms, vacant ones, money paid and owed, rooms still to bill.
        api.MapGet("/stats/branches", async (string? month, AppDb db) =>
        {
            if (!Billing.TryParseMonth(month, out var m)) return Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
            var branches = await db.Branches.AsNoTracking().OrderBy(b => b.Position).ThenBy(b => b.Id).Select(b => new { b.Id, b.Name }).ToListAsync();
            var rooms = (await db.Rooms.AsNoTracking().Where(r => r.IsActive).GroupBy(r => r.BranchId)
                .Select(g => new { Id = g.Key, Total = g.Count(), Vacant = g.Count(r => !r.Tenants.Any()) }).ToListAsync()).ToDictionary(x => x.Id);
            var money = (await db.Invoices.AsNoTracking().Where(i => i.Month == m).GroupBy(i => i.Room.BranchId)
                .Select(g => new { Id = g.Key, Paid = g.Sum(i => i.Paid), Owed = g.Sum(i => i.Total - i.Paid) }).ToListAsync()).ToDictionary(x => x.Id);
            var pending = (await InvoicesEndpoints.PendingRooms(db, m)).ToLookup(p => p.BranchId);
            return Results.Ok(branches.Select(b => new
            {
                id = b.Id, name = b.Name,
                rooms = rooms.GetValueOrDefault(b.Id)?.Total ?? 0, vacant = rooms.GetValueOrDefault(b.Id)?.Vacant ?? 0,
                paid = money.GetValueOrDefault(b.Id)?.Paid ?? 0, owed = money.GetValueOrDefault(b.Id)?.Owed ?? 0,
                pending = pending[b.Id].Count(),
            }));
        });
    }
}
