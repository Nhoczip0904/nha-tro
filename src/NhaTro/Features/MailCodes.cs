using System.Security.Cryptography;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;

namespace NhaTro.Features;

/// <summary>Six-digit codes sent by mail, and every mail the app sends.</summary>
public static class MailCodes
{
    public const string Confirm = "confirm", Reset = "reset", Change = "email";
    /// <summary>One answer for every way a code can fail.</summary>
    public const string Wrong = "Mã không đúng hoặc đã hết hạn.";
    private const int Guesses = 5, GuessesPerDay = 25, PerAddressPerDay = 5, PerDay = 100, RegistrationsPerDay = 60;
    private const int MaxWaiting = 200, MaxWaitingPerDomain = 5;
    // Kinds of mail, for the limits; a reset or address code is its purpose.
    private const string Registration = "register", Notice = "notice", Other = "other";
    private static readonly HashSet<string> PublicDomains =
        ["gmail.com", "googlemail.com", "yahoo.com", "yahoo.com.vn", "outlook.com", "hotmail.com", "live.com", "icloud.com"];
    private static readonly TimeSpan Life = TimeSpan.FromMinutes(10), Resend = TimeSpan.FromSeconds(60), MailTimeout = TimeSpan.FromSeconds(15);
    // Hashed like a password: six digits under a plain hash would fall at once to whoever reads the database.
    private static readonly PasswordHasher<User> Hasher = new();
    private static readonly string DummyHash = Hasher.HashPassword(null!, "000000");
    private static bool _fullLogged;

    public sealed record NewCode(string Code, string Hash);

    /// <summary>Made before anything is looked up, so every request pays for the hash.</summary>
    public static NewCode Make()
    {
        var code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6");
        return new(code, Hasher.HashPassword(null!, code));
    }

    /// <summary>The row, when the typed code is its code. The attempt is counted before the code is looked at, in one statement,
    /// so guesses made at once cannot get more than five; no row costs the same.</summary>
    public static async Task<MailCode?> Check(AppDb db, int userId, string purpose, string? email, string? typed)
    {
        var row = await db.MailCodes.AsNoTracking()
            .FirstOrDefaultAsync(c => c.UserId == userId && c.Purpose == purpose && (email == null || c.Email == email));
        var id = row?.Id ?? 0;
        var now = DateTime.UtcNow;
        var counted = await db.MailCodes.Where(c => c.Id == id && c.Wrong < Guesses && c.ExpiresAt > now)
            .ExecuteUpdateAsync(s => s.SetProperty(c => c.Wrong, c => c.Wrong + 1));
        var right = Hasher.VerifyHashedPassword(null!, row?.Hash ?? DummyHash, typed?.Trim() ?? "") != PasswordVerificationResult.Failed;
        // The day's allowance, kept apart from the codes: a new code does not renew it. One statement, so guesses made at once all count.
        var live = counted == 1;
        var since = now.AddDays(-1);
        var allowed = await db.Database.ExecuteSqlAsync($"""
            INSERT INTO code_guesses AS g ("UserId", "Purpose", "Since", "Count")
            SELECT {userId}, {purpose}, {now}, 1 WHERE {live}
            ON CONFLICT ("UserId", "Purpose") DO UPDATE SET
                "Since" = CASE WHEN g."Since" <= {since} THEN {now} ELSE g."Since" END,
                "Count" = CASE WHEN g."Since" <= {since} THEN 1 ELSE g."Count" + 1 END
            WHERE g."Since" <= {since} OR g."Count" < {GuessesPerDay}
            """);
        return allowed == 1 && right ? row : null;
    }

    /// <summary>Uses the code up; false when somebody else did, or a newer one replaced it.</summary>
    public static async Task<bool> Use(AppDb db, MailCode row) => await db.MailCodes.Where(c => c.Id == row.Id).ExecuteDeleteAsync() == 1;

