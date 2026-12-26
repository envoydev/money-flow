using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Currencies;

public sealed class CurrencyRoutesTests(TestDatabase test) : TwoUsersTest(test)
{
    [Fact]
    public async Task List_The_Currencies_By_Code_When_A_User_Asks()
    {
        var answer = await AsAlice.SendAsync("GET", "/api/currencies");

        Assert.Equal(HttpStatusCode.OK, answer.Status);
        Assert.Equal(
            """{"items":[{"code":"EUR","exponent":2},{"code":"UAH","exponent":2},{"code":"USD","exponent":2}]}""",
            answer.Text
        );
    }
}
