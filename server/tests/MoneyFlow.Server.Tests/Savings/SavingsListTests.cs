using System.Net;
using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.Savings;

public sealed class SavingsListTests(TestDatabase test) : SavingsTest(test)
{
    [Fact]
    public async Task Count_No_Older_Move_Twice_When_Money_Was_Carried_Over()
    {
        await AddAsync(
            October with
            {
                Direction = "carry_over",
                Amount = 100_000,
            },
            October with
            {
                Amount = 30_000,
            },
            November with
            {
                Direction = "carry_over",
                Amount = 130_000,
            },
            November with
            {
                Amount = 20_000,
            },
            November with
            {
                Amount = -5_000,
            }
        );

        Assert.Equal(
            """
            {"items":[{"category":"savings:ZZ-car","kind":"savings","currency":"UAH","savedMinor":145000,"depositsMinor":20000,"withdrawalsMinor":5000,"goal":null}]}
            """,
            await ReadAsync()
        );
        Assert.Equal([$"{Car} UAH 130000 30000 0"], await MoneyAsync("2026-10-16"));
    }

    [Fact]
    public async Task Sum_Every_Move_When_Nothing_Was_Ever_Carried_Over()
    {
        await AddAsync(October with { Amount = 30_000 }, November with { Amount = 20_000 });

        Assert.Equal([$"{Car} UAH 50000 20000 0"], await MoneyAsync());
    }

    [Fact]
    public async Task Count_A_Move_When_It_Is_Kept_Out_Of_The_Totals()
    {
        await AddAsync(November with { Amount = 20_000, Counted = false });

        Assert.Equal([$"{Car} UAH 20000 20000 0"], await MoneyAsync());
    }

    [Fact]
    public async Task Leave_Out_A_Leg_When_It_Is_Of_A_Move_Between_Accounts()
    {
        await AddAsync(November with { Amount = 20_000 });
        await Test.Database.ExecuteAsync(
            """
            WITH move AS (INSERT INTO moves (user_id) VALUES ($1) RETURNING id),
                 account AS (INSERT INTO storages (user_id, name, kind) VALUES ($1, 'ZZ-Bank', 'bank_account') RETURNING id)
            INSERT INTO records (user_id, category_id, occurred_on, period_start, period_end, amount_minor, currency, direction, storage_id, move_id)
            SELECT $1, c.id, '2026-11-16', '2026-11-16', '2026-12-15', 700, 'UAH', 'transfer', account.id, move.id
              FROM move, account, categories AS c WHERE c.user_id = $1
            """,
            Alice.Id
        );

        Assert.Equal([$"{Car} UAH 20000 20000 0"], await MoneyAsync());
    }

    [Fact]
    public async Task Keep_Currencies_Apart_When_A_Saving_Has_Two()
    {
        await AddAsync(November with { Amount = 20_000 }, November with { Amount = 700, Currency = "USD" });

        Assert.Equal([$"{Car} UAH 20000 20000 0", $"{Car} USD 700 700 0"], await MoneyAsync());
    }

    [Fact]
    public async Task List_Pots_After_Savings_When_There_Are_Both()
    {
        await AddAsync(
            November with
            {
                Direction = "spend",
                Category = Cafe,
                Amount = 4_000,
            },
            November with
            {
                Direction = "spend",
                Category = Cafe,
                Amount = -500,
            },
            November with
            {
                Direction = "planned",
                Category = Cafe,
                Amount = 9_000,
            },
            November with
            {
                Amount = 20_000,
            }
        );

        Assert.Equal([$"{Car} UAH 20000 20000 0", $"{Cafe} UAH null 500 4000"], await MoneyAsync());
        Assert.Contains(
            """
            "kind":"pot"
            """,
            await ReadAsync(),
            StringComparison.Ordinal
        );
    }

    [Fact]
    public async Task Take_A_Spend_Off_Its_List_And_Its_Saving_When_A_Saving_Paid_It()
    {
        var spend = November with { Direction = "spend", PaidFrom = Car };
        await AddAsync(
            November with
            {
                Amount = 10_000,
            },
            November with
            {
                Amount = 500,
                Currency = "USD",
            },
            spend with
            {
                Category = Cafe,
                Amount = 3_000,
            },
            spend with
            {
                Category = "ZZ-food",
                Amount = 200,
                Currency = "USD",
            }
        );

        Assert.Equal(
            [$"{Car} UAH 7000 10000 3000", $"{Car} USD 300 500 200", $"{Cafe} UAH null 0 3000"],
            await MoneyAsync()
        );
    }

    [Fact]
    public async Task Take_A_Spend_Off_Once_When_Its_Category_Is_The_Saving_That_Paid_It()
    {
        await AddAsync(
            November with
            {
                Amount = 10_000,
            },
            November with
            {
                Direction = "spend",
                Amount = 3_000,
                PaidFrom = Car,
            }
        );

        Assert.Equal([$"{Car} UAH 7000 10000 3000"], await MoneyAsync());
    }

    [Fact]
    public async Task Give_Money_Back_To_The_Saving_When_A_Shop_Returns_It()
    {
        await AddAsync(
            October with
            {
                Amount = 10_000,
            },
            October with
            {
                Direction = "spend",
                Category = "ZZ-food",
                Amount = 4_000,
                PaidFrom = Car,
            },
            November with
            {
                Direction = "carry_over",
                Amount = 6_000,
            },
            November with
            {
                Direction = "spend",
                Category = "ZZ-food",
                Amount = -1_000,
                PaidFrom = Car,
            }
        );

        Assert.Equal([$"{Car} UAH 7000 1000 0"], await MoneyAsync());
        Assert.Equal([$"{Car} UAH 6000 10000 4000"], await MoneyAsync("2026-10-16"));
    }

    [Fact]
    public async Task Leave_Out_Records_When_They_Are_No_Savings_Of_The_User()
    {
        await AddAsync(November with { Direction = "spend", Category = "ZZ-food", Amount = 4_000 });
        await (November with { Amount = 4_000 }).AddAsync(Test.Database, Bob.Id);

        Assert.Equal("""{"items":[]}""", await ReadAsync());
    }

    [Theory]
    [InlineData("?period=2026-02-30", "not_a_day")]
    [InlineData("?period=november", "request_invalid")]
    [InlineData("", "request_invalid")]
    public async Task Refuse_The_Period_When_It_Is_No_Day(string query, string reason) =>
        AssertRefused(await AsAlice.SendAsync("GET", $"/api/savings{query}"), HttpStatusCode.BadRequest, reason);
}
