using NhaTro.Data;
using NhaTro.Features;

namespace NhaTro.Tests;

public class ExpenseMonthsTests
{
    private static DateOnly D(string s) => DateOnly.Parse(s);
    private static Expense E(string on, bool repeats = false, string? until = null) =>
        new() { Kind = "rent", Amount = 1, SpentOn = D(on), Repeats = repeats, Until = until is null ? null : D(until) };

    [Theory]
    [InlineData("2026-03-05", false, null, "2026-03-01", true)]
    [InlineData("2026-03-05", false, null, "2026-04-01", false)]
    [InlineData("2026-03-05", true, null, "2026-02-01", false)]
    [InlineData("2026-03-05", true, null, "2027-04-01", true)]
    [InlineData("2026-03-05", true, "2026-04-01", "2026-04-01", true)]
    [InlineData("2026-03-05", true, "2026-04-01", "2026-05-01", false)]
    public void Counts_in_its_month_and_a_repeating_one_until_it_ends(string on, bool repeats, string? until, string month, bool counts)
    {
        var e = E(on, repeats, until);
        Assert.Equal(counts, ExpenseMonths.CountsIn(e, D(month)));
        Assert.Equal(counts, new[] { e }.AsQueryable().Within(D(month), D(month)).Any());
    }

    [Theory]
    [InlineData("2026-01-31", "2026-02-01", "2026-02-28")]
    [InlineData("2026-01-31", "2028-02-01", "2028-02-29")]
    [InlineData("2026-01-31", "2026-03-01", "2026-03-31")]
    public void The_31st_falls_on_the_last_day_of_a_shorter_month(string on, string month, string day) =>
        Assert.Equal(D(day), ExpenseMonths.DateIn(E(on, true), D(month)));
}
