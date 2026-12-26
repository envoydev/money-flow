using System.Text.Json;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Records;
using MoneyFlow.Server.Storages;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>Reads `paid-from.json`, which must fit the records of the same extraction.</summary>
internal static class PaidFromFile
{
    private const string Name = "paid-from.json";
    private const string CompareAgain = "run tools.bank.compare again";

    private static readonly IReadOnlyCollection<string> SpendBases = ["bank", "guess"];
    private static readonly IReadOnlyCollection<string> BankRowBases = ["bank", "chosen"];

    /// <summary>Reads the file.</summary>
    /// <param name="folder">The extraction.</param>
    /// <param name="records">Its records.</param>
    /// <returns>What paid the spends, or null when there is no such file.</returns>
    /// <exception cref="ExtractionError">The file is wrong or does not fit the records.</exception>
    public static async Task<PaidFrom?> FindAsync(ExtractionFolder folder, IReadOnlyList<ExtractedRecord> records)
    {
        if (await folder.FindAsync(Name) is not { } file)
        {
            return null;
        }

        var accounts = file.List("accounts").Select(ToAccount).ToList();
        var keys = accounts.Select(account => account.Key).ToHashSet(StringComparer.Ordinal);
        var bankRows = file.List("bankRows").Select((item, index) => ToBankRow(item, index, keys)).ToList();

        return new PaidFrom(accounts, ToSpends(file.List("records"), keys, records), bankRows);
    }

    private static BankAccount ToAccount(JsonElement item, int index)
    {
        var where = $"{Name} account {index + 1}";
        var account = new ExtractionFields(where, item);

        return new BankAccount(
            account.Text("key"),
            account.Text("name"),
            account.OneOf("kind", StorageKinds.All),
            account.Flag("closed"),
            ToBalance(account, where)
        );
    }

    /// <summary>A file from before the balances says nothing about them, so it must be written again.</summary>
    private static BankBalance? ToBalance(ExtractionFields account, string where)
    {
        if (!account.Has("balance"))
        {
            throw new ExtractionError($"{where}: no balance - {CompareAgain}");
        }

        if (account.IsNull("balance"))
        {
            return null;
        }

        var balance = account.Child("balance");

        return new BankBalance(
            balance.Matching("currency", Money.IsCurrency),
            balance.AmountMinor("amountMinor"),
            balance.Day("asOf")
        );
    }

    private static PaidBankRow ToBankRow(JsonElement item, int index, HashSet<string> keys)
    {
        var row = new ExtractionFields($"{Name} bank row {index + 1}", item);

        return new PaidBankRow(row.Text("bankRef"), row.OneOf("account", keys), row.OneOf("basis", BankRowBases));
    }

    private static List<PaidSpend> ToSpends(
        IReadOnlyList<JsonElement> items,
        HashSet<string> keys,
        IReadOnlyList<ExtractedRecord> records
    )
    {
        var left = new OrderedDictionary<string, ExtractedRecord>(StringComparer.Ordinal);
        foreach (var record in records.Where(record => record.Direction == Direction.Spend))
        {
            left[record.Id] = record;
        }

        var spends = items.Select((item, index) => ToSpend(new SpendEntry(item, index), keys, left)).ToList();
        if (left.Count > 0)
        {
            throw new ExtractionError($"{Name}: no entry for {left.GetAt(0).Key} - {CompareAgain}");
        }

        return spends;
    }

    private static PaidSpend ToSpend(
        SpendEntry entry,
        HashSet<string> keys,
        OrderedDictionary<string, ExtractedRecord> left
    )
    {
        var id = new ExtractionFields($"{Name} record {entry.Index + 1}", entry.Item).Text("id");
        var where = $"{Name} {id}";
        var fields = new ExtractionFields(where, entry.Item);
        var (day, amount, note) = (fields.NullableDay("day"), fields.Text("amount"), fields.NullableText("note"));
        if (!left.Remove(id, out var spend) || (spend.Date, spend.Amount, spend.Label) != (day, amount, note))
        {
            throw new ExtractionError($"{where}: not a spend of records.jsonl as it is now - {CompareAgain}");
        }

        var account = fields.NullableOneOf("account", keys);
        var basis = fields.NullableOneOf("basis", SpendBases);

        return account is null == basis is null
            ? new PaidSpend(id, account, basis)
            : throw new ExtractionError($"{where}: bad basis");
    }

    private readonly record struct SpendEntry(JsonElement Item, int Index);
}
