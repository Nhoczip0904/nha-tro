using System.Globalization;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

/// <summary>Money spent, typed in by hand. A repeating one changes or stops from the month on screen, every later month
/// included; earlier months keep what they had.</summary>
public static class ExpensesEndpoints
{
    // Month (the one on screen) and Version: only on update. BatchId: only on a new one, made by the form.
    public record ExpenseInput(int? BranchId, string? Kind, long? Amount, DateOnly? SpentOn, bool Repeats, string? Note,
        string? Month, uint? Version, Guid? BatchId = null);
    public record ExpenseDto(int Id, int? BranchId, string Kind, long Amount, DateOnly SpentOn, bool Repeats, DateOnly? Until,
        string? Note, uint Version);

    private static readonly IResult NotFound = Billing.Error(404, "Không tìm thấy khoản chi này.");
    private static readonly IResult NoBranch = Billing.Error(404, "Không tìm thấy chi nhánh.");
    private static readonly IResult BadMonth = Billing.Error(400, "Tháng không hợp lệ (định dạng yyyy-MM).");
    private static readonly IResult FutureDay = Billing.Error(400, "Ngày chi không được ở tương lai.");

    // Whether the day may be ahead depends on the call, so each one checks that itself.
    private static string? Validate(ExpenseInput? x) =>
        x is null ? "Thiếu dữ liệu."
        : !Expense.Kinds.Contains(x.Kind) ? "Loại khoản chi không hợp lệ."
        : x.Amount is not (> 0 and <= Billing.MaxMoney) ? $"Số tiền phải từ 1 đến {Billing.FormatMoney(Billing.MaxMoney)} đ."
        : x.SpentOn is not { } day ? "Vui lòng chọn ngày chi."
        : day < new DateOnly(2000, 1, 1) ? "Ngày chi không được trước năm 2000."
        : x.Note?.Trim().Length > 100 || Billing.HasNul(x.Note) ? "Ghi chú tối đa 100 ký tự."
        : x.Kind == "other" && string.IsNullOrWhiteSpace(x.Note) ? "Khoản khác cần có ghi chú."
        : null;

    private static DateOnly Today(TimeProvider clock) => DateOnly.FromDateTime(clock.GetLocalNow().DateTime);

    /// <summary>The month on screen of a change or removal, or why it cannot be used.</summary>
    private static IResult? BadTarget(string? text, TimeProvider clock, out DateOnly month) =>
        !Billing.TryParseMonth(text, out month) ? BadMonth
        : month > Today(clock) ? Billing.Error(400, $"Chưa đến tháng {month.ToString("MM/yyyy", CultureInfo.InvariantCulture)}.")
        : null;

    /// <summary>The rows split off the same expense that start in that month or later: a change or removal from there takes
    /// them out. Tracked, so each one's version guards the save.</summary>
    private static Task<List<Expense>> Later(AppDb db, Expense row, DateOnly month) =>
        db.Expenses.Where(e => e.SeriesId == row.SeriesId && e.Id != row.Id && e.SpentOn >= month).OrderBy(e => e.SpentOn).ToListAsync();

    private static void Apply(Expense e, ExpenseInput x)
    {
        e.BranchId = x.BranchId;
        e.Kind = x.Kind!;
        e.Amount = x.Amount!.Value;
        e.SpentOn = x.SpentOn!.Value;
        e.Repeats = x.Repeats;
        e.Note = string.IsNullOrWhiteSpace(x.Note) ? null : x.Note.Trim();
    }

    private static ExpenseDto Dto(Expense e) =>
        new(e.Id, e.BranchId, e.Kind, e.Amount, e.SpentOn, e.Repeats, e.Until, e.Note, e.Version);

    /// <summary>Why the screen of that month cannot change the row. The version comes first: a row ended meanwhile is stale,
    /// not unknown.</summary>
    private static IResult? Refused(Expense e, DateOnly month, uint? version) =>
        version is null ? Billing.OldPage
        : version != e.Version ? Billing.Stale
        : !ExpenseMonths.CountsIn(e, month) ? NotFound
        : null;

    private static async Task<IResult?> Save(AppDb db)
    {
        try { await db.SaveChangesAsync(); return null; }
        catch (DbUpdateConcurrencyException) { return Billing.Stale; }
        catch (DbUpdateException e) when (Billing.IsForeignKeyViolation(e)) { return NoBranch; } // the branch was just deleted
    }