    /// <summary>A plain-text mail, noted for the limits once it has gone. False when it did not go.</summary>
    public static async Task<bool> Deliver(IServiceProvider services, string to, string subject, string body, CancellationToken ct = default, string kind = Other)
    {
        var mailer = services.GetRequiredService<IMailer>();
        if (!mailer.CanMail) return false;
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
        limit.CancelAfter(MailTimeout);
        try { await mailer.SendAsync(to, subject, body, limit.Token).WaitAsync(limit.Token); }
        catch (Exception e)
        {
            // The kind only: the message can carry the address.
            services.GetRequiredService<ILogger<Program>>().LogError("Gửi mail thất bại: {Error}", e.GetType().Name);
            return false;
        }
        var db = services.GetRequiredService<AppDb>();
        db.MailLog.Add(new MailLog { Email = Mailbox(to), Kind = kind, SentAt = DateTime.UtcNow });
        await db.SaveChangesAsync(CancellationToken.None);
        return true;
    }

    // Everything below runs in MailQueue only: one job at a time, so counting and then writing is safe.

    /// <summary>One mailbox under all its spellings: without "+tag", and for Gmail without dots. For counting only.</summary>
    private static string Mailbox(string email)
    {
        var at = email.IndexOf('@');
        var (name, domain) = (email[..at].Split('+')[0], email[(at + 1)..]);
        return domain is "gmail.com" or "googlemail.com" ? name.Replace(".", "") + "@gmail.com" : name + "@" + domain;
    }

    private static async Task<bool> MayMail(IServiceProvider services, string email, string kind)
    {
        if (!services.GetRequiredService<IMailer>().CanMail) return false;
        var db = services.GetRequiredService<AppDb>();
        DateTime now = DateTime.UtcNow, day = now.AddDays(-1), soon = now - Resend;
        await db.MailLog.Where(m => m.SentAt <= day).ExecuteDeleteAsync();
        var box = Mailbox(email);
        var mine = db.MailLog.Where(m => m.Email == box);
        // A notice (the address is taken, the account cannot reset yet): one a day, and it uses up nothing of the owner's own.
        if (kind == Notice)
        {
            if (await mine.AnyAsync(m => m.Kind == Notice)) return false;
        }
        else
        {
            var own = mine.Where(m => m.Kind != Notice && m.Kind != Other); // only what somebody asked for
            if (await own.AnyAsync(m => m.SentAt > soon) || await own.CountAsync() >= PerAddressPerDay) return false;
        }
        if (await db.MailLog.CountAsync() >= PerDay) return Full(services, PerDay);
        // Anyone can ask for these: the rest of the day's mail is kept for reset and address change.
        if (kind is Registration or Notice && await db.MailLog.CountAsync(m => m.Kind == Registration || m.Kind == Notice) >= RegistrationsPerDay)
            return Full(services, RegistrationsPerDay);
        return true;
    }

    private static bool Full(IServiceProvider services, int total)
    {
        if (services.GetRequiredService<MailQueue>().FirstTimeToday(total))
            services.GetRequiredService<ILogger<Program>>().LogWarning("Đã tới giới hạn {Max} thư một ngày, tạm không gửi thêm.", total);
        return false;
    }

    private static Task<int> Drop(AppDb db, int userId, string purpose) =>
        db.MailCodes.Where(c => c.UserId == userId && c.Purpose == purpose).ExecuteDeleteAsync();

    private static Task<int> DropStale(AppDb db)
    {
        var old = DateTime.UtcNow.AddDays(-1);
        return db.Users.Where(u => u.Status == "unconfirmed" && u.CreatedAt < old).ExecuteDeleteAsync();
    }

    /// <summary>Cancels the older code of the purpose, sends the new one and stores it only once the mail has gone: a code nobody
    /// was sent would only be there to be guessed.</summary>
    private static async Task SendCode(IServiceProvider services, int userId, string purpose, string email, NewCode code, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDb>();
        await Drop(db, userId, purpose);
        var (subject, kind) = purpose switch
        {
            Confirm => ("Mã xác nhận đăng ký", Registration),
            Reset => ("Mã đặt lại mật khẩu", Reset),
            _ => ("Mã xác nhận email", Change),
        };
        if (!await Deliver(services, email, subject,
                $"{subject}: {code.Code}\nMã dùng được trong 10 phút. Đừng đưa mã cho ai.\nNếu bạn không yêu cầu, hãy bỏ qua thư này.", ct, kind))
            return;
        var now = DateTime.UtcNow;
        db.MailCodes.Add(new MailCode { UserId = userId, Purpose = purpose, Email = email, Hash = code.Hash, CreatedAt = now, ExpiresAt = now + Life });
        await db.SaveChangesAsync(CancellationToken.None);
    }

