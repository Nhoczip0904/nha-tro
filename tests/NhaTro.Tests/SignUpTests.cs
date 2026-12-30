using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using NhaTro.Features;
using Npgsql;

namespace NhaTro.Tests;

public class SignUpTests
{
    private const string Email = "lan@example.com", Password = "mat-khau-cua-lan", Next = "mat-khau-moi-456", Phone = "0912345678";
    private const string BadCode = "Mã không đúng hoặc đã hết hạn.";

    private static object Form(string email = Email, string password = Password, string name = "Trần Thị Lan", string phone = Phone) =>
        new { fullName = name, email, phone, password };

    private static async Task<HttpStatusCode> Post(TestApp app, HttpClient c, string path, object body)
    {
        var r = await c.PostAsJsonAsync("/api/auth/" + path, body);
        await app.MailIdle();
        return r.StatusCode;
    }

    private static Task<HttpStatusCode> Register(TestApp app, HttpClient c, string email = Email, string password = Password) =>
        Post(app, c, "register", Form(email, password));

    private static Task<HttpStatusCode> Login(TestApp app, HttpClient c, string name = Email, string password = Password) =>
        Post(app, c, "login", new { username = name, password });

    private static async Task<string> Sql(TestApp app, string sql)
    {
        await using var conn = new NpgsqlConnection(app.ConnectionString);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        return Convert.ToString(await cmd.ExecuteScalarAsync()) ?? "";
    }

    /// <summary>As if the last mails had been sent long enough ago to send another.</summary>
    private static Task Later(TestApp app, string by = "61 seconds") => Sql(app, $"""UPDATE mail_log SET "SentAt" = "SentAt" - interval '{by}'""");

    /// <summary>A six-digit code that is not the right one.</summary>
    private static string Not(string code) => code == "000000" ? "000001" : "000000";

    private static async Task<(TestApp App, HttpClient C)> Start()
    {
        var app = await TestApp.StartAsync();
        await app.OwnerClientAsync();
        return (app, app.Unlimited());
    }

