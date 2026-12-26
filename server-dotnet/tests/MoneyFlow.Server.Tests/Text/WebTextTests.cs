using System.Text.Json;
using MoneyFlow.Server.Http;
using MoneyFlow.Server.Text;

namespace MoneyFlow.Server.Tests.Text;

public sealed class WebTextTests
{
    /// <summary>The number of texts that `node-words.json` holds, each with the results of Node.</summary>
    private const int Words = 60;

    [Fact]
    public void Give_The_Results_Of_Node_When_The_Letters_Are_Special()
    {
        var file = Path.Combine(AppContext.BaseDirectory, "Text", "node-words.json");
        var different = new List<string>();
        var words = JsonElement.Parse(File.ReadAllText(file)).EnumerateArray().ToList();

        foreach (var word in words)
        {
            var given = Read(word, "given");
            if (WebText.Trim(given) != Read(word, "trimmed") || WebText.Lower(given) != Read(word, "lower"))
            {
                different.Add(string.Join(' ', given.Select(c => $"{(int)c:x4}")));
            }
        }

        Assert.Equal(Words, words.Count);
        Assert.Empty(different);
    }

    private static string Read(JsonElement word, string name) => JsonText.Of(word.GetProperty(name));
}
