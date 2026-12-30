using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

public static class BranchesEndpoints
{
    public record BranchInput(string? Name, string? Address, double? Latitude, double? Longitude, string? Color);
    public record BranchDto(int Id, string Name, string? Address, int Position, int Rooms, double? Latitude, double? Longitude, string Color);

    private static readonly IResult NameTaken = Billing.Error(409, "Đã có chi nhánh tên này.");
    private static readonly IResult NotFound = Billing.Error(404, "Không tìm thấy chi nhánh.");

    internal static readonly IResult ChooseBranch = Billing.Error(400, "Chọn chi nhánh.");

    /// <summary>The branch id when it exists, else null (callers answer <see cref="ChooseBranch"/>).</summary>
    internal static async Task<int?> Existing(AppDb db, int? branchId) =>
        branchId is { } id && await db.Branches.AnyAsync(b => b.Id == id) ? id : null;

    private static readonly IResult BadLocation = Billing.Error(400, "Vị trí không hợp lệ.");

    private static bool ValidLocation(BranchInput i) => (i.Latitude, i.Longitude) switch
    {
        (null, null) => true,
        ({ } la, { } lo) => double.IsFinite(la) && double.IsFinite(lo) && Math.Abs(la) <= 90 && Math.Abs(lo) <= 180,
        _ => false,
    };

    private static readonly IResult BadColor = Billing.Error(400, "Màu chi nhánh không hợp lệ.");

    // Null means "not sent": the page from before the column existed.
    private static bool ValidColor(BranchInput i) => i.Color is null || Branch.Colors.Contains(i.Color);

    private static (string Name, string? Address)? Clean(BranchInput? i)
    {
        var name = i?.Name?.Trim();
        var address = string.IsNullOrWhiteSpace(i?.Address) ? null : i.Address.Trim();
        return string.IsNullOrEmpty(name) || name.Length > 80 || address is { Length: > 200 } ? null : (name, address);
    }

    private const string Invalid = "Chi nhánh cần có tên (tối đa 80 ký tự); địa chỉ tối đa 200 ký tự.";

    private static IQueryable<BranchDto> Dtos(AppDb db, IQueryable<Branch> q) =>
        q.AsNoTracking().OrderBy(b => b.Position).ThenBy(b => b.Id)
            .Select(b => new BranchDto(b.Id, b.Name, b.Address, b.Position, db.Rooms.Count(r => r.BranchId == b.Id), b.Latitude, b.Longitude, b.Color));

    public static void MapBranches(this IEndpointRouteBuilder api)
    {
        var g = api.MapGroup("/branches");

        g.MapGet("/", async (AppDb db) => await Dtos(db, db.Branches).ToListAsync());

        g.MapPost("/", async (BranchInput? input, AppDb db) =>
        {
            if (Clean(input) is not var (name, address)) return Billing.Error(400, Invalid);
            if (!ValidLocation(input!)) return BadLocation;
            if (!ValidColor(input!)) return BadColor;
            await using var tx = await db.Database.BeginTransactionAsync();
            var color = input!.Color;
            if (color is null)
            {
                var used = await db.Branches.GroupBy(b => b.Color).Select(x => new { x.Key, Count = x.Count() })
                    .ToDictionaryAsync(x => x.Key, x => x.Count);
                color = Branch.Colors.MinBy(c => used.GetValueOrDefault(c))!; // ties: the earlier in the list
            }
            var branch = new Branch { Name = name, Address = address, Latitude = input.Latitude, Longitude = input.Longitude, Color = color, Position = await db.Branches.MaxAsync(b => (int?)b.Position) + 1 ?? 0 };
            db.Branches.Add(branch);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e)) { return NameTaken; }
            // Every branch has exactly one settings row from the start: prices 0, no bank account.
            db.Settings.Add(new Settings { Id = branch.Id, BranchId = branch.Id });
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.Json(await Dtos(db, db.Branches.Where(b => b.Id == branch.Id)).SingleAsync(), statusCode: 201);
        });

        // Declared before {id}: the literal route must win.
        g.MapPut("/order", async (int[]? ids, AppDb db) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            var all = await db.Branches.OrderBy(b => b.Id).Select(b => b.Id).ToListAsync();
            if (ids is null || ids.Length != all.Count || !ids.Order().SequenceEqual(all))
                return Billing.Error(400, "Danh sách chi nhánh không khớp. Hãy tải lại trang.");
            await db.Database.ExecuteSqlAsync(
                $"UPDATE branches b SET \"Position\" = o.pos - 1 FROM unnest({ids}) WITH ORDINALITY AS o(id, pos) WHERE b.\"Id\" = o.id AND b.\"OwnerId\" = {db.OwnerId}");
            await tx.CommitAsync();
            return Results.NoContent();
        });

        g.MapPut("/{id:int}", async (int id, BranchInput? input, AppDb db) =>
        {
            if (Clean(input) is not var (name, address)) return Billing.Error(400, Invalid);
            if (!ValidLocation(input!)) return BadLocation;
            if (!ValidColor(input!)) return BadColor;
            try
            {
                var n = await db.Branches.Where(b => b.Id == id)
                    .ExecuteUpdateAsync(s => s.SetProperty(b => b.Name, name).SetProperty(b => b.Address, address)
                        .SetProperty(b => b.Latitude, input!.Latitude).SetProperty(b => b.Longitude, input.Longitude)
                        .SetProperty(b => b.Color, b => input.Color ?? b.Color));
                if (n == 0) return NotFound;
            }
            catch (Npgsql.PostgresException e) when (e.SqlState == Npgsql.PostgresErrorCodes.UniqueViolation) { return NameTaken; }
            return Results.Ok(await Dtos(db, db.Branches.Where(b => b.Id == id)).SingleAsync());
        });

        g.MapDelete("/{id:int}", async (int id, AppDb db) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            // Locks the rows so a room being added right now cannot slip in; the FK (RESTRICT) is the last line.
            await db.Database.ExecuteSqlAsync($"SELECT 1 FROM branches WHERE \"OwnerId\" = {db.OwnerId} ORDER BY \"Id\" FOR UPDATE");
            if (!await db.Branches.AnyAsync(b => b.Id == id)) return NotFound;
            if (await db.Branches.CountAsync() == 1) return Billing.Error(409, "Phải còn ít nhất một chi nhánh.");
            if (await db.Rooms.AnyAsync(r => r.BranchId == id))
                return Billing.Error(409, "Chi nhánh còn phòng, không xóa được.");
            if (await db.Expenses.AnyAsync(x => x.BranchId == id))
                return Billing.Error(409, "Chi nhánh còn khoản chi, không xóa được.");
            try
            {
                await db.FeeItems.Where(f => f.BranchId == id).ExecuteDeleteAsync(); // no rooms, so only its own list of charges
                await db.Branches.Where(b => b.Id == id).ExecuteDeleteAsync();
            }
            catch (Npgsql.PostgresException e) when (e.SqlState == Npgsql.PostgresErrorCodes.ForeignKeyViolation)
            { return Billing.Error(409, "Chi nhánh còn phòng hoặc khoản chi, không xóa được."); }
            await tx.CommitAsync();
            return Results.NoContent();
        });
    }
}
