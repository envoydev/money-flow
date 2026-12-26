using System.Text.Json;
using MoneyFlow.Server.Commands;
using MoneyFlow.Server.Files;

namespace MoneyFlow.Server.Tests.Commands;

public sealed class CommandErrorTests
{
    [Fact]
    public async Task Name_The_Code_When_The_File_Is_Not_There()
    {
        var error = await Assert.ThrowsAsync<FileNotFoundException>(() => SourceText.ReadAsync("/tmp/zz-none.json"));

        Assert.Equal("Error ENOENT", CommandError.Label(error));
    }

    [Fact]
    public void Hide_The_Message_When_The_Text_Is_No_Json()
    {
        var error = Assert.ThrowsAny<JsonException>(() => JsonElement.Parse("ZZ-secret"));

        Assert.Equal("SyntaxError", CommandError.Label(error));
    }
}
