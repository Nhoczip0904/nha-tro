using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

/// <summary>Things that broke. One the tenant pays for goes onto the room's next invoice (see InvoicesEndpoints.BuildInvoice).</summary>
public static class IncidentsEndpoints
{
    // RoomId: only on create, an incident never changes room. ChargeTenant left out: yes on create, unchanged on update.
    public record IncidentInput(int? RoomId, string? Title, DateOnly? ReportedOn, DateOnly? FixedOn, long? Cost, bool? ChargeTenant);
    public record IncidentDto(int Id, int RoomId, string RoomName, int BranchId, string Title, DateOnly ReportedOn, DateOnly? FixedOn,
        long Cost, bool ChargeTenant, int? InvoiceId, string? InvoiceMonth);

    private static readonly IResult NotFound = Billing.Error(404, "Không tìm thấy sự cố này.");

    private static string? Validate(IncidentInput? x) =>
        x is null ? "Thiếu dữ liệu."
        : string.IsNullOrWhiteSpace(x.Title) || x.Title.Trim().Length > 100 || Billing.HasNul(x.Title) ? "Sự cố cần có tên, tối đa 100 ký tự."
        : x.Cost is not (>= 0 and <= Billing.MaxMoney) ? "Chi phí phải từ 0 đến 1.000.000.000."
        : x.ReportedOn is null ? "Vui lòng chọn ngày ghi nhận."
        : HistoryEndpoints.CheckDate(x.ReportedOn) ?? HistoryEndpoints.CheckDate(x.FixedOn)
            ?? (x.FixedOn < x.ReportedOn ? "Ngày sửa xong không được trước ngày ghi nhận." : null);

    private static void Apply(Incident i, IncidentInput x)
    {
        i.Title = x.Title!.Trim();
        i.ReportedOn = x.ReportedOn!.Value;
        i.FixedOn = x.FixedOn;
        i.Cost = x.Cost!.Value;
        i.ChargeTenant = x.ChargeTenant ?? i.ChargeTenant;
    }

    // One query. Filter and order the source before this: EF cannot filter on a constructor projection.
    private static async Task<List<IncidentDto>> Dtos(AppDb db, IQueryable<Incident> q) => (await q.AsNoTracking().Select(i => new
    {
        Incident = i,
        Room = db.Rooms.Where(r => r.Id == i.RoomId).Select(r => new { r.Name, r.BranchId }).First(),
        Month = db.Invoices.Where(v => v.Id == i.InvoiceId).Select(v => (DateOnly?)v.Month).FirstOrDefault(),
    }).ToListAsync()).Select(x => new IncidentDto(x.Incident.Id, x.Incident.RoomId, x.Room.Name, x.Room.BranchId, x.Incident.Title,
        x.Incident.ReportedOn, x.Incident.FixedOn, x.Incident.Cost, x.Incident.ChargeTenant, x.Incident.InvoiceId,
        x.Month is { } m ? Billing.FormatMonth(m) : null)).ToList();

    private static async Task<IncidentDto> One(AppDb db, int id) => (await Dtos(db, db.Incidents.Where(i => i.Id == id))).Single();

    /// <summary>Locks the incident's room, then reads it: an invoice may have billed it meanwhile.</summary>
    private static async Task<Incident?> LockIncident(AppDb db, int id)
    {
        var roomId = await db.Incidents.Where(i => i.Id == id).Select(i => (int?)i.RoomId).FirstOrDefaultAsync();
        if (roomId is null) return null;
        await Billing.LockRoom(db, roomId.Value);
        return await db.Incidents.FirstOrDefaultAsync(i => i.Id == id);
    }

    public static void MapIncidents(this IEndpointRouteBuilder api)
    {
        // No branchId = every branch; open=true only those not fixed yet, open=false only the fixed. Open first, newest first.
        api.MapGet("/incidents", async (int? branchId, bool? open, AppDb db) =>
        {
            IQueryable<Incident> q = db.Incidents;
            if (branchId is { } b) q = q.Where(i => db.Rooms.Any(r => r.Id == i.RoomId && r.BranchId == b));
            if (open is { } o) q = q.Where(i => (i.FixedOn == null) == o);
            return await Dtos(db, q.OrderByDescending(i => i.FixedOn == null).ThenByDescending(i => i.ReportedOn).ThenByDescending(i => i.Id));
        });

        api.MapPost("/incidents", async (IncidentInput? x, AppDb db) =>
        {
            if (Validate(x) is { } err) return Billing.Error(400, err);
            if (x!.RoomId is not { } roomId) return Billing.Error(400, "Thiếu phòng.");
            await using var tx = await db.Database.BeginTransactionAsync();
            await Billing.LockRoom(db, roomId);
            if (!await db.Rooms.AnyAsync(r => r.Id == roomId)) return Billing.Error(404, "Không tìm thấy phòng.");
            var incident = new Incident { RoomId = roomId, Title = "" };
            Apply(incident, x);
            db.Incidents.Add(incident);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.Json(await One(db, incident.Id), statusCode: 201);
        });

        api.MapPut("/incidents/{id:int}", async (int id, IncidentInput? x, AppDb db) =>
        {
            if (Validate(x) is { } err) return Billing.Error(400, err);
            await using var tx = await db.Database.BeginTransactionAsync();
            var i = await LockIncident(db, id);
            if (i is null) return NotFound;
            if (i.InvoiceId is not null && (i.Title != x!.Title!.Trim() || i.Cost != x.Cost || (x.ChargeTenant ?? i.ChargeTenant) != i.ChargeTenant))
                return Billing.Error(409, "Sự cố đã tính vào hóa đơn nên không đổi được tên, chi phí hay người chịu.");
            Apply(i, x!);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.Ok(await One(db, id));
        });

        api.MapDelete("/incidents/{id:int}", async (int id, AppDb db) =>
        {
            await using var tx = await db.Database.BeginTransactionAsync();
            var i = await LockIncident(db, id);
            if (i is null) return NotFound;
            if (i.InvoiceId is not null) return Billing.Error(409, "Sự cố đã tính vào hóa đơn nên không xóa được.");
            db.Incidents.Remove(i);
            await db.SaveChangesAsync();
            await tx.CommitAsync();
            return Results.NoContent();
        });
    }
}