    public static void MapExpenses(this IEndpointRouteBuilder api)
    {
        api.MapPost("/expenses", async (ExpenseInput? x, AppDb db, TimeProvider clock) =>
        {
            if (Validate(x) is { } err) return Billing.Error(400, err);
            if (x!.SpentOn > Today(clock)) return FutureDay;
            if (x.BatchId == Guid.Empty) return Billing.Error(400, "Mã khoản chi không hợp lệ.");
            if (x.BranchId is not null && await BranchesEndpoints.Existing(db, x.BranchId) is null) return NoBranch;
            var expense = new Expense { Kind = "", BatchId = x.BatchId };
            Apply(expense, x);
            db.Expenses.Add(expense);
            try { return await Save(db) ?? Results.Json(Dto(expense), statusCode: 201); }
            catch (DbUpdateException e) when (Billing.IsUniqueViolation(e))
            {
                // Sent before, only the answer was lost.
                var kept = await db.Expenses.AsNoTracking().FirstOrDefaultAsync(k => k.BatchId == x.BatchId);
                if (kept is null) return Billing.Stale; // and removed since
                return (kept.BranchId, kept.Kind, kept.Amount, kept.SpentOn, kept.Repeats, kept.Note) ==
                    (expense.BranchId, expense.Kind, expense.Amount, expense.SpentOn, expense.Repeats, expense.Note)
                    ? Results.Ok(Dto(kept))
                    : Billing.Error(409, "Khoản chi này đã lưu rồi, với nội dung khác. Hãy tải lại trang rồi sửa.");
            }
        });

        api.MapPut("/expenses/{id:int}", async (int id, ExpenseInput? x, AppDb db, TimeProvider clock) =>
        {
            if (Validate(x) is { } err) return Billing.Error(400, err);
            if (BadTarget(x!.Month, clock, out var month) is { } bad) return bad;
            var old = await db.Expenses.FirstOrDefaultAsync(e => e.Id == id);
            if (old is null) return NotFound;
            if (x.BranchId is not null && await BranchesEndpoints.Existing(db, x.BranchId) is null) return NoBranch;
            if (Refused(old, month, x.Version) is { } refused) return refused;

            var day = x.SpentOn!.Value;
            var spentIn = ExpenseMonths.MonthOf(day);
            // A day still ahead: the one the row already has, or a repeating one's in the month on screen (rent due on the 30th).
            if (day > Today(clock) && day != old.SpentOn && !(old.Repeats && spentIn == month)) return FutureDay;
            var inPlace = month == ExpenseMonths.MonthOf(old.SpentOn);
            // With an earlier row in the series, another month would be counted twice.
            if (spentIn != month && (!inPlace || await db.Expenses.AnyAsync(e => e.SeriesId == old.SeriesId && e.SpentOn < month)))
                return Billing.Error(400, "Ngày chi phải nằm trong tháng đang sửa.");

            var later = await Later(db, old, month);
            // It goes on as far as the series did.
            var last = later.LastOrDefault();
            var until = !x.Repeats ? null : last is null ? old.Until : last.Repeats ? last.Until : ExpenseMonths.MonthOf(last.SpentOn);
            if (spentIn > until)
                return Billing.Error(400, $"Khoản này đã dừng sau tháng {until.Value.ToString("MM/yyyy", CultureInfo.InvariantCulture)} nên ngày chi không được sau tháng đó.");

            // Written even when nothing differs, so the version guards every save.
            db.Entry(old).Property(e => e.Until).IsModified = true;
            db.Expenses.RemoveRange(later);
            var saved = old;
            if (!inPlace)
            {
                // A later month of a repeating one: the old row ends before it, a new one carries on. One save, so one transaction.
                saved = new Expense { Kind = "", SeriesId = old.SeriesId };
                db.Expenses.Add(saved);
                old.Until = month.AddMonths(-1);
            }
            Apply(saved, x);
            saved.Until = until;
            return await Save(db) ?? Results.Ok(Dto(saved));
        });

        api.MapDelete("/expenses/{id:int}", async (int id, string? month, uint? version, AppDb db, TimeProvider clock) =>
        {
            if (BadTarget(month, clock, out var m) is { } bad) return bad;
            var old = await db.Expenses.FirstOrDefaultAsync(e => e.Id == id);
            if (old is null) return NotFound;
            if (Refused(old, m, version) is { } refused) return refused;

            db.Expenses.RemoveRange(await Later(db, old, m));
            if (m == ExpenseMonths.MonthOf(old.SpentOn)) db.Expenses.Remove(old);
            else old.Until = m.AddMonths(-1);
            return await Save(db) ?? Results.NoContent();
        });
    }
}
