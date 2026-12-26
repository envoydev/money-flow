using MoneyFlow.Server.Http;
using MoneyFlow.Server.Names;

namespace MoneyFlow.Server.Tests.Names;

public sealed class NameTextTests
{
    [Fact]
    public void Trim_The_Name_When_It_Has_Outer_Spaces() => Assert.Equal("ZZ-Car", NameText.Category("  ZZ-Car "));

    [Fact]
    public void Refuse_When_The_Name_Is_Blank()
    {
        var refusal = Assert.Throws<ApiError>(() => NameText.Category("  "));

        Assert.Equal(Reason.NameBlank, refusal.Reason);
        Assert.Equal("A category must not be blank.", refusal.Message);
    }

    [Theory]
    [InlineData(60)]
    [InlineData(52)]
    public void Refuse_When_The_Name_Is_One_Over_Its_Limit(int max)
    {
        var refusal = Assert.Throws<ApiError>(() => NameText.Category(new string('x', max + 1), max));

        Assert.Equal(max, NameText.Category(new string('x', max), max).Length);
        Assert.Equal(Reason.NameTooLong, refusal.Reason);
        Assert.Equal(max, Assert.Single(refusal.Params!).Value);
    }

    [Fact]
    public void Refuse_The_Word_For_None_When_It_Is_A_Category() =>
        Assert.Equal(Reason.CategoryReserved, Assert.Throws<ApiError>(() => NameText.Category("-")).Reason);

    [Theory]
    [InlineData("Pot")]
    [InlineData("savings")]
    [InlineData("NOT_COUNTED")]
    public void Refuse_The_Flag_When_It_Is_A_Label(string name) =>
        Assert.Equal(Reason.LabelReserved, Assert.Throws<ApiError>(() => NameText.Label(name)).Reason);

    [Theory]
    [InlineData("subscriptions")]
    [InlineData("-")]
    public void Keep_The_Label_When_It_Is_No_Flag(string name) => Assert.Equal(name, NameText.Label(name));

    [Theory]
    [InlineData(null, null)]
    [InlineData(" \t", null)]
    [InlineData(" Їжа ", "Їжа")]
    public void Read_A_Blank_As_None_When_The_Name_Is_Ukrainian(string? typed, string? read) =>
        Assert.Equal(read, NameText.Ukrainian(typed));
}
