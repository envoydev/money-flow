using MoneyFlow.Server.Tests.TestSupport;

namespace MoneyFlow.Server.Tests.DataFingerprint;

public sealed class BalanceFingerprintTests(EmptyTestDatabase test) : FingerprintTest(test)
{
    [Fact]
    public async Task Change_Nothing_When_The_Start_Amounts_Get_Their_Day_Column()
    {
        await Test.Migrator().UpAsync(22);

        Assert.Empty(await ChangedByMigrationsAsync(23));
    }

    [Theory]
    [InlineData("UPDATE storage_openings SET as_of = '2026-03-11'")]
    [InlineData("UPDATE storage_openings SET from_bank = TRUE")]
    public async Task Name_The_Start_Amounts_When_Only_Their_Day_Or_Source_Changes(string change)
    {
        await Test.Migrator().UpAsync();
        await RunAsync(
            "UPDATE records SET storage_id = NULL WHERE id = 1",
            "UPDATE storage_openings SET as_of = '2026-03-10'"
        );

        Assert.Equal(["start amounts"], await ChangedByAsync(change));
    }

    [Theory]
    [InlineData("'2026-11-20', from_bank = TRUE", true)]
    [InlineData("'2026-11-20', from_bank = FALSE", false)]
    [InlineData("'2026-11-21', from_bank = FALSE", true)]
    public async Task Leave_A_Record_Out_When_The_Start_Amount_Holds_It(string opening, bool isLeftOut)
    {
        await Test.Migrator().UpAsync();

        string[] parts = isLeftOut ? ["account balances", "start amounts"] : ["start amounts"];
        Assert.Equal(parts, await ChangedByAsync($"UPDATE storage_openings SET as_of = {opening}"));
    }

    [Fact]
    public async Task Take_The_Paid_Day_When_A_Bill_Was_Due_Earlier()
    {
        await Test.Migrator().UpAsync();
        await RunAsync("UPDATE storage_openings SET as_of = '2026-11-20', from_bank = TRUE");

        Assert.Contains(
            "account balances",
            await ChangedByAsync("UPDATE records SET paid_on = '2026-11-25' WHERE id = 1")
        );
    }
}
