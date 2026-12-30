using System.Globalization;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;
using Npgsql;

namespace NhaTro.Features;

public static class Billing
{
    public const long MaxMoney = 1_000_000_000;
    public const int MaxReading = 99_999_999;
    public const int MaxFloor = 20;
    public const int MaxFees = 20;

    public static long Total(long rent, int oldElectric, int newElectric, long electricPrice,
        int oldWater, int newWater, long waterPrice, long fees, long waterFixed = 0) =>
        rent + (long)(newElectric - oldElectric) * electricPrice + (long)(newWater - oldWater) * waterPrice + waterFixed + fees;

    /// <summary>The water line of an invoice that no meter counts, for the billed days; 0 by the meter.</summary>
    public static long WaterFixed(string mode, long price, int? people, int days, int monthDays) => mode switch
    {
        Water.Person => Prorate(price * (people ?? throw new ArgumentNullException(nameof(people))), days, monthDays),
        Water.Room => Prorate(price, days, monthDays),
        _ => 0,
    };

    /// <summary>The one rounding of a new invoice: the sum of its lines, half up to 1,000.</summary>
    public static long RoundTotal(long sum) => (sum + 500) / 1000 * 1000;

    /// <summary>PostgreSQL refuses a NUL character in text: typed text is checked before it gets there.</summary>
    public static bool HasNul(string? text) => text?.Contains('\0') == true;

    /// <summary>Share of a monthly amount for days of monthDays, to the đồng (half up). A full month stays exact.</summary>
    public static long Prorate(long amount, int days, int monthDays) =>
        monthDays <= 0 || days < 0 || days > monthDays ? throw new ArgumentOutOfRangeException(nameof(days), $"{days} of {monthDays} days")
        : days == monthDays ? amount : (amount * days * 2 + monthDays) / (2L * monthDays);

    public static bool TryParseMonth(string? s, out DateOnly month) =>
        DateOnly.TryParseExact(s, "yyyy-MM", CultureInfo.InvariantCulture, DateTimeStyles.None, out month)
        && month.Year >= 2000 && month.Year <= 2100;

    /// <summary>Why a month cannot be read or billed yet: it is after the current one (server local time). Null when it can.</summary>
    public static string? NotYet(DateOnly month, TimeProvider clock) =>
        month > DateOnly.FromDateTime(clock.GetLocalNow().DateTime)
            ? $"Chưa đến tháng {month.ToString("MM/yyyy", CultureInfo.InvariantCulture)} nên chưa ghi số hay lập hóa đơn được." : null;

    public static string FormatMonth(DateOnly m) => m.ToString("yyyy-MM", CultureInfo.InvariantCulture);

    /// <summary>1234000 as "1.234.000".</summary>
    public static string FormatMoney(long v) => v.ToString("#,0", CultureInfo.InvariantCulture).Replace(',', '.');

    public static IResult Error(int status, string message) => Results.Json(new { error = message }, statusCode: status);

    /// <summary>The record changed since the form was opened. The code tells the web to offer a reload, unlike other 409s.</summary>
    public static readonly IResult Stale =
        Results.Json(new { error = "Dữ liệu đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.", code = "stale" }, statusCode: 409);

    /// <summary>An edit that names no version comes from a page built before versions.</summary>
    public static readonly IResult OldPage = Error(400, "Trang đang dùng bản cũ. Hãy tải lại trang.");

    public static bool MoneyOk(long? v) => v is >= 0 and <= MaxMoney;
    public static bool ReadingOk(int? v) => v is >= 0 and <= MaxReading;

    /// <summary>Must run inside a transaction: the lock lasts until it ends. Callers re-read data after it. The id can come straight from
    /// the client, so another owner's room is never locked.</summary>
    public static Task LockRoom(AppDb db, int roomId) =>
        db.Database.ExecuteSqlAsync($"SELECT 1 FROM rooms WHERE \"Id\" = {roomId} AND \"BranchId\" IN (SELECT \"Id\" FROM branches WHERE \"OwnerId\" = {db.OwnerId}) FOR UPDATE");

    /// <summary>Locks many rooms in ascending id order, so two bulk runs can never wait on each other in a circle.</summary>
    public static Task LockRooms(AppDb db, int[] roomIds) =>
        db.Database.ExecuteSqlAsync($"SELECT 1 FROM rooms WHERE \"Id\" = ANY({roomIds}) AND \"BranchId\" IN (SELECT \"Id\" FROM branches WHERE \"OwnerId\" = {db.OwnerId}) ORDER BY \"Id\" FOR UPDATE");

    public static bool IsUniqueViolation(DbUpdateException e) =>
        e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation };
    public static bool IsForeignKeyViolation(DbUpdateException e) =>
        e.InnerException is PostgresException { SqlState: PostgresErrorCodes.ForeignKeyViolation };
}
