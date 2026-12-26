using MoneyFlow.Server.Db;

namespace MoneyFlow.Server.SheetsImport;

/// <summary>How many decimals each currency of the app has.</summary>
/// <param name="ByCode">The decimals by currency.</param>
internal sealed record CurrencyExponents(IReadOnlyDictionary<string, int> ByCode)
{
    /// <summary>Reads the table `currencies`.</summary>
    /// <param name="session">The database.</param>
    /// <returns>The decimals.</returns>
    public static async Task<CurrencyExponents> ReadAsync(ISqlSession session)
    {
        var rows = await session.QueryAsync("SELECT code, exponent FROM currencies", row =>
            (Code: row.Text("code"), Exponent: (int)row.Number("exponent"))
        );

        return new CurrencyExponents(rows.ToDictionary(row => row.Code, row => row.Exponent, StringComparer.Ordinal));
    }

    /// <summary>Reads an amount of a sheet.</summary>
    /// <param name="where">The place of the amount, for the error.</param>
    /// <param name="amount">The amount.</param>
    /// <param name="currency">Its currency.</param>
    /// <returns>The minor units.</returns>
    /// <exception cref="ExtractionError">The currency is unknown or cannot hold the amount.</exception>
    public long MinorUnits(string where, string amount, string currency)
    {
        if (!ByCode.TryGetValue(currency, out var exponent))
        {
            throw new ExtractionError($"{where}: currency not in the currencies table");
        }

        try
        {
            return SheetsImport.MinorUnits.Of(amount, exponent);
        }
        catch (AmountError)
        {
            throw new ExtractionError($"{where}: bad amount");
        }
    }
}
