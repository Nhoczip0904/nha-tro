using Microsoft.EntityFrameworkCore;
using NhaTro.Data;
using static NhaTro.Features.InvoicesEndpoints;

namespace NhaTro.Features;

/// <summary>Meter readings and one-off fees noted down before billing. Saving never makes an invoice.</summary>
public static class ReadingsEndpoints
{
    // Version: the one the page was given; 0 when it had nothing saved for the room.
    // TenantId: the main tenant the page showed; the row is "gone" under anyone else.
    public record ReadingRow(int? RoomId, int? NewElectric, int? NewWater, List<FeeInput?>? Fees, uint? Version, int? TenantId = null);
    public record SaveInput(int? BranchId, string? Month, List<ReadingRow?>? Rows);

    public static void MapReadings(this IEndpointRouteBuilder api)
    {
        api.MapPut("/readings", async (SaveInput? x, AppDb db, TimeProvider clock) =>
        {
            if (await BranchesEndpoints.Existing(db, x?.BranchId) is not { } bid) return BranchesEndpoints.ChooseBranch;
            if (x!.Rows is not { Count: >= 1 and <= ExcelEndpoints.MaxRows } list)
                return Billing.Error(400, $"Cần từ 1 đến {ExcelEndpoints.MaxRows} hàng.");
            if (!Billing.TryParseMonth(x.Month, out var m)) return Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
            if (Billing.NotYet(m, clock) is { } early) return Billing.Error(400, early);
            var seen = new HashSet<int>();
            foreach (var row in list)
            {
                if (row?.RoomId is null || row.Version is null) return Billing.Error(400, "Thiếu dữ liệu.");
                if (!seen.Add(row.RoomId.Value)) return Billing.Error(400, "Một phòng xuất hiện hai lần.");
            }

            await using var tx = await db.Database.BeginTransactionAsync();
            var ids = seen.Order().ToArray();
            await Billing.LockRooms(db, ids);
            // Read after the locks: versions and invoices are what is true now.
            var branchMode = await db.Settings.Where(s => s.BranchId == bid).Select(s => s.WaterMode).FirstOrDefaultAsync();
            var rooms = await db.Rooms.AsNoTracking().Where(r => ids.Contains(r.Id) && r.BranchId == bid).Select(r => new
            {
                r.Id,
                r.Name,
                r.IsActive,
                Meter = (r.WaterMode ?? branchMode) == Water.Meter,
                TenantId = r.Tenants.Where(t => t.IsMain).Select(t => (int?)t.Id).FirstOrDefault(),
                // PendingRooms' invoice rule. That list also drops a room with no day left, which can still be saved to.
                Billed = db.Invoices.Any(i => i.RoomId == r.Id && (i.Month > m || i.Month == m && !i.Closing)),
            }).ToDictionaryAsync(r => r.Id);
            foreach (var row in list)
            {
                // A meter not read yet is left empty; one below the old reading is only refused when billing.
                var bad = row!.NewElectric is not null && !Billing.ReadingOk(row.NewElectric) || row.NewWater is not null && !Billing.ReadingOk(row.NewWater)
                    ? $"chỉ số mới phải từ 0 đến {Billing.FormatMoney(Billing.MaxReading)}."
                    : ExcelEndpoints.FeesProblem(row.Fees ?? []);
                var id = row.RoomId!.Value;
                if (bad is not null) return ExcelEndpoints.ImportError(400, $"Phòng {rooms.GetValueOrDefault(id)?.Name ?? $"mã {id}"}: {bad}", id);
            }
            var saved = await db.Readings.Where(r => r.Month == m && ids.Contains(r.RoomId)).ToDictionaryAsync(r => r.RoomId);

            // A version is known only after saving, so each result keeps its row until then.
            var results = new List<(int RoomId, string Status, Reading? Row)>();
            foreach (var row in list)
            {
                var id = row!.RoomId!.Value;
                if (rooms.GetValueOrDefault(id) is not { IsActive: true, TenantId: { } tenant } room || row.TenantId != tenant)
                {
                    results.Add((id, "gone", null));
                    continue;
                }
                var stored = saved.GetValueOrDefault(id);
                var mine = stored?.TenantId == tenant ? stored : null; // another person's row counts as absent
                if (room.Billed) { results.Add((id, "billed", mine)); continue; }

                var fees = ToFees(row.Fees).Select(f => new ReadingFee { Name = f.Name, Amount = f.Amount }).ToList();
                var water = room.Meter ? row.NewWater : null; // no meter to read: ignored
                var empty = row.NewElectric is null && water is null && fees.Count == 0;
                // Already as sent, so a retry after a lost reply is not a conflict.
                if (mine is null ? empty : mine.NewElectric == row.NewElectric && mine.NewWater == water
                    && mine.Fees.Select(f => (f.Name, f.Amount)).SequenceEqual(fees.Select(f => (f.Name, f.Amount))))
                {
                    results.Add((id, "saved", mine));
                    continue;
                }
                if (row.Version != (mine?.Version ?? 0)) { results.Add((id, "conflict", mine)); continue; }
                if (empty)
                {
                    db.Readings.Remove(mine!);
                    results.Add((id, "saved", null));
                    continue;
                }
                if (stored is null) db.Readings.Add(stored = new Reading { RoomId = id, Month = m });
                stored.TenantId = tenant;
                stored.NewElectric = row.NewElectric;
                stored.NewWater = water;
                stored.Fees = fees;
                results.Add((id, "saved", stored));
            }
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.Ok(new { rows = results.Select(r => new { r.RoomId, r.Status, Version = r.Row?.Version ?? 0 }) });
        });
    }
}
