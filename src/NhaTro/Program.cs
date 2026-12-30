using System.IO.Compression;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.EntityFrameworkCore;
using NhaTro.Data;
using NhaTro.Features;

var builder = WebApplication.CreateBuilder(args);

// tunnel.ps1 writes and deletes this file while the web runs
builder.Configuration.AddJsonFile("tunnel.json", optional: true, reloadOnChange: true);
// The Gmail address and App Password that send the codes (see email.mau.json); no file, no mail
builder.Configuration.AddJsonFile(email =>
{
    email.Path = "email.json";
    email.Optional = true;
    email.ReloadOnChange = true;
    // A slip while typing it means no mail until it is mended, not no web. The error can quote the file, so it is not written.
    email.OnLoadException = failed =>
    {
        failed.Ignore = true;
        Console.WriteLine("email.json viết sai nên chưa gửi được mail. Hãy so với email.mau.json.");
    };
});

builder.Services.AddDbContext<AppDb>((sp, o) => o.UseNpgsql(
    sp.GetRequiredService<IConfiguration>().GetConnectionString("Default")
    ?? throw new InvalidOperationException("Thiếu ConnectionStrings:Default. Hãy chạy bằng start.ps1.")));
builder.Services.AddAuth();
// https: visitors through the tunnel, the ones who need it most
builder.Services.AddResponseCompression(o => o.EnableForHttps = true);
builder.Services.Configure<BrotliCompressionProviderOptions>(o => o.Level = CompressionLevel.Optimal);
builder.Services.Configure<GzipCompressionProviderOptions>(o => o.Level = CompressionLevel.Optimal);

// The console holds a conversation then: no SQL log between the questions
var resetPassword = args.Contains("--dat-lai-mat-khau");
if (resetPassword) builder.Logging.SetMinimumLevel(LogLevel.Warning).AddFilter("Microsoft", LogLevel.Warning);

var app = builder.Build();

using (var scope = app.Services.CreateScope())
    await scope.ServiceProvider.GetRequiredService<AppDb>().Database.MigrateAsync();

// Instead of the web: see ResetAdminPassword
if (resetPassword) return await AuthEndpoints.ResetAdminPassword(app.Services);

// Task Scheduler starts it below every other program, so a busy computer left visitors waiting for seconds. It needs little processor time.
if (OperatingSystem.IsWindows() && app.Environment.IsProduction())
    System.Diagnostics.Process.GetCurrentProcess().PriorityClass = System.Diagnostics.ProcessPriorityClass.AboveNormal;

app.UseBrowserGuards();
app.UseApiErrors();
app.UseResponseCompression();
app.UseDefaultFiles();
// The build puts a hash in the names under /assets: such a file never changes, so browsers keep it. Every other name stays the
// same across updates and must be revalidated, or an update could mix old and new files.
app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = c => c.Context.Response.Headers.CacheControl =
        c.Context.Request.Path.StartsWithSegments("/assets") ? "public, max-age=31536000, immutable" : "no-cache",
});
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.UseApiGuards();

// Everything under /api needs sign-in unless an endpoint says AllowAnonymous.
var api = app.MapGroup("/api").RequireAuthorization();
// No call needs more than 1 MB; an endpoint's own limit wins. The Excel upload stops at 2 MB with a message of its own,
// so Kestrel lets a little more through.
((IEndpointConventionBuilder)api).Add(e => e.Metadata.Insert(0, new RequestSizeLimitAttribute(
    (e as RouteEndpointBuilder)?.RoutePattern.RawText?.EndsWith("/invoices/import/preview", StringComparison.Ordinal) == true
        ? 3 * 1024 * 1024 : 1024 * 1024)));
api.MapAuth();
api.MapAdmin();
api.MapBranches();
api.MapRooms();
api.MapTenants();
api.MapSettings();
api.MapFees();
api.MapInvoices();
api.MapReadings();
api.MapPowerBill();
api.MapExpenses();
api.MapCashflow();
api.MapPayments();
api.MapDeposits();
api.MapIncidents();
api.MapExcel();
api.MapStats();
api.MapHistory();

app.Run();
return 0;

public partial class Program;
