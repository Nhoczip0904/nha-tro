using System.Globalization;
using System.Net;
using System.Net.Mail;
using System.Net.Sockets;
using System.Security.Claims;
using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using NhaTro.Data;

namespace NhaTro.Features;

public static class AuthEndpoints
{
    /// <summary>Marks the endpoints where a password or a code can be guessed, or a mail asked for (Mail).</summary>
    private sealed record SignInLimit(bool Mail = false);
    private const string StampClaim = "stamp";
    // Anyone may post here: Kestrel's own 30 MB would let strangers fill the memory.
    private static readonly RequestSizeLimitAttribute SmallBody = new(16 * 1024);
    private const string VisitorHeader = "CF-Connecting-IP"; // Cloudflare always sets it itself
    private static readonly PasswordHasher<User> Hasher = new();
    // Verified against when the username is unknown, so both failures cost about the same time.
    private static readonly string DummyHash = Hasher.HashPassword(new User { Status = "active" }, "dummy-password");

    // Passwords nobody should have, on top of the patterns in IsEasy.
    private static readonly HashSet<string> Common = new(StringComparer.OrdinalIgnoreCase)
    {
        "password", "password1", "password123", "matkhau1", "matkhau12", "matkhau123", "matkhau1234", "1234567890", "0123456789",
        "0987654321", "123456789a", "a123456789", "123456aa", "12341234", "12121212", "11223344", "123123123", "147258369",
        "qwertyui", "qwertyuiop", "qwerty123", "asdfghjkl", "1qaz2wsx", "abc12345", "abcd1234", "admin123", "admin1234",
        "iloveyou", "12345678a", "abc123456", "password12", "1q2w3e4r", "1q2w3e4r5t", "anhyeuem", "emyeuanh", "yeuemnhieu", "nhatro123", "chutro123",
    };

    private const string Policy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        + "img-src 'self' data: blob: https://tile.openstreetmap.org; font-src 'self' data:; "
        + "connect-src 'self' https://nominatim.openstreetmap.org; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

    private record Credentials(string? Username, string? Password);

    private record PasswordChange(string? Current, string? Next);

    private record SignUp(string? FullName, string? Email, string? Phone, string? Password);

    private record Address(string? Email);

    private record Confirmation(string? Email, string? Code, string? Password);

    private record NewPassword(string? Email, string? Code, string? Password);

    private record EmailChange(string? Email, string? Password);

    private record TypedCode(string? Code);

    private const string BadEmail = "Email không đúng. Ví dụ: ten@gmail.com.";
    private static readonly IResult NoMail = Billing.Error(503, "Chưa thiết lập gửi mail nên chưa dùng được chức năng này.");
    private static readonly IResult BadCode = Billing.Error(400, MailCodes.Wrong);

    public static Task WriteError(HttpContext ctx, int status, string message)
    {
        ctx.Response.StatusCode = status;
        return ctx.Response.WriteAsJsonAsync(new { error = message });
    }

