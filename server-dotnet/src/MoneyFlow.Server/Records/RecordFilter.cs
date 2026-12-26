namespace MoneyFlow.Server.Records;

/// <summary>A name to look for in any spelling, or none for the records that have no such name.</summary>
/// <param name="Value">The name, or null.</param>
internal readonly record struct WantedName(string? Value);

/// <summary>Which way money went through an account.</summary>
internal enum Flow
{
    Deposit = 0,
    Withdraw = 1,
}

/// <summary>Which records to read; a rule that is null does not count.</summary>
internal sealed record RecordFilter
{
    public string? Period { get; init; }

    /// <summary>The periods that start in this year, as the year totals count them.</summary>
    public long? Year { get; init; }

    /// <summary>A saving also finds the spends that it paid.</summary>
    public WantedName? Category { get; init; }

    public WantedName? Label { get; init; }

    public long? Account { get; init; }

    public Flow? Flow { get; init; }

    public bool? Counted { get; init; }

    public bool? CameBack { get; init; }

    public bool? Planned { get; init; }

    /// <summary>Looked for in the note, in the labels and in the Ukrainian text of a note, label or category.</summary>
    public string? Text { get; init; }

    /// <summary>The categories whose shown name holds the text; the browser knows the shown names.</summary>
    public IReadOnlyList<string> TextCategories { get; init; } = [];
}
