using MoneyFlow.Server.SheetsImport;

namespace MoneyFlow.Server.Tests.SheetsImport;

public sealed class MinorUnitsTests
{
    [Theory]
    [InlineData("12.5", 2, 1250)]
    [InlineData("-3", 2, -300)]
    [InlineData("0.05", 2, 5)]
    [InlineData("7", 0, 7)]
    [InlineData("-0.5", 2, -50)]
    [InlineData("9999999999999.99", 2, 999_999_999_999_999)]
    public void Read_The_Minor_Units_When_The_Text_Is_An_Amount(string text, int exponent, long minor) =>
        Assert.Equal(minor, MinorUnits.Of(text, exponent));

    [Theory]
    [InlineData("1.234", 2)]
    [InlineData("1.5", 0)]
    [InlineData("1e3", 2)]
    [InlineData("", 2)]
    [InlineData("1\n", 2)]
    [InlineData("10000000000000", 2)]
    [InlineData("99999999999999999999999", 2)]
    public void Refuse_When_The_Currency_Cannot_Hold_The_Amount(string text, int exponent) =>
        Assert.Throws<AmountError>(() => MinorUnits.Of(text, exponent));
}
