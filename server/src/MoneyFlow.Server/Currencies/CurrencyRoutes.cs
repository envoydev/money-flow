using MoneyFlow.Server.Db;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Currencies;

/// <summary>The currencies that a record can have, one list for every user.</summary>
/// <param name="database">The database.</param>
internal sealed class CurrencyRoutes(Database database) : IRoutes
{
    /// <inheritdoc />
    public void Map(IEndpointRouteBuilder routes) => routes.MapRead("/api/currencies", ListAsync);

    private async Task<IResult> ListAsync()
    {
        var items = await database.QueryAsync(
            "SELECT code, exponent FROM currencies ORDER BY code LIMIT 1000",
            row => new Currency(row.Text("code"), row.Number("exponent"))
        );

        return ApiAnswer.Ok(new CurrencyPage(items));
    }

    private sealed record Currency(string Code, long Exponent);

    private sealed record CurrencyPage(IReadOnlyList<Currency> Items);
}
