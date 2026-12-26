using System.Text.Json;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Storages;

/// <summary>Reads what the account routes are sent.</summary>
internal static class StorageRequests
{
    private const int MaxName = 100;
    private const int MaxOpenings = 10;

    private static readonly TextLength TypedName = new(0, 1000);

    /// <summary>Reads the day of the reader.</summary>
    /// <param name="query">The query.</param>
    /// <returns>The day, or null.</returns>
    /// <exception cref="ApiError">It is no day.</exception>
    public static string? Today(QueryFields query) =>
        query.Only("today").Text("today", DayText.HasShape) is { } today ? DayText.Real(today, "today") : null;

    /// <summary>Reads an account to add.</summary>
    /// <param name="input">The request.</param>
    /// <returns>The account.</returns>
    /// <exception cref="ApiError">A rule is broken.</exception>
    public static NewStorage New(RequestInput input)
    {
        var fields = input.Fields("name", "kind", "openings");
        var typed = fields.Text("name", TypedName);
        var kind = fields.Text("kind");
        var openings = fields.OptionalItems("openings", MaxOpenings)?.Select(ReadOpening).ToList() ?? [];
        if (!StorageKinds.All.Contains(kind))
        {
            throw ApiError.WrongShape();
        }

        var name = Name(typed);
        if (openings.DistinctBy(opening => opening.Currency).Count() != openings.Count)
        {
            throw ApiError.Invalid(Reason.OpeningDuplicate, "Each currency may have one opening amount.");
        }

        return new NewStorage(name, kind, openings);
    }

    /// <summary>Reads a change of an account.</summary>
    /// <param name="input">The request.</param>
    /// <returns>The change.</returns>
    /// <exception cref="ApiError">It changes nothing or breaks a rule.</exception>
    public static StorageChange Change(RequestInput input)
    {
        var fields = input.Fields("name", "archived");
        var typed = fields.OptionalText("name", TypedName);
        var archived = fields.OptionalFlag("archived");
        if (fields.Count == 0)
        {
            throw ApiError.WrongShape();
        }

        return new StorageChange(typed is null ? null : Name(typed), archived);
    }

    private static Opening ReadOpening(JsonElement element)
    {
        var fields = BodyFields.Of(element, "currency", "amountMinor");
        var amount = fields.Number("amountMinor", -Money.MaxAmount, Money.MaxAmount);

        return amount == 0 ? throw ApiError.WrongShape() : new Opening(Money.Currency(fields), amount);
    }

    private static string Name(string typed)
    {
        var name = WebText.Trim(typed);
        var message = $"name must be 1 to {MaxName} characters.";
        if (name.Length == 0)
        {
            throw ApiError.Invalid(Reason.NameBlank, message);
        }

        return name.Length <= MaxName ? name : throw ApiError.OverLimit(Reason.NameTooLong, message, MaxName);
    }
}
