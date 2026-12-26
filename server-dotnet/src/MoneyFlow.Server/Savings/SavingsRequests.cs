using MoneyFlow.Server.Http;
using MoneyFlow.Server.Names;
using MoneyFlow.Server.Periods;

namespace MoneyFlow.Server.Savings;

/// <summary>Reads what the savings routes are sent.</summary>
internal static class SavingsRequests
{
    private static readonly TextLength TypedName = new(0, 200);
    private static readonly int MaxName = NameText.MaxLength - CategoryKinds.SavingsPrefix.Length;

    /// <summary>Reads a saving to add.</summary>
    /// <param name="input">The request.</param>
    /// <returns>The stored name, which says that it is a saving, and the Ukrainian one.</returns>
    /// <exception cref="ApiError">A rule is broken.</exception>
    public static (string Name, string? Ukrainian) New(RequestInput input)
    {
        var fields = input.Fields("name", "nameUk");
        var typed = fields.Text("name", TypedName);
        var ukrainian = fields.NullableText("nameUk", TypedName);

        return ($"{CategoryKinds.SavingsPrefix}{NameText.Category(typed, MaxName)}", NameText.Ukrainian(ukrainian));
    }

    /// <summary>Reads a goal.</summary>
    /// <param name="input">The request.</param>
    /// <returns>Which goal, and what to save.</returns>
    /// <exception cref="ApiError">A rule is broken.</exception>
    public static (GoalKey Key, Goal Goal) Goal(RequestInput input)
    {
        var fields = input.Fields("category", "currency", "targetMinor", "dueOn");
        var key = new GoalKey(fields.Text("category", TypedName), Money.Currency(fields));
        var target = fields.Number("targetMinor", 1, Money.MaxAmount);
        var day = fields.NullableText("dueOn");
        if (!fields.Has("dueOn") || (day is not null && !DayText.HasShape(day)))
        {
            throw ApiError.WrongShape();
        }

        return (key, new Goal(target, day is null ? null : DayText.Real(day, "dueOn")));
    }

    /// <summary>Reads which goal to remove.</summary>
    /// <param name="query">The query.</param>
    /// <returns>The goal.</returns>
    /// <exception cref="ApiError">A value is missing or has another shape.</exception>
    public static GoalKey Key(QueryFields query)
    {
        var known = query.Only("category", "currency");

        return new GoalKey(
            known.RequiredText("category", TypedName.Fits),
            known.RequiredText("currency", Money.IsCurrency)
        );
    }
}
