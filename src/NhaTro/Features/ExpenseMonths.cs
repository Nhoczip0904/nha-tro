using NhaTro.Data;

namespace NhaTro.Features;

/// <summary>Which months an expense counts in. Months are first days, as everywhere.</summary>
public static class ExpenseMonths
{
    public static DateOnly MonthOf(DateOnly d) => new(d.Year, d.Month, 1);

    /// <summary>Those that count in at least one month of from..to (both included).</summary>
    public static IQueryable<Expense> Within(this IQueryable<Expense> q, DateOnly from, DateOnly to)
    {
        var after = to.AddMonths(1);
        return q.Where(e => e.SpentOn < after && (e.Repeats ? e.Until == null || e.Until >= from : e.SpentOn >= from));
    }

    public static bool CountsIn(Expense e, DateOnly month)
    {
        var first = MonthOf(e.SpentOn);
        return month == first || e.Repeats && month > first && (e.Until is null || month <= e.Until);
    }

    /// <summary>Its day in that month; the 29th to 31st fall on the last day of a shorter one.</summary>
    public static DateOnly DateIn(Expense e, DateOnly month) =>
        month.AddDays(Math.Min(e.SpentOn.Day, DateTime.DaysInMonth(month.Year, month.Month)) - 1);
}
