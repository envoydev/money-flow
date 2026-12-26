namespace MoneyFlow.Server.Http;

/// <summary>The query of a request, read as the server before this one read it: `+` is a space, names have a case.</summary>
internal sealed class QueryFields
{
    private readonly Dictionary<string, List<string>> _values;

    private QueryFields(Dictionary<string, List<string>> values) => _values = values;

    /// <summary>All values, for a check that is the same for each.</summary>
    public IEnumerable<string> Values => _values.Values.SelectMany(values => values);

    /// <summary>Splits a query.</summary>
    /// <param name="query">The text after the question mark.</param>
    /// <returns>Its fields.</returns>
    public static QueryFields Parse(string query)
    {
        var values = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var pair in query.Split('&'))
        {
            var split = pair.IndexOf('=', StringComparison.Ordinal);
            if (split < 0 && pair.Length == 0)
            {
                continue;
            }

            var name = Decode(split < 0 ? pair : pair[..split]);
            if (!values.TryGetValue(name, out var list))
            {
                values[name] = list = [];
            }

            list.Add(split < 0 ? string.Empty : Decode(pair[(split + 1)..]));
        }

        return new QueryFields(values);
    }

    /// <summary>Refuses a query with a name that the route does not know.</summary>
    /// <param name="known">The names it knows.</param>
    /// <returns>The same query.</returns>
    /// <exception cref="ApiError">There is another name.</exception>
    public QueryFields Only(params string[] known) =>
        _values.Keys.All(name => known.Contains(name, StringComparer.Ordinal)) ? this : throw ApiError.WrongShape();

    /// <summary>Reads a value that can be missing.</summary>
    /// <param name="name">Its name.</param>
    /// <param name="fits">Its rule; every text fits when it is not given.</param>
    /// <returns>The value, or null when it is missing.</returns>
    /// <exception cref="ApiError">It is there twice or breaks the rule.</exception>
    public string? Text(string name, Func<string, bool>? fits = null)
    {
        if (!_values.TryGetValue(name, out var values))
        {
            return null;
        }

        return values.Count == 1 && (fits is null || fits(values[0])) ? values[0] : throw ApiError.WrongShape();
    }

    /// <summary>Reads a value that must be there.</summary>
    /// <inheritdoc cref="Text" />
    /// <returns>The value.</returns>
    public string RequiredText(string name, Func<string, bool>? fits = null) =>
        Text(name, fits) ?? throw ApiError.WrongShape();

    /// <summary>Reads a value that can be there any number of times.</summary>
    /// <param name="name">Its name.</param>
    /// <param name="fits">The rule of each value.</param>
    /// <param name="max">The most values.</param>
    /// <returns>The values; none when it is missing.</returns>
    /// <exception cref="ApiError">There are too many or one breaks the rule.</exception>
    public IReadOnlyList<string> Texts(string name, Func<string, bool> fits, int max)
    {
        if (!_values.TryGetValue(name, out var values))
        {
            return [];
        }

        return values.Count <= max && values.All(fits) ? values : throw ApiError.WrongShape();
    }

    /// <summary>A text whose escapes are broken stays as it came.</summary>
    private static string Decode(string text)
    {
        var spaced = text.Replace('+', ' ');

        return PercentText.Decode(spaced) ?? spaced;
    }
}
