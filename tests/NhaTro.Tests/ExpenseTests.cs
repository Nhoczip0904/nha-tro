using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using NhaTro.Data;

namespace NhaTro.Tests;

/// <summary>Adding, changing and removing the expenses typed in by hand; a repeating one changes from a month on.</summary>
public class ExpenseTests
{
    private const string Url = "/api/expenses";
    private const string Stale = "Dữ liệu đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.";
    private const string Gone = "Không tìm thấy khoản chi này.";

    private static async Task<(TestApp App, HttpClient C)> Start()
    {
        var app = await TestApp.StartAsync(new FixedClock("2026-12-25"));
        return (app, await app.OwnerClientAsync());
    }

    private static object Form(string? kind = "rent", long? amount = 1_000, string? spentOn = "2026-12-05", bool repeats = false,
        string? note = null, int? branchId = 1, string? month = null, uint? version = null) =>
        new { branchId, kind, amount, spentOn, repeats, note, month, version };

    private static Task<JsonElement> Add(HttpClient c, object body) => c.PostAsJsonAsync(Url, body).Ok(HttpStatusCode.Created);
    private static Task<HttpResponseMessage> Put(HttpClient c, int id, object body) => c.PutAsJsonAsync($"{Url}/{id}", body);
    private static Task<HttpResponseMessage> Delete(HttpClient c, int id, string month, uint? version) =>
        c.DeleteAsync($"{Url}/{id}?month={month}" + (version is null ? "" : $"&version={version}"));

    private static int Id(JsonElement e) => e.GetProperty("id").GetInt32();
    private static uint V(JsonElement e) => e.GetProperty("version").GetUInt32();

    private static async Task<int> Branch2(HttpClient c) =>
        Id(await c.PostAsJsonAsync("/api/branches", new { name = "Nhà 2" }).Ok(HttpStatusCode.Created));