    public static async Task Register(IServiceProvider services, User form, NewCode code, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDb>();
        var email = form.Email!;
        await DropStale(db);
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Email == email);
        if (user is null)
        {
            // Somebody's sign-in name: an address and a name must never point at two accounts.
            if (await db.Users.AnyAsync(u => u.Username!.ToLower() == email)) return;
            if (await db.Users.CountAsync(u => u.Status == "unconfirmed" || u.Status == "pending") >= MaxWaiting)
            {
                if (!_fullLogged) services.GetRequiredService<ILogger<Program>>().LogWarning("Đã có {Max} tài khoản đang chờ, không nhận thêm đăng ký.", MaxWaiting);
                _fullLogged = true;
                return;
            }
            _fullLogged = false;
            var domain = email[email.IndexOf('@')..];
            if (!PublicDomains.Contains(domain[1..]) && await db.Users.CountAsync(u =>
                    (u.Status == "unconfirmed" || u.Status == "pending") && u.Email!.EndsWith(domain)) >= MaxWaitingPerDomain) return;
        }
        else if (user.Status != "unconfirmed")
        {
            if (await MayMail(services, email, Notice))
                await Deliver(services, email, "Email đã có tài khoản",
                    "Có người vừa đăng ký bằng email này, nhưng email đã có tài khoản.\nNếu là bạn: hãy đăng nhập, hoặc bấm Quên mật khẩu.", ct, Notice);
            return;
        }
        // No mail, no change: new data under an old code would be confirmed by whoever holds that code.
        if (!await MayMail(services, email, Registration)) return;
        await using (var tx = await db.Database.BeginTransactionAsync(ct))
        {
            if (user is null)
            {
                db.Users.Add(form);
                await db.SaveChangesAsync(ct);
            }
            else if (await db.Users.Where(u => u.Id == user.Id && u.Status == "unconfirmed").ExecuteUpdateAsync(s => s
                .SetProperty(u => u.FullName, form.FullName).SetProperty(u => u.Phone, form.Phone).SetProperty(u => u.PasswordHash, form.PasswordHash)
                .SetProperty(u => u.SecurityStamp, form.SecurityStamp).SetProperty(u => u.CreatedAt, form.CreatedAt), ct) == 0)
                return; // confirmed just now
            // In the same step as the new data: the old code must not confirm it.
            await Drop(db, user?.Id ?? form.Id, Confirm);
            await tx.CommitAsync(ct);
        }
        await SendCode(services, user?.Id ?? form.Id, Confirm, email, code, ct);
    }

    public static async Task SendAgain(IServiceProvider services, string email, NewCode code, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDb>();
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Email == email && u.Status == "unconfirmed");
        if (user is null || !await MayMail(services, email, Registration)) return;
        await SendCode(services, user.Id, Confirm, email, code, ct);
    }

    public static async Task Forgot(IServiceProvider services, string email, NewCode code, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDb>();
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Email == email);
        // Anyone can make accounts that are not active: what those are told must not use up the mail kept for resets.
        if (user is null || !await MayMail(services, email, user.Status == "active" ? Reset : Notice)) return;
        if (user.Status == "active")
        {
            await SendCode(services, user.Id, Reset, email, code, ct);
            return;
        }
        var state = user.Status switch
        {
            "pending" => "Tài khoản đang chờ duyệt",
            "locked" => "Tài khoản đã bị khóa",
            _ => "Email của tài khoản chưa xác nhận",
        };
        await Deliver(services, email, "Chưa đặt lại được mật khẩu", $"{state} nên chưa đặt lại được mật khẩu.", ct, Notice);
    }

    /// <summary>A signed-in account asks to use a new address.</summary>
    public static async Task ChangeEmail(IServiceProvider services, int userId, string email, NewCode code, CancellationToken ct)
    {
        var db = services.GetRequiredService<AppDb>();
        await DropStale(db);
        if (!await MayMail(services, email, Change)) return;
        await Drop(db, userId, Change);
        // Another account's: its owner gets no code, and the one asking is told nothing. A registration nobody confirmed owns nothing.
        if (await db.Users.AnyAsync(u => u.Id != userId && ((u.Email == email && u.Status != "unconfirmed") || u.Username!.ToLower() == email))) return;
        await SendCode(services, userId, Change, email, code, ct);
    }
}
