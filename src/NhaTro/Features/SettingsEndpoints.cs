using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

public static class SettingsEndpoints
{
    public record WaterStartInput(int? RoomId, int? Reading);

    // WaterMode left out: unchanged, as a page from before the ways sends none. WaterStarts: only on the way back to the meter.
    public record SettingsInput(long? ElectricPrice, long? WaterPrice, string? WaterMode = null, List<WaterStartInput?>? WaterStarts = null);

    public record SettingsDto(long ElectricPrice, long WaterPrice, string WaterMode);

    public record NeedStartDto(int RoomId, string RoomName);

    public record BankInput(string? BankBin, string? AccountNo, string? AccountName);

    /// <summary>Uppercase A-Z, digits and spaces only, without Vietnamese marks; null when anything else is in it.</summary>
    private static string? AccountNameOrNull(string name)
    {
        var sb = new StringBuilder();
        foreach (var ch in name.Normalize(NormalizationForm.FormD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark) continue;
            sb.Append(ch switch { 'đ' => 'D', 'Đ' => 'D', _ => char.ToUpperInvariant(ch) });
        }
        var r = Regex.Replace(sb.ToString(), @"\s+", " ").Trim();
        return Regex.IsMatch(r, "^[A-Z0-9 ]*$") ? r : null;
    }