    /// <summary>An account that has confirmed its email and been made active.</summary>
    private static async Task Active(TestApp app, HttpClient c, string email = Email)
    {
        await Register(app, c, email);
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "confirm", new { email, code = app.Mail.Code(email), password = Password }));
        await Sql(app, """UPDATE users SET "Status" = 'active' WHERE "Status" = 'pending'""");
        await Later(app);
    }

    private static async Task<string> Refused(Task<HttpResponseMessage> call) => await call.ErrorOf(HttpStatusCode.BadRequest);

    [Fact]
    public async Task Register_confirm_wait_and_sign_in_once_active()
    {
        var (app, c) = await Start();
        await using var _ = app;
        Assert.Equal(HttpStatusCode.NoContent, await Register(app, c, "  Lan@Example.COM "));
        var mail = Assert.Single(app.Mail.Sent);
        Assert.Equal(Email, mail.To);
        Assert.DoesNotContain(Password, mail.Body);

        async Task State(string status)
        {
            var r = await c.PostAsJsonAsync("/api/auth/login", new { username = "LAN@example.com", password = Password });
            Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
            Assert.False(r.Headers.Contains("Set-Cookie"));
            var body = await r.Json();
            Assert.Equal(status, body.GetProperty("code").GetString());
            Assert.Equal(status switch
            {
                "pending" => "Tài khoản đang chờ duyệt.", _ => "Tài khoản đã bị khóa.",
            }, body.GetProperty("error").GetString());
            // A wrong password says nothing about the account.
            Assert.Equal(HttpStatusCode.Unauthorized, await Login(app, c, password: "sai-mat-khau"));
        }

        // Unconfirmed: exactly the answer of a wrong password, or it would tell that the address is known.
        var right = await c.PostAsJsonAsync("/api/auth/login", new { username = Email, password = Password });
        var wrong = await c.PostAsJsonAsync("/api/auth/login", new { username = Email, password = "sai-mat-khau" });
        Assert.Equal((HttpStatusCode.Unauthorized, await wrong.Content.ReadAsStringAsync()), (right.StatusCode, await right.Content.ReadAsStringAsync()));
        Assert.False(right.Headers.Contains("Set-Cookie"));
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "confirm", new { email = " LAN@example.com", code = app.Mail.Code(Email), password = Password }));
        await State("pending");
        Assert.Equal("pending|Trần Thị Lan|0912345678|false", await Sql(app,
            """SELECT concat_ws('|', "Status", "FullName", "Phone", "IsAdmin"::text) FROM users WHERE "Id" <> 1"""));
        await Sql(app, """UPDATE users SET "Status" = 'locked' WHERE "Id" <> 1""");
        await State("locked");
        await Sql(app, """UPDATE users SET "Status" = 'active' WHERE "Id" <> 1""");
        Assert.Equal(HttpStatusCode.NoContent, await Login(app, c));
        var status = await c.GetFromJsonAsync<JsonElement>("/api/auth/status");
        Assert.Equal(("Trần Thị Lan", JsonValueKind.Null, Email, false, 0, true), (
            status.GetProperty("name").GetString(), status.GetProperty("username").ValueKind, status.GetProperty("email").GetString(),
            status.GetProperty("isAdmin").GetBoolean(), status.GetProperty("pending").GetInt32(), status.GetProperty("canMail").GetBoolean()));
        Assert.True(status.GetProperty("userId").GetInt32() > 1);
    }

    [Theory]
    [InlineData("", Email, Phone, Password, "Họ tên")]
    [InlineData("Lan\r\nBcc: x@y.z", Email, Phone, Password, "Họ tên")]
    [InlineData("Lan\u2028x", Email, Phone, Password, "Họ tên")]
    [InlineData("Lan", null, Phone, Password, "Email")]
    [InlineData("Lan", "lan", Phone, Password, "Email")]
    [InlineData("Lan", "a@b@c.com", Phone, Password, "Email")]
    [InlineData("Lan", "a b@c.com", Phone, Password, "Email")]
    [InlineData("Lan", "a@c.com\r\nBcc: x@y.z", Phone, Password, "Email")]
    [InlineData("Lan", "a@c.com,x@y.z", Phone, Password, "Email")]
    [InlineData("Lan", "Lan <a@c.com>", Phone, Password, "Email")]
    [InlineData("Lan", Email, "12345", Password, "Số điện thoại")]
    [InlineData("Lan", Email, null, Password, "Số điện thoại")]
    [InlineData("Lan", Email, Phone, "ngan", "Mật khẩu")]
    [InlineData("Lan", Email, Phone, Email, "Mật khẩu")]
    public async Task A_bad_field_is_named_and_nothing_is_stored(string name, string? email, string? phone, string password, string opening)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var error = await Refused(c.PostAsJsonAsync("/api/auth/register", new { fullName = name, email, phone, password }));
        Assert.StartsWith(opening, error);
        await app.MailIdle();
        Assert.Empty(app.Mail.Sent);
        Assert.Equal("1", await Sql(app, "SELECT count(*) FROM users"));
    }

    [Theory]
    [InlineData("+84 912.345-678", "0912345678")]
    [InlineData("024 3825 1234", "02438251234")]
    public async Task A_phone_number_is_stored_as_digits(string typed, string stored)
    {
        var (app, c) = await Start();
        await using var _ = app;
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "register", Form(phone: typed)));
        Assert.Equal(stored, await Sql(app, """SELECT "Phone" FROM users WHERE "Id" <> 1"""));
    }

    [Fact]
    public async Task Long_names_and_addresses_are_refused()
    {
        var (app, c) = await Start();
        await using var _ = app;
        Assert.StartsWith("Họ tên", await Refused(c.PostAsJsonAsync("/api/auth/register", Form(name: new string('a', 101)))));
        Assert.StartsWith("Email", await Refused(c.PostAsJsonAsync("/api/auth/register", Form(new string('a', 249) + "@b.com"))));
    }

    [Fact]
    public async Task A_code_works_once_for_ten_minutes_and_only_for_its_purpose_and_address()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c);
        var code = app.Mail.Code(Email);
        // Another address, another purpose.
        Assert.Equal(BadCode, await Refused(c.PostAsJsonAsync("/api/auth/confirm", new { email = "khac@example.com", code, password = Password })));
        Assert.Equal(BadCode, await Refused(c.PostAsJsonAsync("/api/auth/reset", new { email = Email, code, password = Next })));
        Assert.DoesNotContain(code, await Sql(app, """SELECT string_agg("Hash", ' ') FROM mail_codes"""));
        await Sql(app, """UPDATE mail_codes SET "ExpiresAt" = now() - interval '1 second'""");
        Assert.Equal(BadCode, await Refused(c.PostAsJsonAsync("/api/auth/confirm", new { email = Email, code, password = Password })));
        await Sql(app, """UPDATE mail_codes SET "ExpiresAt" = now() + interval '1 minute'""");
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "confirm", new { email = Email, code, password = Password }));
        // Used up, even if the account were unconfirmed again.
        await Sql(app, """UPDATE users SET "Status" = 'unconfirmed' WHERE "Id" <> 1""");
        Assert.Equal(BadCode, await Refused(c.PostAsJsonAsync("/api/auth/confirm", new { email = Email, code, password = Password })));
    }

    [Fact]
    public async Task A_code_lasts_ten_minutes()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c);
        Assert.Equal("t", await Sql(app,
            """SELECT CASE WHEN "ExpiresAt" - "CreatedAt" = interval '10 minutes' THEN 't' ELSE 'f' END FROM mail_codes"""));
    }

    [Theory]
    [InlineData(4, HttpStatusCode.NoContent)]
    [InlineData(5, HttpStatusCode.BadRequest)]
    public async Task Five_wrong_guesses_cancel_a_code(int wrong, HttpStatusCode after)
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c);
        var code = app.Mail.Code(Email);
        for (var i = 0; i < wrong; i++)
            Assert.Equal(BadCode, await Refused(c.PostAsJsonAsync("/api/auth/confirm", new { email = Email, code = Not(code), password = Password })));
        Assert.Equal(after, await Post(app, c, "confirm", new { email = Email, code, password = Password }));
    }

    [Fact]
    public async Task Parallel_guesses_cannot_exceed_five()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c);
        var code = app.Mail.Code(Email);
        var results = await Task.WhenAll(Enumerable.Range(0, 20).Select(_ =>
            app.Unlimited().PostAsJsonAsync("/api/auth/confirm", new { email = Email, code = Not(code), password = Password })));
        Assert.All(results, r => Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode));
        Assert.Equal("5", await Sql(app, """SELECT "Wrong" FROM mail_codes"""));
        Assert.Equal(HttpStatusCode.BadRequest, await Post(app, c, "confirm", new { email = Email, code, password = Password }));
    }

    [Fact]
    public async Task A_new_code_cancels_the_older_one_and_waits_60_seconds()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c);
        var first = app.Mail.Code(Email);
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "resend", new { email = Email }));
        Assert.Single(app.Mail.Sent); // too soon: same answer, no mail
        await Later(app);
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "resend", new { email = Email }));
        Assert.Equal(2, app.Mail.Sent.Count);
        var second = app.Mail.Code(Email);
        Assert.Equal("1", await Sql(app, "SELECT count(*) FROM mail_codes"));
        if (first != second) Assert.Equal(HttpStatusCode.BadRequest, await Post(app, c, "confirm", new { email = Email, code = first, password = Password }));
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "confirm", new { email = Email, code = second, password = Password }));
    }

    [Fact]
    public async Task Five_mails_a_day_to_one_address_and_a_hundred_in_all()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        await Sql(app, "DELETE FROM mail_log");
        app.Mail.Sent.Clear();
        for (var i = 0; i < 6; i++)
        {
            await Later(app);
            Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "forgot", new { email = Email }));
        }
        Assert.Equal(5, app.Mail.Sent.Count);
        await Later(app, "1 day");
        await Post(app, c, "forgot", new { email = Email });
        Assert.Equal(6, app.Mail.Sent.Count);

        await Sql(app, """INSERT INTO mail_log ("Email", "SentAt") SELECT 'x' || g || '@example.com', now() FROM generate_series(1, 99) g""");
        Assert.Equal(HttpStatusCode.NoContent, await Register(app, c, "moi@example.com"));
        Assert.Equal(6, app.Mail.Sent.Count);
        Assert.Equal("0", await Sql(app, """SELECT count(*) FROM users WHERE "Email" = 'moi@example.com'"""));
        // Mail limits never stop anybody signing in.
        Assert.Equal(HttpStatusCode.NoContent, await Login(app, c, "chutro", "matkhau-123"));
    }

    [Fact]
    public async Task A_mail_that_failed_counts_for_nothing_and_can_be_sent_again_at_once()
    {
        var (app, c) = await Start();
        await using var _ = app;
        app.Mail.Fails = true;
        Assert.Equal(HttpStatusCode.NoContent, await Register(app, c));
        Assert.Equal("0", await Sql(app, "SELECT count(*) FROM mail_log"));
        app.Mail.Fails = false;
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "resend", new { email = Email }));
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "confirm", new { email = Email, code = app.Mail.Code(Email), password = Password }));
    }

    [Fact]
    public async Task Registering_again_over_an_unconfirmed_account_replaces_it()
    {
        var (app, c) = await Start();
        await using var _ = app;
        // Somebody else took the address first.
        await Register(app, c, password: "mat-khau-nguoi-la");
        var stranger = app.Mail.Code(Email);
        // Too soon for a new code: nothing is replaced, or the old code would confirm the new data.
        const string hash = """SELECT "PasswordHash" FROM users WHERE "Id" <> 1""";
        var theirs = await Sql(app, hash);
        await Register(app, c, password: Next);
        Assert.Equal(theirs, await Sql(app, hash));
        await Later(app);
        await Register(app, c);
        Assert.Equal("2", await Sql(app, "SELECT count(*) FROM users"));
        Assert.Equal(HttpStatusCode.Unauthorized, await Login(app, c, password: "mat-khau-nguoi-la"));
        if (stranger != app.Mail.Code(Email))
            Assert.Equal(HttpStatusCode.BadRequest, await Post(app, c, "confirm", new { email = Email, code = stranger, password = Password }));
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "confirm", new { email = Email, code = app.Mail.Code(Email), password = Password }));
        Assert.Equal(HttpStatusCode.Forbidden, await Login(app, c)); // pending, with the new password
    }

    [Fact]
    public async Task Confirming_needs_the_password_of_the_latest_registration()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c);
        await Later(app);
        await Register(app, c, password: Next); // a stranger, over the same address
        var code = app.Mail.Code(Email);
        Task<HttpResponseMessage> Confirm(object body) => c.PostAsJsonAsync("/api/auth/confirm", body);
        var wrongCode = await Confirm(new { email = Email, code = Not(code), password = Next });
        var wrongPassword = await Confirm(new { email = Email, code, password = Password });
        Assert.Equal((wrongCode.StatusCode, await wrongCode.Content.ReadAsStringAsync()),
            (wrongPassword.StatusCode, await wrongPassword.Content.ReadAsStringAsync()));
        Assert.Equal(BadCode, await Refused(Confirm(new { email = Email, code })));
        // Each was a wrong try.
        Assert.Equal("3|unconfirmed", await Sql(app,
            """SELECT concat_ws('|', c."Wrong", u."Status") FROM mail_codes c JOIN users u ON u."Id" = c."UserId" """));
        Assert.Equal(HttpStatusCode.NoContent, (await Confirm(new { email = Email, code, password = Next })).StatusCode);
    }

    [Theory]
    [InlineData("active")]
    [InlineData("pending")]
    [InlineData("locked")]
    public async Task A_known_address_gets_the_same_answer_and_a_notice_and_keeps_its_account(string status)
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        await Sql(app, $"""UPDATE users SET "Status" = '{status}' WHERE "Id" <> 1""");
        const string row = """SELECT to_jsonb(u)::text FROM users u WHERE "Id" <> 1""";
        var before = await Sql(app, row);
        var known = await c.PostAsJsonAsync("/api/auth/register", Form(password: Next, name: "Người lạ"));
        var unknown = await c.PostAsJsonAsync("/api/auth/register", Form("moi@example.com"));
        await app.MailIdle();
        Assert.Equal((HttpStatusCode.NoContent, HttpStatusCode.NoContent), (known.StatusCode, unknown.StatusCode));
        Assert.Equal(before, await Sql(app, row));
        var notice = app.Mail.Sent.Last(m => m.To == Email).Body;
        Assert.Contains("đã có tài khoản", notice);
        Assert.DoesNotContain("Người lạ", notice);
    }

    [Theory]
    [InlineData("unconfirmed", "chưa xác nhận")]
    [InlineData("pending", "chờ duyệt")]
    [InlineData("locked", "bị khóa")]
    public async Task Forgot_on_an_account_that_is_not_active_only_tells_its_state(string status, string words)
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        await Sql(app, $"""DELETE FROM mail_codes; UPDATE users SET "Status" = '{status}' WHERE "Id" <> 1""");
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "forgot", new { email = Email }));
        Assert.Contains(words, app.Mail.Sent.Last().Body);
        Assert.Equal("0", await Sql(app, "SELECT count(*) FROM mail_codes"));
    }

    [Fact]
    public async Task A_reset_sets_the_password_signs_every_device_out_and_signs_nobody_in()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        var device = app.Unlimited();
        Assert.Equal(HttpStatusCode.NoContent, await Login(app, device));

        var known = await c.PostAsJsonAsync("/api/auth/forgot", new { email = "LAN@example.com" });
        var unknown = await c.PostAsJsonAsync("/api/auth/forgot", new { email = "khong@example.com" });
        await app.MailIdle();
        Assert.Equal((HttpStatusCode.NoContent, HttpStatusCode.NoContent), (known.StatusCode, unknown.StatusCode));
        Assert.DoesNotContain(app.Mail.Sent, m => m.To == "khong@example.com");
        var code = app.Mail.Code(Email);
        // A reset code confirms nothing, and a bad password does not use it up.
        Assert.Equal(BadCode, await Refused(c.PostAsJsonAsync("/api/auth/confirm", new { email = Email, code, password = Password })));
        Assert.StartsWith("Mật khẩu", await Refused(c.PostAsJsonAsync("/api/auth/reset", new { email = Email, code, password = "ngan" })));
        var reset = await c.PostAsJsonAsync("/api/auth/reset", new { email = Email, code, password = Next });
        Assert.Equal(HttpStatusCode.NoContent, reset.StatusCode);
        Assert.False(reset.Headers.Contains("Set-Cookie"));
        Assert.Equal(HttpStatusCode.Unauthorized, (await device.GetAsync("/api/rooms")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, await Login(app, c));
        Assert.Equal(HttpStatusCode.NoContent, await Login(app, c, password: Next));
        Assert.Equal(BadCode, await Refused(c.PostAsJsonAsync("/api/auth/reset", new { email = Email, code, password = Password })));
    }

    [Fact]
    public async Task A_reset_code_does_nothing_once_the_account_is_locked()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        await Post(app, c, "forgot", new { email = Email });
        await Sql(app, """UPDATE users SET "Status" = 'locked' WHERE "Id" <> 1""");
        Assert.Equal(BadCode, await Refused(c.PostAsJsonAsync("/api/auth/reset", new { email = Email, code = app.Mail.Code(Email), password = Next })));
    }

    [Fact]
    public async Task Without_mail_set_up_signing_in_works_and_the_mail_calls_answer_503()
    {
        var (app, c) = await Start();
        await using var _ = app;
        app.Mail.CanMail = false;
        Assert.False((await c.GetFromJsonAsync<JsonElement>("/api/auth/status")).GetProperty("canMail").GetBoolean());
        Assert.Equal(HttpStatusCode.ServiceUnavailable, await Register(app, c));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, await Post(app, c, "forgot", new { email = Email }));
        Assert.Equal(HttpStatusCode.NoContent, await Login(app, c, "chutro", "matkhau-123"));
    }

    [Theory]
    [InlineData(null, null, false)]
    [InlineData("a@gmail.com", "", false)]
    [InlineData("", "abcd", false)]
    [InlineData("a@gmail.com", "abcd efgh ijkl mnop", true)]
    public void Mail_needs_both_settings(string? from, string? password, bool can) => Assert.Equal(can, new SmtpMailer(
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Email:From"] = from, ["Email:AppPassword"] = password })
            .Build()).CanMail);

    /// <summary>A content root of the test's own, with an email.json in it and a page to serve.</summary>
    private static string Folder(string emailJson)
    {
        var dir = Directory.CreateTempSubdirectory("nhatro-").FullName;
        Directory.CreateDirectory(Path.Combine(dir, "wwwroot"));
        File.WriteAllText(Path.Combine(dir, "wwwroot", "index.html"), "<p>trang</p>");
        File.WriteAllText(Path.Combine(dir, "email.json"), emailJson);
        return dir;
    }

    private const string Settings = """{ "Email": { "From": "dummy@example.com", "AppPassword": "dummy-app-password" } }""";

    [Fact]
    public async Task The_sample_and_the_secret_file_are_never_served()
    {
        await using var app = await TestApp.StartAsync(contentRoot: Folder(Settings));
        var c = app.CreateClient();
        // The app did read it: it is there to be served.
        Assert.Equal("dummy@example.com", app.Services.GetRequiredService<IConfiguration>()["Email:From"]);
        foreach (var url in new[] { "/email.json", "/email.mau.json", "/../email.json", "/%2e%2e/email.json", "/..%2femail.json" })
        {
            var r = await c.GetAsync(url);
            Assert.DoesNotContain("dummy-app-password", await r.Content.ReadAsStringAsync());
        }
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(root.FullName, "start.ps1"))) root = root.Parent!;
        var sample = JsonDocument.Parse(File.ReadAllText(Path.Combine(root.FullName, "src", "NhaTro", "email.mau.json"))).RootElement.GetProperty("Email");
        Assert.Equal(("", ""), (sample.GetProperty("From").GetString(), sample.GetProperty("AppPassword").GetString()));
        Assert.Contains("src/NhaTro/email.json", File.ReadAllLines(Path.Combine(root.FullName, ".gitignore")));
        Assert.Empty(Directory.GetFiles(Path.Combine(root.FullName, "src", "NhaTro", "wwwroot"), "email*", SearchOption.AllDirectories));
    }

    [Fact]
    public async Task A_broken_email_file_means_no_mail_not_no_web()
    {
        var dir = Folder("""{ "Email": { "From": "dummy@example.com", """);
        await using var app = await TestApp.StartAsync(contentRoot: dir);
        Assert.Equal(HttpStatusCode.OK, (await app.CreateClient().GetAsync("/api/auth/status")).StatusCode);
        var config = (IConfigurationRoot)app.Services.GetRequiredService<IConfiguration>();
        Assert.False(new SmtpMailer(config).CanMail);
        // Mended while running, then broken again.
        var file = Path.Combine(dir, "email.json");
        // The file is watched: a change shows a moment later.
        async Task Becomes(string text, bool canMail)
        {
            File.WriteAllText(file, text);
            for (var i = 0; i < 100 && new SmtpMailer(config).CanMail != canMail; i++) await Task.Delay(100);
            Assert.Equal(canMail, new SmtpMailer(config).CanMail);
        }
        await Becomes(Settings, true);
        await Becomes("{ oops", false);
        Assert.Equal(HttpStatusCode.OK, (await app.CreateClient().GetAsync("/api/auth/status")).StatusCode);
    }

    private const string Addresses = """SELECT coalesce(string_agg("Email", ',' ORDER BY "Id"), '') FROM users WHERE "Id" <> 1""";

    private static async Task<HttpClient> Owner(TestApp app)
    {
        var c = app.Unlimited();
        await c.PostAsJsonAsync("/api/auth/login", new { username = "chutro", password = "matkhau-123" }).Ok(HttpStatusCode.NoContent);
        return c;
    }

    [Fact]
    public async Task A_failed_send_leaves_no_code_behind_for_any_purpose()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        await Post(app, c, "forgot", new { email = Email });
        await Later(app);
        app.Mail.Fails = true;
        // The older code goes too.
        await Post(app, c, "forgot", new { email = Email });
        await Post(app, await Owner(app), "email", new { email = "chu@example.com", password = "matkhau-123" });
        await Register(app, c, "moi@example.com");
        Assert.Equal("0", await Sql(app, "SELECT count(*) FROM mail_codes"));
    }

    [Fact]
    public async Task A_day_allows_25_guesses_for_an_account_however_many_codes_it_is_sent()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c);
        async Task<string> NewCode()
        {
            await Later(app, "25 hours"); // past the mail limits, which are not what is tried here
            await Post(app, c, "resend", new { email = Email });
            return app.Mail.Code(Email);
        }
        var code = app.Mail.Code(Email);
        for (var round = 0; round < 5; round++)
        {
            if (round > 0) code = await NewCode();
            for (var i = 0; i < 5; i++)
                await Refused(c.PostAsJsonAsync("/api/auth/confirm", new { email = Email, code = Not(code), password = Password }));
        }
        code = await NewCode();
        Assert.Equal(BadCode, await Refused(c.PostAsJsonAsync("/api/auth/confirm", new { email = Email, code, password = Password })));
        await Sql(app, """UPDATE code_guesses SET "Since" = "Since" - interval '25 hours'""");
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "confirm", new { email = Email, code, password = Password }));
    }

    [Fact]
    public async Task Without_mail_nothing_that_would_send_changes_anything()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c);
        var owner = await Owner(app);
        await Later(app);
        const string codes = """SELECT coalesce(string_agg(to_jsonb(c)::text, ',' ORDER BY "Id"), '') FROM mail_codes c""";
        var before = await Sql(app, codes);
        app.Mail.CanMail = false;
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, c, "resend", new { email = Email }));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, await Post(app, owner, "email", new { email = "chu@example.com", password = "matkhau-123" }));
        Assert.Equal(before, await Sql(app, codes));
        Assert.Single(app.Mail.Sent);
    }

    /// <summary>As if this many mails of one kind had gone to other people a little while ago.</summary>
    private static Task Sent(TestApp app, int count, string kind) => Sql(app, $"""
        INSERT INTO mail_log ("Email", "Kind", "SentAt")
        SELECT 'x' || g || '@example.com', '{kind}', now() - interval '2 minutes' FROM generate_series(1, {count}) g
        """);

    [Theory]
    [InlineData(59, "register", true, true)]
    [InlineData(60, "register", false, true)]
    [InlineData(100, "reset", false, false)]
    public async Task Registrations_take_at_most_60_of_the_days_100_mails(int already, string kind, bool registers, bool resets)
    {
        var (app, c) = await Start();
        await using var __ = app;
        await Active(app, c);
        var lines = new Lines();
        await using var host = app.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(lines)));
        var queue = host.Services.GetRequiredService<MailQueue>();
        async Task Send(string path, object body) { await host.CreateClient().PostAsJsonAsync("/api/auth/" + path, body); await queue.Idle(); }
        await Sql(app, "DELETE FROM mail_log");
        await Sent(app, already, kind);
        app.Mail.Sent.Clear();

        await Send("register", Form("a@example.com"));
        await Send("register", Form("b@example.com"));
        Assert.Equal(registers, app.Mail.Sent.Any(m => m.To == "a@example.com"));
        await Send("forgot", new { email = Email });
        Assert.Equal(resets, app.Mail.Sent.Any(m => m.To == Email));
        var warnings = lines.All.Where(x => x.Contains("thư một ngày")).ToList();
        Assert.Single(warnings);
        Assert.DoesNotContain("@", warnings[0]);
    }

    /// <summary>Anyone can make accounts that cannot reset yet, so what those are told must not use up the mails kept for real resets.</summary>
    [Fact]
    public async Task Reset_requests_for_accounts_not_in_use_leave_the_mails_kept_for_resets()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        await Register(app, c, "la@example.com");
        async Task Forgot(string email) { await app.Unlimited().PostAsJsonAsync("/api/auth/forgot", new { email }); await app.MailIdle(); }
        await Sql(app, "DELETE FROM mail_log");
        await Sent(app, 59, "register");
        app.Mail.Sent.Clear();

        await Forgot("la@example.com");
        Assert.Single(app.Mail.Sent); // told once
        await Sql(app, "UPDATE mail_log SET \"SentAt\" = \"SentAt\" - interval '2 minutes'");
        await Forgot("la@example.com");
        Assert.Single(app.Mail.Sent);
        await Register(app, c, "khac@example.com"); // that was the 60th
        Assert.Single(app.Mail.Sent);
        await Forgot(Email);
        Assert.Equal(2, app.Mail.Sent.Count);
    }

    [Theory]
    [InlineData("an@gmail.com", "a.n+1@googlemail.com", 1)]
    [InlineData("an@example.com", "an+1@example.com", 1)]
    [InlineData("an@example.com", "a.n@example.com", 2)]
    public async Task Mail_limits_count_by_mailbox_and_the_address_stays_as_typed(string first, string second, int mails)
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c, first);
        await Register(app, c, second);
        Assert.Equal(mails, app.Mail.Sent.Count);
        Assert.Equal(first, app.Mail.Sent.First().To);
        Assert.StartsWith(first, await Sql(app, Addresses));
    }

    [Fact]
    public async Task One_notice_a_day_about_a_taken_address_and_it_delays_no_reset()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        app.Mail.Sent.Clear();
        await Register(app, c);
        await Later(app);
        await Register(app, c);
        Assert.Single(app.Mail.Sent);
        await Sql(app, "DELETE FROM mail_log");
        await Register(app, c);
        await Post(app, c, "forgot", new { email = Email }); // at once: the notice does not count against it
        Assert.Equal(3, app.Mail.Sent.Count);
        Assert.Equal(6, app.Mail.Code(Email).Length);
    }

    [Fact]
    public async Task A_mail_the_app_sent_by_itself_delays_no_reset()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        app.Mail.Sent.Clear();
        await Sql(app, "DELETE FROM mail_log");
        await Sql(app, $"INSERT INTO mail_log (\"Email\", \"SentAt\", \"Kind\") VALUES ('{Email}', now(), 'other')"); // "your account is approved"
        await Post(app, c, "forgot", new { email = Email });
        Assert.Single(app.Mail.Sent);
    }

    [Fact]
    public async Task An_unconfirmed_registration_does_not_keep_an_account_from_its_address()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Register(app, c);
        await Sql(app, """
            INSERT INTO users ("Email", "Status", "IsAdmin", "CreatedAt", "PasswordHash", "SecurityStamp")
            VALUES ('cu@example.com', 'unconfirmed', false, now() - interval '25 hours', '', 'x')
            """);
        await Later(app);
        var owner = await Owner(app);
        await Post(app, owner, "email", new { email = Email, password = "matkhau-123" });
        Assert.Equal(Email, await Sql(app, Addresses)); // the old one is gone already
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, owner, "email/confirm", new { code = app.Mail.Code(Email) }));
        Assert.Equal("1|" + Email, await Sql(app, """SELECT concat_ws('|', count(*), max("Email")) FROM users"""));
    }

    [Fact]
    public async Task One_domain_has_at_most_five_accounts_waiting_unless_it_is_a_public_one()
    {
        var (app, c) = await Start();
        await using var _ = app;
        for (var i = 1; i <= 6; i++)
        {
            Assert.Equal(HttpStatusCode.NoContent, await Register(app, c, $"u{i}@truong.vn"));
            Assert.Equal(HttpStatusCode.NoContent, await Register(app, c, $"u{i}@gmail.com"));
        }
        Assert.Equal("5|6", await Sql(app, """
            SELECT concat_ws('|', count(*) FILTER (WHERE "Email" LIKE '%@truong.vn'), count(*) FILTER (WHERE "Email" LIKE '%@gmail.com')) FROM users
            """));
    }

    [Fact]
    public async Task The_old_address_is_told_of_a_change_without_the_new_one()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        var device = app.Unlimited();
        await Login(app, device);
        await Post(app, device, "email", new { email = "moi@example.com", password = Password });
        var code = app.Mail.Code("moi@example.com");
        app.Mail.Sent.Clear();
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, device, "email/confirm", new { code }));
        var mail = Assert.Single(app.Mail.Sent);
        Assert.Equal(Email, mail.To);
        Assert.DoesNotContain("moi@", mail.Subject + mail.Body);
    }

    [Theory]
    [InlineData("chu\u0000tro")]
    [InlineData("chutro\nx")]
    public async Task A_control_character_in_the_name_is_an_unknown_name(string name)
    {
        var (app, c) = await Start();
        await using var _ = app;
        Assert.Equal(HttpStatusCode.Unauthorized, await Login(app, c, name, "matkhau-123"));
    }

    [Fact]
    public async Task An_email_is_never_another_accounts_username_and_the_other_way_round()
    {
        await using var app = await TestApp.StartAsync();
        var c = app.Unlimited();
        await Register(app, c, "chu@example.com");
        // The first account cannot take as its name an address somebody signed up with.
        Assert.StartsWith("Tên đăng nhập", await Refused(c.PostAsJsonAsync("/api/auth/setup", new { username = "Chu@Example.com", password = "matkhau-123" })));
        await c.PostAsJsonAsync("/api/auth/setup", new { username = "boss@example.com", password = "matkhau-123" }).Ok(HttpStatusCode.NoContent);
        Assert.Equal(HttpStatusCode.NoContent, await Register(app, app.Unlimited(), "Boss@example.com"));
        Assert.Equal("2", await Sql(app, "SELECT count(*) FROM users"));
        Assert.Single(app.Mail.Sent);
    }

    [Fact]
    public async Task Old_unconfirmed_accounts_go_and_no_more_than_200_wait()
    {
        var (app, c) = await Start();
        await using var _ = app;
        const string add = """
            INSERT INTO users ("Email", "Status", "IsAdmin", "CreatedAt", "PasswordHash", "SecurityStamp")
            SELECT 'w' || g || '@gmail.com', CASE WHEN g % 2 = 0 THEN 'pending' ELSE 'unconfirmed' END, false, now(), '', 'x'
            FROM generate_series(1, 200) g
            """;
        await Sql(app, add);
        var lines = new Lines();
        await using var host = app.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(lines)));
        var logged = host.CreateClient();
        foreach (var email in new[] { Email, "hai@example.com" })
            Assert.Equal(HttpStatusCode.NoContent, (await logged.PostAsJsonAsync("/api/auth/register", Form(email))).StatusCode);
        await host.Services.GetRequiredService<MailQueue>().Idle();
        Assert.Equal("201", await Sql(app, "SELECT count(*) FROM users"));
        Assert.Empty(app.Mail.Sent);
        Assert.Single(lines.All, x => x.Contains("200"));

        // The unconfirmed older than a day make room; pending ones stay however old.
        await Sql(app, """UPDATE users SET "CreatedAt" = now() - interval '25 hours' WHERE "Id" <> 1""");
        Assert.Equal(HttpStatusCode.NoContent, await Register(app, c));
        Assert.Equal("102", await Sql(app, "SELECT count(*) FROM users"));
        Assert.Single(app.Mail.Sent);
    }

    [Fact]
    public async Task The_first_account_adds_an_email_with_its_password()
    {
        var (app, _) = await Start();
        await using var __ = app;
        var owner = app.Unlimited();
        Assert.Equal(HttpStatusCode.NoContent, await Login(app, owner, "chutro", "matkhau-123"));
        const string password = "matkhau-123";
        Assert.StartsWith("Mật khẩu", await Refused(owner.PostAsJsonAsync("/api/auth/email", new { email = Email, password = "sai-mat-khau" })));
        Assert.StartsWith("Email", await Refused(owner.PostAsJsonAsync("/api/auth/email", new { email = "x", password })));
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, owner, "email", new { email = " Chu@Example.com", password }));
        var code = app.Mail.Code("chu@example.com");
        Assert.Equal(BadCode, await Refused(owner.PostAsJsonAsync("/api/auth/email/confirm", new { code = Not(code) })));
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, owner, "email/confirm", new { code }));
        Assert.Equal("chu@example.com", (await owner.GetFromJsonAsync<JsonElement>("/api/auth/status")).GetProperty("email").GetString());
        Assert.Equal(BadCode, await Refused(owner.PostAsJsonAsync("/api/auth/email/confirm", new { code })));
        Assert.Equal(HttpStatusCode.NoContent, await Login(app, app.Unlimited(), "chu@example.com", password));
        Assert.Equal(HttpStatusCode.NoContent, await Login(app, app.Unlimited(), "chutro", password));
    }

    [Fact]
    public async Task Another_accounts_address_gets_no_code_and_the_reply_does_not_say_so()
    {
        var (app, c) = await Start();
        await using var _ = app;
        await Active(app, c);
        var owner = app.Unlimited();
        await Login(app, owner, "chutro", "matkhau-123");
        // A code asked for before must not stay usable.
        await Post(app, owner, "email", new { email = "chu@example.com", password = "matkhau-123" });
        var old = app.Mail.Code("chu@example.com");
        await Later(app);
        var mails = app.Mail.Sent.Count;
        Assert.Equal(HttpStatusCode.NoContent, await Post(app, owner, "email", new { email = Email, password = "matkhau-123" }));
        Assert.Equal(mails, app.Mail.Sent.Count);
        Assert.Equal(BadCode, await Refused(owner.PostAsJsonAsync("/api/auth/email/confirm", new { code = old })));
        Assert.Equal("", await Sql(app, """SELECT "Email" FROM users WHERE "Id" = 1"""));
    }

    private sealed class Lines : ILoggerProvider, ILogger
    {
        public readonly ConcurrentQueue<string> All = new();
        public ILogger CreateLogger(string category) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? e, Func<TState, Exception?, string> format) =>
            All.Enqueue(format(state, e) + " " + e);
        public void Dispose() { }
    }

    [Fact]
    public async Task No_log_line_carries_an_address_code_phone_or_password()
    {
        var (app, _) = await Start();
        await using var __ = app;
        var lines = new Lines();
        await using var host = app.WithWebHostBuilder(b => b.ConfigureLogging(l => l.AddProvider(lines)));
        var c = host.CreateClient();
        var queue = host.Services.GetRequiredService<MailQueue>();
        async Task Send(string path, object body) { await c.PostAsJsonAsync("/api/auth/" + path, body); await queue.Idle(); }

        app.Mail.Fails = true; // the SMTP error names the address
        await Send("register", Form());
        app.Mail.Fails = false;
        await Send("resend", new { email = Email });
        var code = app.Mail.Code(Email);
        await Send("confirm", new { email = Email, code, password = Password });
        await Send("login", new { username = Email, password = Password });
        await Send("forgot", new { email = Email });

        Assert.NotEmpty(lines.All);
        Assert.Contains(lines.All, x => x.Contains("SmtpException"));
        foreach (var secret in new[] { Email, code, Phone, Password })
            Assert.DoesNotContain(lines.All, x => x.Contains(secret));
    }
}
