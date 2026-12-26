namespace MoneyFlow.Server.Records;

/// <summary>A field that a change names; its value can be null, which clears the field.</summary>
/// <param name="Value">The value.</param>
internal readonly record struct Named<T>(T Value);

/// <summary>A record to add.</summary>
internal sealed record NewRecord(string OccurredOn, long AmountMinor, string Currency, Direction Direction)
{
    public required Marks Marks { get; init; }

    public string? Note { get; init; }

    public long? StorageId { get; init; }

    public string? Saving { get; init; }

    public long? UnsettledCellId { get; init; }
}

/// <summary>New facts about a record; a field that is null was not named.</summary>
internal sealed record Correction
{
    public string? OccurredOn { get; init; }

    public long? AmountMinor { get; init; }

    public Named<string?>? Note { get; init; }

    public Named<long?>? StorageId { get; init; }

    public Named<string?>? Saving { get; init; }

    public bool NamesPayer => StorageId is not null || Saving is not null;

    /// <summary>Whether nothing but the account can differ after it.</summary>
    public bool NamesAccountAtMost => OccurredOn is null && AmountMinor is null && Note is null && Saving is null;
}

/// <summary>What a person changes on a record: its marks, and sometimes its facts.</summary>
internal sealed record RecordChange(Marks Marks, Correction? Correction);
