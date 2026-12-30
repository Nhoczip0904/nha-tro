using System.Net;
using System.Net.Mail;
using System.Text;
using System.Threading.Channels;

namespace NhaTro.Features;

/// <summary>The one way mail leaves the app: tests put a fake here.</summary>
public interface IMailer
{
    bool CanMail { get; }
    /// <summary>A plain-text mail; throws when it could not be handed over.</summary>
    Task SendAsync(string to, string subject, string body, CancellationToken ct);
}

/// <summary>Gmail with an App Password, read from email.json at every send so editing it needs no restart.</summary>
public sealed class SmtpMailer(IConfiguration config) : IMailer
{
    private string? From => config["Email:From"]?.Trim();
    private string? Password => config["Email:AppPassword"]?.Replace(" ", ""); // Google shows it in four groups

    public bool CanMail => !string.IsNullOrEmpty(From) && !string.IsNullOrEmpty(Password);

    public async Task SendAsync(string to, string subject, string body, CancellationToken ct)
    {
        using var mail = new MailMessage(new MailAddress(From!, "Quản lý nhà trọ", Encoding.UTF8), new MailAddress(to))
        { Subject = subject, Body = body, SubjectEncoding = Encoding.UTF8, BodyEncoding = Encoding.UTF8, IsBodyHtml = false };
        using var smtp = new SmtpClient("smtp.gmail.com", 587) { EnableSsl = true, Credentials = new NetworkCredential(From, Password) };
        await smtp.SendMailAsync(mail, ct);
    }
}

/// <summary>Work done after the answer has gone, so an answer never shows by its timing whether an address has an account.
/// One reader, one job at a time: the mail limits and the cap on waiting accounts need no locks.</summary>
public sealed class MailQueue(IServiceScopeFactory scopes, ILogger<MailQueue> log) : BackgroundService
{
    private readonly Channel<Func<IServiceProvider, CancellationToken, Task>> _jobs =
        Channel.CreateBounded<Func<IServiceProvider, CancellationToken, Task>>(200);

    public void Post(Func<IServiceProvider, CancellationToken, Task> job)
    {
        if (!_jobs.Writer.TryWrite(job)) log.LogWarning("Hàng chờ gửi mail đã đầy, bỏ qua một yêu cầu.");
    }

    private readonly Dictionary<int, DateTime> _warned = [];

    /// <summary>For a warning said once a day. Only the queue's own jobs ask.</summary>
    public bool FirstTimeToday(int total)
    {
        if (_warned.TryGetValue(total, out var at) && at > DateTime.UtcNow.AddDays(-1)) return false;
        _warned[total] = DateTime.UtcNow;
        return true;
    }

    /// <summary>Done once everything posted before has run.</summary>
    public async Task Idle()
    {
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        await _jobs.Writer.WriteAsync((_, _) => { done.SetResult(); return Task.CompletedTask; });
        await done.Task;
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        await foreach (var job in _jobs.Reader.ReadAllAsync(stop))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await job(scope.ServiceProvider, stop);
            }
            // The kind only: the message of a mail or database error can carry an address.
            catch (Exception e) when (!stop.IsCancellationRequested) { log.LogError("Việc gửi mail thất bại: {Error}", e.GetType().Name); }
        }
    }
}
