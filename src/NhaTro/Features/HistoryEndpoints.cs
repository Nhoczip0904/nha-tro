using System.Globalization;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;
using static NhaTro.Features.InvoicesEndpoints;

namespace NhaTro.Features;

public static class HistoryEndpoints
{
    // IsOpen: what the form saw; when given and different from the stay now, someone moved the person out meanwhile.
    public record StayInput(DateOnly? MovedIn, DateOnly? MovedOut, bool? IsOpen = null);
    public record StayDto(int Id, int? TenantId, string TenantName, DateOnly? MovedIn, DateOnly? MovedOut, bool IsOpen);

    private static readonly DateOnly Earliest = new(2000, 1, 1);

    /// <summary>Null when the date may be stored. Today is the owner's machine date, like everywhere in this app.</summary>
    internal static string? CheckDate(DateOnly? d) =>
        d > DateOnly.FromDateTime(DateTime.Now) ? "Ngày không được ở tương lai."
        : d < Earliest ? "Ngày không hợp lệ." : null;

    private static StayDto OfStay(Stay s) => new(s.Id, s.TenantId, s.TenantName, s.MovedIn, s.MovedOut, s.IsOpen);

    public static void MapHistory(this IEndpointRouteBuilder api)
    {
        api.MapPut("/stays/{id:int}", async (int id, StayInput? input, AppDb db) =>
        {
            if (input is null) return Billing.Error(400, "Thiếu dữ liệu.");
            await using var tx = await db.Database.BeginTransactionAsync();
            var notFound = Billing.Error(404, "Không tìm thấy lượt ở này.");
            var roomId = await db.Stays.Where(s => s.Id == id).Select(s => (int?)s.RoomId).FirstOrDefaultAsync();
            if (roomId is null) return notFound;
            // A stay never changes room. Lock it, then read again: a move-out may have closed the stay meanwhile.
            await Billing.LockRoom(db, roomId.Value);
            var stay = await db.Stays.FirstOrDefaultAsync(s => s.Id == id);
            if (stay is null) return notFound;
            if (input.IsOpen is { } saw && saw != stay.IsOpen) return Billing.Error(409, "Người này vừa trả phòng. Hãy tải lại trang.");
            if (stay.IsOpen && input.MovedOut is not null)
                return Billing.Error(400, "Người này đang ở. Hãy dùng Trả phòng để ghi ngày trả.");
            if ((CheckDate(input.MovedIn) ?? CheckDate(input.MovedOut)) is { } dateError) return Billing.Error(400, dateError);
            if (input.MovedOut < input.MovedIn) return Billing.Error(400, "Ngày trả phòng không được trước ngày nhận phòng.");
            stay.MovedIn = input.MovedIn;
            stay.MovedOut = input.MovedOut;
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.Ok(OfStay(stay));
        });

        api.MapGet("/rooms/{id:int}/history", async (int id, string? year, AppDb db) =>
        {
            int? wanted = null;
            if (year is not null)
            {
                if (!int.TryParse(year, NumberStyles.None, CultureInfo.InvariantCulture, out var y) || y is < 2000 or > 2100)
                    return Billing.Error(400, "Năm không hợp lệ.");
                wanted = y;
            }
            var name = await db.Rooms.AsNoTracking().Where(r => r.Id == id).Select(r => r.Name).FirstOrDefaultAsync();
            if (name is null) return Billing.Error(404, "Không tìm thấy phòng.");
            var span = await db.Invoices.Where(i => i.RoomId == id).GroupBy(_ => 1)
                .Select(g => new { First = g.Min(i => i.Month), Last = g.Max(i => i.Month) }).FirstOrDefaultAsync();
            var shown = wanted ?? span?.Last.Year ?? DateTime.Now.Year;
            var invoices = await Rows(db, db.Invoices
                .Where(i => i.RoomId == id && i.Month >= new DateOnly(shown, 1, 1) && i.Month < new DateOnly(shown + 1, 1, 1))
                .OrderBy(i => i.Month)).ToListAsync();
            // Unknown dates sort last (Postgres would put nulls first in a descending sort).
            var stays = await db.Stays.AsNoTracking().Where(s => s.RoomId == id)
                .OrderByDescending(s => s.IsOpen).ThenBy(s => s.MovedOut == null).ThenByDescending(s => s.MovedOut)
                .ThenBy(s => s.MovedIn == null).ThenByDescending(s => s.MovedIn).ThenByDescending(s => s.Id)
                .Select(s => new StayDto(s.Id, s.TenantId, s.TenantName, s.MovedIn, s.MovedOut, s.IsOpen)).ToListAsync();
            return Results.Ok(new
            {
                roomId = id, roomName = name, year = shown, firstYear = span?.First.Year, lastYear = span?.Last.Year,
                invoices = invoices.Select(ToDto), stays,
            });
        });
    }
}
