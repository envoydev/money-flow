using System.Text.Json.Nodes;
using MoneyFlow.Server.Storages;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.SheetsImport;

/// <summary>Imports invented sheets with the accounts of the banks: the card is the first one, the wallet the second.</summary>
public abstract class PaidFromTest(TestDatabase test) : ImportTest(test)
{
    private protected const string Card = "zz-card-980";
    private protected const string CardName = "ZZ-Card";
    private protected const string WalletName = "ZZ-Wallet";

    /// <summary>The first spend is paid by the card, says the bank, and the second by the wallet, by a guess.</summary>
    private protected static ExtractionFixture WithCard(string firstRecord = "{}")
    {
        var fixture = WithFirst(firstRecord);
        fixture.PayWith((First, Card, "bank"));

        return fixture;
    }

    /// <summary>Gives an account an amount.</summary>
    private protected static ExtractionFixture SetBalance(ExtractionFixture fixture, int account, string balance)
    {
        fixture.PaidFrom!["accounts"]![account]!["balance"] = JsonNode.Parse(balance);

        return fixture;
    }

    private protected static string Hryvnias(long amountMinor, string asOf) =>
        $$"""{"currency":"UAH","amountMinor":{{amountMinor}},"asOf":"{{asOf}}"}""";

    private protected async Task<Storage> StorageAsync(string name) =>
        Assert.Single(await StoragesAsync(), storage => storage.Name == name);

    private protected async Task<long> AmountAsync(string name) =>
        Assert.Single((await StorageAsync(name)).Balances).AmountMinor;

    /// <summary>Changes only the account of a sheet record, as the record page does; null is 'No account'.</summary>
    private protected Task<int> ChooseAsync(string extractId, long? storageId) =>
        Database.ExecuteAsync(
            """
            UPDATE records SET storage_id = $2, storage_basis = $3
             WHERE source_cell_id = (SELECT id FROM source_cells WHERE extract_id = $1)
            """,
            extractId,
            storageId,
            storageId is null ? "cleared" : "chosen"
        );

    /// <summary>The account of a record of the app and who named it.</summary>
    private protected async Task<string> AppAccountAsync(long id) =>
        Assert.Single(
            await NamesAsync(
                $"""
                SELECT coalesce(s.name, '-') || ' ' || coalesce(r.storage_basis, '-') AS name
                  FROM records AS r LEFT JOIN storages AS s ON s.id = r.storage_id WHERE r.id = {id}
                """
            )
        );
}
