using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

public static class FeesEndpoints
{
    public record FeeItemInput(string? Name, long? Amount);
    public record FeeItemDto(int Id, string Name, long Amount, int RoomCount);

    private static string? Validate(FeeItemInput? i) =>
        string.IsNullOrWhiteSpace(i?.Name) || i.Name.Trim().Length > 100 ? "Phí cần có tên, tối đa 100 ký tự."
        : i.Amount is > 0 and <= Billing.MaxMoney ? null : "Mức phí phải từ 1 đến 1.000.000.000.";

    private static readonly IResult NameTaken = Billing.Error(409, "Đã có phí tên này.");
    private static readonly IResult NotFound = Billing.Error(404, "Không tìm thấy loại phí.");

    private static IQueryable<FeeItemDto> Dtos(AppDb db, IQueryable<FeeItem> q) =>
        q.AsNoTracking().OrderBy(f => f.Id).Select(f => new FeeItemDto(f.Id, f.Name, f.Amount, db.Set<RoomFee>().Count(r => r.FeeItemId == f.Id)));

    public static void MapFees(this IEndpointRouteBuilder api)
    {
        api.MapGet("/fees", async (int? branchId, AppDb db) =>
            await BranchesEndpoints.Existing(db, branchId) is null ? BranchesEndpoints.ChooseBranch
            : Results.Ok(await Dtos(db, db.FeeItems.Where(f => f.BranchId == branchId)).ToListAsync()));

        api.MapPost("/fees", async (int? branchId, FeeItemInput? x, AppDb db) =>
        {
            if (await BranchesEndpoints.Existing(db, branchId) is not { } bid) return BranchesEndpoints.ChooseBranch;
            if (Validate(x) is { } err) return Billing.Error(400, err);
            if (await db.FeeItems.CountAsync(f => f.BranchId == bid) >= Billing.MaxFees) return Billing.Error(409, "Tối đa 20 loại phí hằng tháng.");
            await using var tx = await db.Database.BeginTransactionAsync();
            var fee = new FeeItem { BranchId = bid, Name = x!.Name!.Trim(), Amount = x.Amount!.Value };
            db.FeeItems.Add(fee);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e)) { return NameTaken; }
            catch (DbUpdateException e) when (Billing.IsForeignKeyViolation(e)) { return BranchesEndpoints.ChooseBranch; } // branch deleted meanwhile
            // On for every room; the lock keeps a room being deleted right now from breaking the insert.
            await db.Database.ExecuteSqlAsync(
                $"INSERT INTO room_fees (\"RoomId\", \"FeeItemId\") SELECT \"Id\", {fee.Id} FROM rooms WHERE \"BranchId\" = {bid} ORDER BY \"Id\" FOR KEY SHARE");
            await tx.CommitAsync();
            return Results.Json(await Dtos(db, db.FeeItems.Where(f => f.Id == fee.Id)).SingleAsync(), statusCode: 201);
        });

        api.MapPut("/fees/{id:int}", async (int id, FeeItemInput? x, AppDb db) =>
        {
            if (Validate(x) is { } err) return Billing.Error(400, err);
            var fee = await db.FeeItems.FirstOrDefaultAsync(f => f.Id == id);
            if (fee is null) return NotFound;
            fee.Name = x!.Name!.Trim();
            fee.Amount = x.Amount!.Value;
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateConcurrencyException) { return NotFound; }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e)) { return NameTaken; }
            return Results.Ok(await Dtos(db, db.FeeItems.Where(f => f.Id == id)).SingleAsync());
        });

        // Invoices hold their own copies, so only future months change.
        api.MapDelete("/fees/{id:int}", async (int id, AppDb db) =>
            await db.FeeItems.Where(f => f.Id == id).ExecuteDeleteAsync() == 0 ? NotFound : Results.NoContent());
    }
}