    public static void AddAuth(this IServiceCollection services)
    {
        services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
            .AddCookie(o =>
            {
                o.Cookie.HttpOnly = true;
                o.Cookie.SameSite = SameSiteMode.Strict;
                o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
                o.ExpireTimeSpan = TimeSpan.FromDays(30);
                o.SlidingExpiration = true;
                // A cookie without the present stamp (older version, or the password changed) is simply signed out.
                o.Events.OnValidatePrincipal = async ctx =>
                {
                    // The same scoped AppDb the endpoint gets: from here on it shows this owner's rows.
                    var db = ctx.HttpContext.RequestServices.GetRequiredService<AppDb>();
                    var stamp = ctx.Principal?.FindFirstValue(StampClaim);
                    if (int.TryParse(ctx.Principal?.FindFirstValue(ClaimTypes.NameIdentifier), out var id) && stamp is not null
                        && await db.Users.AnyAsync(u => u.Id == id && u.SecurityStamp == stamp && u.Status == "active"))
                        db.OwnerId = id;
                    else ctx.RejectPrincipal();
                };
                o.Events.OnRedirectToLogin = ctx => WriteError(ctx.HttpContext, 401, "Bạn chưa đăng nhập.");
                o.Events.OnRedirectToAccessDenied = ctx => WriteError(ctx.HttpContext, 403, "Bạn không có quyền.");
            });
        services.AddAuthorization();
        services.AddSingleton<IMailer, SmtpMailer>();
        services.AddSingleton<MailQueue>().AddHostedService(sp => sp.GetRequiredService<MailQueue>());
        // Always throw on a bad body so the global handler (not the framework) writes the 400 in every environment.
        services.Configure<Microsoft.AspNetCore.Routing.RouteHandlerOptions>(o => o.ThrowOnBadRequest = true);
        services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = 429;
            o.OnRejected = (ctx, _) => new ValueTask(WriteError(ctx.HttpContext, 429, "Thử quá nhiều lần. Hãy đợi một phút rồi thử lại."));
            // Per address first, then one limit shared by all other devices: what one address is refused uses up nothing shared,
            // and this computer has no shared limit, so nobody on the wifi can lock it out. Only the tunnel is https: its visitors
            // share a limit of their own and cannot lock out the phones at home. It is high: every landlord signs in through the tunnel.
            // shortcut: twelve addresses at once still use it up, add a limit per /48 and network if that ever happens.
            o.GlobalLimiter = PartitionedRateLimiter.CreateChained(
                PartitionedRateLimiter.Create<HttpContext, string>(ctx => IsSignIn(ctx)
                    ? PerMinute(Caller(ctx.Connection.RemoteIpAddress), 10) : RateLimitPartition.GetNoLimiter("")),
                PartitionedRateLimiter.Create<HttpContext, string>(ctx => IsSignIn(ctx) && !OnThisMachine(ctx)
                    ? ctx.Request.IsHttps ? PerMinute(ctx.GetEndpoint()!.Metadata.GetMetadata<SignInLimit>()!.Mail ? "tunnel-mail" : "tunnel", 120) : PerMinute("others", 30) : RateLimitPartition.GetNoLimiter("")));
        });
    }

    /// <summary>One IPv6 household holds a whole /64 of addresses: they count as one.</summary>
    private static string Caller(IPAddress? ip) => Plain(ip) switch
    {
        null => "local",
        { AddressFamily: AddressFamily.InterNetworkV6 } v6 => Convert.ToHexString(v6.GetAddressBytes(), 0, 8),
        var v4 => v4.ToString(),
    };

    private static bool IsSignIn(HttpContext ctx) => ctx.GetEndpoint()?.Metadata.GetMetadata<SignInLimit>() is not null;

    private static RateLimitPartition<string> PerMinute(string key, int permits) => RateLimitPartition.GetFixedWindowLimiter(
        key, _ => new FixedWindowRateLimiterOptions { PermitLimit = permits, Window = TimeSpan.FromMinutes(1) });

    /// <summary>The caller is this computer: loopback, or it called from the very address it called (its own network address).
    /// No address at all means no network is involved (the test server).</summary>
    private static bool OnThisMachine(HttpContext ctx) =>
        Loopback(ctx) || Plain(ctx.Connection.RemoteIpAddress)!.Equals(Plain(ctx.Connection.LocalIpAddress));

    private static bool Loopback(HttpContext ctx) => Plain(ctx.Connection.RemoteIpAddress) is not { } ip || IPAddress.IsLoopback(ip);

    private static IPAddress? Plain(IPAddress? ip) => ip is { IsIPv4MappedToIPv6: true } ? ip.MapToIPv4() : ip;

    /// <summary>cloudflared calls from this computer for anyone on the Internet, so such a request takes the visitor's address
    /// and scheme: everything after sees another device on https. False when it must be refused: a name other than PublicHost
    /// (tunnel.json, written by tunnel.ps1), or that name from anywhere but this computer.</summary>
    private static bool ThroughTunnel(HttpContext ctx, string? publicHost)
    {
        if (string.IsNullOrEmpty(publicHost) || !Loopback(ctx) || !publicHost.Equals(ctx.Request.Host.Value, StringComparison.OrdinalIgnoreCase)) return false;
        ctx.Connection.RemoteIpAddress = IPAddress.TryParse(ctx.Request.Headers[VisitorHeader], out var ip) && !IPAddress.IsLoopback(Plain(ip)!)
            ? ip : IPAddress.None; // unknown, but surely not this computer
        ctx.Request.Scheme = "https";
        return true;
    }

    /// <summary>First in the pipeline: headers for every answer; only localhost, an IP address or the tunnel's name as Host, so no
    /// website can point a name of its own here; and a write only from this very address (SameSite counts every port of one computer as
    /// the same site). Before the rate limiter, so a refused request uses up no sign-in attempt.</summary>
    public static void UseBrowserGuards(this IApplicationBuilder app) => app.Use(async (ctx, next) =>
    {
        ctx.Response.OnStarting(() => // survives the error handler, which clears the headers
        {
            ctx.Response.Headers.XFrameOptions = "DENY";
            ctx.Response.Headers.XContentTypeOptions = "nosniff";
            ctx.Response.Headers.ContentSecurityPolicy = Policy;
            return Task.CompletedTask;
        });
        var host = ctx.Request.Host.Host;
        var direct = !ctx.Request.Headers.ContainsKey(VisitorHeader)
            && (host.Equals("localhost", StringComparison.OrdinalIgnoreCase) || IPAddress.TryParse(host.Trim('[', ']'), out _));
        if (!direct && !ThroughTunnel(ctx, ctx.RequestServices.GetRequiredService<IConfiguration>()["PublicHost"]))
        {
            await WriteError(ctx, 400, "Hãy mở web bằng http://localhost:5287 hoặc địa chỉ IP của máy tính.");
            return;
        }
        if (ctx.Request.Path.StartsWithSegments("/api") && !(HttpMethods.IsGet(ctx.Request.Method) || HttpMethods.IsHead(ctx.Request.Method))
            && ctx.Request.Headers.Origin is [var origin, ..]
            && !string.Equals(origin, $"{ctx.Request.Scheme}://{ctx.Request.Host}", StringComparison.OrdinalIgnoreCase))
        {
            await WriteError(ctx, 403, "Yêu cầu đến từ một trang khác nên bị từ chối.");
            return;
        }
        await next();
    });

    /// <summary>Global error shape: bad request bodies give 400, anything else 500, never internals.</summary>
    public static void UseApiErrors(this IApplicationBuilder app) => app.UseExceptionHandler(h => h.Run(ctx =>
        ctx.Features.Get<Microsoft.AspNetCore.Diagnostics.IExceptionHandlerFeature>()?.Error is BadHttpRequestException
            ? WriteError(ctx, 400, "Dữ liệu gửi lên không hợp lệ.")
            : WriteError(ctx, 500, "Đã có lỗi xảy ra. Vui lòng thử lại.")));

    public static void MapAuth(this IEndpointRouteBuilder api)
    {
        var auth = api.MapGroup("/auth");

        auth.MapGet("/status", async (AppDb db, IMailer mail) =>
        {
            var user = db.OwnerId == 0 ? null : await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == db.OwnerId);
            return Results.Ok(new
            {
                needsSetup = !await db.Users.AnyAsync(u => u.Id == 1),
                canMail = mail.CanMail,
                userId = user?.Id,
                name = user is null ? null : user.FullName ?? user.Username ?? user.Email,
                username = user?.Username,
                email = user?.Email,
                isAdmin = user?.IsAdmin ?? false,
                pending = user is { IsAdmin: true } ? await db.Users.CountAsync(u => u.Status == "pending") : 0,
            });
        }).AllowAnonymous();

        auth.MapPost("/setup", async (Credentials body, HttpContext ctx, AppDb db) =>
        {
            // Until the account exists, whoever gets here first owns the data: only this computer may.
            if (!FromThisComputer(ctx))
                return Results.Json(new { error = "Chỉ tạo được tài khoản ngay trên máy tính đang chạy web: mở http://localhost:5287." }, statusCode: 403);
            if (Validate(body) is { } error) return Results.BadRequest(new { error });
            var user = new User
            {
                Id = 1, Username = body.Username!.Trim(), SecurityStamp = NewStamp(), Status = "active", IsAdmin = true, CreatedAt = DateTime.UtcNow,
            };
            user.PasswordHash = Hasher.HashPassword(user, body.Password!);
            var taken = Results.Conflict(new { error = "Đã có tài khoản chủ trọ. Hãy đăng nhập." });
            if (await db.Users.AnyAsync(u => u.Id == 1)) return taken;
            var named = user.Username.ToLowerInvariant();
            if (await db.Users.AnyAsync(u => u.Email == named))
                return Results.BadRequest(new { error = "Tên đăng nhập trùng email của một tài khoản. Hãy chọn tên khác." });
            await using var tx = await db.Database.BeginTransactionAsync();
            db.Users.Add(user);
            try { await db.SaveChangesAsync(); }
            // Two setups at once: the primary key on Id = 1 lets only one through.
            catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
            { return taken; }
            // What was there before the account (the first branch, or data of a database whose account was never made) is its own.
            await db.Branches.IgnoreQueryFilters().Where(b => b.OwnerId == null).ExecuteUpdateAsync(s => s.SetProperty(b => b.OwnerId, 1));
            await db.Tenants.IgnoreQueryFilters().Where(t => t.OwnerId == null).ExecuteUpdateAsync(s => s.SetProperty(t => t.OwnerId, 1));
            await tx.CommitAsync();
            await SignIn(ctx, user);
            return Results.NoContent();
        }).AllowAnonymous().WithMetadata(new SignInLimit(), SmallBody);

        auth.MapPost("/login", async (Credentials body, HttpContext ctx, AppDb db, ILogger<Program> log) =>
        {
            var name = body.Username?.Trim() ?? "";
            // A name and an address never point at two accounts: registering, changing the address and setup all see to it.
            var address = name.ToLowerInvariant();
            // No name holds a control character, and the database takes no zero byte.
            var user = name.Any(char.IsControl) ? null : await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Username == name || u.Email == address);
            var result = Hasher.VerifyHashedPassword(user ?? new User { Status = "active" }, user?.PasswordHash ?? DummyHash, body.Password ?? "");
            // Unconfirmed answers as a wrong password does: anyone can register an address, then ask this about it.
            if (user is null || result == PasswordVerificationResult.Failed || user.Status == "unconfirmed")
            {
                // The address only: a typed username can be a password typed in the wrong box.
                log.LogWarning("Đăng nhập thất bại từ {Address}", ctx.Connection.RemoteIpAddress);
                return Results.Json(new { error = "Sai tên đăng nhập hoặc mật khẩu." }, statusCode: 401);
            }
            // Only whoever knows the password is told how the account stands.
            if (user.Status != "active")
                return Results.Json(new
                {
                    error = user.Status == "pending" ? "Tài khoản đang chờ duyệt." : "Tài khoản đã bị khóa.",
                    code = user.Status,
                }, statusCode: 403);
            // An account from before the stamps has none yet: give it one, so no cookie ever carries an empty stamp.
            if (user.SecurityStamp.Length == 0)
            {
                var first = NewStamp();
                await db.Users.Where(u => u.Id == user.Id && u.SecurityStamp == "").ExecuteUpdateAsync(s => s.SetProperty(u => u.SecurityStamp, first));
                user.SecurityStamp = await db.Users.Where(u => u.Id == user.Id).Select(u => u.SecurityStamp).FirstAsync();
            }
            await SignIn(ctx, user);
            return Results.NoContent();
        }).AllowAnonymous().WithMetadata(new SignInLimit(), SmallBody);

        auth.MapPost("/password", async (PasswordChange body, HttpContext ctx, AppDb db) =>
        {
            var user = await db.Users.AsNoTracking().FirstAsync(u => u.Id == db.OwnerId);
            var wrong = Results.BadRequest(new { error = "Mật khẩu hiện tại không đúng." });
            if (Hasher.VerifyHashedPassword(user, user.PasswordHash, body.Current ?? "") == PasswordVerificationResult.Failed)
                return wrong;
            if (PasswordError(body.Next, user.Username ?? user.Email ?? "") is { } error) return Results.BadRequest(new { error });
            var old = user.PasswordHash;
            user.PasswordHash = Hasher.HashPassword(user, body.Next!);
            user.SecurityStamp = NewStamp();
            // Only over the password that was just checked: of two changes at once, one wins.
            var changed = await db.Users.Where(u => u.Id == user.Id && u.PasswordHash == old).ExecuteUpdateAsync(s => s
                .SetProperty(u => u.PasswordHash, user.PasswordHash).SetProperty(u => u.SecurityStamp, user.SecurityStamp));
            if (changed == 0) return wrong;
            await SignIn(ctx, user);
            return Results.NoContent();
        }).WithMetadata(new SignInLimit(), SmallBody);

        // The next three answer the same, and as fast, whether the address is known or not: nothing is looked up before the
        // answer has gone.
        auth.MapPost("/register", (SignUp body, IMailer mail, MailQueue queue) =>
        {
            var name = body.FullName?.Trim() ?? "";
            if (name.Length is 0 or > 100 || name.Any(c => char.IsControl(c) || c is '\u2028' or '\u2029'))
                return Billing.Error(400, "Họ tên phải từ 1 đến 100 ký tự.");
            if (CleanEmail(body.Email) is not { } email) return Billing.Error(400, BadEmail);
            if (CleanPhone(body.Phone) is not { } phone) return Billing.Error(400, "Số điện thoại không đúng. Ví dụ: 0912345678.");
            if (PasswordError(body.Password, email) is { } error) return Billing.Error(400, error);
            if (!mail.CanMail) return NoMail;
            var user = new User
            {
                FullName = name, Email = email, Phone = phone, Status = "unconfirmed", SecurityStamp = NewStamp(), CreatedAt = DateTime.UtcNow,
            };
            user.PasswordHash = Hasher.HashPassword(user, body.Password!);
            var code = MailCodes.Make();
            queue.Post((services, ct) => MailCodes.Register(services, user, code, ct));
            return Results.NoContent();
        }).AllowAnonymous().WithMetadata(new SignInLimit(Mail: true), SmallBody);

        auth.MapPost("/resend", (Address body, MailQueue queue) =>
        {
            var code = MailCodes.Make();
            if (CleanEmail(body.Email) is { } email) queue.Post((services, ct) => MailCodes.SendAgain(services, email, code, ct));
            return Results.NoContent();
        }).AllowAnonymous().WithMetadata(new SignInLimit(Mail: true), SmallBody);

        auth.MapPost("/forgot", (Address body, IMailer mail, MailQueue queue) =>
        {
            if (!mail.CanMail) return NoMail;
            var code = MailCodes.Make();
            if (CleanEmail(body.Email) is { } email) queue.Post((services, ct) => MailCodes.Forgot(services, email, code, ct));
            return Results.NoContent();
        }).AllowAnonymous().WithMetadata(new SignInLimit(Mail: true), SmallBody);

        // In the three calls that take a code the account's row is written before the code is used up, the order registering
        // again writes them in, so the two cannot deadlock or slip between each other.
        // The password too: whoever registers again over an unconfirmed account must not get it confirmed by the first person.
        auth.MapPost("/confirm", async (Confirmation body, AppDb db) =>
        {
            var email = CleanEmail(body.Email) ?? "";
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Email == email && u.Status == "unconfirmed");
            var id = user?.Id ?? 0;
            // Both hashes are checked every time, so neither the answer nor its time says which one was wrong.
            var row = await MailCodes.Check(db, id, MailCodes.Confirm, email, body.Code);
            var known = Hasher.VerifyHashedPassword(user ?? new User { Status = "active" }, user?.PasswordHash ?? DummyHash, body.Password ?? "")
                != PasswordVerificationResult.Failed;
            if (row is null || user is null || !known) return BadCode;
            var hash = user.PasswordHash;
            await using var tx = await db.Database.BeginTransactionAsync();
            // Only over the password that was just checked.
            if (await db.Users.Where(u => u.Id == id && u.Status == "unconfirmed" && u.PasswordHash == hash)
                    .ExecuteUpdateAsync(s => s.SetProperty(u => u.Status, "pending")) == 0
                || !await MailCodes.Use(db, row)) return BadCode;
            await tx.CommitAsync();
            return Results.NoContent();
        }).AllowAnonymous().WithMetadata(new SignInLimit(Mail: true), SmallBody);

        auth.MapPost("/reset", async (NewPassword body, AppDb db) =>
        {
            var email = CleanEmail(body.Email) ?? "";
            // Before the code is looked at, so a password that is refused does not use it up.
            if (PasswordError(body.Password, email) is { } error) return Billing.Error(400, error);
            var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Email == email && u.Status == "active");
            var id = user?.Id ?? 0;
            if (await MailCodes.Check(db, id, MailCodes.Reset, email, body.Code) is not { } row) return BadCode;
            if (PasswordError(body.Password, user!.Username ?? email) is { } own) return Billing.Error(400, own);
            var hash = Hasher.HashPassword(user, body.Password!);
            var stamp = NewStamp();
            await using var tx = await db.Database.BeginTransactionAsync();
            if (await db.Users.Where(u => u.Id == id && u.Status == "active").ExecuteUpdateAsync(s => s
                    .SetProperty(u => u.PasswordHash, hash).SetProperty(u => u.SecurityStamp, stamp)) == 0
                || !await MailCodes.Use(db, row)) return BadCode;
            await db.MailCodes.Where(c => c.UserId == id).ExecuteDeleteAsync();
            await tx.CommitAsync();
            return Results.NoContent();
        }).AllowAnonymous().WithMetadata(new SignInLimit(Mail: true), SmallBody);

        auth.MapPost("/email", async (EmailChange body, AppDb db, IMailer mail, MailQueue queue) =>
        {
            var user = await db.Users.AsNoTracking().FirstAsync(u => u.Id == db.OwnerId);
            if (Hasher.VerifyHashedPassword(user, user.PasswordHash, body.Password ?? "") == PasswordVerificationResult.Failed)
                return Billing.Error(400, "Mật khẩu không đúng.");
            if (CleanEmail(body.Email) is not { } email) return Billing.Error(400, BadEmail);
            if (!mail.CanMail) return NoMail;
            var code = MailCodes.Make();
            var id = user.Id;
            queue.Post((services, ct) => MailCodes.ChangeEmail(services, id, email, code, ct));
            return Results.NoContent();
        }).WithMetadata(new SignInLimit(Mail: true), SmallBody);

        auth.MapPost("/email/confirm", async (TypedCode body, AppDb db, MailQueue queue) =>
        {
            var id = db.OwnerId;
            if (await MailCodes.Check(db, id, MailCodes.Change, null, body.Code) is not { } row) return BadCode;
            var email = row.Email;
            if (await db.Users.AnyAsync(u => u.Id != id && u.Username!.ToLower() == email)) return BadCode;
            var old = await db.Users.Where(u => u.Id == id).Select(u => u.Email).FirstAsync();
            await using var tx = await db.Database.BeginTransactionAsync();
            try
            {
                // A registration nobody confirmed gives way to the one who has read the mail.
                await db.Users.Where(u => u.Email == email && u.Status == "unconfirmed" && u.Id != id).ExecuteDeleteAsync();
                await db.Users.Where(u => u.Id == id).ExecuteUpdateAsync(s => s.SetProperty(u => u.Email, email));
            }
            // Another account took the address since the code went out.
            catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.UniqueViolation) { return BadCode; }
            if (!await MailCodes.Use(db, row)) return BadCode;
            await tx.CommitAsync();
            if (old is not null && old != email)
                queue.Post((services, ct) => MailCodes.Deliver(services, old, "Email của tài khoản đã đổi",
                    "Email của tài khoản quản lý nhà trọ này vừa được đổi.\nNếu không phải bạn, hãy báo ngay cho quản trị viên.", ct));
            return Results.NoContent();
        }).WithMetadata(new SignInLimit(Mail: true), SmallBody);

        // Signs out every device: a copy of this cookie must die with it.
        auth.MapPost("/logout", async (HttpContext ctx, AppDb db) =>
        {
            var stamp = NewStamp();
            await db.Users.Where(u => u.Id == db.OwnerId).ExecuteUpdateAsync(s => s.SetProperty(u => u.SecurityStamp, stamp));
            await ctx.SignOutAsync();
            return Results.NoContent();
        });
    }

    /// <summary>Put after UseAuthorization. Unknown /api paths never serve HTML, and a body without a JSON content type is a 400, not an empty 415.</summary>
    public static void UseApiGuards(this IApplicationBuilder app) => app.Use(async (ctx, next) =>
    {
        var isApi = ctx.Request.Path.StartsWithSegments("/api");
        if (isApi) ctx.Response.Headers.CacheControl = "no-store"; // names, phones and ID numbers must not stay in the browser's cache
        if (isApi && ctx.GetEndpoint() is null)
        {
            await (ctx.User.Identity?.IsAuthenticated == true
                ? WriteError(ctx, 404, "Không tìm thấy.")
                : WriteError(ctx, 401, "Bạn chưa đăng nhập."));
            return;
        }
        await next();
        if (ctx.Response.StatusCode == 415 && !ctx.Response.HasStarted)
            await WriteError(ctx, 400, "Dữ liệu gửi lên không hợp lệ.");
        // A body over the limit: the framework sets the status and writes nothing.
        else if (ctx.Response.StatusCode == 413 && !ctx.Response.HasStarted)
            await WriteError(ctx, 413, "Dữ liệu gửi lên quá lớn.");
    });

    /// <summary>Trimmed and lower-cased; null unless it is one plain address. Nothing that could add a header or a second
    /// recipient gets through.</summary>
    private static string? CleanEmail(string? typed)
    {
        var email = typed?.Trim().ToLowerInvariant();
        return email is { Length: <= 254 } && email.All(c => c is > ' ' and < '\u007f') && email.Count(c => c == '@') == 1
            && MailAddress.TryCreate(email, out var parsed) && parsed.Address == email ? email : null;
    }

    /// <summary>A Vietnamese mobile or landline number as digits, or null.</summary>
    private static string? CleanPhone(string? typed)
    {
        var digits = typed?.Trim().Replace(" ", "").Replace(".", "").Replace("-", "") ?? "";
        if (digits.StartsWith("+84", StringComparison.Ordinal)) digits = "0" + digits[3..];
        return Regex.IsMatch(digits, @"^(0[35789][0-9]{8}|02[0-9]{9})\z") ? digits : null;
    }

    /// <summary>`NhaTro.exe --dat-lai-mat-khau`, for whoever sits at this computer and has no mail set up: a new password for
    /// the first account, typed in, never passed as an argument. Returns the exit code.</summary>
    public static async Task<int> ResetAdminPassword(IServiceProvider app)
    {
        Console.OutputEncoding = System.Text.Encoding.UTF8;
        await using var scope = app.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        if (await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == 1) is not { } user)
        {
            Console.WriteLine("Chưa có tài khoản. Hãy mở web trên máy này để tạo.");
            return 1;
        }
        Console.WriteLine($"Đặt lại mật khẩu cho tài khoản {user.Username ?? user.Email}.");
        var password = ReadSecret("Mật khẩu mới: ");
        if (PasswordError(password, user.Username ?? user.Email ?? "") is { } error)
        {
            Console.WriteLine(error);
            return 1;
        }
        if (ReadSecret("Gõ lại mật khẩu: ") != password)
        {
            Console.WriteLine("Hai lần gõ không giống nhau. Chưa đổi gì.");
            return 1;
        }
        var hash = Hasher.HashPassword(user, password!);
        var stamp = NewStamp();
        await db.Users.Where(u => u.Id == 1).ExecuteUpdateAsync(s => s.SetProperty(u => u.PasswordHash, hash).SetProperty(u => u.SecurityStamp, stamp));
        await db.MailCodes.Where(c => c.UserId == 1).ExecuteDeleteAsync();
        Console.WriteLine("Đã đổi mật khẩu. Mọi thiết bị phải đăng nhập lại.");
        return 0;
    }

    private static string? ReadSecret(string prompt)
    {
        Console.Write(prompt);
        if (Console.IsInputRedirected) return Console.ReadLine();
        var typed = new System.Text.StringBuilder();
        for (var key = Console.ReadKey(intercept: true); key.Key != ConsoleKey.Enter; key = Console.ReadKey(intercept: true))
            if (key.Key == ConsoleKey.Backspace) typed.Length = Math.Max(0, typed.Length - 1);
            else if (!char.IsControl(key.KeyChar)) typed.Append(key.KeyChar);
        Console.WriteLine();
        return typed.ToString();
    }

    private static string? Validate(Credentials c) =>
        c.Username?.Trim().Length is not (>= 3 and <= 50) ? "Tên đăng nhập phải từ 3 đến 50 ký tự."
        : PasswordError(c.Password, c.Username.Trim());

    // Only for a new password: signing in never comes here. The web places a message by its opening words.
    private static string? PasswordError(string? password, string username) =>
        password?.Length is not (>= 8 and <= 128) ? "Mật khẩu phải từ 8 đến 128 ký tự."
        : IsEasy(password, username) ? "Mật khẩu quá dễ đoán. Đừng dùng dãy liền nhau, một ký tự lặp lại, tên đăng nhập hay mật khẩu phổ biến."
        : null;

    private static bool IsEasy(string password, string username)
    {
        if (Common.Contains(password) || password.Equals(username, StringComparison.OrdinalIgnoreCase)) return true;
        if (password.ToLowerInvariant().Distinct().Count() < 4) return true; // 11111112, aa11aa11
        var steps = password.ToLowerInvariant().Zip(password.ToLowerInvariant().Skip(1), (a, b) => b - a).Distinct().ToList();
        return steps is [>= -1 and <= 1]; // one character repeated, or a plain run up or down
    }

    private static string NewStamp() => Guid.NewGuid().ToString("N");

    /// <summary>For making the first account: loopback only, caller and address both.</summary>
    private static bool FromThisComputer(HttpContext ctx) =>
        Loopback(ctx) && ctx.Request.Host.Host is "localhost" or "127.0.0.1" or "[::1]";

    private static Task SignIn(HttpContext ctx, User user) => ctx.SignInAsync(
        new ClaimsPrincipal(new ClaimsIdentity(
            [
                new Claim(ClaimTypes.NameIdentifier, user.Id.ToString(CultureInfo.InvariantCulture)),
                new Claim(ClaimTypes.Name, user.Username ?? user.Email ?? ""), new Claim(StampClaim, user.SecurityStamp),
            ],
            CookieAuthenticationDefaults.AuthenticationScheme)),
        // Another device is signed out 30 days after signing in; only on this computer does use push the end further.
        new AuthenticationProperties { IsPersistent = true, AllowRefresh = OnThisMachine(ctx) ? null : false });
}