    private static async Task<List<Expense>> Rows(TestApp app)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();
        db.OwnerId = 1;
        return await db.Expenses.AsNoTracking().OrderBy(e => e.Id).ToListAsync();
    }

    /// <summary>A row as "branch kind amount spentOn until note".</summary>
    private static string Row(Expense e) =>
        $"{e.BranchId?.ToString() ?? "-"} {e.Kind} {e.Amount} {e.SpentOn:yyyy-MM-dd} " +
        $"{(e.Repeats ? e.Until?.ToString("yyyy-MM") ?? "..." : "once")} {e.Note}".TrimEnd();

    private static async Task<string[]> Table(TestApp app) => (await Rows(app)).Select(Row).ToArray();

    [Fact]
    public async Task Refuses_each_bad_input_and_keeps_the_table_empty()
    {
        var (app, c) = await Start();
        await using var _ = app;
        const string amount = "Số tiền phải từ 1 đến 1.000.000.000 đ.", note = "Ghi chú tối đa 100 ký tự.";
        const string other = "Khoản khác cần có ghi chú.", kind = "Loại khoản chi không hợp lệ.";
        foreach (var (body, error) in new[]
                 {
                     (Form(kind: null), kind), (Form(kind: "power"), kind),
                     (Form(amount: null), amount), (Form(amount: 0), amount), (Form(amount: -1), amount), (Form(amount: 1_000_000_001), amount),
                     (Form(spentOn: null), "Vui lòng chọn ngày chi."),
                     (Form(spentOn: "1999-12-31"), "Ngày chi không được trước năm 2000."),
                     (Form(note: new string('a', 101)), note), (Form(note: "a\0b"), note),
                     (Form(kind: "other"), other), (Form(kind: "other", note: "   "), other),
                 })
        {
            Assert.Equal(error, await c.PostAsJsonAsync(Url, body).ErrorOf(HttpStatusCode.BadRequest));
            Assert.Equal(error, await Put(c, 1, body).ErrorOf(HttpStatusCode.BadRequest));
        }
        foreach (var month in new[] { null, "12/2026" })
        {
            Assert.Contains("Tháng không hợp lệ", await Put(c, 1, Form(month: month, version: 1)).ErrorOf(HttpStatusCode.BadRequest));
            Assert.Contains("Tháng không hợp lệ", await c.DeleteAsync($"{Url}/1?month={month}&version=1").ErrorOf(HttpStatusCode.BadRequest));
        }
        Assert.Equal("Ngày chi không được ở tương lai.", await c.PostAsJsonAsync(Url, Form(spentOn: "2026-12-26")).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Ngày chi không được ở tương lai.",
            await c.PostAsJsonAsync(Url, Form(spentOn: "2026-12-30", repeats: true)).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Chưa đến tháng 01/2027.", await Put(c, 1, Form(month: "2027-01", version: 1)).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Chưa đến tháng 01/2027.", await Delete(c, 1, "2027-01", 1).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Thiếu dữ liệu.", await c.PostAsJsonAsync(Url, (object?)null).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal("Không tìm thấy chi nhánh.", await c.PostAsJsonAsync(Url, Form(branchId: 999)).ErrorOf(HttpStatusCode.NotFound));
        Assert.Equal(Gone, await Put(c, 999, Form(month: "2026-12", version: 1)).ErrorOf(HttpStatusCode.NotFound));
        Assert.Equal(Gone, await Delete(c, 999, "2026-12", 1).ErrorOf(HttpStatusCode.NotFound));
        Assert.Empty(await Rows(app));

        // The limits themselves are fine.
        await Add(c, Form(amount: 1_000_000_000, spentOn: "2000-01-01", note: new string('a', 100)));
        await Add(c, Form(spentOn: "2026-12-25"));
    }

    [Fact]
    public async Task A_one_off_is_added_changed_in_place_moved_and_deleted()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var two = await Branch2(c);
        var added = await Add(c, Form("other", 7_000, note: "  Chổi  "));
        var id = Id(added);
        Assert.Equal($$"""{"id":{{id}},"branchId":1,"kind":"other","amount":7000,"spentOn":"2026-12-05","repeats":false,"until":null,"note":"Chổi","version":{{V(added)}}}""",
            added.GetRawText());
        Assert.Equal(Assert.Single(await Rows(app)).Version, V(added));

        // Moved to another branch and another day, a month before the one on screen.
        var moved = await Put(c, id, Form("water", 8_000, "2026-11-30", note: " ", branchId: two, month: "2026-12", version: V(added)))
            .Ok(HttpStatusCode.OK);
        Assert.Equal([$"{two} water 8000 2026-11-30 once"], await Table(app));
        Assert.Equal((id, Assert.Single(await Rows(app)).Version), (Id(moved), V(moved)));
        Assert.NotEqual(V(added), V(moved));

        // It no longer counts in December; then shared by all branches, and repeating from now on.
        Assert.Equal(Gone, await Put(c, id, Form(month: "2026-12", version: V(moved))).ErrorOf(HttpStatusCode.NotFound));
        var shared = await Put(c, id, Form("wage", 9_000, "2026-11-30", true, branchId: null, month: "2026-11", version: V(moved)))
            .Ok(HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, shared.GetProperty("branchId").ValueKind);
        Assert.Equal(["- wage 9000 2026-11-30 ..."], await Table(app));

        Assert.Equal("Không tìm thấy chi nhánh.", await Put(c, id, Form(branchId: 999, month: "2026-11", version: V(shared))).ErrorOf(HttpStatusCode.NotFound));
        var once = await Put(c, id, Form(month: "2026-11", spentOn: "2026-11-30", version: V(shared))).Ok(HttpStatusCode.OK);
        Assert.Equal(Gone, await Delete(c, id, "2026-12", V(once)).ErrorOf(HttpStatusCode.NotFound));
        await Delete(c, id, "2026-11", V(once)).Ok(HttpStatusCode.NoContent);
        Assert.Empty(await Rows(app));
        Assert.Equal(Gone, await Delete(c, id, "2026-11", V(once)).ErrorOf(HttpStatusCode.NotFound));
    }

    [Fact]
    public async Task A_repeating_one_changed_in_a_later_month_keeps_the_earlier_months()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var two = await Branch2(c);
        var added = await Add(c, Form(spentOn: "2026-01-05", repeats: true));
        var first = Id(added);
        Assert.Equal("Ngày chi phải nằm trong tháng đang sửa.",
            await Put(c, first, Form(spentOn: "2026-01-05", repeats: true, month: "2026-05", version: V(added))).ErrorOf(HttpStatusCode.BadRequest));

        // From May another amount, in the other branch.
        var may = await Put(c, first, Form("rent", 2_000, "2026-05-10", true, branchId: two, month: "2026-05", version: V(added)))
            .Ok(HttpStatusCode.OK);
        Assert.NotEqual(first, Id(may));
        Assert.Equal(["1 rent 1000 2026-01-05 2026-04", $"{two} rent 2000 2026-05-10 ..."], await Table(app));
        Assert.Equal((await Rows(app))[1].Version, V(may));

        // A change from March replaces May as well, and goes on as far as the last one did.
        var old = (await Rows(app))[0].Version;
        var march = await Put(c, first, Form("water", 3_000, "2026-03-31", true, month: "2026-03", version: old)).Ok(HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, march.GetProperty("until").ValueKind);
        Assert.Equal(["1 rent 1000 2026-01-05 2026-02", "1 water 3000 2026-03-31 ..."], await Table(app));
    }

    /// <summary>200.000 a month from January, 250.000 from May. Returns both rows as they are now.</summary>
    private static async Task<(Expense Jan, Expense May)> SplitInMay(TestApp app, HttpClient c, bool repeats = true)
    {
        var added = await Add(c, Form(amount: 200_000, spentOn: "2026-01-05", repeats: true));
        await Put(c, Id(added), Form(amount: 250_000, spentOn: "2026-05-05", repeats: repeats, month: "2026-05", version: V(added)))
            .Ok(HttpStatusCode.OK);
        var rows = await Rows(app);
        return (rows[0], rows[1]);
    }

    [Theory]
    [InlineData("2026-03", "1 rent 200000 2026-01-05 2026-02")]
    [InlineData("2026-01", null)]
    public async Task Removing_after_a_split_reaches_every_later_month(string month, string? left)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (jan, _) = await SplitInMay(app, c);
        await Delete(c, jan.Id, month, jan.Version).Ok(HttpStatusCode.NoContent);
        Assert.Equal(left is null ? [] : [left], await Table(app));
    }

    [Theory]
    [InlineData("2026-03", "1 rent 200000 2026-01-05 2026-02", "1 rent 300000 2026-03-05 ...")]
    [InlineData("2026-01", null, "1 rent 300000 2026-01-05 ...")]
    public async Task Changing_after_a_split_reaches_every_later_month(string month, string? kept, string changed)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (jan, _) = await SplitInMay(app, c);
        await Put(c, jan.Id, Form(amount: 300_000, spentOn: month + "-05", repeats: true, month: month, version: jan.Version))
            .Ok(HttpStatusCode.OK);
        Assert.Equal(kept is null ? [changed] : [kept, changed], await Table(app));
    }

    [Theory]
    [InlineData("2026-03")]
    [InlineData("2026-01")]
    public async Task The_changed_row_goes_on_until_where_the_last_one_ended(string month)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (jan, may) = await SplitInMay(app, c);
        await Delete(c, may.Id, "2026-09", may.Version).Ok(HttpStatusCode.NoContent); // ends in August
        var saved = await Put(c, jan.Id, Form(spentOn: month + "-05", repeats: true, month: month, version: jan.Version))
            .Ok(HttpStatusCode.OK);
        Assert.Equal("2026-08-01", saved.GetProperty("until").GetString());
        Assert.Equal($"1 rent 1000 {month}-05 2026-08", (await Table(app))[^1]);
    }

    [Fact]
    public async Task A_last_row_that_is_a_one_off_ends_the_changed_one_in_its_month()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (jan, _) = await SplitInMay(app, c, repeats: false);
        await Put(c, jan.Id, Form(spentOn: "2026-03-05", repeats: true, month: "2026-03", version: jan.Version)).Ok(HttpStatusCode.OK);
        Assert.Equal(["1 rent 200000 2026-01-05 2026-02", "1 rent 1000 2026-03-05 2026-05"], await Table(app));
    }

    [Fact]
    public async Task A_last_one_off_made_repeating_goes_on()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (_, may) = await SplitInMay(app, c, repeats: false);
        await Put(c, may.Id, Form(spentOn: "2026-05-05", repeats: true, month: "2026-05", version: may.Version)).Ok(HttpStatusCode.OK);
        Assert.Equal("1 rent 1000 2026-05-05 ...", (await Table(app))[^1]);
    }

    [Theory]
    [InlineData(true, "2026-04-30")]
    [InlineData(true, "2026-06-01")]
    [InlineData(false, "2026-04-30")]
    public async Task A_row_after_a_split_cannot_leave_its_month(bool repeats, string spentOn)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (_, may) = await SplitInMay(app, c, repeats);
        var before = await Table(app);
        Assert.Equal("Ngày chi phải nằm trong tháng đang sửa.",
            await Put(c, may.Id, Form(spentOn: spentOn, repeats: repeats, month: "2026-05", version: may.Version))
                .ErrorOf(HttpStatusCode.BadRequest));
        Assert.Equal(before, await Table(app));
    }

    [Theory]
    [InlineData("2026-11-30")] // edited in a later month than its first: a new row
    [InlineData("2026-12-05")] // edited in its first month: in place
    public async Task A_repeating_one_can_have_a_day_still_ahead_in_the_month_on_screen(string start)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form(spentOn: start, repeats: true));
        var id = Id(added);
        const string future = "Ngày chi không được ở tương lai.";
        Assert.Equal(future, await Put(c, id, Form(spentOn: "2027-01-30", repeats: true, month: "2026-12", version: V(added)))
            .ErrorOf(HttpStatusCode.BadRequest));
        await Put(c, id, Form(spentOn: "2026-12-30", repeats: true, month: "2026-12", version: V(added))).Ok(HttpStatusCode.OK);
    }

    [Theory]
    [InlineData("2026-11-28")] // a later month than its first: a new one-off
    [InlineData("2026-12-05")] // its first month: in place
    public async Task A_one_off_made_from_a_repeating_one_keeps_its_day_ahead(string start)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form(spentOn: start, repeats: true));
        var once = await Put(c, Id(added), Form(spentOn: "2026-12-28", month: "2026-12", version: V(added))).Ok(HttpStatusCode.OK);
        var again = await Put(c, Id(once), Form(amount: 2_000, spentOn: "2026-12-28", month: "2026-12", version: V(once))).Ok(HttpStatusCode.OK);
        Assert.Equal("1 rent 2000 2026-12-28 once", (await Table(app))[^1]);
        Assert.Equal("Ngày chi không được ở tương lai.",
            await Put(c, Id(again), Form(spentOn: "2026-12-29", month: "2026-12", version: V(again))).ErrorOf(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task A_one_off_cannot_be_moved_to_a_day_ahead()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form());
        foreach (var repeats in new[] { false, true })
            Assert.Equal("Ngày chi không được ở tương lai.",
                await Put(c, Id(added), Form(spentOn: "2026-12-30", repeats: repeats, month: "2026-12", version: V(added)))
                    .ErrorOf(HttpStatusCode.BadRequest));
    }

    [Fact]
    public async Task Turning_repeating_off_in_a_later_month_leaves_a_one_off_with_nothing_after_it()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form(spentOn: "2026-01-05", repeats: true));
        var june = await Put(c, Id(added), Form(amount: 2_000, spentOn: "2026-06-07", month: "2026-06", version: V(added))).Ok(HttpStatusCode.OK);
        Assert.Equal(JsonValueKind.Null, june.GetProperty("until").ValueKind);
        Assert.Equal(["1 rent 1000 2026-01-05 2026-05", "1 rent 2000 2026-06-07 once"], await Table(app));
    }

    [Fact]
    public async Task In_its_first_month_an_ended_one_cannot_start_after_it_ends()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form(spentOn: "2026-01-05", repeats: true));
        var id = Id(added);
        await Delete(c, id, "2026-04", V(added)).Ok(HttpStatusCode.NoContent); // ends in March
        var v = (await Rows(app))[0].Version;

        Assert.Equal("Khoản này đã dừng sau tháng 03/2026 nên ngày chi không được sau tháng đó.",
            await Put(c, id, Form(spentOn: "2026-04-01", repeats: true, month: "2026-01", version: v)).ErrorOf(HttpStatusCode.BadRequest));
        var kept = await Put(c, id, Form(amount: 2_000, spentOn: "2026-03-31", repeats: true, month: "2026-01", version: v)).Ok(HttpStatusCode.OK);
        Assert.Equal(["1 rent 2000 2026-03-31 2026-03"], await Table(app));
        // Not repeating any more: the end goes, and any day up to today is fine.
        await Put(c, id, Form(spentOn: "2026-07-01", month: "2026-03", version: V(kept))).Ok(HttpStatusCode.OK);
        Assert.Equal(["1 rent 1000 2026-07-01 once"], await Table(app));
    }

    [Fact]
    public async Task Deleting_takes_the_row_in_its_first_month_and_ends_it_in_a_later_one()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var first = await Add(c, Form(spentOn: "2026-01-05", repeats: true));
        await Delete(c, Id(first), "2026-01", V(first)).Ok(HttpStatusCode.NoContent);
        Assert.Empty(await Rows(app));

        var added = await Add(c, Form(spentOn: "2026-01-05", repeats: true));
        var id = Id(added);
        await Delete(c, id, "2026-06", V(added)).Ok(HttpStatusCode.NoContent);
        Assert.Equal(["1 rent 1000 2026-01-05 2026-05"], await Table(app));
        var v = (await Rows(app))[0].Version;

        // A screen from before sees it as changed; a current one finds nothing in June.
        Assert.Equal(Stale, await Delete(c, id, "2026-06", V(added)).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(Stale, await Put(c, id, Form(spentOn: "2026-06-05", month: "2026-06", version: V(added))).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal(Gone, await Delete(c, id, "2026-06", v).ErrorOf(HttpStatusCode.NotFound));
        Assert.Equal(Gone, await Put(c, id, Form(spentOn: "2026-06-05", month: "2026-06", version: v)).ErrorOf(HttpStatusCode.NotFound));
        Assert.Equal(Gone, await Delete(c, id, "2025-12", v).ErrorOf(HttpStatusCode.NotFound));
        // Its last month still ends it one earlier.
        await Delete(c, id, "2026-05", v).Ok(HttpStatusCode.NoContent);
        Assert.Equal(["1 rent 1000 2026-01-05 2026-04"], await Table(app));
    }

    [Fact]
    public async Task A_missing_or_old_version_changes_nothing()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form(spentOn: "2026-01-05", repeats: true));
        var id = Id(added);
        var now = V(await Put(c, id, Form(amount: 2_000, spentOn: "2026-01-05", repeats: true, month: "2026-01", version: V(added))).Ok(HttpStatusCode.OK));
        foreach (var month in new[] { "2026-01", "2026-02" })
        {
            var body = Form(spentOn: month + "-05", repeats: true, month: month);
            Assert.Equal("Trang đang dùng bản cũ. Hãy tải lại trang.", await Put(c, id, body).ErrorOf(HttpStatusCode.BadRequest));
            Assert.Equal("Trang đang dùng bản cũ. Hãy tải lại trang.", await Delete(c, id, month, null).ErrorOf(HttpStatusCode.BadRequest));
            var old = await Put(c, id, Form(spentOn: month + "-05", month: month, version: V(added))).Ok(HttpStatusCode.Conflict);
            Assert.Equal((Stale, "stale"), (old.GetProperty("error").GetString(), old.GetProperty("code").GetString()));
            Assert.Equal(Stale, await Delete(c, id, month, V(added)).ErrorOf(HttpStatusCode.Conflict));
        }
        Assert.Equal(["1 rent 2000 2026-01-05 ..."], await Table(app));
        Assert.Equal(now, (await Rows(app))[0].Version);
    }

    /// <summary>Holds the row locked until both calls wait to write it, so both have read the same version.</summary>
    private static Task<HttpStatusCode[]> Together(TestApp app, int id, params Func<Task<HttpResponseMessage>>[] calls) =>
        Held(app, $"SELECT 1 FROM expenses WHERE \"Id\" = {id} FOR UPDATE", calls);

    /// <summary>Runs the calls while another transaction holds what sql takes, and commits it once they all wait.</summary>
    private static async Task<HttpStatusCode[]> Held(TestApp app, string sql, params Func<Task<HttpResponseMessage>>[] calls)
    {
        await using var holder = new NpgsqlConnection(app.ConnectionString);
        await holder.OpenAsync();
        await using var tx = await holder.BeginTransactionAsync();
        await new NpgsqlCommand(sql, holder, tx).ExecuteNonQueryAsync();
        var running = calls.Select(call => call()).ToArray();

        await using var watcher = new NpgsqlConnection(app.ConnectionString);
        await watcher.OpenAsync();
        await using var waiting = new NpgsqlCommand(
            "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'", watcher);
        for (var i = 0; i < 200 && running.Any(r => !r.IsCompleted) && (long)(await waiting.ExecuteScalarAsync())! < calls.Length; i++)
            await Task.Delay(50);
        await tx.CommitAsync();
        return (await Task.WhenAll(running)).Select(r => r.StatusCode).Order().ToArray();
    }

    [Fact]
    public async Task Of_two_changes_from_a_later_month_at_once_one_wins_and_adds_one_row()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form(spentOn: "2026-01-05", repeats: true));
        var (id, v) = (Id(added), V(added));
        Task<HttpResponseMessage> Edit() => Put(c, id, Form(amount: 2_000, spentOn: "2026-03-05", repeats: true, month: "2026-03", version: v));

        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], await Together(app, id, Edit, Edit));
        Assert.Equal(["1 rent 1000 2026-01-05 2026-02", "1 rent 2000 2026-03-05 ..."], await Table(app));
    }

    [Fact]
    public async Task A_change_and_a_removal_from_a_later_month_at_once_do_not_both_happen()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form(spentOn: "2026-01-05", repeats: true));
        var (id, v) = (Id(added), V(added));

        var codes = await Together(app, id,
            () => Put(c, id, Form(amount: 2_000, spentOn: "2026-03-05", repeats: true, month: "2026-03", version: v)),
            () => Delete(c, id, "2026-03", v));
        Assert.Contains(HttpStatusCode.Conflict, codes);
        Assert.Single(codes, x => x is HttpStatusCode.OK or HttpStatusCode.NoContent);
        Assert.Equal("1 rent 1000 2026-01-05 2026-02", (await Table(app))[0]);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_later_row_changed_meanwhile_makes_the_call_stale(bool remove)
    {
        var (app, c) = await Start();
        await using var _ = app;
        var (jan, may) = await SplitInMay(app, c);
        var before = await Table(app);
        // Another save of May's row that is not committed yet when this call reads it.
        var codes = await Held(app, $"UPDATE expenses SET \"Amount\" = \"Amount\" WHERE \"Id\" = {may.Id}", () => remove
            ? Delete(c, jan.Id, "2026-03", jan.Version)
            : Put(c, jan.Id, Form(spentOn: "2026-03-05", repeats: true, month: "2026-03", version: jan.Version)));
        Assert.Equal([HttpStatusCode.Conflict], codes);
        Assert.Equal(before, await Table(app));
    }

    [Fact]
    public async Task A_change_and_a_removal_of_a_one_off_at_once_do_not_both_happen()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form());
        var (id, v) = (Id(added), V(added));

        var codes = await Together(app, id,
            () => Put(c, id, Form(amount: 2_000, month: "2026-12", version: v)),
            () => Delete(c, id, "2026-12", v));
        Assert.Contains(HttpStatusCode.Conflict, codes);
        Assert.Single(codes, x => x is HttpStatusCode.OK or HttpStatusCode.NoContent);
        Assert.Equal(codes.Contains(HttpStatusCode.OK) ? ["1 rent 2000 2026-12-05 once"] : [], await Table(app));
    }

    [Fact]
    public async Task Of_two_saves_that_change_nothing_at_once_one_is_still_stale()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form());
        var (id, v) = (Id(added), V(added));
        Task<HttpResponseMessage> Same() => Put(c, id, Form(month: "2026-12", version: v));

        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], await Together(app, id, Same, Same));
    }

    [Fact]
    public async Task One_on_the_31st_changes_and_ends_around_a_short_month()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var added = await Add(c, Form(spentOn: "2026-01-31", repeats: true));
        var feb = await Put(c, Id(added), Form(amount: 2_000, spentOn: "2026-02-28", repeats: true, month: "2026-02", version: V(added)))
            .Ok(HttpStatusCode.OK);
        Assert.Equal(["1 rent 1000 2026-01-31 2026-01", "1 rent 2000 2026-02-28 ..."], await Table(app));
        await Delete(c, Id(feb), "2026-04", V(feb)).Ok(HttpStatusCode.NoContent);

        var march = await Add(c, Form(spentOn: "2026-03-31", repeats: true));
        await Delete(c, Id(march), "2026-04", V(march)).Ok(HttpStatusCode.NoContent);
        Assert.Equal(["1 rent 1000 2026-01-31 2026-01", "1 rent 2000 2026-02-28 2026-03", "1 rent 1000 2026-03-31 2026-03"], await Table(app));
    }

    [Fact]
    public async Task The_same_new_expense_sent_twice_is_kept_once()
    {
        var (app, c) = await Start();
        await using var _ = app;
        var batchId = Guid.NewGuid();
        object New(long amount = 1_000, Guid? id = null) =>
            new { branchId = 1, kind = "rent", amount, spentOn = "2026-12-05", repeats = true, note = " Hợp đồng ", batchId = id ?? batchId };
        var first = await Add(c, New());
        Assert.Equal(first.GetRawText(), (await c.PostAsJsonAsync(Url, New()).Ok(HttpStatusCode.OK)).GetRawText());
        Assert.Equal("Khoản chi này đã lưu rồi, với nội dung khác. Hãy tải lại trang rồi sửa.",
            await c.PostAsJsonAsync(Url, New(2_000)).ErrorOf(HttpStatusCode.Conflict));
        Assert.Equal("Mã khoản chi không hợp lệ.", await c.PostAsJsonAsync(Url, New(id: Guid.Empty)).ErrorOf(HttpStatusCode.BadRequest));
        Assert.Single(await Rows(app));

        var twin = Guid.NewGuid();
        var both = await Task.WhenAll(c.PostAsJsonAsync(Url, New(id: twin)), c.PostAsJsonAsync(Url, New(id: twin)));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Created], both.Select(r => r.StatusCode).Order());
        Assert.Equal(2, (await Rows(app)).Count);
    }
}