    public static void MapSettings(this IEndpointRouteBuilder api)
    {
        // The administrator only: these are the addresses of the computer running the web.
        api.MapGet("/settings/phone", async (IServer server, AppDb db) => !await db.Users.AnyAsync(u => u.Id == db.OwnerId && u.IsAdmin)
            ? Billing.Error(404, "Không tìm thấy.")
            : Results.Ok(new
            {
                open = PhoneAddresses.BeyondThisComputer(server.Features.Get<IServerAddressesFeature>()?.Addresses ?? []),
                addresses = PhoneAddresses.OfThisComputer(),
            }));

        api.MapGet("/settings", async (int? branchId, AppDb db) => await db.Settings.AsNoTracking().Where(s => s.BranchId == branchId)
            .Select(s => new SettingsDto(s.ElectricPrice, s.WaterPrice, s.WaterMode)).FirstOrDefaultAsync() is { } s
            ? Results.Ok(s) : BranchesEndpoints.ChooseBranch);

        api.MapPut("/settings", async (int? branchId, SettingsInput? input, AppDb db) =>
        {
            if (branchId is null) return BranchesEndpoints.ChooseBranch;
            if (input is null || !Billing.MoneyOk(input.ElectricPrice) || !Billing.MoneyOk(input.WaterPrice))
                return Billing.Error(400, "Giá điện và nước phải từ 0 đến 1.000.000.000.");
            if (input.WaterMode is not null && !Water.Modes.Contains(input.WaterMode))
                return Billing.Error(400, "Cách tính nước không hợp lệ.");
            var starts = input.WaterStarts ?? [];
            if (starts.Any(x => x?.RoomId is null || !Billing.ReadingOk(x.Reading)) || starts.DistinctBy(x => x!.RoomId).Count() != starts.Count)
                return Billing.Error(400, "Số nước đang có trên đồng hồ phải từ 0 đến 99.999.999.");
            await using var tx = await db.Database.BeginTransactionAsync();
            // Every room of the branch, so no invoice or room edit can slip between the check and the save.
            var roomIds = await db.Rooms.Where(r => r.BranchId == branchId).Select(r => r.Id).ToArrayAsync();
            await Billing.LockRooms(db, roomIds);
            var current = await db.Settings.Where(s => s.BranchId == branchId).Select(s => s.WaterMode).FirstOrDefaultAsync();
            if (current is null) return BranchesEndpoints.ChooseBranch;
            var mode = input.WaterMode ?? current;
            var price = input.WaterPrice!.Value;
            if (mode == Water.None && price != 0) return Billing.Error(400, "Không thu tiền nước riêng thì giá nước phải là 0.");

            var need = mode == Water.Meter && current != Water.Meter
                ? await db.Rooms.Where(r => r.BranchId == branchId && r.WaterMode == null).Where(RoomsEndpoints.OffMeter(db))
                    .OrderBy(r => r.Name).ToListAsync()
                : [];
            var readings = starts.ToDictionary(x => x!.RoomId!.Value, x => x!.Reading!.Value);
            if (readings.Keys.Except(need.Select(r => r.Id)).Any())
                return Billing.Error(400, "Có phòng không cần nhập số nước. Hãy tải lại trang.");
            if (need.Any(r => !readings.ContainsKey(r.Id)))
                return Results.Json(new
                {
                    error = "Vui lòng nhập số đang có trên đồng hồ nước của từng phòng.",
                    needStart = need.Select(r => new NeedStartDto(r.Id, r.Name)),
                }, statusCode: 409);

            // Leaving the meter keeps the stored starts: deleting the newest meter bill makes them count again.
            foreach (var r in need) r.WaterStart = readings[r.Id];
            await db.SaveChangesAsync();
            await db.Settings.Where(s => s.BranchId == branchId).ExecuteUpdateAsync(s => s
                .SetProperty(x => x.ElectricPrice, input.ElectricPrice!.Value)
                .SetProperty(x => x.WaterPrice, price)
                .SetProperty(x => x.WaterMode, mode));
            await tx.CommitAsync();
            return Results.Ok(new SettingsDto(input.ElectricPrice!.Value, price, mode));
        });

        api.MapGet("/settings/bank", async (int? branchId, AppDb db) => await db.Settings.AsNoTracking().Where(s => s.BranchId == branchId)
            .Select(s => new BankInput(s.BankBin, s.AccountNo, s.AccountName)).FirstOrDefaultAsync() is { } s
            ? Results.Ok(s) : BranchesEndpoints.ChooseBranch);

        api.MapPut("/settings/bank", async (int? branchId, BankInput? input, AppDb db) =>
        {
            if (branchId is null) return BranchesEndpoints.ChooseBranch;
            if (input is null) return Billing.Error(400, "Thiếu thông tin tài khoản.");
            string? Clean(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();
            var bin = Clean(input.BankBin);
            var no = Clean(input.AccountNo);
            var name = Clean(input.AccountName);
            if (name is not null)
            {
                name = AccountNameOrNull(name);
                if (name is null) return Billing.Error(400, "Tên chủ tài khoản chỉ gồm chữ, số và khoảng trắng.");
                if (name.Length == 0) name = null; // only marks, nothing left
            }
            if (bin is null && no is null && name is null)
            {
                var cleared = await db.Settings.Where(s => s.BranchId == branchId).ExecuteUpdateAsync(s => s
                    .SetProperty(x => x.BankBin, (string?)null).SetProperty(x => x.AccountNo, (string?)null)
                    .SetProperty(x => x.AccountName, (string?)null));
                return cleared == 0 ? BranchesEndpoints.ChooseBranch : Results.Ok(new BankInput(null, null, null));
            }
            if (bin is null || !Regex.IsMatch(bin, @"^[0-9]{6}$")) return Billing.Error(400, "Ngân hàng phải có mã BIN gồm đúng 6 chữ số.");
            if (no is null || !Regex.IsMatch(no, @"^[0-9]{6,19}$")) return Billing.Error(400, "Số tài khoản phải có từ 6 đến 19 chữ số.");
            if (name is { Length: > 50 }) return Billing.Error(400, "Tên chủ tài khoản tối đa 50 ký tự.");
            var saved = await db.Settings.Where(s => s.BranchId == branchId).ExecuteUpdateAsync(s => s
                .SetProperty(x => x.BankBin, bin).SetProperty(x => x.AccountNo, no).SetProperty(x => x.AccountName, name));
            return saved == 0 ? BranchesEndpoints.ChooseBranch : Results.Ok(new BankInput(bin, no, name));
        });
    }
}
