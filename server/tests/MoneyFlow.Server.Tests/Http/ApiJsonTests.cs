using System.Text.Json;
using MoneyFlow.Server.Http;

namespace MoneyFlow.Server.Tests.Http;

/// <summary>The expected texts are what `JSON.stringify` of Node gives.</summary>
public sealed class ApiJsonTests
{
    [Theory]
    [InlineData("Ґанок 😀 <b>&'/", "\"Ґанок 😀 <b>&'/\"")]
    [InlineData("a\"\\\b\f\n\r\t\u0001\u007f\u2028", "\"a\\\"\\\\\\b\\f\\n\\r\\t\\u0001\u007f\u2028\"")]
    public void Escape_Only_What_Node_Escapes_When_It_Writes_A_Text(string text, string expected) =>
        Assert.Equal(expected, JsonSerializer.Serialize(text, ApiJson.Options));

    [Fact]
    public void Escape_Half_Of_A_Pair_When_The_Text_Is_Not_Whole()
    {
        var text = string.Concat('\ud83d', "a\n😀", '\ude00', '\ud800');

        Assert.Equal("\"\\ud83da\\n😀\\ude00\\ud800\"", JsonSerializer.Serialize(text, ApiJson.Options));
    }
}
