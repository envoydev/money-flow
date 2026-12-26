using MoneyFlow.Server.Http;
using MoneyFlow.Server.Periods;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Names;

/// <summary>The rules for the name of a category or a label that a person types.</summary>
internal static class NameText
{
    public const int MaxLength = 60;

    /// <summary>The list filter's word for 'no category' and 'no label'; never a category name.</summary>
    public const string None = "-";

    /// <summary>Reads the name of a category.</summary>
    /// <param name="value">The typed text.</param>
    /// <param name="max">The limit, shorter when the caller adds a prefix.</param>
    /// <returns>The name with no outer white space.</returns>
    /// <exception cref="ApiError">It is blank, too long or kept.</exception>
    public static string Category(string value, int max = MaxLength)
    {
        var name = Name("A category", value, max);

        return name != None
            ? name
            : throw ApiError.Invalid(Reason.CategoryReserved, $"'{None}' is kept for records with no category.");
    }

    /// <summary>Reads the name of a label.</summary>
    /// <param name="value">The typed text.</param>
    /// <returns>The name with no outer white space.</returns>
    /// <exception cref="ApiError">It is blank, too long or a flag of the sheets.</exception>
    public static string Label(string value)
    {
        var name = Name("A label", value, MaxLength);

        return !CategoryKinds.IsFlag(name)
            ? name
            : throw ApiError.Invalid(Reason.LabelReserved, $"'{name}' is kept for the sheets' own flags.");
    }

    /// <summary>Reads the Ukrainian text of a name.</summary>
    /// <param name="value">The typed text.</param>
    /// <returns>The text, or null for none: a blank text is none.</returns>
    /// <exception cref="ApiError">It is too long.</exception>
    public static string? Ukrainian(string? value)
    {
        var text = WebText.Trim(value ?? string.Empty);
        if (text.Length > MaxLength)
        {
            throw TooLong("A Ukrainian name", MaxLength);
        }

        return text.Length == 0 ? null : text;
    }

    private static string Name(string what, string value, int max)
    {
        var name = WebText.Trim(value);
        if (name.Length == 0)
        {
            throw ApiError.Invalid(Reason.NameBlank, $"{what} must not be blank.");
        }

        return name.Length <= max ? name : throw TooLong(what, max);
    }

    private static ApiError TooLong(string what, int max) =>
        ApiError.OverLimit(Reason.NameTooLong, $"{what} must be at most {max} characters.", max);
}
