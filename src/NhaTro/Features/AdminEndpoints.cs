using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

/// <summary>The administrator looks after accounts, never after what is in them: names, contacts and counts.</summary>
public static class AdminEndpoints
{
    private static readonly IResult NotFound = Billing.Error(404, "Không tìm thấy.");

    public static void MapAdmin(this IEndpointRouteBuilder api)
    {
        // Anyone else is told there is nothing here.
        var g = api.MapGroup("/admin").AddEndpointFilter(async (ctx, next) =>
        {
            var db = ctx.HttpContext.RequestServices.GetRequiredService<AppDb>();
            return await db.Users.AnyAsync(u => u.Id == db.OwnerId && u.IsAdmin) ? await next(ctx) : NotFound;
        });

        // The one place that counts across owners. One command, however many accounts.
        g.MapGet("/users", async (AppDb db) => await db.Users.AsNoTracking().Where(u => u.Status != "unconfirmed")
            .OrderBy(u => u.CreatedAt).ThenBy(u => u.Id)
            .Select(u => new
            {
                u.Id, Name = u.FullName ?? u.Username ?? u.Email, u.Username, u.Email, u.Phone, u.Status, u.IsAdmin, u.CreatedAt,
                Branches = db.Branches.IgnoreQueryFilters().Count(b => b.OwnerId == u.Id),
                Rooms = db.Rooms.IgnoreQueryFilters().Count(r => db.Branches.IgnoreQueryFilters().Any(b => b.Id == r.BranchId && b.OwnerId == u.Id)),
            }).ToListAsync());

        g.MapPost("/users/{id:int}/approve", async (int id, AppDb db, HttpContext ctx) =>
        {
            await using (var tx = await db.Database.BeginTransactionAsync())
            {
                // Of two approvals at once the second waits on the row and then finds it no longer pending.
                if (await db.Users.Where(u => u.Id == id && u.Status == "pending").ExecuteUpdateAsync(s => s.SetProperty(u => u.Status, "active")) == 0)
                    return await Refusal(db, id, "Tài khoản này không chờ duyệt.");
                var branch = new Branch { Name = "Chi nhánh 1", OwnerId = id };
                db.Branches.Add(branch);
                await db.SaveChangesAsync();
                db.Settings.Add(new Settings { Id = branch.Id, BranchId = branch.Id });
                await db.SaveChangesAsync();
                await tx.CommitAsync();
            }
            var email = await db.Users.Where(u => u.Id == id).Select(u => u.Email).FirstAsync();
            var mailed = email is not null && await MailCodes.Deliver(ctx.RequestServices, email, "Tài khoản đã được duyệt",
                "Tài khoản quản lý nhà trọ của bạn đã được duyệt. Bạn có thể đăng nhập.");
            return Results.Ok(new { mailed });
        });

        g.MapPost("/users/{id:int}/lock", async (int id, AppDb db) =>
        {
            if (id == db.OwnerId) return Billing.Error(409, "Không khóa được tài khoản của chính bạn.");
            var stamp = Guid.NewGuid().ToString("N"); // signs every device out, and unlocking revives none
            var n = await db.Users.Where(u => u.Id == id && u.Status == "active")
                .ExecuteUpdateAsync(s => s.SetProperty(u => u.Status, "locked").SetProperty(u => u.SecurityStamp, stamp));
            return n == 1 ? Results.NoContent() : await Refusal(db, id, "Chỉ khóa được tài khoản đang dùng.");
        });

        g.MapPost("/users/{id:int}/unlock", async (int id, AppDb db) =>
            await db.Users.Where(u => u.Id == id && u.Status == "locked").ExecuteUpdateAsync(s => s.SetProperty(u => u.Status, "active")) == 1
                ? Results.NoContent() : await Refusal(db, id, "Tài khoản này không bị khóa."));

        g.MapDelete("/users/{id:int}", async (int id, AppDb db) =>
            await db.Users.Where(u => u.Id == id && u.Status == "pending").ExecuteDeleteAsync() == 1
                ? Results.NoContent() : await Refusal(db, id, "Chỉ xóa được tài khoản đang chờ duyệt."));
    }

    private static async Task<IResult> Refusal(AppDb db, int id, string wrongState) =>
        await db.Users.AnyAsync(u => u.Id == id) ? Billing.Error(409, wrongState) : NotFound;
}
