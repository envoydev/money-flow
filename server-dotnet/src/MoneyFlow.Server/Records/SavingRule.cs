using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Names;
using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Records;

/// <summary>What a record is once it is written, as far as the saving that paid it goes.</summary>
/// <param name="Direction">What its money does.</param>
/// <param name="StorageId">Its account.</param>
/// <param name="Category">Its category.</param>
/// <param name="Saving">The name of the saving, in any case.</param>
internal sealed record PaidRecord(Direction Direction, long? StorageId, string? Category, string? Saving);

/// <summary>A saving can pay a spend that names no account and is in no other saving.</summary>
internal static class SavingRule
{
    private static readonly TextLength TypedName = new(0, NameText.MaxLength);

    /// <summary>Reads the text that a request sends as the saving.</summary>
    /// <param name="fields">The body.</param>
    /// <returns>The text, or null when none is named.</returns>
    /// <exception cref="ApiError">It is no text or too long.</exception>
    public static string? Typed(BodyFields fields) => fields.NullableText("saving", TypedName);

    /// <summary>Checks the name of a saving.</summary>
    /// <param name="typed">The text, or null for none.</param>
    /// <returns>The name, or null.</returns>
    /// <exception cref="ApiError">The name breaks a rule.</exception>
    public static string? Name(string? typed) => typed is null ? null : NameText.Category(typed);

    /// <summary>Writes SQL for the id of a user's saving by its name; NULL when there is none.</summary>
    /// <param name="user">The parameter with the user.</param>
    /// <param name="name">The parameter with the name.</param>
    /// <returns>The query in brackets.</returns>
    public static string IdSql(string user, string name) => $"""
        (SELECT c.id FROM categories AS c
                    WHERE c.user_id = {user} AND c.kind = 'savings' AND lower(c.name) = lower({name}::text))
        """;

    /// <summary>Tells why the saving cannot pay the record.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="paid">The record.</param>
    /// <returns>The reason, or null when it can or when none is named.</returns>
    public static async Task<Reason?> RefusalAsync(ISqlSession session, long userId, PaidRecord paid)
    {
        if (paid.Saving is null)
        {
            return null;
        }

        if (paid.Direction != Direction.Spend || paid.StorageId is not null)
        {
            return Reason.SavingNeedsSpend;
        }

        var found = await session.QueryAsync(
            $"SELECT {IdSql("$1", "$2")} AS id, category_kind($3) AS kind",
            row => (Id: row.NumberOrNull("id"), Kind: CategoryKinds.Parse(row.TextOrNull("kind"))),
            userId,
            paid.Saving,
            paid.Category
        );
        var (id, kind) = found[0];
        if (kind == CategoryKind.Savings && WebText.Lower(paid.Category ?? "") != WebText.Lower(paid.Saving))
        {
            return Reason.SavingNeedsSpend;
        }

        return id is null ? Reason.SavingUnknown : null;
    }

    /// <summary>Makes the answer for a refusal.</summary>
    /// <param name="why">The reason.</param>
    /// <returns>The error.</returns>
    public static ApiError Refused(Reason why) =>
        ApiError.Invalid(
            why,
            why == Reason.SavingUnknown
                ? "Unknown saving."
                : "Only a spend with no account and in no other saving can be paid from a saving."
        );
}
