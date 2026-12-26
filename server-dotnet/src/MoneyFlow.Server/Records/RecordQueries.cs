using System.Globalization;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Names;

namespace MoneyFlow.Server.Records;

/// <summary>Which page of which records a request asks for.</summary>
/// <param name="Filter">Which records.</param>
/// <param name="After">The end of the page before; null for the first page.</param>
/// <param name="Limit">The most records of the page.</param>
internal sealed record ListQuery(RecordFilter Filter, RecordPosition? After, int Limit);

/// <summary>Reads the queries of the record routes.</summary>
internal static class RecordQueries
{
    private const int DefaultLimit = 50;
    private const int MaxLimit = 100;
    private const int MaxLimitDigits = 3;
    private const int MaxCursorLength = 200;
    private const int MaxTextCategories = 50;
    private const int FirstYearWithFourDigits = 1000;

    private static readonly TextLength Name = new(1, NameText.MaxLength);
    private static readonly TextLength Search = new(1, RecordRequests.MaxNote);

    private static readonly string[] FilterNames =
    [
        "period",
        "year",
        "category",
        "label",
        "account",
        "flow",
        "counted",
        "cameBack",
        "planned",
        "q",
        "qc",
    ];

    private static readonly string[] ListNames = [.. FilterNames, "limit", "cursor"];

    /// <summary>Reads the query of the list.</summary>
    /// <param name="query">The query.</param>
    /// <returns>The page to read.</returns>
    /// <exception cref="ApiError">A rule is broken.</exception>
    public static ListQuery List(QueryFields query)
    {
        query.Only(ListNames);
        var limit = query.Text("limit", IsLimit);
        var cursor = query.Text("cursor", IsCursor);
        var filter = Read(query);
        var size = Limit(limit);
        var after = cursor is null ? null : RecordCursor.Decode(cursor);

        return new ListQuery(Checked(filter), after, size);
    }

    /// <summary>Reads the query of the sums, which takes no page.</summary>
    /// <param name="query">The query.</param>
    /// <returns>Which records.</returns>
    /// <exception cref="ApiError">A rule is broken.</exception>
    public static RecordFilter Filter(QueryFields query) => Checked(Read(query.Only(FilterNames)));

    private static RecordFilter Read(QueryFields query) =>
        new()
        {
            Period = query.Text("period", DayText.HasShape),
            Year = query.Text("year", IsYear) is { } year ? long.Parse(year, CultureInfo.InvariantCulture) : null,
            Category = Wanted(query.Text("category", Name.Fits)),
            Label = Wanted(query.Text("label", Name.Fits)),
            Account = query.Text("account", RowId.Fits) is { } id ? long.Parse(id, CultureInfo.InvariantCulture) : null,
            Flow = query.Text("flow", text => text is "deposit" or "withdraw") switch
            {
                "deposit" => Flow.Deposit,
                "withdraw" => Flow.Withdraw,
                _ => null,
            },
            Counted = YesNo(query, "counted"),
            CameBack = YesNo(query, "cameBack"),
            Planned = YesNo(query, "planned"),
            Text = query.Text("q", Search.Fits),
            TextCategories = query.Texts("qc", Name.Fits, MaxTextCategories),
        };

    /// <summary>The day is checked after the shape of every value, so a wrong shape is told first.</summary>
    private static RecordFilter Checked(RecordFilter filter)
    {
        if (filter.Period is not null)
        {
            DayText.Real(filter.Period, "period");
        }

        return filter;
    }

    private static WantedName? Wanted(string? name) =>
        name is null ? null : new WantedName(name == NameText.None ? null : name);

    private static bool? YesNo(QueryFields query, string name) =>
        query.Text(name, text => text is "yes" or "no") is { } flag ? flag == "yes" : null;

    private static bool IsYear(string text) =>
        int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var year)
        && text.Length == 4
        && year >= FirstYearWithFourDigits;

    private static bool IsLimit(string text) => text.Length is > 0 and <= MaxLimitDigits && text.All(char.IsAsciiDigit);

    private static bool IsCursor(string text) =>
        text.Length is > 0 and <= MaxCursorLength && text.All(c => char.IsAsciiLetterOrDigit(c) || c is '_' or '-');

    private static int Limit(string? text)
    {
        var limit = text is null ? DefaultLimit : int.Parse(text, CultureInfo.InvariantCulture);

        return limit is >= 1 and <= MaxLimit
            ? limit
            : throw ApiError.OverLimit(Reason.LimitRange, $"limit must be between 1 and {MaxLimit}.", MaxLimit);
    }
}
