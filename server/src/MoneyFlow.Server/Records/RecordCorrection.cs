using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Records;

/// <summary>The statement that writes new facts about a record, one part for each field that was named.</summary>
internal sealed class RecordCorrection
{
    private readonly List<object?> _values;
    private readonly List<string> _sets = [];

    private RecordCorrection(long id, long userId) => _values = [id, userId];

    /// <summary>Writes the new facts; the account or the saving also says who named the account.</summary>
    /// <param name="session">The transaction.</param>
    /// <param name="userId">The user.</param>
    /// <param name="row">The record as it is.</param>
    /// <param name="correction">The new facts.</param>
    /// <returns>A task.</returns>
    public static async Task WriteAsync(ISqlSession session, long userId, LockedRecord row, Correction correction)
    {
        var update = new RecordCorrection(row.Id, userId);
        update.SetFacts(correction);
        update.SetPayer(row, correction);
        update.SetDay(correction.OccurredOn);
        if (update._sets.Count == 0)
        {
            return;
        }

        await session.ExecuteAsync(
            $"UPDATE records SET {string.Join(", ", update._sets)} WHERE id = $1 AND user_id = $2",
            [.. update._values]
        );
    }

    private string Bind(object? value)
    {
        _values.Add(value);

        return $"${_values.Count}";
    }

    private void SetFacts(Correction correction)
    {
        if (correction.AmountMinor is { } amount)
        {
            _sets.Add($"amount_minor = {Bind(amount)}");
        }

        if (correction.Note is { } note)
        {
            _sets.Add($"label = {Bind(note.Value)}");
        }

        if (correction.StorageId is { } storage)
        {
            _sets.Add($"storage_id = {Bind(storage.Value)}");
        }

        if (correction.Saving is { } saving)
        {
            _sets.Add($"saving_id = {SavingRule.IdSql("$2", Bind(saving.Value))}");
        }
    }

    private void SetPayer(LockedRecord row, Correction correction)
    {
        if (!correction.NamesPayer)
        {
            return;
        }

        var basis = AccountRule.BasisAfterChange(
            new AccountOwner(
                row.FromSheet || row.FromBank,
                row.PaidInApp,
                correction.StorageId is { } storage ? storage.Value : row.StorageId,
                correction.Saving is { } saving ? saving.Value : row.Saving
            )
        );
        _sets.Add($"storage_basis = {Bind(basis is { } named ? ApiJson.Name(named) : null)}");
    }

    private void SetDay(string? occurredOn)
    {
        if (occurredOn is null)
        {
            return;
        }

        var day = $"{Bind(occurredOn)}::date";
        _sets.Add($"occurred_on = {day}");
        _sets.Add(
            $"(period_start, period_end) = (SELECT p.period_start, p.period_end FROM period_for($2, {day}) AS p)"
        );
    }
}
