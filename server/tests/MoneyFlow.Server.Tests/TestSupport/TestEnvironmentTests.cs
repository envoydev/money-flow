using MoneyFlow.Server.App;

namespace MoneyFlow.Server.Tests.TestSupport;

public sealed class TestEnvironmentTests
{
    private static readonly DatabaseConfig Local = new("127.0.0.1", 55432, "money_flow_zz_test", "zz-user", "zz-word");

    [Fact]
    public void Take_The_Database_When_It_Is_A_Local_Test_One() => Assert.Equal(Local, TestEnvironment.Checked(Local));

    [Theory]
    [InlineData("money_flow", 55432, "127.0.0.1")]
    [InlineData("money_flow_test", 55432, "127.0.0.1")]
    [InlineData("money_flow_zz_test", 5432, "127.0.0.1")]
    [InlineData("money_flow_zz_test", 55432, "db.example.test")]
    public void Refuse_The_Database_When_It_Could_Hold_Real_Data(string database, int port, string host) =>
        Assert.Throws<InvalidOperationException>(() =>
            TestEnvironment.Checked(Local with { Database = database, Port = port, Host = host })
        );

    [Theory]
    [InlineData("money_flow_zz_test", "money_flow_zz_test")]
    [InlineData("", "money_flow_dotnet_test")]
    [InlineData(null, "money_flow_dotnet_test")]
    public void Use_The_Given_Name_When_There_Is_One(string? given, string used) =>
        Assert.Equal(used, TestEnvironment.Load(given).Database);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    public void Read_The_Private_Folder_Of_The_Project_When_None_Is_Set(string? folder) =>
        Assert.EndsWith("/private/.env.test", TestEnvironment.EnvFile(folder), StringComparison.Ordinal);

    [Theory]
    [InlineData("/zz/kept", "/zz/kept/.env.test")]
    [InlineData("~/zz-kept", "/zz-kept/.env.test")]
    public void Read_The_Set_Folder_When_There_Is_One(string folder, string file)
    {
        var found = TestEnvironment.EnvFile(folder);

        Assert.EndsWith(file, found, StringComparison.Ordinal);
        Assert.DoesNotContain('~', found);
    }
}
