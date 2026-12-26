using MoneyFlow.Server.Records;

namespace MoneyFlow.Server.Tests.Records;

public sealed class AccountRuleTests
{
    private static readonly Marks Stored = new("ZZ-Food", ["ZZ-tea", "ZZ-milk"], Counted: true, CameBack: false);

    [Theory]
    [InlineData(false, false, 7L, null, null)]
    [InlineData(true, true, 7L, null, null)]
    [InlineData(true, false, 7L, null, "Chosen")]
    [InlineData(true, false, null, null, "Cleared")]
    [InlineData(true, false, null, "savings:ZZ", null)]
    public void Name_The_Owner_When_An_Account_Changes(
        bool imported,
        bool paidInApp,
        long? storageId,
        string? saving,
        string? expected
    ) =>
        Assert.Equal(
            expected,
            AccountRule.BasisAfterChange(new AccountOwner(imported, paidInApp, storageId, saving))?.ToString()
        );

    [Fact]
    public void See_No_Change_When_Only_The_Case_And_The_Order_Differ() =>
        Assert.True(Stored.SameAfter(new Marks("zz-food", ["ZZ-MILK", "zz-tea", "ZZ-tea"], null, null)));

    [Fact]
    public void See_A_Change_When_A_Mark_Differs()
    {
        Assert.False(Stored.SameAfter(Stored with { Category = null }));
        Assert.False(Stored.SameAfter(Stored with { Labels = ["ZZ-tea"] }));
        Assert.False(Stored.SameAfter(Stored with { Counted = false }));
        Assert.False(Stored.SameAfter(Stored with { CameBack = true }));
    }
}
